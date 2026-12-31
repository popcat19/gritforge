//! Purpose: play one sound described as a flat list of wired parts, sorted once at load.

use crate::filter::{settle, Filter, Pass};
use crate::noise::Random;
use crate::pitch::PitchCurve;
use crate::wave::{finite, oscillate, pulse, saw, smooth_table, table, Feedback, Knobs};
use std::f64::consts::TAU;
use std::sync::Arc;

const CHUNK: usize = 64;
const JUMP_MS: f64 = 1.0;
const LONGEST_DELAY_MS: f64 = 60_000.0;

/// What sets a knob: a fixed value, another part, or another part one sample ago.
/// A loop needs `Previous` on one of its wires.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Input {
    Fixed(f64),
    From(usize),
    Previous(usize),
}

#[derive(Clone, Debug, PartialEq)]
pub enum Shape {
    Sine,
    Saw,
    /// High for `width` of each cycle, then low. The average stays at zero and the peak at one.
    Pulse { width: Input },
    /// One cycle reads every value once, with no smoothing between them.
    Table(Arc<[f64]>),
    /// Same, but each sample is the average of what it passes over, which removes most aliasing. Make it with `Shape::smooth`.
    Smooth(Arc<[f64]>),
}

impl Shape {
    pub fn smooth(values: &[f64]) -> Shape {
        let mut sum = 0.0;
        let sums = values.iter().map(|v| {
            sum += v;
            sum
        });
        Shape::Smooth(std::iter::once(0.0).chain(sums).collect())
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Pitch {
    /// Multiplies the note frequency.
    Ratio(Input),
    /// Ignores the note. Wire a `Part::Curve` here for a pitch sweep.
    Hz(Input),
}

/// Saw and pulse edges are smoothed for the set pitch. Strong phase input can still alias.
#[derive(Clone, Debug, PartialEq)]
pub struct Osc {
    pub shape: Shape,
    pub pitch: Pitch,
    /// Radians added to the phase.
    pub phase: Input,
    /// Radians of phase per unit of this oscillator's own last output, after `level`.
    pub feedback: Input,
    /// Feeds back the average of the last two outputs, as FM chips do. Strong feedback then turns to noise later.
    pub feedback_average: bool,
    pub level: Input,
}

impl Default for Osc {
    fn default() -> Osc {
        Osc {
            shape: Shape::Sine,
            pitch: Pitch::Ratio(Input::Fixed(1.0)),
            phase: Input::Fixed(0.0),
            feedback: Input::Fixed(0.0),
            feedback_average: false,
            level: Input::Fixed(1.0),
        }
    }
}

/// One move of an envelope, from wherever it is now to `to`.
/// A stage of 0 ms jumps at the start of a fresh note. Anywhere else it takes 1 ms, to avoid a click.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stage {
    pub ms: f64,
    pub to: f64,
    /// 0 is a straight line. Negative moves fast first, positive moves fast last. Limit 50 either way.
    pub bend: f64,
}

/// Runs every stage of an envelope `(note / hz) ^ power` times faster, and never slower than written.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct KeySpeed {
    pub hz: f64,
    pub power: f64,
}

impl KeySpeed {
    pub const NONE: KeySpeed = KeySpeed { hz: 1.0, power: 0.0 };

    fn at(self, freq: f64) -> f64 {
        let speed = if self.power == 0.0 { 1.0 } else { (freq / self.hz).powf(self.power) };
        if speed.is_finite() { speed.max(1.0) } else { 1.0 }
    }
}

#[derive(Clone)]
pub enum Part {
    Osc(Osc),
    /// Moves from `start` to `end` with time constant `ms`.
    Fade { start: Input, end: Input, ms: Input },
    /// Starts at zero, plays `stages`, holds the last value, then plays `release` when the note ends.
    /// `level` scales the output.
    Envelope { stages: Vec<Stage>, release: Stage, level: Input, key_speed: KeySpeed },
    /// `level * tanh(drive * input)`. Adds harmonics with no oversampling, so high notes can alias.
    Drive { input: Input, drive: Input, level: Input },
    /// Sum of every (input, level) pair. One pair acts as a volume knob.
    Mix(Vec<(Input, Input)>),
    /// Outputs Hz, following the curve from the start of the note.
    Curve(Arc<PitchCurve>),
    /// `level / (1 + speed * seconds)`. Drops fast, then lingers. Keeps falling after `release`.
    Twang { speed: Input, level: Input },
    /// `(note / hz) ^ power`, constant for the note. A negative power makes higher notes quieter.
    KeyLevel { hz: f64, power: f64 },
    /// Random values from -1 to 1. Every note differs, and every play of the song is the same.
    Noise { seed: u32 },
    /// One random value from 0 to 1, constant for the note.
    Random { seed: u32 },
    Filter { pass: Pass, input: Input, hz: Input, resonance: Input },
    /// Holds each value for `ms`, then returns to value `repeat`, or holds the last one without it.
    Steps { values: Arc<[f64]>, ms: f64, repeat: Option<usize> },
    /// What comes into an effect. Silent in a sound.
    Sound,
    /// Its input from `ms` ago, at least one sample. It can be part of a loop without `Previous`.
    Delay { input: Input, ms: f64 },
}

impl Part {
    /// Read only after every part has played, so it does not decide the play order.
    fn kept(&self) -> Option<Input> {
        if let Part::Delay { input, .. } = self { Some(*input) } else { None }
    }

