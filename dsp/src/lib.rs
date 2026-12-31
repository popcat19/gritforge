//! Purpose: block DSP engine mirroring src/render.ts and src/voice.ts plus stereo mix and SoundFont (.sf2) voices via rustysynth.
//! Allocates at setup only. Host prepares events (ticks to samples, envelope ramps). The engine never allocates in `process`.

mod effect;
mod eq;
pub mod filter;
pub mod fm4;
pub mod kick;
mod moves;
mod noise;
pub mod patch;
mod patch_data;
mod player;
pub mod percussion;
pub mod pitch;
mod sampler;
mod wave;

use effect::Effect;
use eq::{Eq, BAND_STRIDE};
use moves::{Moves, MOVE_STRIDE};
use patch::{Part, Patch, PatchError};
use player::Player;
use sampler::{Mix, Sampler};
use rustysynth::{SoundFont, Synthesizer, SynthesizerSettings};
use std::f64::consts::PI;
use std::io::Cursor;
use std::sync::Arc;

pub const VOICE_SINE: u32 = 0;
pub const VOICE_SAW_LEAD: u32 = 1;
pub const VOICE_FM: u32 = 2;
pub const VOICE_SF2: u32 = 3;
pub const VOICE_FM_RATIO: u32 = 4;
pub const VOICE_KICK: u32 = 5;
pub const VOICE_FM4: u32 = 6;
/// Params hold a patch, see `patch_data`. Load it with `Engine::add_patch_track`.
pub const VOICE_PATCH: u32 = 7;
/// Its one param is the number of slices. The recording follows through `gf_sample_ptr`.
pub const VOICE_SAMPLE: u32 = 8;
pub const VOICE_CHIP: u32 = 9;

pub const EVENT_STRIDE: usize = 6; // start, end, freq (or midi for sf2), vel, atk, rel
const MAX_LAYERS: usize = 8;
const GROUP_EVENTS: usize = 64;

#[derive(Clone, Copy, Debug)]
pub enum Voice {
    Sine,
    SawLead { ratios: [f64; MAX_LAYERS], layers: usize, drive: f64, norm: f64 },
    Fm { carrier: f64, modr: f64, index: f64 },
    FmRatio { carrier: f64, modr: f64, index: f64, decay_ms: f64, sustain: f64 },
    Sf2 { sf_id: usize, bank: i32, preset: i32, channel: i32 },
    Kick,
    Fm4,
    Patch,
    Sample { slices: usize },
    ChipPulse { width: f64 },
    ChipTriangle,
    ChipSaw,
}

impl Voice {
    pub fn from_slice(kind: u32, params: &[f64]) -> Voice {
        let p = |i: usize, def: f64| params.get(i).copied().filter(|x| x.is_finite()).unwrap_or(def);
        match kind {
            VOICE_SAW_LEAD => {
                let layers = (p(0, 4.0) as usize).clamp(1, MAX_LAYERS);
                let spread = p(1, 12.0);
                let c = p(2, 4.0);
                let mut ratios = [1.0; MAX_LAYERS];
                for (k, r) in ratios.iter_mut().enumerate().take(layers) {
                    let cents = if layers == 1 { 0.0 } else { spread * ((2 * k) as f64 / (layers - 1) as f64 - 1.0) };
                    *r = 2f64.powf(cents / 1200.0);
                }
                let drive = if c.abs() > 1e-9 { c } else { 1.0 };
                Voice::SawLead { ratios, layers, drive, norm: drive.tanh() }
            }
            VOICE_FM => Voice::Fm { carrier: p(0, 1.0), modr: p(1, 2.0), index: p(2, 5.0) },
            VOICE_FM_RATIO => Voice::FmRatio {
                carrier: p(0, 1.0),
                modr: p(1, 3.0),
                index: p(2, 2.0),
                decay_ms: p(3, 120.0).max(1.0),
                sustain: p(4, 0.1).clamp(0.0, 1.0),
            },
            VOICE_KICK => Voice::Kick,
            VOICE_FM4 => Voice::Fm4,
            VOICE_SAMPLE => Voice::Sample { slices: p(0, 1.0).max(1.0) as usize },
            VOICE_CHIP => match p(0, 0.0) as i32 {
                1 => Voice::ChipTriangle,
                2 => Voice::ChipSaw,
                _ => Voice::ChipPulse { width: p(1, 0.5).clamp(0.125, 0.5) },
            },
            VOICE_SF2 => Voice::Sf2 {
                sf_id: p(0, 0.0).max(0.0) as usize,
                bank: (p(1, 0.0) as i32).clamp(0, 128),
                preset: (p(2, 0.0) as i32).clamp(0, 127),
                channel: (p(3, 0.0) as i32).clamp(0, 15),
            },
            _ => Voice::Sine,
        }
    }

    pub fn from_params(kind: u32, a: f64, b: f64, c: f64) -> Voice {
        Self::from_slice(kind, &[a, b, c])
    }

    #[inline(always)]
    fn sample(&self, f: f64, i: f64, sr: f64) -> f64 {
        match *self {
            Voice::Sine => (2.0 * PI * f * i / sr).sin(),
            Voice::SawLead { ref ratios, layers, drive, norm } => {
                let mut sum = 0.0;
                for r in &ratios[..layers] {
                    sum += saw(f * r, i, sr);
                }
                (drive * (sum / layers as f64)).tanh() / norm
            }
            Voice::Fm { carrier, modr, index } => {
                let t = i / sr;
                let m = index * (2.0 * PI * modr * t).sin();
                (2.0 * PI * carrier * f * t + m).sin()
            }
            Voice::FmRatio { carrier, modr, index, decay_ms, sustain } => {
                let t = i / sr;
                let phase = 2.0 * PI * f * t;
                let depth = index * (sustain + (1.0 - sustain) * (-1000.0 * t / decay_ms).exp());
                (carrier * phase + depth * (modr * phase).sin()).sin()
            }
            Voice::ChipPulse { width } => chip_pulse(f, i, sr, width),
            Voice::ChipTriangle => 1.0 - 4.0 * ((f / sr * i) % 1.0 - 0.5).abs(),
            Voice::ChipSaw => saw(f, i, sr),
            Voice::Sf2 { .. } | Voice::Kick | Voice::Fm4 | Voice::Patch | Voice::Sample { .. } => 0.0,
        }
    }
}

