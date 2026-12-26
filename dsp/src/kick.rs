//! Purpose: describe the strong kick as a patch.

use crate::patch::{Input::*, KeySpeed, Osc, Part, Pitch, Stage};
use crate::percussion::KICK;
use std::sync::Arc;

/// Matches the 20 to 200 ms loudness of the undriven kick at drive 6.
const LEVEL: f64 = 0.318_160_686;

/// Parts and the index of the output. Ignores the note's pitch and rings for 400 ms, or until the note ends.
pub fn strong_kick() -> (Vec<Part>, usize) {
    let to = |ms, to| Stage { ms, to, bend: 0.0 };
    let parts = vec![
        Part::Curve(Arc::new(KICK.pitch())),
        Part::Fade { start: Fixed(0.85), end: Fixed(0.0), ms: Fixed(1000.0 / 14.0) },
        Part::Envelope { stages: vec![to(0.32, 1.0), to(374.66, 1.0), to(25.0, 0.0)], release: to(25.0, 0.0), level: From(1), key_speed: KeySpeed::NONE },
        Part::Osc(Osc { pitch: Pitch::Hz(From(0)), level: From(2), ..Osc::default() }),
        Part::Drive { input: From(3), drive: Fixed(6.0), level: Fixed(LEVEL) },
    ];
    (parts, 4)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::patch::Patch;
    use crate::percussion::SAMPLE_RATE;

    #[test]
    fn patch_matches_the_strong_kick() {
        let mut dry = vec![0f32; KICK.frames()];
        KICK.start().render(&mut dry);
        let body = SAMPLE_RATE / 50..SAMPLE_RATE / 5;
        let energy = |f: &dyn Fn(f64) -> f64| dry[body.clone()].iter().map(|&x| f(x.into()).powi(2)).sum::<f64>();
        let level = (energy(&|x| x) / energy(&|x| (6.0 * x).tanh())).sqrt();
        assert!((level - LEVEL).abs() < 1e-7, "level should be {level}");

        let (parts, output) = strong_kick();
        let mut patch = Patch::new(&parts, output, SAMPLE_RATE as f64).unwrap();
        let mut note = patch.note();
        let mut got = vec![0.0; KICK.frames()];
        patch.start(&mut note, 1.0);
        patch.render(&mut note, &mut got);
        let worst = |range: std::ops::Range<usize>| {
            range.map(|i| (got[i] - level * (6.0 * f64::from(dry[i])).tanh()).abs()).fold(0.0, f64::max)
        };
        let (attack, rest) = (worst(0..16), worst(16..got.len()));
        assert!(attack < 0.004, "attack differs by {attack}");
        assert!(rest < 1e-7, "body differs by {rest}");
    }
}
