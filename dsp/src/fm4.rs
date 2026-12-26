//! Purpose: describe a 4-operator FM sound with feedback as a patch.

use crate::patch::{Input, Input::*, KeySpeed, Osc, Part, Pitch, Stage};

/// Parts and the index of the output. Two modulator and carrier pairs: a growling body and a short bright attack.
pub fn fm4() -> (Vec<Part>, usize) {
    let stage = |ms, to, bend| Stage { ms, to, bend };
    let sine = |ratio, phase: Input, level: Input, feedback| {
        Part::Osc(Osc { pitch: Pitch::Ratio(Fixed(ratio)), phase, level, feedback: Fixed(feedback), ..Osc::default() })
    };
    let fade = |start, end, ms| Part::Fade { start: Fixed(start), end: Fixed(end), ms: Fixed(ms) };
    let parts = vec![
        fade(2.6, 0.7, 180.0),
        sine(1.0, Fixed(0.0), From(0), 0.45),
        sine(1.0, From(1), Fixed(1.0), 0.0),
        fade(1.8, 0.0, 35.0),
        sine(7.0, Fixed(0.0), From(3), 0.0),
        sine(2.003, From(4), Fixed(1.0), 0.0),
        Part::Envelope {
            stages: vec![stage(1.0, 1.0, 0.0), stage(700.0, 0.35, -4.0)],
            release: stage(60.0, 0.0, -4.0),
            level: Fixed(1.0),
            key_speed: KeySpeed::NONE,
        },
        fade(0.4, 0.12, 120.0),
        Part::Mix(vec![(From(2), Fixed(0.7)), (From(5), From(7))]),
        Part::Mix(vec![(From(8), From(6))]),
    ];
    (parts, 9)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::patch::Patch;

    fn play(parts: &[Part], output: usize, freq: f64) -> Vec<f64> {
        let mut patch = Patch::new(parts, output, 48_000.0).unwrap();
        let mut note = patch.note();
        let mut out = vec![0.0; 24_000];
        patch.start(&mut note, freq);
        patch.render(&mut note, &mut out);
        out
    }

    #[test]
    fn stays_in_range_across_the_keyboard_and_feedback_is_audible() {
        let (parts, output) = fm4();
        for freq in [27.5, 110.0, 440.0, 1760.0, 4186.0] {
            let peak = play(&parts, output, freq).iter().fold(0.0f64, |p, v| p.max(v.abs()));
            assert!((0.3..=1.2).contains(&peak), "{freq} Hz peaks at {peak}");
        }
        let mut plain = parts.clone();
        if let Part::Osc(osc) = &mut plain[1] {
            osc.feedback = Fixed(0.0);
        }
        let (with, without) = (play(&parts, output, 110.0), play(&plain, output, 110.0));
        let change = with.iter().zip(&without).map(|(a, b)| (a - b).powi(2)).sum::<f64>() / with.iter().map(|v| v * v).sum::<f64>();
        assert!(change > 0.01, "feedback changes only {change} of the energy");
    }
}