#[inline(always)]
fn poly_blep(t: f64, dt: f64) -> f64 {
    if t < dt {
        let x = t / dt;
        x + x - x * x - 1.0
    } else if t > 1.0 - dt {
        let x = (t - 1.0) / dt;
        x * x + x + x + 1.0
    } else {
        0.0
    }
}

#[inline(always)]
fn saw(f: f64, i: f64, sr: f64) -> f64 {
    let dt = f / sr;
    let t = (f * i / sr) % 1.0;
    2.0 * t - 1.0 - poly_blep(t, dt)
}

/// Averages the high part of the cycle over each sample, as in src/modules/beepbox_chip/voice.ts.
#[inline(always)]
fn chip_pulse(f: f64, i: f64, sr: f64, width: f64) -> f64 {
    let step = f / sr;
    if !(step > 0.0 && step < 0.5) {
        return 0.0;
    }
    let phase = (i * step) % 1.0;
    let end = phase + step;
    let high = end.min(width) - phase.min(width) + (end - 1.0).max(0.0).min(width);
    ((high / step).clamp(0.0, 1.0) - width) / (1.0 - width)
}

#[inline(always)]
fn pan_gains(gain: f64, pan: f64) -> (f32, f32) {
    let g = if gain.is_finite() { gain.max(0.0) } else { 1.0 };
    let p = if pan.is_finite() { pan.clamp(-1.0, 1.0) } else { 0.0 };
    // Equal-power law: center (0) -> 0.7071, hard L (-1) -> (1, 0), hard R (+1) -> (0, 1).
    let angle = (p + 1.0) * (PI * 0.25);
    ((g * angle.cos()) as f32, (g * angle.sin()) as f32)
}

#[derive(Clone, Copy)]
struct Sf2MidiEvent {
    sample: usize,
    is_on: bool,
    key: i32,
    vel: i32,
}

struct Sf2State {
    synth: Synthesizer,
    channel: i32,
    bank: i32,
    preset: i32,
    cursor: usize,
    next_event: usize,
    schedule: Vec<Sf2MidiEvent>,
    built_from_events: bool,
    scratch_l: Vec<f32>,
    scratch_r: Vec<f32>,
}

impl Sf2State {
    fn new(sf: &Arc<SoundFont>, sample_rate: i32, max_block: usize, channel: i32, bank: i32, preset: i32) -> Result<Self, String> {
        let mut settings = SynthesizerSettings::new(sample_rate);
        settings.enable_reverb_and_chorus = false;
        let mut synth = Synthesizer::new(sf, &settings).map_err(|e| format!("{e}"))?;
        Self::apply_program(&mut synth, channel, bank, preset);
        Ok(Self {
            synth,
            channel,
            bank,
            preset,
            cursor: 0,
            next_event: 0,
            schedule: Vec::new(),
            built_from_events: false,
            scratch_l: vec![0.0; max_block],
            scratch_r: vec![0.0; max_block],
        })
    }

    fn apply_program(synth: &mut Synthesizer, channel: i32, bank: i32, preset: i32) {
        // Bank Select MSB (CC 0) + Program Change (0xC0).
        synth.process_midi_message(channel, 0xB0, 0, bank.clamp(0, 127));
        synth.process_midi_message(channel, 0xC0, preset.clamp(0, 127), 0);
    }

    fn reset(&mut self) {
        self.synth.reset();
        Self::apply_program(&mut self.synth, self.channel, self.bank, self.preset);
        self.cursor = 0;
        self.next_event = 0;
    }

    fn ensure_schedule(&mut self, events: &[f64]) {
        if self.built_from_events {
            return;
        }
        self.schedule.clear();
        self.schedule.reserve(events.len() / EVENT_STRIDE * 2);
        for e in events.chunks_exact(EVENT_STRIDE) {
            let start = e[0].max(0.0) as usize;
            let end = e[1].max(0.0) as usize;
            if end <= start {
                continue;
            }
            let key = if e[2].is_finite() { e[2].round() as i32 } else { 60 }.clamp(0, 127);
            let vel = if e[3].is_finite() { (e[3].clamp(0.0, 1.0) * 127.0).round() as i32 } else { 100 }.clamp(1, 127);
            self.schedule.push(Sf2MidiEvent { sample: start, is_on: true, key, vel });
            self.schedule.push(Sf2MidiEvent { sample: end, is_on: false, key, vel: 0 });
        }
        // Note-off before note-on at identical sample avoids stuck re-triggered keys.
        self.schedule.sort_by_key(|ev| (ev.sample, ev.is_on as u8));
        self.built_from_events = true;
    }

    fn render_range(&mut self, block_start: usize, frames: usize, out_l: &mut [f32], out_r: &mut [f32], gain_l: f32, gain_r: f32) {
        if block_start < self.cursor {
            self.reset();
        }
        // Fast-forward silently if caller jumped ahead.
        while self.cursor < block_start {
            let step = (block_start - self.cursor).min(self.scratch_l.len());
            self.advance_block(step);
        }
        let mut written = 0;
        while written < frames {
            let step = (frames - written).min(self.scratch_l.len());
            self.advance_block(step);
            for i in 0..step {
                let l = self.scratch_l[i];
                let r = self.scratch_r[i];
                if l.is_finite() {
                    out_l[written + i] += l * gain_l;
                }
                if r.is_finite() {
                    out_r[written + i] += r * gain_r;
                }
            }
            written += step;
        }
    }

    fn advance_block(&mut self, frames: usize) {
        let mut offset = 0;
        while offset < frames {
            let target = self.cursor + (frames - offset);
            while self.next_event < self.schedule.len() && self.schedule[self.next_event].sample <= self.cursor {
                let ev = self.schedule[self.next_event];
                if ev.is_on {
                    self.synth.note_on(self.channel, ev.key, ev.vel);
                } else {
                    self.synth.note_off(self.channel, ev.key);
                }
                self.next_event += 1;
            }
            let next_sample = if self.next_event < self.schedule.len() {
                self.schedule[self.next_event].sample.min(target)
            } else {
                target
            };
            let chunk = (next_sample - self.cursor).max(1).min(frames - offset);
            self.synth.render(
                &mut self.scratch_l[offset..offset + chunk],
                &mut self.scratch_r[offset..offset + chunk],
            );
            self.cursor += chunk;
            offset += chunk;
        }
    }
}

/// Earliest start and latest end of a run of events, so a block can skip the whole run.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Span {
    start: usize,
    end: usize,
}

