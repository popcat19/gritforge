//! Purpose: a filter whose cutoff can move every sample without clicks or blowing up.

use std::f64::consts::{PI, TAU};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Pass {
    /// Keeps what is below the cutoff, 12 dB per octave.
    Low,
    /// Keeps what is around the cutoff, at full level right on it.
    Band,
    /// Keeps what is above the cutoff, 12 dB per octave.
    High,
    /// A gentle low pass, 6 dB per octave. Ignores resonance and turns itself off near the top.
    Soft,
}

/// State variable filter after Andrew Simper, "Solving the continuous SVF equations", 2013.
#[derive(Clone, Copy)]
pub struct Filter {
    memory: [f64; 2],
    hz: f64,
    resonance: f64,
    /// `Pass::Soft` uses only the first.
    factors: [f64; 3],
    damping: f64,
}

impl Filter {
    pub const NEW: Filter = Filter { memory: [0.0; 2], hz: f64::NAN, resonance: f64::NAN, factors: [0.0; 3], damping: 0.0 };

    fn tune(&mut self, pass: Pass, hz: f64, resonance: f64, sample_rate: f64) {
        (self.hz, self.resonance) = (hz, resonance);
        if pass == Pass::Soft {
            self.factors[0] = (TAU * hz.max(0.0) / sample_rate).min(1.0);
            return;
        }
        let g = (PI * (hz / sample_rate).clamp(1e-5, 0.49)).tan();
        self.damping = 1.0 / resonance.clamp(0.05, 50.0);
        let first = 1.0 / (1.0 + g * (g + self.damping));
        self.factors = [first, g * first, g * g * first];
    }

    /// Nothing is left ringing.
    pub fn is_still(&self) -> bool {
        self.memory == [0.0; 2]
    }

    /// `resonance` is Q, from 0.05 to 50. 0.707 is flat.
    #[inline(always)]
    pub fn next(&mut self, pass: Pass, input: f64, hz: f64, resonance: f64, sample_rate: f64) -> f64 {
        if hz != self.hz || resonance != self.resonance {
            self.tune(pass, hz, resonance, sample_rate);
        }
        let [a1, a2, a3] = self.factors;
        let [m1, m2] = self.memory;
        if pass == Pass::Soft {
            let v = m1 + (input - m1) * a1;
            self.memory[0] = settle(v);
            return v;
        }
        let v3 = input - m2;
        let band = a1 * m1 + a2 * v3;
        let low = m2 + a2 * m1 + a3 * v3;
        self.memory = [settle(2.0 * band - m1), settle(2.0 * low - m2)];
        match pass {
            Pass::Low => low,
            Pass::Band => self.damping * band,
            _ => input - self.damping * band - low,
        }
    }
}

/// Subnormal numbers are slow on many CPUs, and one bad input must not stick.
#[inline(always)]
pub(crate) fn settle(v: f64) -> f64 {
    if v.is_finite() && v.abs() > 1e-30 { v } else { 0.0 }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    const SR: f64 = 48_000.0;
    const ALL: [Pass; 4] = [Pass::Low, Pass::Band, Pass::High, Pass::Soft];

    fn gain(pass: Pass, cutoff: f64, resonance: f64, hz: f64) -> f64 {
        let mut filter = Filter::NEW;
        let out: Vec<f64> = (0..48_000).map(|i| filter.next(pass, (TAU * hz * i as f64 / SR).sin(), cutoff, resonance, SR)).collect();
        (out[24_000..].iter().map(|v| v * v).sum::<f64>() / 12_000.0).sqrt()
    }

    #[test]
    fn each_pass_keeps_its_side_of_the_cutoff() {
        let q = std::f64::consts::FRAC_1_SQRT_2;
        for (pass, below, at, above) in [
            (Pass::Low, 1.0, q, 0.0625),
            (Pass::High, 0.0625, q, 1.0),
            (Pass::Band, 0.36, 1.0, 0.36),
            (Pass::Soft, 0.97, q, 0.24),
        ] {
            for (hz, expected) in [(250.0, below), (1_000.0, at), (4_000.0, above)] {
                let got = gain(pass, 1_000.0, q, hz);
                assert!((got - expected).abs() < 0.03, "{pass:?} at {hz} Hz: {got}");
            }
        }
        assert!((gain(Pass::Low, 1_000.0, 8.0, 1_000.0) - 8.0).abs() < 0.05);
    }

    #[test]
    fn a_wide_open_soft_pass_changes_nothing() {
        let mut filter = Filter::NEW;
        for v in [0.3, -1.0, 0.9] {
            assert!((filter.next(Pass::Soft, v, SR, 0.7, SR) - v).abs() < 1e-15);
        }
    }

    #[test]
    fn a_moving_cutoff_adds_no_jumps() {
        for pass in ALL {
            let mut filter = Filter::NEW;
            let mut last = 0.0;
            let mut biggest: f64 = 0.0;
            for i in 0..48_000 {
                let t = i as f64 / SR;
                let hz = 1_100.0 * 5.5f64.powf((TAU * 5.0 * t).sin());
                let out = filter.next(pass, (TAU * 100.0 * t).sin(), hz, 0.7, SR);
                if i > 0 {
                    biggest = biggest.max((out - last).abs());
                }
                last = out;
            }
            // The 100 Hz tone itself moves 0.013 per sample.
            assert!(biggest < 0.02, "{pass:?} jumped {biggest}");
        }
    }

    proptest! {
        #[test]
        fn wild_knobs_never_blow_up(
            knobs in proptest::collection::vec((-1.0f64..1.0, prop_oneof![-10.0f64..60_000.0, any::<f64>()], prop_oneof![0.0f64..60.0, any::<f64>()]), 1..400),
        ) {
            for pass in ALL {
                let mut filter = Filter::NEW;
                for &(input, hz, resonance) in &knobs {
                    let out = filter.next(pass, input, hz, resonance, SR);
                    prop_assert!(out.is_finite() && out.abs() < 1_000.0, "{pass:?} gave {out}");
                }
                for _ in 0..200_000 {
                    filter.next(pass, 0.0, 1_000.0, 0.7, SR);
                }
                prop_assert_eq!(filter.memory, [0.0; 2]);
            }
        }
    }
}
