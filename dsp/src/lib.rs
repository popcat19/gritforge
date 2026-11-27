//! Purpose: block DSP engine mirroring src/render.ts and src/voice.ts. Allocates at setup only.
//! Host prepares events (ticks to samples, envelope ramps). The engine never allocates in `process`.

use std::f64::consts::PI;

pub const VOICE_SINE: u32 = 0;
pub const VOICE_SAW_LEAD: u32 = 1;
pub const VOICE_FM: u32 = 2;

pub const EVENT_STRIDE: usize = 6; // start, end, freq, vel, atk, rel
const MAX_LAYERS: usize = 8;

#[derive(Clone, Copy)]
pub enum Voice {
    Sine,
    SawLead { ratios: [f64; MAX_LAYERS], layers: usize, drive: f64, norm: f64 },
    Fm { carrier: f64, modr: f64, index: f64 },
}

impl Voice {
    pub fn from_params(kind: u32, a: f64, b: f64, c: f64) -> Voice {
        match kind {
            VOICE_SAW_LEAD => {
                let layers = (a as usize).clamp(1, MAX_LAYERS);
                let mut ratios = [1.0; MAX_LAYERS];
                for (k, r) in ratios.iter_mut().enumerate().take(layers) {
                    let cents = if layers == 1 { 0.0 } else { b * ((2 * k) as f64 / (layers - 1) as f64 - 1.0) };
                    *r = 2f64.powf(cents / 1200.0);
                }
                Voice::SawLead { ratios, layers, drive: c, norm: c.tanh() }
            }
            VOICE_FM => Voice::Fm { carrier: a, modr: b, index: c },
            _ => Voice::Sine,
        }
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

pub struct Track {
    pub voice: Voice,
    pub events: Vec<f64>,
}

pub struct Engine {
    pub sample_rate: f64,
    pub total: usize,
    pub gain: f64,
    pub tracks: Vec<Track>,
    pub out: Vec<f32>,
}

impl Engine {
    pub fn new(sample_rate: f64, max_block: usize, total: usize) -> Engine {
        Engine { sample_rate, total, gain: 0.2, tracks: Vec::new(), out: vec![0.0; max_block] }
    }

    pub fn add_track(&mut self, voice: Voice, n_events: usize) -> usize {
        self.tracks.push(Track { voice, events: vec![0.0; n_events * EVENT_STRIDE] });
        self.tracks.len() - 1
    }

    /// Fills out[0..frames) with samples [block_start, block_start + frames). No allocation.
    pub fn process(&mut self, block_start: usize, frames: usize) -> usize {
        let frames = frames.min(self.out.len());
        let out = &mut self.out[..frames];
        out.fill(0.0);
        let block_end = (block_start + frames).min(self.total);
        let sr = self.sample_rate;
        for tr in &self.tracks {
            for e in tr.events.chunks_exact(EVENT_STRIDE) {
                let (start, end) = (e[0] as usize, e[1] as usize);
                let (freq, vel, atk, rel) = (e[2], e[3], e[4], e[5]);
                let len = end - start;
                let from = block_start.saturating_sub(start);
                let to = len.min(block_end.saturating_sub(start));
                for i in from..to {
                    let fi = i as f64;
                    let a = if atk > 0.0 { fi / atk } else { 1.0 };
                    let r = if rel > 0.0 { (len - i) as f64 / rel } else { 1.0 };
                    let env = 1f64.min(a).min(r);
                    let s = self.gain * env * vel * tr.voice.sample(freq, fi, sr);
                    out[start + i - block_start] += s as f32;
                }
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

/// Returns a pointer to n_events * EVENT_STRIDE f64 slots for the host to fill.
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
pub extern "C" fn gf_process(block_start: u32, frames: u32) -> u32 {
    engine().process(block_start as usize, frames as usize) as u32
}