impl Span {
    fn of(events: &[f64], tail: usize) -> Span {
        let mut span = Span { start: usize::MAX, end: 0 };
        for e in events.chunks_exact(EVENT_STRIDE) {
            let (start, end) = event_range(e);
            if end > start {
                span.start = span.start.min(start);
                span.end = span.end.max(end + tail);
            }
        }
        span
    }

    #[inline(always)]
    fn overlaps(self, start: usize, end: usize) -> bool {
        self.start < end && self.end > start
    }
}

#[inline(always)]
fn event_range(e: &[f64]) -> (usize, usize) {
    (e[0].max(0.0) as usize, e[1].max(0.0) as usize)
}

/// Events are read once, on the first `process` call. Later edits need a new engine.
pub struct Track {
    pub voice: Voice,
    pub gain: f64,
    pub pan: f64,
    pub events: Vec<f64>,
    /// What bends, swells and vibrates inside notes, see `moves`. Read together with `events`.
    pub moves: Vec<f64>,
    prepared_moves: Moves,
    /// Bands over the whole track, see `eq`. Read together with `events`.
    pub eq: Vec<f64>,
    prepared_eq: Option<Eq>,
    /// Run in order, after the EQ.
    effects: Vec<Effect>,
    spans: Vec<Span>,
    sf2: Option<Sf2State>,
    player: Option<Player>,
    sampler: Option<Sampler>,
}

pub struct Engine {
    pub sample_rate: f64,
    pub total: usize,
    pub gain: f64,
    pub soundfonts: Vec<Arc<SoundFont>>,
    pub tracks: Vec<Track>,
    pub out: Vec<f32>,
    pub out_l: Vec<f32>,
    pub out_r: Vec<f32>,
    pub param_scratch: Vec<f64>,
    pub sf2_scratch: Vec<u8>,
    volume: Vec<f64>,
    pitch: Vec<f64>,
    /// The mix so far, set aside while a track with an EQ or effects plays alone. Mono, left, right.
    aside: [Vec<f32>; 3],
}

impl Engine {
    pub fn new(sample_rate: f64, max_block: usize, total: usize) -> Engine {
        Engine {
            sample_rate,
            total,
            gain: 0.2,
            soundfonts: Vec::new(),
            tracks: Vec::new(),
            out: vec![0.0; max_block],
            out_l: vec![0.0; max_block],
            out_r: vec![0.0; max_block],
            param_scratch: vec![0.0; 16],
            sf2_scratch: Vec::new(),
            volume: vec![0.0; max_block],
            pitch: vec![0.0; max_block],
            aside: std::array::from_fn(|_| vec![0.0; max_block]),
        }
    }

    pub fn load_soundfont(&mut self, bytes: &[u8]) -> Result<usize, String> {
        let mut cursor = Cursor::new(bytes);
        let sf = SoundFont::new(&mut cursor).map_err(|e| format!("{e}"))?;
        let id = self.soundfonts.len();
        self.soundfonts.push(Arc::new(sf));
        Ok(id)
    }

    pub fn add_track(&mut self, voice: Voice, n_events: usize) -> usize {
        self.add_track_with_mix(voice, 1.0, 0.0, n_events)
    }

    pub fn add_track_with_mix(&mut self, voice: Voice, gain: f64, pan: f64, n_events: usize) -> usize {
        let sf2 = match voice {
            Voice::Sf2 { sf_id, bank, preset, channel } => {
                let sf = self.soundfonts.get(sf_id).expect("soundfont id out of range");
                Some(
                    Sf2State::new(sf, self.sample_rate.round() as i32, self.out.len().max(1), channel, bank, preset)
                        .expect("valid soundfont synthesizer"),
                )
            }
            _ => None,
        };
        let recipe = match voice {
            Voice::Kick => Some(kick::strong_kick()),
            Voice::Fm4 => Some(fm4::fm4()),
            _ => None,
        };
        let patch = recipe
            .map(|(parts, output)| Patch::new(&parts, output, self.sample_rate).expect("valid built-in patch"));
        self.push_track(voice, gain, pan, n_events, sf2, patch)
    }

    pub fn add_patch_track(&mut self, parts: &[Part], output: usize, gain: f64, pan: f64, n_events: usize) -> Result<usize, PatchError> {
        let patch = Patch::new(parts, output, self.sample_rate)?;
        Ok(self.push_track(Voice::Patch, gain, pan, n_events, None, Some(patch)))
    }

    fn push_track(&mut self, voice: Voice, gain: f64, pan: f64, n_events: usize, sf2: Option<Sf2State>, patch: Option<Patch>) -> usize {
        let sampler = match voice {
            Voice::Sample { slices } => Some(Sampler::new(slices, self.sample_rate)),
            _ => None,
        };
        let player = patch.map(|patch| Player::new(patch, self.out.len()));
        self.tracks.push(Track {
            voice,
            gain,
            pan,
            events: vec![0.0; n_events * EVENT_STRIDE],
            moves: Vec::new(),
            prepared_moves: Moves::default(),
            eq: Vec::new(),
            prepared_eq: None,
            effects: Vec::new(),
            spans: Vec::with_capacity(n_events.div_ceil(GROUP_EVENTS)),
            sf2,
            player,
            sampler,
        });
        self.tracks.len() - 1
    }

    /// Runs a patch over everything the track added last plays, after its EQ and earlier effects.
    pub fn add_effect(&mut self, parts: &[Part], output: usize) -> Result<(), PatchError> {
        let patch = Patch::new(parts, output, self.sample_rate)?;
        let track = self.tracks.last_mut().ok_or(PatchError::MissingPart { part: 0 })?;
        track.effects.push(Effect::new(patch, self.out.len()));
        Ok(())
    }

