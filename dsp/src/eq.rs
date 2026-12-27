//! Purpose: a track's EQ, a row of fixed filters over everything the track plays.

use crate::filter::{Filter, Pass};
use std::f64::consts::TAU;

/// Numbers per band: kind, hz, then resonance for the passes or dB for a peak.
pub const BAND_STRIDE: usize = 3;
const LOW_PASS: f64 = 0.0;
const HIGH_PASS: f64 = 1.0;
const PEAK: f64 = 2.0;

struct Band {
    pass: Pass,
    hz: f64,
    resonance: f64,
    /// A peak adds this much of the band to what comes in. `None` for the passes.
    boost: Option<f64>,
    sides: [Filter; 2],
}

/// Sharpness of a peak that is about as wide as its own frequency, however far up it sits, and narrower the more it does.
fn peak_resonance(hz: f64, root: f64, sample_rate: f64) -> f64 {
    let turn = TAU * hz.min(0.49 * sample_rate) / sample_rate;
    root * turn.sin() / (2.0 * (turn / (2.0 * root.max(1.0 / root))).tan())
}

#[derive(Default)]
pub struct Eq {
    bands: Vec<Band>,
    /// Where the next block starts when playing on without a jump.
    next: usize,
}

impl Eq {
    /// Skips bands with unknown kinds or numbers that are not finite.
    pub fn new(spec: &[f64], sample_rate: f64) -> Eq {
        let bands = spec.chunks_exact(BAND_STRIDE).filter(|band| band.iter().all(|v| v.is_finite()));
        let bands = bands.filter_map(|band| {
            let (hz, amount) = (band[1], band[2]);
            let (pass, resonance, boost) = match band[0] {
                LOW_PASS => (Pass::Low, amount, None),
                HIGH_PASS => (Pass::High, amount, None),
                PEAK => {
                    let root = 10f64.powf(amount.clamp(-60.0, 60.0) / 40.0);
                    (Pass::Band, peak_resonance(hz, root, sample_rate), Some(root * root - 1.0))
                }
                _ => return None,
            };
            Some(Band { pass, hz, resonance, boost, sides: [Filter::NEW; 2] })
        });
        Eq { bands: bands.collect(), next: 0 }
    }

    /// Forgets what is still ringing when the song jumps.
    pub fn seek(&mut self, start: usize, frames: usize) {
        if start != self.next {
            for band in &mut self.bands {
                band.sides = [Filter::NEW; 2];
            }
        }
        self.next = start + frames;
    }

    /// `side` 0 is left or mono, 1 is right.
    pub fn run(&mut self, side: usize, wave: &mut [f32], sample_rate: f64) {
        let silent = wave.iter().all(|v| *v == 0.0);
        if silent && self.bands.iter().all(|band| band.sides[side].is_still()) {
            return;
        }
        for v in wave {
            let mut s = if v.is_finite() { *v as f64 } else { 0.0 };
            for band in &mut self.bands {
                let out = band.sides[side].next(band.pass, s, band.hz, band.resonance, sample_rate);
                s = band.boost.map_or(out, |boost| s + boost * out);
            }
            *v = s as f32;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f64 = 48_000.0;

    fn sine(hz: f64) -> Vec<f32> {
        (0..48_000).map(|i| (TAU * hz * i as f64 / SR).sin() as f32).collect()
    }

    fn gain_db(spec: &[f64], hz: f64) -> f64 {
        let mut wave = sine(hz);
        Eq::new(spec, SR).run(0, &mut wave, SR);
        let power = wave[24_000..].iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / 12_000.0;
        10.0 * power.log10()
    }

    #[test]
    fn each_band_changes_its_own_part_of_the_sound() {
        for (spec, below, at, above) in [
            ([0.0, 1_000.0, 0.7071], 0.0, -3.0, -38.0),
            ([1.0, 1_000.0, 0.7071], -36.1, -3.0, 0.0),
            ([2.0, 1_000.0, 12.0], 0.05, 12.0, 0.05),
            ([2.0, 1_000.0, -12.0], -0.05, -12.0, -0.05),
        ] {
            for (hz, expected) in [(125.0, below), (1_000.0, at), (8_000.0, above)] {
                let got = gain_db(&spec, hz);
                assert!((got - expected).abs() < 0.8, "{spec:?} at {hz} Hz: {got} dB");
            }
        }
        // Bands add up, and a broken one is skipped.
        let both = [2.0, 1_000.0, 6.0, 9.0, 1.0, 1.0, 2.0, f64::NAN, 1.0, 2.0, 1_000.0, 6.0];
        assert!((gain_db(&both, 1_000.0) - 12.0).abs() < 0.1);
    }

    #[test]
    fn blocks_do_not_matter_and_a_jump_starts_clean() {
        let spec = [0.0, 300.0, 4.0, 2.0, 2_000.0, 9.0];
        let whole = {
            let mut wave = sine(220.0);
            Eq::new(&spec, SR).run(0, &mut wave, SR);
            wave
        };
        let mut eq = Eq::new(&spec, SR);
        let mut wave = sine(220.0);
        for (i, block) in wave.chunks_mut(128).enumerate() {
            eq.seek(i * 128, block.len());
            eq.run(0, block, SR);
        }
        assert_eq!(wave, whole);
        let mut again = sine(220.0);
        eq.seek(0, again.len());
        eq.run(0, &mut again, SR);
        assert_eq!(again, whole);
    }
}
