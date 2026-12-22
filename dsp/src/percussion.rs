//! Purpose: render, release and retrigger independent kick and pop sine bodies from prepared pitch curves. LLM-built.

use crate::pitch::{Interpolation, PitchCurve};
use std::f64::consts::TAU;
use std::sync::Arc;

pub const SAMPLE_RATE: usize = 48_000;

#[derive(Clone, Copy)]
pub struct Hit {
    base_hz: f64,
    drops: &'static [(f64, f64)],
    frames: usize,
    decay_per_second: f64,
    attack_ms: f64,
    release_ms: f64,
}

// Ricochet kick and snap (v=0) phase derivatives: (initial excess Hz, decay per second).
pub const KICK: Hit = Hit {
    base_hz: 54.0,
    drops: &[(152.65, 71.0), (365.75, 475.0)],
    frames: SAMPLE_RATE * 400 / 1000,
    decay_per_second: 14.0,
    attack_ms: 0.32,
    release_ms: 25.0,
};
pub const POP: Hit = Hit {
    base_hz: 183.0,
    drops: &[(70.81, 97.0)],
    frames: SAMPLE_RATE * 150 / 1000,
    decay_per_second: 32.0,
    attack_ms: 0.4,
    release_ms: 12.0,
};

impl Hit {
    pub fn frames(self) -> usize {
        self.frames
    }

    pub fn start(self) -> Renderer {
        // Quarter-ms knots resolve the 2.1 ms transient. Hold the last pitch after 200 ms.
        let points: Vec<_> = (0..=800)
            .map(|i| {
                let ms = i as f64 * 0.25;
                let excess = self
                    .drops
                    .iter()
                    .map(|&(hz, rate)| hz * (-rate * ms / 1000.0).exp())
                    .sum::<f64>();
                (ms, self.base_hz + excess)
            })
            .collect();
        let pitch =
            PitchCurve::new(&points, Interpolation::LinearSemitones).expect("valid built-in pitch");
        Renderer {
            hit: self,
            release: None,
            body: Sine {
                pitch: Arc::new(pitch),
                frame: 0,
                cycles: 0.0,
            },
        }
    }

    fn gain(self, frame: usize) -> f64 {
        let ms_per_frame = 1000.0 / SAMPLE_RATE as f64;
        let elapsed = frame as f64 * ms_per_frame;
        let remaining = (self.frames - 1 - frame) as f64 * ms_per_frame;
        let fade = (elapsed / self.attack_ms)
            .min(remaining / self.release_ms)
            .min(1.0);
        0.85 * fade * (-self.decay_per_second * elapsed / 1000.0).exp()
    }
}

#[derive(Clone)]
struct Sine {
    pitch: Arc<PitchCurve>,
    frame: usize,
    cycles: f64,
}

impl Sine {
    fn next(&mut self) -> f64 {
        let sample = (TAU * self.cycles).sin();
        let midpoint_ms = (self.frame as f64 + 0.5) * 1000.0 / SAMPLE_RATE as f64;
        let hz = self.pitch.hz_at(midpoint_ms).expect("finite elapsed time");
        self.cycles += hz / SAMPLE_RATE as f64;
        self.frame += 1;
        sample
    }
}

#[derive(Clone)]
pub struct Renderer {
    hit: Hit,
    body: Sine,
    release: Option<Release>,
}

#[derive(Clone, Copy)]
struct Release {
    gain: f64,
    start: usize,
    end: usize,
}

impl Renderer {
    pub fn release(&mut self) {
        let start = self.body.frame;
        let fade = (self.hit.release_ms * SAMPLE_RATE as f64 / 1000.0).round() as usize;
        // Preserve the natural fade if it already reaches silence first.
        if self.release.is_some() || start + fade >= self.hit.frames - 1 {
            return;
        }
        self.release = Some(Release {
            gain: self.hit.gain(start),
            start,
            end: if start == 0 { 0 } else { start + fade },
        });
    }

    #[must_use = "render the returned tail alongside the restarted voice to avoid a hard cut"]
    pub fn retrigger(&mut self) -> Self {
        self.release();
        let tail = self.clone();
        self.body.frame = 0;
        self.body.cycles = 0.0;
        self.release = None;
        tail
    }