    /// Fills out_l[0..frames), out_r[0..frames), and mono out[0..frames) with samples [block_start, block_start + frames).
    /// The first call prepares SF2 schedules, note groups and patch notes, and may allocate. Later calls never do.
    /// Hosts can run it early with zero frames.
    pub fn process(&mut self, block_start: usize, frames: usize) -> usize {
        let frames = frames.min(self.out.len());
        self.out[..frames].fill(0.0);
        self.out_l[..frames].fill(0.0);
        self.out_r[..frames].fill(0.0);
        let block_end = (block_start + frames).min(self.total);
        let sr = self.sample_rate;
        for tr in &mut self.tracks {
            let (pan_l, pan_r) = pan_gains(tr.gain, tr.pan);
            let alone = !tr.eq.is_empty() || !tr.effects.is_empty();
            if alone {
                if !tr.eq.is_empty() {
                    tr.prepared_eq.get_or_insert_with(|| Eq::new(&tr.eq, sr)).seek(block_start, frames);
                }
                for effect in &mut tr.effects {
                    effect.seek(block_start, frames);
                }
                for (mix, aside) in [&mut self.out, &mut self.out_l, &mut self.out_r].into_iter().zip(&mut self.aside) {
                    std::mem::swap(mix, aside);
                    mix[..frames].fill(0.0);
                }
            }
            // Center pan matches stereo unity (0.7071 * sqrt(2) = 1.0), so recordings keep their own balance and level.
            let norm = core::f32::consts::SQRT_2;
            if let Some(sampler) = tr.sampler.as_ref() {
                if tr.spans.is_empty() {
                    tr.prepared_moves = Moves::new(&tr.moves, tr.events.len() / EVENT_STRIDE, sr);
                    tr.spans.push(Span::of(&tr.events, 0));
                }
                let mut mix = Mix { left: &mut self.out_l, right: &mut self.out_r, gains: (pan_l * norm, pan_r * norm) };
                sampler.render(&tr.events, &mut tr.prepared_moves, (block_start, block_end), &mut self.volume, &mut self.pitch, &mut mix);
            }
            if let Some(sf2) = tr.sf2.as_mut() {
                sf2.ensure_schedule(&tr.events);
                let active_frames = block_end.saturating_sub(block_start).min(frames);
                if active_frames > 0 {
                    sf2.render_range(
                        block_start,
                        active_frames,
                        &mut self.out_l[..active_frames],
                        &mut self.out_r[..active_frames],
                        pan_l * norm,
                        pan_r * norm,
                    );
                }
            }
            if tr.sf2.is_some() || tr.sampler.is_some() {
                if alone {
                    for (side, wave) in [&mut self.out_l, &mut self.out_r].into_iter().enumerate() {
                        if let Some(eq) = tr.prepared_eq.as_mut() {
                            eq.run(side, &mut wave[..frames], sr);
                        }
                        for effect in &mut tr.effects {
                            effect.run(side, &mut wave[..frames]);
                        }
                    }
                    for (mix, aside) in [&mut self.out, &mut self.out_l, &mut self.out_r].into_iter().zip(&mut self.aside) {
                        std::mem::swap(mix, aside);
                        for (mix, own) in mix[..frames].iter_mut().zip(&aside[..frames]) {
                            *mix += own;
                        }
                    }
                }
                continue;
            }
            let tail = tr.player.as_ref().map_or(0, Player::tail);
            let groups = tr.events.chunks(GROUP_EVENTS * EVENT_STRIDE);
            if tr.spans.is_empty() {
                if let Some(player) = tr.player.as_mut() {
                    player.prepare(&tr.events);
                }
                tr.prepared_moves = Moves::new(&tr.moves, tr.events.len() / EVENT_STRIDE, sr);
                tr.spans.extend(groups.clone().map(|group| Span::of(group, tail)));
            }
            for (g, (group, span)) in groups.zip(&tr.spans).enumerate() {
                if !span.overlaps(block_start, block_end) {
                    continue;
                }
                for (n, e) in group.chunks_exact(EVENT_STRIDE).enumerate() {
                    let (start, end) = event_range(e);
                    if end <= start {
                        continue;
                    }
                    let (freq, vel, atk, rel) = (e[2], e[3], e[4], e[5]);
                    let len = end - start;
                    let from = block_start.saturating_sub(start);
                    let event = g * GROUP_EVENTS + n;
                    let moves = &mut tr.prepared_moves;
                    if let Some(player) = tr.player.as_mut() {
                        let ends = len + tail.min(player::limit(rel));
                        let to = ends.min(block_end.saturating_sub(start));
                        // A tail cut short fades out over its last 2 ms.
                        let fade = if player::limit(rel) < tail { rel.min(0.002 * sr) } else { 0.0 };
                        if from < to {
                            let wave = player.render(event, freq, len, from, to, moves);
                            let volume = &mut self.volume[..to - from];
                            let volume = moves.volume(event, from, volume).then_some(&*volume);
                            for (i, v) in wave.iter().enumerate() {
                                let left = (ends - from - i) as f64;
                                let mut s = self.gain * vel * v * if left < fade { left / fade } else { 1.0 };
                                if let Some(volume) = volume {
                                    s *= volume[i];
                                }
                                if s.is_finite() {
                                    let idx = start + from + i - block_start;
                                    self.out[idx] += (s * tr.gain) as f32;
                                    self.out_l[idx] += (s as f32) * pan_l;
                                    self.out_r[idx] += (s as f32) * pan_r;
                                }
                            }
                        }
                        continue;
                    }
                    let to = len.min(block_end.saturating_sub(start));
                    if from >= to {
                        continue;
                    }
                    let (volume, pitch) = (&mut self.volume[..to - from], &mut self.pitch[..to - from]);
                    let volume = moves.volume(event, from, volume).then_some(&*volume);
                    let pitch = moves.average_pitch(event, from, pitch).then_some(&*pitch);
                    for i in from..to {
                        let fi = i as f64;
                        let freq = pitch.map_or(freq, |pitch| freq * pitch[i - from]);
                        let a = if atk > 0.0 { fi / atk } else { 1.0 };
                        let r = if rel > 0.0 { (len - i) as f64 / rel } else { 1.0 };
                        let env = 1f64.min(a).min(r);
                        let mut s = self.gain * env * vel * tr.voice.sample(freq, fi, sr);
                        if let Some(volume) = volume {
                            s *= volume[i - from];
                        }
                        if s.is_finite() {
                            let idx = start + i - block_start;
                            let mono = (s * tr.gain) as f32;
                            self.out[idx] += mono;
                            self.out_l[idx] += (s as f32) * pan_l;
                            self.out_r[idx] += (s as f32) * pan_r;
                        }
                    }
                }
            }
            if alone {
                // Everything else is mono until panned, so one pass is enough.
                if let Some(eq) = tr.prepared_eq.as_mut() {
                    eq.run(0, &mut self.out[..frames], sr);
                }
                for effect in &mut tr.effects {
                    effect.run(0, &mut self.out[..frames]);
                }
                let (left, right) = pan_gains(1.0, tr.pan);
                for (mix, aside) in [&mut self.out, &mut self.out_l, &mut self.out_r].into_iter().zip(&mut self.aside) {
                    std::mem::swap(mix, aside);
                }
                for (i, own) in self.aside[0][..frames].iter().enumerate() {
                    self.out[i] += own;
                    self.out_l[i] += own * left;
                    self.out_r[i] += own * right;
                }
            }
        }
        // Add stereo tracks into mono `out` as 0.5*(L+R) while keeping analytic mono tracks bit-exact with TS when there are none.
        let has_stereo = self.tracks.iter().any(|t| t.sf2.is_some() || t.sampler.is_some());
        for i in 0..frames {
            if !self.out_l[i].is_finite() {
                self.out_l[i] = 0.0;
            }
            if !self.out_r[i].is_finite() {
                self.out_r[i] = 0.0;
            }
            if has_stereo {
                self.out[i] = 0.5 * (self.out_l[i] + self.out_r[i]);
            }
            if !self.out[i].is_finite() {
                self.out[i] = 0.0;
            }
        }
        frames
    }
}

