//! Purpose: play one sound described as a flat list of wired parts, sorted once at load.

use std::f64::consts::TAU;

const CHUNK: usize = 64;

/// What sets a knob: a fixed value, another part, or another part one sample ago.
/// A loop needs `Previous` on one of its wires.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Input {
    Fixed(f64),
    From(usize),
    Previous(usize),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Part {
    /// `level * sin(phase)`. `ratio` multiplies the note frequency. `phase` adds radians.
    Sine { ratio: Input, phase: Input, level: Input },
    /// Moves from `start` to `end` with time constant `ms`.
    Fade { start: Input, end: Input, ms: Input },
}

impl Part {
    fn inputs(&self) -> [Input; 3] {
        match *self {
            Part::Sine { ratio, phase, level } => [ratio, phase, level],
            Part::Fade { start, end, ms } => [start, end, ms],
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PatchError {
    MissingPart { part: usize },
    NonFinite { part: usize },
    FadeTime { part: usize },
    Loop,
}

#[derive(Clone, Copy)]
enum Kind {
    Sine,
    Fade,
}

struct Step {
    kind: Kind,
    inputs: [usize; 3],
}

#[derive(Clone, Copy)]
enum State {
    Sine { cycles: f64 },
    Fade { remaining: f64, ms: f64, factor: f64 },
}

/// One playing note. Create it at setup, then `start` it as often as needed.
pub struct Note {
    states: Vec<State>,
    previous: Vec<f64>,
    freq: f64,
}

pub struct Patch {
    steps: Vec<Step>,
    first_states: Vec<State>,
    /// Buffers for fixed values, then previous samples, then steps in play order.
    /// Every step therefore reads only from buffers before its own.
    buffers: Vec<[f64; CHUNK]>,
    /// Pairs of (buffer to fill, step whose last sample fills it).
    delayed: Vec<(usize, usize)>,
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
            for input in p.inputs() {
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
        }

        let order = play_order(parts)?;
        let mut step_of = vec![0; parts.len()];
        for (step, &part) in order.iter().enumerate() {
            step_of[part] = step;
        }

        let inputs = || order.iter().flat_map(|&part| parts[part].inputs());
        let mut buffers: Vec<[f64; CHUNK]> = inputs()
            .filter_map(|input| if let Input::Fixed(v) = input { Some([v; CHUNK]) } else { None })
            .collect();
        let mut delayed = Vec::new();
        for input in inputs() {
            if let Input::Previous(p) = input {
                delayed.push((buffers.len(), step_of[p]));
                buffers.push([0.0; CHUNK]);
            }
        }
        let first_step = buffers.len();
        buffers.resize(first_step + parts.len(), [0.0; CHUNK]);

        let (mut next_fixed, mut next_delayed) = (0..first_step - delayed.len(), first_step - delayed.len()..first_step);
        let mut steps = Vec::with_capacity(parts.len());
        let mut first_states = Vec::with_capacity(parts.len());
        for &part in &order {
            let (kind, state) = match parts[part] {
                Part::Sine { .. } => (Kind::Sine, State::Sine { cycles: 0.0 }),
                Part::Fade { ms, .. } => {
                    let ms = if let Input::Fixed(ms) = ms { ms } else { f64::NAN };
                    (Kind::Fade, State::Fade { remaining: 1.0, ms, factor: fade_factor(ms, sample_rate) })
                }
            };
            let inputs = parts[part].inputs().map(|input| match input {
                Input::Fixed(_) => next_fixed.next().expect("one buffer per fixed input"),
                Input::Previous(_) => next_delayed.next().expect("one buffer per delayed input"),
                Input::From(p) => first_step + step_of[p],
            });
            steps.push(Step { kind, inputs });
            first_states.push(state);
        }

        Ok(Patch { steps, first_states, buffers, delayed, first_step, output: step_of[output], sample_rate })
    }

    pub fn note(&self) -> Note {
        Note { states: self.first_states.clone(), previous: vec![0.0; self.steps.len()], freq: 0.0 }
    }

    /// Starts or restarts a note made by this patch, without allocating.
    pub fn start(&self, note: &mut Note, freq: f64) {
        note.states.copy_from_slice(&self.first_states);
        note.previous.fill(0.0);
        note.freq = freq;
    }

    /// Writes the next `out.len()` samples of `note`. Never allocates.
    pub fn render(&mut self, note: &mut Note, out: &mut [f64]) {
        // A loop needs the sample before this one, so a patch with one runs sample by sample.
        let chunk = if self.delayed.is_empty() { CHUNK } else { 1 };
        for out in out.chunks_mut(chunk) {
            let frames = out.len();
            for &(buffer, step) in &self.delayed {
                self.buffers[buffer][0] = note.previous[step];
            }
            for (i, (step, state)) in self.steps.iter().zip(&mut note.states).enumerate() {
                let (before, rest) = self.buffers.split_at_mut(self.first_step + i);
                let [a, b, c] = step.inputs.map(|input| &before[input][..frames]);
                let dest = &mut rest[0][..frames];
                match (step.kind, state) {
                    (Kind::Sine, State::Sine { cycles }) => {
                        let per_sample = note.freq / self.sample_rate;
                        for i in 0..frames {
                            dest[i] = finite(c[i] * (TAU * *cycles + b[i]).sin());
                            *cycles = finite((*cycles + a[i] * per_sample).fract());
                        }
                    }
                    (Kind::Fade, State::Fade { remaining, ms, factor }) => {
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
            if !self.delayed.is_empty() {
                for (previous, buffer) in note.previous.iter_mut().zip(&self.buffers[self.first_step..]) {
                    *previous = buffer[0];
                }
            }
            out.copy_from_slice(&self.buffers[self.first_step + self.output][..frames]);
        }
    }
}

#[inline(always)]
fn finite(v: f64) -> f64 {
    if v.is_finite() { v } else { 0.0 }
}

#[cfg(test)]
mod tests {
    use super::Input::{Fixed, From, Previous};
    use super::*;
    use proptest::prelude::*;

    const SR: f64 = 48_000.0;

    fn sine(ratio: Input, phase: Input, level: Input) -> Part {
        Part::Sine { ratio, phase, level }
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
        let worst = got.iter().enumerate().map(|(i, v)| (v - voice.sample(freq, i as f64, SR)).abs()).fold(0.0, f64::max);
        assert!(worst < 1e-8, "largest difference {worst:e}");
    }

    #[test]
    fn list_order_does_not_change_the_sound() {
        let [out, modulator, fade] = pluck(1.0, 2.0, 5.0, 100.0, 0.2);
        let retarget = |part: Part, to: usize| match part {
            Part::Sine { ratio, phase: From(_), level } => Part::Sine { ratio, phase: From(to), level },
            Part::Sine { ratio, phase, level: From(_) } => Part::Sine { ratio, phase, level: From(to) },
            other => other,
        };
        let reversed = [fade, retarget(modulator, 0), retarget(out, 1)];
        assert_eq!(play(&[out, modulator, fade], 0, 330.0, &[4096]), play(&reversed, 2, 330.0, &[4096]));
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
        let fixed = [parts[0], Part::Fade { start: Fixed(2.0), end: Fixed(1.0), ms: Fixed(5.0) }];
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

    #[test]
    fn broken_patches_are_rejected_at_load() {
        let error = |parts: &[Part], output| Patch::new(parts, output, SR).err();
        let plain = sine(Fixed(1.0), Fixed(0.0), Fixed(1.0));
        assert_eq!(error(&[], 0), Some(PatchError::MissingPart { part: 0 }));
        assert_eq!(error(&[plain], 1), Some(PatchError::MissingPart { part: 1 }));
        assert_eq!(error(&[sine(Fixed(1.0), From(7), Fixed(1.0))], 0), Some(PatchError::MissingPart { part: 7 }));
        assert_eq!(error(&[plain, sine(Fixed(f64::NAN), Fixed(0.0), Fixed(1.0))], 0), Some(PatchError::NonFinite { part: 1 }));
        assert_eq!(error(&[Part::Fade { start: Fixed(1.0), end: Fixed(0.0), ms: Fixed(0.0) }], 0), Some(PatchError::FadeTime { part: 0 }));
        let ring = [sine(Fixed(1.0), From(1), Fixed(1.0)), sine(Fixed(1.0), From(0), Fixed(1.0))];
        assert_eq!(error(&ring, 0), Some(PatchError::Loop));
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(128))]

        #[test]
        fn any_block_sizes_give_identical_finite_output(
            wires in prop::collection::vec((any::<bool>(), prop::array::uniform3((0u8..3, 0usize..6, -20.0f64..20.0))), 6),
            freq in 20.0f64..8000.0,
            blocks in prop::collection::vec(1usize..200, 1..12),
            allow_loops in any::<bool>(),
        ) {
            let parts: Vec<Part> = wires.iter().enumerate().map(|(i, &(is_sine, inputs))| {
                let [a, b, c] = inputs.map(|(kind, part, v)| match kind {
                    1 if i > 0 => From(part % i),
                    2 if allow_loops => Previous(part),
                    _ => Fixed(v),
                });
                if is_sine {
                    sine(a, b, c)
                } else {
                    let ms = if let Fixed(v) = c { Fixed(v.abs() + 0.1) } else { c };
                    Part::Fade { start: a, end: b, ms }
                }
            }).collect();
            let split = play(&parts, 5, freq, &blocks);
            let whole = play(&parts, 5, freq, &[blocks.iter().sum()]);
            prop_assert!(whole.iter().all(|v| v.is_finite()));
            for (a, b) in split.iter().zip(&whole) {
                prop_assert_eq!(a.to_bits(), b.to_bits());
            }
        }
    }
}
