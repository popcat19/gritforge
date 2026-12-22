//! Purpose: render kick and pop sine bodies from elapsed-ms pitch curves. LLM-built.

use crate::pitch::{Interpolation, PitchCurve};
use std::f64::consts::TAU;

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
            body: Sine {
                pitch,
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

struct Sine {
    pitch: PitchCurve,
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

pub struct Renderer {
    hit: Hit,
    body: Sine,
}

impl Renderer {
    pub fn render(&mut self, output: &mut [f32]) {
        let active = output.len().min(self.hit.frames - self.body.frame);
        for sample in &mut output[..active] {
            let gain = self.hit.gain(self.body.frame);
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
            pitch,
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
            assert!(actual
                .iter()
                .zip(expected)
                .all(|(a, b)| a.to_bits() == b.to_bits()));
        }
    }
}