// Plain C ABI for wasm32-unknown-unknown: no wasm-bindgen, loadable by any host and AudioWorklet.
static mut ENGINE: Option<Engine> = None;

#[allow(static_mut_refs)]
fn engine() -> &'static mut Engine {
    unsafe { ENGINE.as_mut().expect("gf_init first") }
}

#[no_mangle]
pub extern "C" fn gf_init(sample_rate: f64, max_block: u32, total: u32) {
    unsafe { ENGINE = Some(Engine::new(sample_rate, max_block as usize, total as usize)) }
}

/// Allocates a scratch buffer for uploading a SoundFont blob and returns its pointer.
#[no_mangle]
pub extern "C" fn gf_sf2_alloc(len: u32) -> *mut u8 {
    let e = engine();
    e.sf2_scratch.resize(len as usize, 0);
    e.sf2_scratch.as_mut_ptr()
}

/// Parses the SoundFont previously written into `gf_sf2_alloc`. Returns its id, or -1 on parse failure.
#[no_mangle]
pub extern "C" fn gf_sf2_commit() -> i32 {
    let e = engine();
    let bytes = std::mem::take(&mut e.sf2_scratch);
    match e.load_soundfont(&bytes) {
        Ok(id) => id as i32,
        Err(_) => -1,
    }
}

/// Ensures at least `len` f64 param slots are available and returns a pointer for the host to fill.
#[no_mangle]
pub extern "C" fn gf_params_ptr(len: u32) -> *mut f64 {
    let e = engine();
    if e.param_scratch.len() < len as usize {
        e.param_scratch.resize(len as usize, 0.0);
    }
    e.param_scratch.as_mut_ptr()
}

/// Adds a track using `n_params` values previously written into `gf_params_ptr`, plus mix gain and pan.
/// Returns a pointer to `n_events * EVENT_STRIDE` f64 slots for the host to fill, or null for a patch that cannot play.
#[no_mangle]
pub extern "C" fn gf_add_track_params(kind: u32, n_params: u32, gain: f64, pan: f64, n_events: u32) -> *mut f64 {
    let e = engine();
    let params = &e.param_scratch[..(n_params as usize).min(e.param_scratch.len())];
    let t = if kind == VOICE_PATCH {
        let patch = patch_data::read(params);
        match patch.and_then(|(parts, output)| e.add_patch_track(&parts, output, gain, pan, n_events as usize).ok()) {
            Some(t) => t,
            None => return std::ptr::null_mut(),
        }
    } else {
        e.add_track_with_mix(Voice::from_slice(kind, params), gain, pan, n_events as usize)
    };
    e.tracks[t].events.as_mut_ptr()
}

/// Makes room for `n_moves * MOVE_STRIDE` f64 slots on the track added last, for the host to fill.
/// Can move memory, so fill the track's events first.
#[no_mangle]
pub extern "C" fn gf_moves_ptr(n_moves: u32) -> *mut f64 {
    match engine().tracks.last_mut() {
        Some(track) => {
            track.moves.resize(n_moves as usize * MOVE_STRIDE, 0.0);
            track.moves.as_mut_ptr()
        }
        None => std::ptr::null_mut(),
    }
}

/// Makes room for `n_bands * BAND_STRIDE` f64 slots on the track added last, for the host to fill.
/// Can move memory, so fill the track's events first.
#[no_mangle]
pub extern "C" fn gf_eq_ptr(n_bands: u32) -> *mut f64 {
    match engine().tracks.last_mut() {
        Some(track) => {
            track.eq.resize(n_bands as usize * BAND_STRIDE, 0.0);
            track.eq.as_mut_ptr()
        }
        None => std::ptr::null_mut(),
    }
}

/// Adds an effect to the track added last, from a patch of `n_params` numbers written into `gf_params_ptr`.
/// Returns 1, or 0 for a patch that cannot play. Can move memory, so fill the track's events first.
#[no_mangle]
pub extern "C" fn gf_add_effect(n_params: u32) -> u32 {
    let e = engine();
    let patch = patch_data::read(&e.param_scratch[..(n_params as usize).min(e.param_scratch.len())]);
    patch.is_some_and(|(parts, output)| e.add_effect(&parts, output).is_ok()) as u32
}

/// Makes room for a stereo recording on the sample track added last: all left samples, then all right ones.
/// Can move memory, so fill the track's events first.
#[no_mangle]
pub extern "C" fn gf_sample_ptr(frames: u32) -> *mut f32 {
    match engine().tracks.last_mut().and_then(|track| track.sampler.as_mut()) {
        Some(sampler) => {
            sampler.data.resize(2 * frames as usize, 0.0);
            sampler.data.as_mut_ptr()
        }
        None => std::ptr::null_mut(),
    }
}