    pub fn render(&mut self, output: &mut [f32]) {
        let end = self.release.map_or(self.hit.frames, |r| r.end);
        let active = output.len().min(end - self.body.frame);
        for sample in &mut output[..active] {
            let frame = self.body.frame;
            let gain = match self.release {
                Some(r) => r.gain * ((r.end - frame) as f64 / (r.end - r.start) as f64),
                None => self.hit.gain(frame),
            };
            *sample = (gain * self.body.next()) as f32;
        }
        output[active..].fill(0.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linear_sweep_keeps_accumulated_phase_when_pitch_levels_off() {
        let pitch =
            PitchCurve::new(&[(0.0, 100.0), (1.0, 300.0)], Interpolation::LinearHz).unwrap();
        let mut sine = Sine {
            pitch: Arc::new(pitch),
            frame: 0,
            cycles: 0.0,
        };
        for frame in 0..96 {
            let t = frame as f64 / SAMPLE_RATE as f64;
            let cycles = if frame < 48 {
                100.0 * t + 100_000.0 * t * t
            } else {
                0.2 + 300.0 * (t - 0.001)
            };
            assert!((sine.next() - (TAU * cycles).sin()).abs() < 1e-12);
        }
    }

    #[test]
    fn kick_body_tracks_ricochet_phase_without_gain() {
        // Ricochet rack.py:107, drums, 54 Hz branch before saturation and click.
        let mut kick = KICK.start();
        let mut max_error = 0.0_f64;
        for frame in 0..KICK.frames {
            let t = frame as f64 / SAMPLE_RATE as f64;
            let cycles =
                54.0 * t + 2.15 * (1.0 - (-71.0 * t).exp()) + 0.77 * (1.0 - (-475.0 * t).exp());
            max_error = max_error.max((kick.body.next() - (TAU * cycles).sin()).abs());
        }
        eprintln!("peak dry kick sample error: {max_error:.9}");
        assert!(max_error < 0.005);
    }

    fn render(hit: Hit) -> Vec<f32> {
        let mut out = vec![f32::NAN; hit.frames];
        hit.start().render(&mut out);
        out
    }

    #[test]
    fn hits_are_distinct_audible_and_faded() {
        let kick = render(KICK);
        let pop = render(POP);
        for samples in [&kick, &pop] {
            assert_eq!(samples[0], 0.0);
            assert_eq!(samples.last(), Some(&0.0));
            assert!(samples.iter().all(|x| x.abs() < 1.0));
            let power = samples.iter().map(|x| x * x).sum::<f32>() / samples.len() as f32;
            assert!(power.sqrt() > 0.1);
            assert!(samples.windows(2).all(|s| (s[0] - s[1]).abs() < 0.1));
        }
        assert!(kick.iter().zip(pop).any(|(a, b)| (a - b).abs() > 0.5));
    }

    #[test]
    fn interleaved_blocks_preserve_every_bit_and_stop_at_hit_end() {
        let mut kick = KICK.start();
        let mut pop = POP.start();
        let mut k = vec![f32::NAN; KICK.frames + 129];
        let mut p = k.clone();
        for (a, b) in k.chunks_mut(127).zip(p.chunks_mut(127)) {
            kick.render(&mut []);
            kick.render(&mut a[..1]);
            pop.render(b);
            kick.render(&mut a[1..]);
        }
        for (hit, actual) in [(KICK, k), (POP, p)] {
            let mut expected = render(hit);
            expected.resize(actual.len(), 0.0);
            assert_bits(&actual, &expected);
        }
    }

    fn assert_bits(actual: &[f32], expected: &[f32]) {
        assert_eq!(actual.len(), expected.len());
        for (i, (a, b)) in actual.iter().zip(expected).enumerate() {
            assert_eq!(a.to_bits(), b.to_bits(), "frame {i}: {a} vs {b}");
        }
    }

    #[test]
    fn early_release_fades_from_current_gain_even_during_attack() {
        for (hit, fade) in [(KICK, 1200), (POP, 576)] {
            let dry = render(hit);
            for gate in [0, 1, 7, 139] {
                let mut voice = hit.start();
                let mut out = vec![f32::NAN; gate + fade + 23];
                voice.render(&mut out[..gate]);
                voice.release();
                voice.render(&mut out[gate..]);
                assert_bits(&out[..=gate], &dry[..=gate]);
                let gain = hit.gain(gate);
                let mut body = hit.start().body;
                for _ in 0..gate {
                    body.next();
                }
                for i in 0..fade {
                    let expected = body.next() * gain * (1.0 - i as f64 / fade as f64);
                    assert!(
                        (out[gate + i] as f64 - expected).abs() < 1e-7,
                        "gate {gate}, release frame {i}"
                    );
                }
                assert!(out[gate + fade..].iter().all(|&x| x == 0.0));
            }
        }
    }

    #[test]
    fn retrigger_resets_voice_and_keeps_independent_releasing_tail() {
        for hit in [KICK, POP] {
            let fresh = render(hit);
            for gate in [0, 7, 131, hit.frames - 17, hit.frames + 1] {
                let mut voice = hit.start();
                let mut reference = hit.start();
                let mut prefix = vec![0.0; gate];
                voice.render(&mut prefix);
                reference.render(&mut prefix);
                reference.release();
                let mut expected = vec![f32::NAN; hit.frames];
                reference.render(&mut expected);
                let mut tail = voice.retrigger();
                let mut new = vec![f32::NAN; hit.frames];
                let mut old = new.clone();
                let mut offset = 0;
                for size in [0, 1, 113, 17, 128, 389].into_iter().cycle() {
                    let end = (offset + size).min(hit.frames);
                    voice.render(&mut new[offset..end]);
                    tail.render(&mut old[offset..end]);
                    offset = end;
                    if offset == hit.frames {
                        break;
                    }
                }
                assert_bits(&new, &fresh);
                assert_bits(&old, &expected);
                if gate == hit.frames - 17 {
                    assert_bits(&old[..17], &fresh[gate..]);
                    assert!(old[17..].iter().all(|&x| x == 0.0));
                }
            }
        }
    }

    #[test]
    fn repeated_release_and_retrigger_during_fade_do_not_restart_tail() {
        for hit in [KICK, POP] {
            let mut voice = hit.start();
            let mut reference = hit.start();
            for v in [&mut voice, &mut reference] {
                v.render(&mut [0.0; 137]);
                v.release();
            }
            let mut expected = [f32::NAN; 1300];
            reference.render(&mut expected);
            let mut actual = [f32::NAN; 1300];
            voice.render(&mut actual[..51]);
            voice.release();
            let mut tail = voice.retrigger();
            tail.render(&mut actual[51..]);
            assert_bits(&actual, &expected);
            voice.render(&mut actual);
            assert_bits(&actual, &render(hit)[..1300]);
        }
    }
}