    /// In the order `Patch::render` reads them.
    fn inputs(&self) -> Vec<Input> {
        match self {
            Part::Osc(Osc { shape, pitch, phase, feedback, level, .. }) => {
                let (Pitch::Ratio(pitch) | Pitch::Hz(pitch)) = pitch;
                let mut inputs = vec![*pitch, *phase, *level, *feedback];
                if let Shape::Pulse { width } = shape {
                    inputs.push(*width);
                }
                inputs
            }
            Part::Fade { start, end, ms } => vec![*start, *end, *ms],
            Part::Envelope { level, .. } => vec![*level],
            Part::Drive { input, drive, level } => vec![*input, *drive, *level],
            Part::Mix(pairs) => pairs.iter().flat_map(|&(input, level)| [input, level]).collect(),
            Part::Twang { speed, level } => vec![*speed, *level],
            Part::Filter { input, hz, resonance, .. } => vec![*input, *hz, *resonance],
            Part::Curve(_) | Part::KeyLevel { .. } | Part::Noise { .. } | Part::Random { .. } | Part::Steps { .. } | Part::Sound | Part::Delay { .. } => Vec::new(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PatchError {
    MissingPart { part: usize },
    NonFinite { part: usize },
    FadeTime { part: usize },
    BadStage { part: usize },
    BadTable { part: usize },
    BadSteps { part: usize },
    BadDelay { part: usize },
    Loop,
}

/// A stage prepared at load. Each sample does `sum = sum * factor + 1`, which draws
/// the exponential curve without `exp`, or a straight line when `factor` is 1.
#[derive(Clone, Copy, Default)]
struct Ramp {
    frames: u32,
    to: f64,
    factor: f64,
    per_sum: f64,
}

impl Ramp {
    fn new(stage: Stage, sample_rate: f64) -> Ramp {
        let ms = if stage.ms > 0.0 { stage.ms } else { JUMP_MS };
        let frames = ((ms * sample_rate / 1000.0).round() as u32).max(1);
        let bend = stage.bend / frames as f64;
        let straight = stage.bend.abs() < 1e-9;
        Ramp {
            frames,
            to: stage.to,
            factor: if straight { 1.0 } else { bend.exp() },
            per_sum: if straight { 1.0 / frames as f64 } else { bend.exp_m1() / stage.bend.exp_m1() },
        }
    }
}

#[derive(Clone, Copy)]
struct Level {
    value: f64,
    from: f64,
    scale: f64,
    sum: f64,
    left: u32,
    ramp: usize,
    now: Ramp,
    speed: f64,
}

impl Level {
    /// `plan` ends with the release. Holds when `ramp` is out of range.
    fn begin(&mut self, plan: &Plan, ramp: usize) {
        self.ramp = ramp;
        self.left = 0;
        if let Some(&(stage, ready)) = plan.ramps.get(ramp) {
            self.now = if self.speed == 1.0 {
                ready
            } else {
                Ramp::new(Stage { ms: stage.ms / self.speed, ..stage }, plan.sample_rate)
            };
            self.from = self.value;
            self.scale = (self.now.to - self.value) * self.now.per_sum;
            self.sum = 0.0;
            self.left = self.now.frames;
        }
    }

    fn play_from(&mut self, plan: &Plan, ramp: usize) {
        self.begin(plan, if ramp + 1 < plan.ramps.len() { ramp } else { plan.ramps.len() });
    }

    #[inline(always)]
    fn advance(&mut self, plan: &Plan) {
        if self.left == 0 {
            return;
        }
        self.left -= 1;
        if self.left == 0 {
            self.value = self.now.to;
            self.play_from(plan, self.ramp + 1);
        } else {
            self.sum = self.sum * self.now.factor + 1.0;
            self.value = self.from + self.scale * self.sum;
        }
    }
}

/// An envelope prepared at load: every stage, then the release.
struct Plan {
    ramps: Box<[(Stage, Ramp)]>,
    jumps: usize,
    key_speed: KeySpeed,
    sample_rate: f64,
}

impl Plan {
    fn new(stages: &[Stage], release: Stage, key_speed: KeySpeed, sample_rate: f64) -> Plan {
        Plan {
            ramps: stages.iter().chain([&release]).map(|&s| (s, Ramp::new(s, sample_rate))).collect(),
            jumps: stages.iter().take_while(|s| s.ms == 0.0).count(),
            key_speed,
            sample_rate,
        }
    }

    fn first(&self, freq: f64) -> Level {
        let value = if self.jumps > 0 { self.ramps[self.jumps - 1].0.to } else { 0.0 };
        let speed = self.key_speed.at(freq);
        let mut level = Level { value, from: value, scale: 0.0, sum: 0.0, left: 0, ramp: 0, now: Ramp::default(), speed };
        level.play_from(self, self.jumps);
        level
    }

    fn release(&self) -> (Stage, Ramp) {
        self.ramps[self.ramps.len() - 1]
    }
}

enum Kind {
    Osc { shape: Shape, follows_note: bool, feedback: Feedback },
    Fade,
    Envelope(Plan),
    Drive,
    Mix,
    Curve(Arc<PitchCurve>),
    Twang,
    KeyLevel { hz: f64, power: f64 },
    Noise { seed: u32 },
    Random { seed: u32 },
    Filter(Pass),
    Steps { values: Arc<[f64]>, frames: f64, repeat: Option<usize> },
    Sound,
    Delay { line: usize },
}

struct Step {
    kind: Kind,
    inputs: Box<[usize]>,
}

#[derive(Clone, Copy)]
enum State {
    Osc { cycles: f64, last: [f64; 2] },
    Fade { remaining: f64, ms: f64, factor: f64 },
    Envelope(Level),
    Curve { frame: u64 },
    Steps { frame: u64 },
    Twang { frame: u64 },
    Noise(Random),
    Random(f64),
    Filter(Filter),
    Delay { at: usize },
    None,
}

/// One playing note. Create it at setup, then `start` it as often as needed.
pub struct Note {
    states: Vec<State>,
    previous: Vec<f64>,
    /// What each delay still has to play.
    lines: Vec<Vec<f64>>,
    freq: f64,
    released: bool,
}

pub struct Patch {
    steps: Vec<Step>,
    first_states: Vec<State>,
    /// Buffers for distinct fixed values, then previous samples, then steps in play order.
    /// Every step therefore reads only from buffers before its own.
    buffers: Vec<[f64; CHUNK]>,
    /// Pairs of (buffer to fill, step whose last sample fills it).
    delayed: Vec<(usize, usize)>,
    /// For each delay its length, its step and the buffer it keeps.
    delays: Vec<(usize, usize, usize)>,
    /// Short delays need shorter chunks.
    chunk: usize,
    first_step: usize,
    output: usize,
    sample_rate: f64,
}

fn fade_factor(ms: f64, sample_rate: f64) -> f64 {
    (-1000.0 / (ms.max(0.001) * sample_rate)).exp()
}

fn play_order(parts: &[Part]) -> Result<Vec<usize>, PatchError> {
    let mut order = Vec::with_capacity(parts.len());
    let mut placed = vec![false; parts.len()];
    while order.len() < parts.len() {
        let ready = (0..parts.len()).find(|&i| {
            !placed[i] && parts[i].inputs().iter().all(|input| !matches!(*input, Input::From(p) if !placed[p]))
        });
        let part = ready.ok_or(PatchError::Loop)?;
        placed[part] = true;
        order.push(part);
    }
    Ok(order)
}

impl Patch {
    pub fn new(parts: &[Part], output: usize, sample_rate: f64) -> Result<Patch, PatchError> {
        if output >= parts.len() {
            return Err(PatchError::MissingPart { part: output });
        }
        for (part, p) in parts.iter().enumerate() {
            for input in p.inputs().into_iter().chain(p.kept()) {
                match input {
                    Input::Fixed(v) if !v.is_finite() => return Err(PatchError::NonFinite { part }),
                    Input::From(p) | Input::Previous(p) if p >= parts.len() => {
                        return Err(PatchError::MissingPart { part: p });
                    }
                    _ => {}
                }
            }
            if matches!(p, Part::Fade { ms: Input::Fixed(ms), .. } if *ms <= 0.0) {
                return Err(PatchError::FadeTime { part });
            }
            if matches!(p, Part::KeyLevel { hz, power } if !(*hz > 0.0 && hz.is_finite() && power.is_finite())) {
                return Err(PatchError::NonFinite { part });
            }
            if matches!(p, Part::Osc(Osc { shape: Shape::Table(values), .. }) if values.is_empty() || !values.iter().all(|v| v.is_finite())) {
                return Err(PatchError::BadTable { part });
            }
            if matches!(p, Part::Osc(Osc { shape: Shape::Smooth(sums), .. }) if sums.len() < 2 || !sums.iter().all(|v| v.is_finite())) {
                return Err(PatchError::BadTable { part });
            }
            if matches!(p, Part::Delay { ms, .. } if !(*ms > 0.0 && *ms <= LONGEST_DELAY_MS)) {
                return Err(PatchError::BadDelay { part });
            }
            if let Part::Steps { values, ms, repeat } = p {
                let good = ms.is_finite() && *ms > 0.0 && !values.is_empty() && values.iter().all(|v| v.is_finite());
                if !good || repeat.is_some_and(|r| r >= values.len()) {
                    return Err(PatchError::BadSteps { part });
                }
            }
            if let Part::Envelope { stages, release, key_speed, .. } = p {
                if !(key_speed.hz > 0.0 && key_speed.hz.is_finite() && key_speed.power.is_finite()) {
                    return Err(PatchError::NonFinite { part });
                }
                let good = |s: &Stage| s.ms.is_finite() && s.ms >= 0.0 && s.to.is_finite() && s.bend.abs() <= 50.0;
                if !stages.iter().chain([release]).all(good) {
                    return Err(PatchError::BadStage { part });
                }
            }
        }

        let order = play_order(parts)?;
        let mut step_of = vec![0; parts.len()];
        for (step, &part) in order.iter().enumerate() {
            step_of[part] = step;
        }

        let mut fixed: Vec<f64> = Vec::new();
        let mut late: Vec<usize> = Vec::new();
        for input in parts.iter().flat_map(|p| p.inputs().into_iter().chain(p.kept())) {
            match input {
                Input::Fixed(v) if !fixed.contains(&v) => fixed.push(v),
                Input::Previous(p) if !late.contains(&p) => late.push(p),
                _ => {}
            }
        }
        let first_step = fixed.len() + late.len();
        let mut buffers: Vec<[f64; CHUNK]> = fixed.iter().map(|&v| [v; CHUNK]).collect();
        buffers.resize(first_step + parts.len(), [0.0; CHUNK]);
        let delayed = late.iter().enumerate().map(|(i, &p)| (fixed.len() + i, step_of[p])).collect();

        let mut delays = Vec::new();
        let position = |found: Option<usize>| found.expect("every input has a buffer");
        let buffer_of = |input: Input| match input {
            Input::Fixed(v) => position(fixed.iter().position(|&f| f == v)),
            Input::Previous(p) => fixed.len() + position(late.iter().position(|&l| l == p)),
            Input::From(p) => first_step + step_of[p],
        };
        let mut steps = Vec::with_capacity(parts.len());
        let mut first_states = Vec::with_capacity(parts.len());
        for &part in &order {
            let (kind, state) = match &parts[part] {
                Part::Osc(osc) => (
                    Kind::Osc {
                        shape: osc.shape.clone(),
                        follows_note: matches!(osc.pitch, Pitch::Ratio(_)),
                        feedback: match (osc.feedback, osc.feedback_average) {
                            (Input::Fixed(0.0), _) => Feedback::Off,
                            (_, false) => Feedback::Last,
                            (_, true) => Feedback::Average,
                        },
                    },
                    State::Osc { cycles: 0.0, last: [0.0; 2] },
                ),
                Part::Fade { ms, .. } => {
                    let ms = if let Input::Fixed(ms) = *ms { ms } else { f64::NAN };
                    (Kind::Fade, State::Fade { remaining: 1.0, ms, factor: fade_factor(ms, sample_rate) })
                }
                Part::Envelope { stages, release, key_speed, .. } => {
                    let plan = Plan::new(stages, *release, *key_speed, sample_rate);
                    let level = plan.first(0.0);
                    (Kind::Envelope(plan), State::Envelope(level))
                }
                Part::Steps { values, ms, repeat } => (
                    Kind::Steps { values: values.clone(), frames: ms * sample_rate / 1000.0, repeat: *repeat },
                    State::Steps { frame: 0 },
                ),
                Part::Drive { .. } => (Kind::Drive, State::None),
                Part::Mix(_) => (Kind::Mix, State::None),
                Part::Curve(curve) => (Kind::Curve(curve.clone()), State::Curve { frame: 0 }),
                Part::Twang { .. } => (Kind::Twang, State::Twang { frame: 0 }),
                &Part::KeyLevel { hz, power } => (Kind::KeyLevel { hz, power }, State::None),
                &Part::Noise { seed } => (Kind::Noise { seed }, State::Noise(Random::new(seed, 0))),
                &Part::Random { seed } => (Kind::Random { seed }, State::Random(0.0)),
                &Part::Filter { pass, .. } => (Kind::Filter(pass), State::Filter(Filter::NEW)),
                Part::Sound => (Kind::Sound, State::None),
                &Part::Delay { input, ms } => {
                    let frames = ((ms * sample_rate / 1000.0).round() as usize).max(1);
                    delays.push((frames, steps.len(), buffer_of(input)));
                    (Kind::Delay { line: delays.len() - 1 }, State::Delay { at: 0 })
                }
            };
            let inputs = parts[part].inputs().into_iter().map(buffer_of).collect();
            steps.push(Step { kind, inputs });
            first_states.push(state);
        }

        // A loop needs the sample before this one, so a patch with one runs sample by sample.
        let chunk = if late.is_empty() { delays.iter().fold(CHUNK, |chunk, delay| chunk.min(delay.0)) } else { 1 };
        Ok(Patch { steps, first_states, buffers, delayed, delays, chunk, first_step, output: step_of[output], sample_rate })
    }

    /// Samples a note may keep sounding after `release`.
    pub fn release_frames(&self) -> usize {
        let longest = self.steps.iter().fold(0, |longest, step| match &step.kind {
            Kind::Envelope(plan) => longest.max(plan.release().1.frames as usize),
            _ => longest,
        });
        longest.min(self.silent_after(self.output).unwrap_or(longest))
    }

    /// Samples after `release` until a step is silent for good, or `None` when its envelopes do not say.
    fn silent_after(&self, step: usize) -> Option<usize> {
        let Step { kind, inputs } = &self.steps[step];
        let of = |n: usize| self.silent_after(inputs[n].checked_sub(self.first_step)?);
        let either = |a: Option<usize>, b: Option<usize>| match (a, b) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
        match kind {
            Kind::Osc { .. } => of(2),
            Kind::Envelope(plan) => {
                let (stage, ramp) = plan.release();
                either((stage.to == 0.0).then_some(ramp.frames as usize), of(0))
            }
            Kind::Drive => either(of(0), of(2)),
            // Whatever a filter still rings after its input stops is cut.
            Kind::Filter(_) => of(0),
            Kind::Mix => (0..inputs.len() / 2)
                .try_fold(0, |longest: usize, pair| Some(longest.max(either(of(2 * pair), of(2 * pair + 1))?))),
            _ => None,
        }
    }

    pub fn note(&self) -> Note {
        let lines = self.delays.iter().map(|&(frames, ..)| vec![0.0; frames]).collect();
        Note { states: self.first_states.clone(), previous: vec![0.0; self.steps.len()], lines, freq: 0.0, released: false }
    }

    /// Starts or restarts a note made by this patch, without allocating.
    pub fn start(&self, note: &mut Note, freq: f64) {
        self.start_numbered(note, freq, 0);
    }

    /// Notes with different numbers get different noise.
    pub fn start_numbered(&self, note: &mut Note, freq: f64, number: u32) {
        note.states.copy_from_slice(&self.first_states);
        for (state, step) in note.states.iter_mut().zip(&self.steps) {
            match step.kind {
                Kind::Noise { seed } => *state = State::Noise(Random::new(seed, number)),
                Kind::Random { seed } => *state = State::Random(Random::new(seed, number).next()),
                Kind::Envelope(ref plan) if plan.key_speed.power != 0.0 => *state = State::Envelope(plan.first(freq)),
                _ => {}
            }
        }
        note.previous.fill(0.0);
        for line in &mut note.lines {
            line.fill(0.0);
        }
        note.freq = freq;
        note.released = false;
    }

    /// Restarts a note that may still be sounding. Oscillators, noise, filters and delays carry on, and
    /// envelopes move on from their current value. Fades and curves restart at once.
    pub fn retrigger(&self, note: &mut Note, freq: f64) {
        for ((state, first), step) in note.states.iter_mut().zip(&self.first_states).zip(&self.steps) {
            match (state, &step.kind) {
                (State::Osc { .. } | State::Noise(_) | State::Random(_) | State::Filter(_) | State::Delay { .. }, _) => {}
                (State::Envelope(level), Kind::Envelope(plan)) => {
                    level.speed = plan.key_speed.at(freq);
                    level.play_from(plan, 0);
                }
                (state, _) => *state = *first,
            }
        }
        note.freq = freq;
        note.released = false;
    }

    /// Ends the note at the next rendered sample. Split the block there. Repeated calls do nothing.
    pub fn release(&self, note: &mut Note) {
        if note.released {
            return;
        }
        note.released = true;
        for (state, step) in note.states.iter_mut().zip(&self.steps) {
            if let (State::Envelope(level), Kind::Envelope(plan)) = (state, &step.kind) {
                level.begin(plan, plan.ramps.len() - 1);
            }
        }
    }

    /// Writes the next `out.len()` samples of `note`. Never allocates.
    pub fn render(&mut self, note: &mut Note, out: &mut [f64]) {
        self.render_bent(note, out, None);
    }

    /// `bend` multiplies the note frequency, sample by sample, in every oscillator that follows the note.
    /// `KeyLevel` and `KeySpeed` stay with the pitch the note started on.
    pub fn render_bent(&mut self, note: &mut Note, out: &mut [f64], bend: Option<&[f64]>) {
        self.play(note, out, bend, None);
    }

    /// Runs a patch as an effect: `sound` goes in through its `Part::Sound`. Both are equally long.
    pub fn render_effect(&mut self, note: &mut Note, sound: &[f64], out: &mut [f64]) {
        self.play(note, out, None, Some(sound));
    }

    fn play(&mut self, note: &mut Note, out: &mut [f64], bend: Option<&[f64]>, sound: Option<&[f64]>) {
        let chunk = self.chunk;
        for (n, out) in out.chunks_mut(chunk).enumerate() {
            let frames = out.len();
            let bend = bend.map(|bend| &bend[n * chunk..][..frames]);
            let sound = sound.map(|sound| &sound[n * chunk..][..frames]);
            for &(buffer, step) in &self.delayed {
                self.buffers[buffer][0] = note.previous[step];
            }
            for (i, (step, state)) in self.steps.iter().zip(&mut note.states).enumerate() {
                let (before, rest) = self.buffers.split_at_mut(self.first_step + i);
                let input = |n: usize| &before[step.inputs[n]][..frames];
                let dest = &mut rest[0][..frames];
                match (&step.kind, state) {
                    (Kind::Osc { shape, follows_note, feedback }, State::Osc { cycles, last }) => {
                        let mut bent = [0.0; CHUNK];
                        let pitch = match bend {
                            Some(bend) if *follows_note => {
                                for ((out, pitch), bend) in bent.iter_mut().zip(input(0)).zip(bend) {
                                    *out = pitch * bend;
                                }
                                &bent[..frames]
                            }
                            _ => input(0),
                        };
                        let knobs = Knobs { pitch, phase: input(1), level: input(2), feedback: input(3) };
                        let feedback = *feedback;
                        let scale = if *follows_note { note.freq } else { 1.0 } / self.sample_rate;
                        match shape {
                            Shape::Sine => oscillate(dest, knobs, scale, feedback, cycles, last, |radians, _, _| radians.sin()),
                            Shape::Saw => oscillate(dest, knobs, scale, feedback, cycles, last, |radians, step, _| {
                                saw(radians / TAU, step)
                            }),
                            Shape::Pulse { .. } => {
                                let width = input(4);
                                oscillate(dest, knobs, scale, feedback, cycles, last, |radians, step, i| {
                                    pulse(radians / TAU, step, width[i])
                                })
                            }
                            Shape::Table(values) => oscillate(dest, knobs, scale, feedback, cycles, last, |radians, _, _| {
                                table(values, radians / TAU)
                            }),
                            Shape::Smooth(sums) => oscillate(dest, knobs, scale, feedback, cycles, last, |radians, step, _| {
                                smooth_table(sums, radians / TAU, step)
                            }),
                        }
                    }
                    (Kind::Envelope(plan), State::Envelope(level)) => {
                        let a = input(0);
                        for i in 0..frames {
                            dest[i] = finite(a[i] * level.value);
                            level.advance(plan);
                        }
                    }
                    (Kind::Drive, _) => {
                        let (a, drive, level) = (input(0), input(1), input(2));
                        for i in 0..frames {
                            dest[i] = finite(level[i] * (drive[i] * a[i]).tanh());
                        }
                    }
                    (Kind::Mix, _) => {
                        dest.fill(0.0);
                        for pair in 0..step.inputs.len() / 2 {
                            let (a, level) = (input(2 * pair), input(2 * pair + 1));
                            for i in 0..frames {
                                dest[i] = finite(dest[i] + a[i] * level[i]);
                            }
                        }
                    }
                    (Kind::Curve(curve), State::Curve { frame }) => {
                        // The middle of the sample gives the oscillator the average pitch over its step.
                        for out in dest {
                            *out = curve.hz_at((*frame as f64 + 0.5) * 1000.0 / self.sample_rate).unwrap_or(0.0);
                            *frame += 1;
                        }
                    }
                    (Kind::Steps { values, frames, repeat }, State::Steps { frame }) => {
                        for out in dest {
                            let at = (*frame as f64 / frames) as usize;
                            let last = values.len() - 1;
                            *out = values[match *repeat {
                                Some(from) if at > last => from + (at - from) % (values.len() - from),
                                _ => at.min(last),
                            }];
                            *frame += 1;
                        }
                    }
                    (Kind::Twang, State::Twang { frame }) => {
                        let (speed, level) = (input(0), input(1));
                        for i in 0..frames {
                            dest[i] = finite(level[i] / (1.0 + speed[i] * (*frame as f64 / self.sample_rate)));
                            *frame += 1;
                        }
                    }
                    (Kind::KeyLevel { hz, power }, _) => dest.fill(finite((note.freq / hz).powf(*power))),
                    (Kind::Sound, _) => match sound {
                        Some(sound) => dest.copy_from_slice(sound),
                        None => dest.fill(0.0),
                    },
                    (&Kind::Delay { line }, State::Delay { at }) => {
                        let line = &note.lines[line];
                        let end = frames.min(line.len() - *at);
                        dest[..end].copy_from_slice(&line[*at..*at + end]);
                        dest[end..].copy_from_slice(&line[..frames - end]);
                    }
                    (Kind::Noise { .. }, State::Noise(random)) => dest.fill_with(|| 2.0 * random.next() - 1.0),
                    (Kind::Random { .. }, State::Random(value)) => dest.fill(*value),
                    (&Kind::Filter(pass), State::Filter(filter)) => {
                        let (a, hz, resonance) = (input(0), input(1), input(2));
                        for i in 0..frames {
                            dest[i] = finite(filter.next(pass, a[i], hz[i], resonance[i], self.sample_rate));
                        }
                    }
                    (Kind::Fade, State::Fade { remaining, ms, factor }) => {
                        let (a, b, c) = (input(0), input(1), input(2));
                        for i in 0..frames {
                            if c[i] != *ms {
                                *ms = c[i];
                                *factor = fade_factor(*ms, self.sample_rate);
                            }
                            dest[i] = finite(b[i] + (a[i] - b[i]) * *remaining);
                            *remaining *= *factor;
                            // Subnormal numbers are slow on many CPUs.
                            if *remaining < 1e-30 {
                                *remaining = 0.0;
                            }
                        }
                    }
                    _ => unreachable!("states follow step order"),
                }
            }
            for (line, &(length, step, buffer)) in note.lines.iter_mut().zip(&self.delays) {
                if let State::Delay { at } = &mut note.states[step] {
                    for v in &self.buffers[buffer][..frames] {
                        line[*at] = settle(*v);
                        *at = if *at + 1 == length { 0 } else { *at + 1 };
                    }
                }
            }
            if !self.delayed.is_empty() {
                for (previous, buffer) in note.previous.iter_mut().zip(&self.buffers[self.first_step..]) {
                    *previous = buffer[0];
                }
            }
            out.copy_from_slice(&self.buffers[self.first_step + self.output][..frames]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Input::{Fixed, From, Previous};
    use super::*;
    use crate::pitch::Interpolation;
    use proptest::prelude::*;

    const SR: f64 = 48_000.0;

    fn sine(ratio: Input, phase: Input, level: Input) -> Part {
        Part::Osc(Osc { pitch: Pitch::Ratio(ratio), phase, level, ..Osc::default() })
    }

    fn curve(points: &[(f64, f64)]) -> Part {
        Part::Curve(Arc::new(PitchCurve::new(points, Interpolation::LinearSemitones).expect("valid curve")))
    }

    fn assert_close(got: &[f64], mut expected: impl FnMut(usize) -> f64) {
        let worst = got.iter().enumerate().map(|(i, v)| (v - expected(i)).abs()).fold(0.0, f64::max);
        assert!(worst < 1e-8, "largest difference {worst:e}");
    }

    fn pluck(carrier: f64, modr: f64, index: f64, decay_ms: f64, sustain: f64) -> [Part; 3] {
        [
            sine(Fixed(carrier), From(1), Fixed(1.0)),
            sine(Fixed(modr), Fixed(0.0), From(2)),
            Part::Fade { start: Fixed(index), end: Fixed(index * sustain), ms: Fixed(decay_ms) },
        ]
    }

    fn play(parts: &[Part], output: usize, freq: f64, blocks: &[usize]) -> Vec<f64> {
        let mut patch = Patch::new(parts, output, SR).expect("valid patch");
        let mut note = patch.note();
        patch.start(&mut note, freq);
        let mut out = vec![0.0; blocks.iter().sum()];
        let mut rest = &mut out[..];
        for &n in blocks {
            let (block, tail) = rest.split_at_mut(n);
            patch.render(&mut note, block);
            rest = tail;
        }
        out
    }

    #[test]
    fn pluck_patch_matches_the_fm_ratio_voice() {
        let (carrier, modr, index, decay, sustain, freq) = (1.0, 3.0, 1.7, 40.0, 0.05, 220.0);
        let got = play(&pluck(carrier, modr, index, decay, sustain), 0, freq, &[48_000]);
        let voice = crate::Voice::from_slice(crate::VOICE_FM_RATIO, &[carrier, modr, index, decay, sustain]);
        assert_close(&got, |i| voice.sample(freq, i as f64, SR));
    }

    #[test]
    fn list_order_does_not_change_the_sound() {
        let fade = Part::Fade { start: Fixed(5.0), end: Fixed(1.0), ms: Fixed(100.0) };
        let forward = [sine(Fixed(1.0), From(1), Fixed(1.0)), sine(Fixed(2.0), Fixed(0.0), From(2)), fade.clone()];
        let reversed = [fade, sine(Fixed(2.0), Fixed(0.0), From(0)), sine(Fixed(1.0), From(1), Fixed(1.0))];
        assert_eq!(play(&forward, 0, 330.0, &[4096]), play(&reversed, 2, 330.0, &[4096]));
    }

    #[test]
    fn saw_matches_the_existing_saw() {
        let got = play(&[Part::Osc(Osc { shape: Shape::Saw, ..Osc::default() })], 0, 441.7, &[48_000]);
        assert_close(&got, |i| crate::saw(441.7, i as f64, SR));
    }

    #[test]
    fn pulse_keeps_its_width_with_no_offset() {
        for width in [0.125, 0.5, 0.75] {
            let shape = Shape::Pulse { width: Fixed(width) };
            let got = play(&[Part::Osc(Osc { shape, ..Osc::default() })], 0, 100.0, &[48_000]);
            let high = got.iter().filter(|&&v| v > 0.0).count() as f64 / got.len() as f64;
            let mean = got.iter().sum::<f64>() / got.len() as f64;
            let peak = got.iter().fold(0.0f64, |p, v| p.max(v.abs()));
            assert!((high - width).abs() < 0.005, "width {width}: high for {high}");
            assert!(mean.abs() < 1e-6, "width {width}: mean {mean}");
            assert!((peak - 1.0).abs() < 1e-6, "width {width}: peak {peak}");
        }
    }

    #[test]
    fn smoothed_edges_cut_aliasing() {
        // 10 Hz bins over 4,800 samples. Bins off the harmonics of 2,110 Hz hold only aliases.
        let alias_energy = |wave: &[f64]| -> f64 {
            (1..1200).filter(|bin| bin % 211 != 0).map(|bin| {
                let (mut re, mut im) = (0.0, 0.0);
                for (i, v) in wave.iter().enumerate() {
                    let (sin, cos) = (TAU * bin as f64 * i as f64 / wave.len() as f64).sin_cos();
                    re += v * cos;
                    im += v * sin;
                }
                re * re + im * im
            }).sum()
        };
        let naive_saw: Vec<f64> = (0..4800).map(|i| 2.0 * (2110.0 * i as f64 / SR).fract() - 1.0).collect();
        let naive_pulse: Vec<f64> = (0..4800).map(|i| if (2110.0 * i as f64 / SR).fract() < 0.25 { 1.0 } else { -1.0 / 3.0 }).collect();
        for (shape, naive) in [(Shape::Saw, naive_saw), (Shape::Pulse { width: Fixed(0.25) }, naive_pulse)] {
            let smooth = play(&[Part::Osc(Osc { shape: shape.clone(), ..Osc::default() })], 0, 2110.0, &[4800]);
            let (smooth, naive) = (alias_energy(&smooth), alias_energy(&naive));
            assert!(smooth < naive / 10.0, "{shape:?}: {smooth} vs {naive}");
        }
    }

    #[test]
    fn fixed_hz_ignores_the_note() {
        let parts = [Part::Osc(Osc { pitch: Pitch::Hz(Fixed(300.0)), ..Osc::default() })];
        let got = play(&parts, 0, 55.0, &[4800]);
        assert_eq!(got, play(&parts, 0, 7000.0, &[4800]));
        assert_close(&got, |i| (TAU * 300.0 * i as f64 / SR).sin());
    }

    #[test]
    fn pitch_curve_sweeps_without_phase_jumps() {
        let points = [(0.0, 200.0), (100.0, 50.0)];
        let got = play(&[Part::Osc(Osc { pitch: Pitch::Hz(From(1)), ..Osc::default() }), curve(&points)], 0, 1.0, &[9600]);
        let pitch = PitchCurve::new(&points, Interpolation::LinearSemitones).unwrap();
        let mut cycles = 0.0;
        let expected: Vec<f64> = (0..9600).map(|i| {
            let v = (TAU * cycles).sin();
            cycles += pitch.hz_at((i as f64 + 0.5) * 1000.0 / SR).unwrap() / SR;
            v
        }).collect();
        assert_close(&got, |i| expected[i]);
    }

    #[test]
    fn feedback_knob_matches_the_same_loop_wired_by_hand() {
        let knob = [Part::Osc(Osc { feedback: Fixed(1.0), level: Fixed(0.8), ..Osc::default() })];
        let wired = [sine(Fixed(1.0), Previous(0), Fixed(0.8))];
        assert_eq!(play(&knob, 0, 440.0, &[4800]), play(&wired, 0, 440.0, &[4800]));
        assert_ne!(play(&knob, 0, 440.0, &[4800]), play(&[sine(Fixed(1.0), Fixed(0.0), Fixed(0.8))], 0, 440.0, &[4800]));
    }

    #[test]
    fn feedback_arrives_exactly_one_sample_late() {
        let got = play(&[sine(Fixed(0.0), Previous(0), Fixed(1.0)), sine(Fixed(0.0), Fixed(1.0), Fixed(1.0))], 0, 1.0, &[4]);
        assert_eq!(got, [0.0; 4]);
        let parts = [
            sine(Fixed(0.0), Previous(1), Fixed(1.0)),
            sine(Fixed(0.0), Fixed(0.5), Fixed(1.0)),
        ];
        let late = 0.5f64.sin().sin();
        assert_eq!(play(&parts, 0, 1.0, &[3]), [0.0, late, late]);

        let feedback = 0.8;
        let parts = [sine(Fixed(1.0), From(1), Fixed(1.0)), sine(Fixed(0.0), Previous(0), Fixed(feedback))];
        let (mut cycles, mut last) = (0.0f64, 0.0f64);
        let expected: Vec<f64> = (0..2000)
            .map(|_| {
                last = (TAU * cycles + feedback * last.sin()).sin();
                cycles = (cycles + 440.0 / SR).fract();
                last
            })
            .collect();
        assert_eq!(play(&parts, 0, 440.0, &[2000]), expected);
    }

    #[test]
    fn a_part_can_drive_fade_time_and_pitch() {
        let time = Part::Fade { start: Fixed(5.0), end: Fixed(200.0), ms: Fixed(20.0) };
        let parts = [sine(From(1), Fixed(0.0), From(1)), Part::Fade { start: Fixed(2.0), end: Fixed(1.0), ms: From(2) }, time];
        let out = play(&parts, 0, 440.0, &[4800]);
        assert!(out.iter().any(|v| v.abs() > 1.0));
        let fixed = [parts[0].clone(), Part::Fade { start: Fixed(2.0), end: Fixed(1.0), ms: Fixed(5.0) }];
        assert_ne!(out, play(&fixed, 0, 440.0, &[4800]));
    }

    #[test]
    fn restarted_note_repeats_exactly_and_notes_stay_separate() {
        let mut patch = Patch::new(&pluck(1.0, 3.0, 2.0, 50.0, 0.1), 0, SR).unwrap();
        let (mut low, mut high) = (patch.note(), patch.note());
        let (mut first, mut again, mut other) = ([0.0; 100], [0.0; 100], [0.0; 100]);
        patch.start(&mut low, 110.0);
        patch.start(&mut high, 880.0);
        for (a, b) in first.chunks_mut(10).zip(other.chunks_mut(10)) {
            patch.render(&mut low, a);
            patch.render(&mut high, b);
        }
        patch.start(&mut low, 110.0);
        patch.render(&mut low, &mut again);
        assert_eq!(first, again);
        assert_ne!(first, other);
    }

    fn stage(ms: f64, to: f64, bend: f64) -> Stage {
        Stage { ms, to, bend }
    }

    fn envelope(stages: &[Stage], release: Stage) -> Part {
        Part::Envelope { stages: stages.to_vec(), release, level: Fixed(1.0), key_speed: KeySpeed::NONE }
    }

    fn largest_step(wave: &[f64]) -> f64 {
        wave.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f64::max)
    }

    #[test]
    fn envelope_matches_exact_curves_even_when_long() {
        for bend in [-50.0, -5.0, -1e-6, 0.0, 3.0, 50.0] {
            let got = play(&[envelope(&[stage(10_000.0, 1.0, bend)], stage(1.0, 0.0, 0.0))], 0, 1.0, &[480_100]);
            assert_close(&got, |i| {
                let t = (i as f64 / 480_000.0).min(1.0);
                if bend == 0.0 { t } else { (bend * t).exp_m1() / bend.exp_m1() }
            });
            assert_eq!(got[480_000..], [1.0; 100]);
        }
    }

    #[test]
    fn note_shorter_than_its_attack_fades_from_where_it_got_to() {
        let parts = [envelope(&[stage(10.0, 1.0, 0.0)], stage(5.0, 0.0, 0.0))];
        let mut patch = Patch::new(&parts, 0, SR).unwrap();
        let mut note = patch.note();
        let (mut attack, mut tail) = ([0.0; 120], [0.0; 300]);
        patch.start(&mut note, 1.0);
        patch.render(&mut note, &mut attack);
        patch.release(&mut note);
        patch.render(&mut note, &mut tail[..100]);
        patch.release(&mut note);
        patch.render(&mut note, &mut tail[100..]);
        assert!((tail[0] - 0.25).abs() < 1e-12);
        assert!((tail[120] - 0.125).abs() < 1e-12, "a second release must not restart the tail");
        assert_eq!(tail[240..], [0.0; 60]);
    }

    #[test]
    fn first_jump_is_instant_only_on_a_fresh_note() {
        let parts = [envelope(&[stage(0.0, 1.0, 0.0), stage(10.0, 0.0, 0.0)], stage(0.0, 0.0, 0.0))];
        let mut patch = Patch::new(&parts, 0, SR).unwrap();
        let mut note = patch.note();
        let (mut first, mut second) = ([0.0; 480], [0.0; 480]);
        patch.start(&mut note, 1.0);
        patch.render(&mut note, &mut first);
        assert_eq!(first[0], 1.0);
        patch.retrigger(&mut note, 1.0);
        patch.render(&mut note, &mut second);
        assert!(second[0].abs() < 1e-12);
        assert_eq!(second[48], 1.0);
        assert!(largest_step(&second) < 0.022);
    }

    #[test]
    fn retrigger_and_release_do_not_click() {
        let parts = [
            sine(Fixed(1.0), Fixed(0.0), From(1)),
            envelope(&[stage(0.0, 1.0, 0.0), stage(200.0, 0.3, -4.0)], stage(20.0, 0.0, -3.0)),
        ];
        let mut patch = Patch::new(&parts, 0, SR).unwrap();
        let mut note = patch.note();
        let mut out = vec![0.0; 4000];
        patch.start(&mut note, 100.0);
        patch.render(&mut note, &mut out[..1111]);
        patch.retrigger(&mut note, 100.0);
        patch.render(&mut note, &mut out[1111..2345]);
        patch.release(&mut note);
        patch.render(&mut note, &mut out[2345..2600]);
        patch.retrigger(&mut note, 100.0);
        patch.render(&mut note, &mut out[2600..3000]);
        patch.release(&mut note);
        patch.render(&mut note, &mut out[3000..]);
        // The sine alone moves 0.0131 per sample and a full 1 ms jump adds 0.0208.
        assert!(largest_step(&out) < 0.034, "largest step {}", largest_step(&out));
        assert_eq!(out[3970..], [0.0; 30]);
    }

    #[test]
    fn drive_matches_the_strong_kick_formula() {
        let osc = sine(Fixed(1.0), Fixed(0.0), Fixed(0.8));
        let dry = play(std::slice::from_ref(&osc), 0, 55.0, &[4800]);
        let wet = play(&[osc, Part::Drive { input: From(0), drive: Fixed(6.0), level: Fixed(0.5) }], 1, 55.0, &[4800]);
        for (x, y) in dry.iter().zip(wet) {
            assert_eq!(0.5 * (6.0 * x).tanh(), y);
        }
    }

    #[test]
    fn mix_sums_each_input_at_its_level() {
        let oscs = [1.0, 2.0, 3.0].map(|ratio| sine(Fixed(ratio), Fixed(0.0), Fixed(1.0)));
        let fade = Part::Fade { start: Fixed(1.0), end: Fixed(0.0), ms: Fixed(10.0) };
        let mix = Part::Mix(vec![(From(1), Fixed(0.5)), (From(2), Fixed(-0.25)), (From(3), From(4)), (Fixed(0.1), Fixed(1.0))]);
        let [a, b, c] = oscs.clone();
        let parts = [mix, a, b, c, fade];
        let out = |part| play(&parts, part, 220.0, &[1000]);
        let (got, a, b, c, fade) = (out(0), out(1), out(2), out(3), out(4));
        assert_close(&got, |i| 0.5 * a[i] - 0.25 * b[i] + c[i] * fade[i] + 0.1);
        assert_eq!(play(&[Part::Mix(vec![])], 0, 220.0, &[100]), [0.0; 100]);
    }

    #[test]
    fn twang_and_key_level_match_their_formulas() {
        let parts = [Part::Twang { speed: Fixed(4.0), level: From(1) }, Part::KeyLevel { hz: 110.0, power: -0.25 }];
        let got = play(&parts, 0, 1760.0, &[4800]);
        assert_close(&got, |i| 0.5 / (1.0 + 4.0 * i as f64 / SR));
    }

    #[test]
    fn broken_patches_are_rejected_at_load() {
        let error = |parts: &[Part], output| Patch::new(parts, output, SR).err();
        let plain = sine(Fixed(1.0), Fixed(0.0), Fixed(1.0));
        assert_eq!(error(&[], 0), Some(PatchError::MissingPart { part: 0 }));
        assert_eq!(error(&[plain.clone()], 1), Some(PatchError::MissingPart { part: 1 }));
        assert_eq!(error(&[sine(Fixed(1.0), From(7), Fixed(1.0))], 0), Some(PatchError::MissingPart { part: 7 }));
        assert_eq!(error(&[plain, sine(Fixed(f64::NAN), Fixed(0.0), Fixed(1.0))], 0), Some(PatchError::NonFinite { part: 1 }));
        assert_eq!(error(&[Part::Fade { start: Fixed(1.0), end: Fixed(0.0), ms: Fixed(0.0) }], 0), Some(PatchError::FadeTime { part: 0 }));
        for bad in [stage(-1.0, 0.0, 0.0), stage(1.0, f64::NAN, 0.0), stage(1.0, 0.0, 51.0), stage(1.0, 0.0, f64::NAN)] {
            assert_eq!(error(&[envelope(&[bad], stage(1.0, 0.0, 0.0))], 0), Some(PatchError::BadStage { part: 0 }));
            assert_eq!(error(&[envelope(&[], bad)], 0), Some(PatchError::BadStage { part: 0 }));
        }
        let ring = [sine(Fixed(1.0), From(1), Fixed(1.0)), sine(Fixed(1.0), From(0), Fixed(1.0))];
        assert_eq!(error(&ring, 0), Some(PatchError::Loop));
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(128))]

        #[test]
        fn any_block_sizes_give_identical_finite_output(
            wires in prop::collection::vec((0u8..11, any::<bool>(), prop::array::uniform5((0u8..3, 0usize..6, -20.0f64..20.0))), 6),
            freq in 20.0f64..8000.0,
            blocks in prop::collection::vec(1usize..200, 1..12),
            allow_loops in any::<bool>(),
            events in prop::collection::vec((1usize..400, any::<bool>()), 0..6),
        ) {
            let parts: Vec<Part> = wires.iter().enumerate().map(|(i, &(kind, follows_note, inputs))| {
                let [a, b, c, d, e] = inputs.map(|(wire, part, v)| match wire {
                    1 if i > 0 => From(part % i),
                    2 if allow_loops => Previous(part),
                    _ => Fixed(v),
                });
                let shape = match kind {
                    0 => return curve(&[(0.0, 900.0), (3.0, 60.0)]),
                    1 | 2 => {
                        let ms = if let Fixed(v) = c { Fixed(v.abs() + 0.1) } else { c };
                        return Part::Fade { start: a, end: b, ms };
                    }
                    6 => return Part::Envelope {
                        stages: vec![stage(0.0, 0.7, 0.0), stage(1.5, 1.0, -3.0), stage(2.0, 0.2, 0.0)],
                        release: stage(1.0, 0.0, 2.0),
                        level: a,
                        key_speed: KeySpeed::NONE,
                    },
                    9 => return Part::Twang { speed: a, level: b },
                    10 => return Part::KeyLevel { hz: 100.0, power: -0.5 },
                    7 => return Part::Drive { input: a, drive: b, level: c },
                    8 => return Part::Mix(vec![(a, b), (c, d), (e, Fixed(0.5))]),
                    3 => Shape::Sine,
                    4 => Shape::Saw,
                    _ => Shape::Pulse { width: e },
                };
                let pitch = if follows_note { Pitch::Ratio(a) } else { Pitch::Hz(a) };
                Part::Osc(Osc { shape, pitch, phase: b, level: c, feedback: d, feedback_average: false })
            }).collect();
            // Each event renders some samples, then retriggers or releases. `blocks` splits those samples further.
            let run = |blocks: &[usize]| {
                let mut patch = Patch::new(&parts, 5, SR).expect("valid patch");
                let mut note = patch.note();
                let mut sizes = blocks.iter().copied().cycle();
                let mut out = Vec::new();
                patch.start(&mut note, freq);
                for &(frames, again) in events.iter().chain(&[(400, false)]) {
                    let end = out.len() + frames;
                    while out.len() < end {
                        let at = out.len();
                        out.resize(end.min(at + sizes.next().expect("sizes repeat")), 0.0);
                        patch.render(&mut note, &mut out[at..]);
                    }
                    if again { patch.retrigger(&mut note, freq * 1.5) } else { patch.release(&mut note) }
                }
                out
            };
            let (split, whole) = (run(&blocks), run(&[usize::MAX / 2]));
            prop_assert!(whole.iter().all(|v| v.is_finite()));
            for (a, b) in split.iter().zip(&whole) {
                prop_assert_eq!(a.to_bits(), b.to_bits());
            }
        }
    }

    #[test]
    fn a_table_plays_its_values_in_order_and_loops() {
        let values = [0.1, -0.7, 0.4, 1.0, -0.2];
        let part = Part::Osc(Osc { shape: Shape::Table(values.into()), ..Osc::default() });
        let mut patch = Patch::new(&[part], 0, SR).unwrap();
        let (mut note, mut out) = (patch.note(), [0.0; 5_000]);
        patch.start(&mut note, SR / 5.0);
        patch.render(&mut note, &mut out);
        assert_close(&out, |i| values[i % 5]);
        for bad in [vec![], vec![0.0, f64::NAN]] {
            let part = Part::Osc(Osc { shape: Shape::Table(bad.into()), ..Osc::default() });
            assert_eq!(Patch::new(&[part], 0, SR).err(), Some(PatchError::BadTable { part: 0 }));
        }
    }

    #[test]
    fn a_smooth_table_averages_what_each_sample_passes_over() {
        let values = [1.0, -0.5, 0.25, -0.75, 0.6];
        let play = |hz: f64| {
            let part = Part::Osc(Osc { shape: Shape::smooth(&values), ..Osc::default() });
            let mut patch = Patch::new(&[part], 0, SR).unwrap();
            let (mut note, mut out) = (patch.note(), [0.0; 5_000]);
            patch.start(&mut note, hz);
            patch.render(&mut note, &mut out);
            out
        };
        // Two values per sample, starting halfway through a cycle on every other round.
        let pair = |i: usize| (values[2 * i % 5] + values[(2 * i + 1) % 5]) / 2.0;
        assert_close(&play(SR * 2.0 / 5.0), pair);
        // Slow notes settle on the values themselves, and a note above the sample rate stays finite.
        let slow = play(SR / 5_000.0);
        for (i, v) in values.iter().enumerate() {
            assert!((slow[i * 1_000 + 500] - v).abs() < 1e-9);
        }
        assert!(play(SR * 3.7).iter().all(|v| v.abs() <= 1.0));
        for bad in [vec![], vec![f64::INFINITY]] {
            let part = Part::Osc(Osc { shape: Shape::smooth(&bad), ..Osc::default() });
            assert_eq!(Patch::new(&[part], 0, SR).err(), Some(PatchError::BadTable { part: 0 }));
        }
    }

    #[test]
    fn noise_repeats_for_the_same_note_and_differs_for_others() {
        let parts = [
            Part::Noise { seed: 7 },
            Part::Random { seed: 7 },
            Part::Filter { pass: Pass::High, input: From(0), hz: Fixed(6_000.0), resonance: Fixed(0.7) },
            Part::Mix(vec![(From(2), From(1))]),
        ];
        let play = |number: u32, blocks: &[usize]| {
            let mut patch = Patch::new(&parts, 3, SR).unwrap();
            let mut note = patch.note();
            patch.start_numbered(&mut note, 440.0, number);
            let mut whole = Vec::new();
            for &n in blocks {
                let mut out = vec![0.0; n];
                patch.render(&mut note, &mut out);
                whole.extend(out);
            }
            whole
        };
        let whole = play(3, &[1_000]);
        assert_eq!(whole, play(3, &[1, 63, 65, 128, 743]));
        assert_ne!(whole, play(4, &[1_000]));
        assert!(whole.iter().any(|v| v.abs() > 0.1));
    }

    #[test]
    fn steps_hold_then_repeat_or_stay_on_the_last_value() {
        let play = |repeat| {
            let mut patch = Patch::new(&[Part::Steps { values: vec![1.0, 2.0, 3.0].into(), ms: 1.0, repeat }], 0, SR).unwrap();
            let (mut note, mut out) = (patch.note(), vec![0.0; 7 * 48]);
            patch.start(&mut note, 100.0);
            patch.render(&mut note, &mut out);
            out.chunks(48).map(|ms| { assert!(ms.iter().all(|v| *v == ms[0])); ms[0] }).collect::<Vec<_>>()
        };
        assert_eq!(play(None), [1.0, 2.0, 3.0, 3.0, 3.0, 3.0, 3.0]);
        assert_eq!(play(Some(1)), [1.0, 2.0, 3.0, 2.0, 3.0, 2.0, 3.0]);
        for (values, ms, repeat) in [(vec![], 1.0, None), (vec![1.0], 0.0, None), (vec![1.0], 1.0, Some(1)), (vec![f64::NAN], 1.0, None)] {
            let steps = Part::Steps { values: values.into(), ms, repeat };
            assert_eq!(Patch::new(&[steps], 0, SR).err(), Some(PatchError::BadSteps { part: 0 }));
        }
    }

    #[test]
    fn averaged_feedback_uses_the_last_two_outputs() {
        let osc = Osc { feedback: Fixed(3.0), feedback_average: true, level: Fixed(0.7), ..Osc::default() };
        let mut patch = Patch::new(&[Part::Osc(osc)], 0, SR).unwrap();
        let (mut note, mut out) = (patch.note(), vec![0.0; 500]);
        patch.start(&mut note, 440.0);
        patch.render(&mut note, &mut out);
        let (mut a, mut b) = (0.0, 0.0);
        assert_close(&out, |i| {
            let v = 0.7 * (TAU * 440.0 * i as f64 / SR + 3.0 * (a + b) / 2.0).sin();
            (a, b) = (v, a);
            v
        });
    }

    #[test]
    fn key_speed_shortens_stages_on_high_notes_only() {
        let envelope = Part::Envelope {
            stages: vec![Stage { ms: 100.0, to: 1.0, bend: 0.0 }],
            release: Stage { ms: 100.0, to: 0.0, bend: 0.0 },
            level: Fixed(1.0),
            key_speed: KeySpeed { hz: 100.0, power: 1.0 },
        };
        let mut patch = Patch::new(&[envelope], 0, SR).unwrap();
        let mut rise = |freq| {
            let (mut note, mut out) = (patch.note(), vec![0.0; 9_600]);
            patch.start(&mut note, freq);
            patch.render(&mut note, &mut out);
            out.iter().position(|v| *v >= 1.0).unwrap()
        };
        assert_eq!(rise(50.0), 4_800);
        assert_eq!(rise(100.0), 4_800);
        assert_eq!(rise(400.0), 1_200);
    }

    #[test]
    fn a_tail_ends_with_the_part_that_is_heard() {
        let envelope = |ms| Part::Envelope {
            stages: vec![Stage { ms: 0.0, to: 1.0, bend: 0.0 }],
            release: Stage { ms, to: 0.0, bend: 0.0 },
            level: Fixed(1.0),
            key_speed: KeySpeed::NONE,
        };
        let parts = [envelope(5_000.0), envelope(10.0), sine(Fixed(2.0), Fixed(0.0), From(0)), sine(Fixed(1.0), From(2), From(1))];
        assert_eq!(Patch::new(&parts, 3, SR).unwrap().release_frames(), 480);
        assert_eq!(Patch::new(&parts, 2, SR).unwrap().release_frames(), 240_000);
    }

    #[test]
    fn a_delay_repeats_to_the_sample_in_any_block_size_and_may_sit_in_a_loop() {
        use Input::*;
        for (ms, frames) in [(0.5, 24), (1.0, 48), (5.0, 240), (0.001, 1)] {
            let parts = [Part::Sound, Part::Delay { input: From(2), ms }, Part::Mix(vec![(From(0), Fixed(1.0)), (From(1), Fixed(0.5))])];
            let mut patch = Patch::new(&parts, 2, 48_000.0).unwrap();
            let mut hit = vec![0.0; 1_000];
            hit[7] = 1.0;
            for block in [1_000, 77, 1] {
                let mut note = patch.note();
                patch.start(&mut note, 0.0);
                let mut out = vec![0.0; 1_000];
                for (sound, out) in hit.chunks(block).zip(out.chunks_mut(block)) {
                    patch.render_effect(&mut note, sound, out);
                }
                for (i, v) in out.iter().enumerate() {
                    let repeats = i.checked_sub(7).filter(|since| since % frames == 0).map(|since| since / frames);
                    let expected = repeats.map_or(0.0, |n| 0.5f64.powi(n as i32));
                    assert!((v - expected).abs() < 1e-29, "{ms} ms, block {block}, sample {i}: {v}");
                }
                patch.start(&mut note, 0.0);
                patch.render_effect(&mut note, &vec![0.0; 1_000], &mut out);
                assert!(out.iter().all(|v| *v == 0.0), "a restart forgets the repeats");
            }
        }
        for ms in [0.0, -1.0, f64::NAN, 1e9] {
            let bad = Patch::new(&[Part::Delay { input: Fixed(0.0), ms }], 0, 48_000.0);
            assert_eq!(bad.err(), Some(PatchError::BadDelay { part: 0 }));
        }
    }
}