/// Legacy 3-param helper retained for compatibility.
#[no_mangle]
pub extern "C" fn gf_add_track(kind: u32, a: f64, b: f64, c: f64, n_events: u32) -> *mut f64 {
    let e = engine();
    let t = e.add_track(Voice::from_params(kind, a, b, c), n_events as usize);
    e.tracks[t].events.as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn gf_out_ptr() -> *const f32 {
    engine().out.as_ptr()
}

#[no_mangle]
pub extern "C" fn gf_out_l_ptr() -> *const f32 {
    engine().out_l.as_ptr()
}

#[no_mangle]
pub extern "C" fn gf_out_r_ptr() -> *const f32 {
    engine().out_r.as_ptr()
}

#[no_mangle]
pub extern "C" fn gf_process(block_start: u32, frames: u32) -> u32 {
    engine().process(block_start as usize, frames as usize) as u32
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    /// Build a minimal valid SF2 (v2.1) containing one looping 440 Hz sine sample mapped to preset 0 / bank 0.
    fn make_synthetic_sf2() -> Vec<u8> {
        fn chunk(id: &[u8; 4], payload: &[u8]) -> Vec<u8> {
            let mut out = Vec::with_capacity(8 + payload.len() + 1);
            out.extend_from_slice(id);
            out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            out.extend_from_slice(payload);
            if payload.len() % 2 == 1 {
                out.push(0);
            }
            out
        }
        fn list(kind: &[u8; 4], children: &[Vec<u8>]) -> Vec<u8> {
            let mut payload = Vec::new();
            payload.extend_from_slice(kind);
            for c in children {
                payload.extend_from_slice(c);
            }
            chunk(b"LIST", &payload)
        }
        fn pad_name(s: &str) -> [u8; 20] {
            let mut out = [0u8; 20];
            let bytes = s.as_bytes();
            let n = bytes.len().min(19);
            out[..n].copy_from_slice(&bytes[..n]);
            out
        }

        // 100-sample single cycle of 441 Hz at 44100 Hz (MIDI key 69 = A4 ~440 Hz), plus 46-sample trailing pad.
        let sr = 44100u32;
        let cycle = 100usize;
        let total = cycle + 46;
        let mut smpl = Vec::with_capacity(total * 2);
        for i in 0..total {
            let v = ((2.0 * PI * (i % cycle) as f64 / cycle as f64).sin() * 20000.0) as i16;
            smpl.extend_from_slice(&v.to_le_bytes());
        }

        // INFO list
        let mut ifil = Vec::new();
        ifil.extend_from_slice(&2u16.to_le_bytes());
        ifil.extend_from_slice(&1u16.to_le_bytes());
        let info = list(b"INFO", &[
            chunk(b"ifil", &ifil),
            chunk(b"isng", b"EMU8000\0"),
            chunk(b"INAM", b"GritforgeTest\0"),
        ]);

        // sdta list
        let sdta = list(b"sdta", &[chunk(b"smpl", &smpl)]);

        // pdta subchunks: phdr (38 bytes * 2), pbag (4 * 2), pmod (10 * 1), pgen (4 * 2),
        // inst (22 * 2), ibag (4 * 2), imod (10 * 1), igen (4 * 3), shdr (46 * 2).
        let mut phdr = Vec::new();
        // Preset 0
        phdr.extend_from_slice(&pad_name("TestSine"));
        phdr.extend_from_slice(&0u16.to_le_bytes()); // preset
        phdr.extend_from_slice(&0u16.to_le_bytes()); // bank
        phdr.extend_from_slice(&0u16.to_le_bytes()); // pbag idx
        phdr.extend_from_slice(&0u32.to_le_bytes()); // library
        phdr.extend_from_slice(&0u32.to_le_bytes()); // genre
        phdr.extend_from_slice(&0u32.to_le_bytes()); // morphology
        // EOP
        phdr.extend_from_slice(&pad_name("EOP"));
        phdr.extend_from_slice(&255u16.to_le_bytes());
        phdr.extend_from_slice(&255u16.to_le_bytes());
        phdr.extend_from_slice(&1u16.to_le_bytes());
        phdr.extend_from_slice(&0u32.to_le_bytes());
        phdr.extend_from_slice(&0u32.to_le_bytes());
        phdr.extend_from_slice(&0u32.to_le_bytes());

        let mut pbag = Vec::new();
        pbag.extend_from_slice(&0u16.to_le_bytes()); // gen idx 0
        pbag.extend_from_slice(&0u16.to_le_bytes()); // mod idx 0
        pbag.extend_from_slice(&1u16.to_le_bytes()); // terminal gen idx 1
        pbag.extend_from_slice(&0u16.to_le_bytes());

        let pmod = vec![0u8; 10];

        let mut pgen = Vec::new();
        pgen.extend_from_slice(&41u16.to_le_bytes()); // generator: instrument = 41
        pgen.extend_from_slice(&0u16.to_le_bytes());  // instrument 0
        pgen.extend_from_slice(&0u16.to_le_bytes());  // terminal
        pgen.extend_from_slice(&0u16.to_le_bytes());

        let mut inst = Vec::new();
        inst.extend_from_slice(&pad_name("SineInst"));
        inst.extend_from_slice(&0u16.to_le_bytes()); // ibag idx 0
        inst.extend_from_slice(&pad_name("EOI"));
        inst.extend_from_slice(&1u16.to_le_bytes()); // terminal ibag idx 1

        let mut ibag = Vec::new();
        ibag.extend_from_slice(&0u16.to_le_bytes()); // igen idx 0
        ibag.extend_from_slice(&0u16.to_le_bytes());
        ibag.extend_from_slice(&2u16.to_le_bytes()); // terminal igen idx 2
        ibag.extend_from_slice(&0u16.to_le_bytes());

        let imod = vec![0u8; 10];

        let mut igen = Vec::new();
        igen.extend_from_slice(&54u16.to_le_bytes()); // sampleModes = 54 (1 = loop continuously)
        igen.extend_from_slice(&1u16.to_le_bytes());
        igen.extend_from_slice(&53u16.to_le_bytes()); // sampleID = 53
        igen.extend_from_slice(&0u16.to_le_bytes());
        igen.extend_from_slice(&0u16.to_le_bytes());  // terminal
        igen.extend_from_slice(&0u16.to_le_bytes());

        let mut shdr = Vec::new();
        shdr.extend_from_slice(&pad_name("Sine441"));
        shdr.extend_from_slice(&0u32.to_le_bytes());            // start
        shdr.extend_from_slice(&(cycle as u32).to_le_bytes());  // end
        shdr.extend_from_slice(&0u32.to_le_bytes());            // startLoop
        shdr.extend_from_slice(&(cycle as u32).to_le_bytes());  // endLoop
        shdr.extend_from_slice(&sr.to_le_bytes());              // sampleRate
        shdr.push(69);                                          // originalPitch (A4)
        shdr.push(0);                                           // pitchCorrection
        shdr.extend_from_slice(&0u16.to_le_bytes());            // sampleLink
        shdr.extend_from_slice(&1u16.to_le_bytes());            // monoSample = 1
        // EOS
        shdr.extend_from_slice(&pad_name("EOS"));
        shdr.extend_from_slice(&[0u8; 26]);

        let pdta = list(b"pdta", &[
            chunk(b"phdr", &phdr),
            chunk(b"pbag", &pbag),
            chunk(b"pmod", &pmod),
            chunk(b"pgen", &pgen),
            chunk(b"inst", &inst),
            chunk(b"ibag", &ibag),
            chunk(b"imod", &imod),
            chunk(b"igen", &igen),
            chunk(b"shdr", &shdr),
        ]);

        let mut body = Vec::new();
        body.extend_from_slice(b"sfbk");
        body.extend_from_slice(&info);
        body.extend_from_slice(&sdta);
        body.extend_from_slice(&pdta);
        chunk(b"RIFF", &body)
    }

    fn voice_strategy() -> impl Strategy<Value = Voice> {
        prop_oneof![
            Just(Voice::Sine),
            Just(Voice::Kick),
            Just(Voice::Fm4),
            (0u32..=2, 0.125f64..=0.5).prop_map(|(wave, width)| Voice::from_slice(VOICE_CHIP, &[wave as f64, width])),
            (1u32..=8, 0.0f64..40.0, 0.25f64..12.0)
                .prop_map(|(layers, spread, drive)| Voice::from_params(VOICE_SAW_LEAD, layers as f64, spread, drive)),
            (0.25f64..8.0, 0.0f64..16.0, 0.0f64..12.0)
                .prop_map(|(c, m, idx)| Voice::from_params(VOICE_FM, c, m, idx)),
            (0.25f64..16.0, 0.25f64..16.0, 0.0f64..20.0, 1.0f64..500.0, 0.0f64..=1.0)
                .prop_map(|(c, m, idx, decay, sus)| Voice::from_slice(VOICE_FM_RATIO, &[c, m, idx, decay, sus])),
        ]
    }

    #[test]
    fn non_finite_event_fields_never_produce_nan_or_inf() {
        let mut engine = Engine::new(48_000.0, 64, 128);
        let t = engine.add_track(Voice::from_params(VOICE_SAW_LEAD, 2.0, 10.0, 0.0), 2);
        engine.tracks[t].events.copy_from_slice(&[
            0.0, 64.0, 440.0, 1.0, 0.0, 0.0,
            0.0, 64.0, f64::NAN, f64::INFINITY, 0.0, 0.0,
        ]);
        let n = engine.process(0, 64);
        assert_eq!(n, 64);
        assert!(engine.out[..n].iter().all(|s| s.is_finite()));
        assert!(engine.out_l[..n].iter().all(|s| s.is_finite()));
        assert!(engine.out_r[..n].iter().all(|s| s.is_finite()));
    }

    #[test]
    fn span_ignores_empty_events_and_excludes_touching_blocks() {
        let span = Span::of(&[
            100.0, 200.0, 440.0, 1.0, 0.0, 0.0,
            900.0, 900.0, 440.0, 1.0, 0.0, 0.0,
            50.0, 120.0, 440.0, 1.0, 0.0, 0.0,
        ], 0);
        assert_eq!(span, Span { start: 50, end: 200 });
        assert!(!span.overlaps(0, 50));
        assert!(span.overlaps(0, 51));
        assert!(span.overlaps(199, 300));
        assert!(!span.overlaps(200, 300));
        assert!(!Span::of(&[], 10).overlaps(0, usize::MAX));
    }

    #[test]
    fn kick_note_fades_after_its_end_and_stops() {
        let mut engine = Engine::new(48_000.0, 128, 9600);
        let t = engine.add_track(Voice::Kick, 1);
        engine.tracks[t].events.copy_from_slice(&[100.0, 2500.0, 60.0, 1.0, 240.0, 240.0]);
        let mut out = Vec::new();
        for start in (0..9600).step_by(128) {
            let n = engine.process(start, 128);
            out.extend_from_slice(&engine.out[..n]);
        }
        let peak = |range: std::ops::Range<usize>| out[range].iter().fold(0f32, |p, v| p.max(v.abs()));
        assert_eq!(peak(0..100), 0.0);
        assert!(peak(100..200) > 0.05, "the note's own 5 ms fades must not soften the hit");
        assert!(peak(2500..3000) > 0.01);
        assert_eq!(peak(3700..9600), 0.0);
    }

    #[test]
    fn stereo_pan_routes_hard_left_and_hard_right() {
        let mut engine = Engine::new(48_000.0, 256, 256);
        let t_left = engine.add_track_with_mix(Voice::Sine, 1.0, -1.0, 1);
        engine.tracks[t_left].events.copy_from_slice(&[0.0, 256.0, 440.0, 1.0, 0.0, 0.0]);
        let n = engine.process(0, 256);
        let energy_l: f32 = engine.out_l[..n].iter().map(|v| v * v).sum();
        let energy_r: f32 = engine.out_r[..n].iter().map(|v| v * v).sum();
        assert!(energy_l > 0.1, "expected signal on left channel");
        assert!(energy_r < 1e-10, "expected silence on right channel, got {energy_r}");

        let mut engine_r = Engine::new(48_000.0, 256, 256);
        let t_right = engine_r.add_track_with_mix(Voice::Sine, 1.0, 1.0, 1);
        engine_r.tracks[t_right].events.copy_from_slice(&[0.0, 256.0, 440.0, 1.0, 0.0, 0.0]);
        let nr = engine_r.process(0, 256);
        let el: f32 = engine_r.out_l[..nr].iter().map(|v| v * v).sum();
        let er: f32 = engine_r.out_r[..nr].iter().map(|v| v * v).sum();
        assert!(er > 0.1, "expected signal on right channel");
        assert!(el < 1e-10, "expected silence on left channel, got {el}");
    }

    #[test]
    fn rustysynth_sf2_voice_renders_finite_stereo_audio_and_honors_pan() {
        let sf2_bytes = make_synthetic_sf2();
        let mut engine = Engine::new(44_100.0, 128, 2048);
        let sf_id = engine.load_soundfont(&sf2_bytes).expect("synthetic sf2 loads");
        let voice = Voice::from_slice(VOICE_SF2, &[sf_id as f64, 0.0, 0.0, 0.0]);
        let t = engine.add_track_with_mix(voice, 1.0, 1.0, 1);
        engine.tracks[t].events.copy_from_slice(&[0.0, 1024.0, 69.0, 0.9, 0.0, 0.0]);

        let mut peak_l = 0f32;
        let mut peak_r = 0f32;
        for pos in (0..2048).step_by(128) {
            let n = engine.process(pos, 128);
            for i in 0..n {
                assert!(engine.out_l[i].is_finite() && engine.out_r[i].is_finite());
                peak_l = peak_l.max(engine.out_l[i].abs());
                peak_r = peak_r.max(engine.out_r[i].abs());
            }
        }
        assert!(peak_r > 0.05, "expected audible SF2 signal on right channel, got {peak_r}");
        assert!(peak_l < 1e-6, "expected hard-right pan to mute left channel, got {peak_l}");
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(64))]

        #[test]
        fn skipped_groups_never_change_output_in_any_block_order(
            voice in voice_strategy(),
            events in prop::collection::vec(
                (0usize..8192, prop_oneof![9 => 0usize..300, 1 => 300usize..8192], 55.0f64..4000.0, 0.0f64..1.0),
                65..300
            )
        ) {
            const TOTAL: usize = 8192;
            const BLOCK: usize = 512;
            // One block spanning the song overlaps every non-empty group, so it is the unskipped reference.
            let mut whole = Engine::new(48_000.0, TOTAL, TOTAL);
            let mut blocks = Engine::new(48_000.0, BLOCK, TOTAL);
            for engine in [&mut whole, &mut blocks] {
                let t = engine.add_track_with_mix(voice, 0.8, 0.3, events.len());
                for (slot, &(start, len, freq, vel)) in engine.tracks[t].events.chunks_exact_mut(EVENT_STRIDE).zip(&events) {
                    slot.copy_from_slice(&[start as f64, (start + len) as f64, freq, vel, 20.0, 20.0]);
                }
            }
            whole.process(0, TOTAL);
            for start in (0..TOTAL).step_by(BLOCK).rev() {
                blocks.process(start, BLOCK);
                for i in 0..BLOCK {
                    prop_assert_eq!(whole.out[start + i].to_bits(), blocks.out[i].to_bits());
                    prop_assert_eq!(whole.out_l[start + i].to_bits(), blocks.out_l[i].to_bits());
                    prop_assert_eq!(whole.out_r[start + i].to_bits(), blocks.out_r[i].to_bits());
                }
            }
        }

        #[test]
        fn chunked_render_matches_single_shot_and_stays_finite(
            sr in prop::sample::select(vec![22_050.0, 44_100.0, 48_000.0]),
            total in 64usize..=1024,
            block in prop::sample::select(vec![16usize, 32, 64, 128]),
            voice in voice_strategy(),
            events in prop::collection::vec(
                (0usize..512, 1usize..512, 55.0f64..4000.0, 0.0f64..1.5, 0.0f64..200.0, 0.0f64..200.0),
                0..8
            )
        ) {
            let mut single = Engine::new(sr, total, total);
            let mut chunked = Engine::new(sr, block, total);
            let t0 = single.add_track(voice, events.len());
            let t1 = chunked.add_track(voice, events.len());
            for (idx, &(start, len, freq, vel, atk, rel)) in events.iter().enumerate() {
                let slot = [start as f64, (start + len) as f64, freq, vel, atk, rel];
                single.tracks[t0].events[idx * EVENT_STRIDE..(idx + 1) * EVENT_STRIDE].copy_from_slice(&slot);
                chunked.tracks[t1].events[idx * EVENT_STRIDE..(idx + 1) * EVENT_STRIDE].copy_from_slice(&slot);
            }
            let n_all = single.process(0, total);
            prop_assert_eq!(n_all, total);
            let mut joined = Vec::with_capacity(total);
            let mut pos = 0;
            while pos < total {
                let want = block.min(total - pos);
                let got = chunked.process(pos, want);
                prop_assert_eq!(got, want);
                joined.extend_from_slice(&chunked.out[..got]);
                pos += got;
            }
            prop_assert_eq!(joined.len(), total);
            for (a, b) in single.out[..total].iter().zip(joined.iter()) {
                prop_assert!(a.is_finite());
                prop_assert!(b.is_finite());
                prop_assert_eq!(a.to_bits(), b.to_bits());
            }
        }
    }

    fn moving_note(voice: Option<Voice>, block: usize, moves: &[[f64; MOVE_STRIDE]]) -> Vec<f32> {
        let total = 9_600;
        let mut engine = Engine::new(48_000.0, block, total);
        let t = match voice {
            Some(voice) => engine.add_track(voice, 1),
            None => engine.add_patch_track(&[Part::Osc(patch::Osc::default())], 0, 1.0, 0.0, 1).unwrap(),
        };
        engine.tracks[t].events.copy_from_slice(&[0.0, total as f64, 440.0, 1.0, 0.0, 0.0]);
        engine.tracks[t].moves = moves.concat();
        let mut out = Vec::new();
        for start in (0..total).step_by(block) {
            let n = engine.process(start, block.min(total - start));
            out.extend_from_slice(&engine.out[..n]);
        }
        out
    }

    #[test]
    fn a_bent_note_turns_at_the_bent_speed_in_every_kind_of_voice_and_block_size() {
        // An octave up over the first half, then down to a tenth of the volume.
        let moves = [[0.0, 0.0, 4_800.0, 12.0, 0.0], [0.0, 1.0, 4_800.0, 1.0, 0.0], [0.0, 1.0, 9_600.0, 0.1, 0.0]];
        let mut cycles = 0.0;
        let expected: Vec<f64> = (0..9_600)
            .map(|i| {
                let half = (i as f64 / 4_800.0).min(1.0);
                let volume = 1.0 - 0.9 * ((i as f64 - 4_800.0) / 4_800.0).max(0.0);
                let v = 0.2 * volume * (2.0 * PI * cycles).sin();
                cycles += 440.0 / 48_000.0 * half.exp2();
                v
            })
            .collect();
        for voice in [Some(Voice::Sine), None] {
            for block in [100, 256, 9_600] {
                let out = moving_note(voice, block, &moves);
                let worst = out.iter().zip(&expected).map(|(a, b)| (*a as f64 - b).abs()).fold(0.0, f64::max);
                assert!(worst < 1e-6, "largest difference {worst:e}");
            }
        }
    }
}
