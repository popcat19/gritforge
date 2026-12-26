//! Purpose: describe the JukeBox and Slarmoo's Box 4-operator FM instrument as a patch.
//! Wiring tables and level formulas come from Slarmoo's Box, MIT, see src/modules/jukebox/LICENSE.md.

use crate::patch::{Input, Input::*, Osc, Part, Pitch, Stage};
use std::f64::consts::TAU;

pub const PARAMS: usize = 14;

/// Carrier count, the carrier each operator is tuned with, and the operators that modulate each one.
type Algorithm = (usize, [usize; 4], [&'static [usize]; 4]);

const ALGORITHMS: [Algorithm; 15] = [
    (1, [1, 1, 1, 1], [&[2, 3, 4], &[], &[], &[]]),
    (1, [1, 1, 1, 1], [&[2, 3], &[], &[4], &[]]),
    (1, [1, 1, 1, 1], [&[2], &[3, 4], &[], &[]]),
    (1, [1, 1, 1, 1], [&[2, 3], &[4], &[4], &[]]),
    (1, [1, 1, 1, 1], [&[2], &[3], &[4], &[]]),
    (2, [1, 2, 1, 2], [&[3], &[4], &[], &[]]),
    (2, [1, 2, 2, 2], [&[], &[3, 4], &[], &[]]),
    (2, [1, 2, 2, 2], [&[], &[3], &[4], &[]]),
    (2, [1, 2, 2, 2], [&[3], &[3], &[4], &[]]),
    (2, [1, 2, 2, 2], [&[3, 4], &[3, 4], &[], &[]]),
    (3, [1, 2, 3, 3], [&[], &[], &[4], &[]]),
    (3, [1, 2, 3, 3], [&[4], &[4], &[4], &[]]),
    (4, [1, 2, 3, 4], [&[], &[], &[], &[]]),
    (2, [1, 2, 1, 2], [&[2, 3], &[4], &[], &[]]),
    (3, [1, 2, 3, 3], [&[2, 3, 4], &[3, 4], &[4], &[]]),
];

const FEEDBACKS: [[&[usize]; 4]; 24] = [
    [&[1], &[], &[], &[]],
    [&[], &[2], &[], &[]],
    [&[], &[], &[3], &[]],
    [&[], &[], &[], &[4]],
    [&[1], &[2], &[], &[]],
    [&[], &[], &[3], &[4]],
    [&[1], &[2], &[3], &[]],
    [&[], &[2], &[3], &[4]],
    [&[1], &[2], &[3], &[4]],
    [&[], &[1], &[], &[]],
    [&[], &[], &[1], &[]],
    [&[], &[], &[], &[1]],
    [&[], &[], &[2], &[]],
    [&[], &[], &[], &[2]],
    [&[], &[], &[], &[3]],
    [&[], &[], &[1], &[2]],
    [&[], &[], &[2], &[1]],
    [&[], &[1], &[2], &[3]],
    [&[2], &[1], &[4], &[3]],
    [&[4], &[3], &[2], &[1]],
    [&[2], &[3], &[4], &[1]],
    [&[4], &[1], &[2], &[3]],
    [&[], &[], &[], &[1, 2, 3]],
    [&[1, 2, 3, 4], &[1, 2, 3, 4], &[1, 2, 3, 4], &[1, 2, 3, 4]],
];

/// Semitones each carrier is detuned by.
const DETUNE: [f64; 4] = [0.0, 0.04, -0.073, 0.091];
/// MIDI 16, where notes play at full level. Higher notes lose half their level every four octaves.
const LEVEL_HZ: f64 = 20.601_722_307_054_37;
/// Base FM level, over the engine's own 0.2 gain and centre pan, so a track at gain 1 matches the source mix.
const BASE: f64 = 0.03 * std::f64::consts::SQRT_2 / 0.2;

/// Loudness of an operator slider from 0 to 15. A negative slider flips the wave.
fn slider(v: f64) -> f64 {
    v.signum() * (16f64.powf(v.abs() / 15.0) - 1.0) / 15.0
}

/// Values: algorithm, feedback type (both from 1), feedback amount, four ratios, four levels,
/// twang speed (0 for none), fade in ms, fade out ms.
pub fn fm(v: &[f64; PARAMS]) -> (Vec<Part>, usize) {
    let pick = |v: f64, len: usize| (v as usize).clamp(1, len) - 1;
    let (carriers, tuned_with, modulated_by) = ALGORITHMS[pick(v[0], ALGORITHMS.len())];
    let feedback_from = FEEDBACKS[pick(v[1], FEEDBACKS.len())];
    let feedback = 0.3 * v[2] / 15.0 * TAU;
    let (ratios, sliders) = (&v[3..7], &v[7..11]);

    // Parts 0..4 are the operators. The source engine runs them from the fourth down to the first.
    let mut parts: Vec<Part> = Vec::new();
    let mut phases: Vec<Part> = Vec::new();
    for op in 0..4 {
        let depth = |m: usize| slider(sliders[m]) * TAU * if m < carriers { 1.0 / 256.0 } else { 1.5 };
        let mut wires: Vec<(Input, Input)> = modulated_by[op].iter().map(|m| (From(m - 1), Fixed(depth(m - 1)))).collect();
        let mut own = 0.0;
        if feedback > 0.0 {
            for source in feedback_from[op].iter().map(|s| s - 1) {
                match source.cmp(&op) {
                    std::cmp::Ordering::Equal => own = feedback,
                    std::cmp::Ordering::Less => wires.push((Previous(source), Fixed(feedback))),
                    std::cmp::Ordering::Greater => wires.push((From(source), Fixed(feedback))),
                }
            }
        }
        let phase = if wires.is_empty() { Fixed(0.0) } else { From(4 + phases.len()) };
        if !wires.is_empty() {
            phases.push(Part::Mix(wires));
        }
        let ratio = ratios[op] * 2f64.powf(DETUNE[tuned_with[op] - 1] / 12.0);
        parts.push(Part::Osc(Osc { pitch: Pitch::Ratio(Fixed(ratio)), phase, feedback: Fixed(own), ..Osc::default() }));
    }
    parts.extend(phases);

    let total: f64 = sliders[..carriers].iter().map(|&s| slider(s).abs()).sum();
    let plain: f64 = sliders[carriers..].iter().map(|s| 1.0 - (s.abs() / 15.0).min(1.0)).product();
    let boost = plain * (2f64.powf(2.0 - 1.4 * v[2] / 15.0) - 1.0) / 3.0 * (1.0 - ((total - 1.0) / 2.0).clamp(0.0, 1.0));
    let level = BASE * (1.0 + 3.0 * boost);

    let next = parts.len();
    let to = |ms, to, bend| Stage { ms, to, bend };
    parts.push(Part::KeyLevel { hz: LEVEL_HZ, power: -0.25 });
    parts.push(Part::Twang { speed: Fixed(v[11]), level: From(next) });
    parts.push(Part::Envelope { stages: vec![to(v[12], 1.0, 0.0)], release: to(v[13], 0.0, -1.2), level: From(next + 1) });
    let outputs = (0..carriers).map(|c| (From(c), Fixed(level * slider(sliders[c]) * 2f64.powf(-DETUNE[c] / 48.0))));
    parts.push(Part::Mix(outputs.collect()));
    parts.push(Part::Mix(vec![(From(next + 3), From(next + 2))]));
    (parts, next + 4)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::patch::Patch;

    #[test]
    fn every_algorithm_and_feedback_loads_and_stays_finite() {
        for algorithm in 1..=ALGORITHMS.len() {
            for feedback in 1..=FEEDBACKS.len() {
                let v = [algorithm as f64, feedback as f64, 9.0, 1.0, 2.0, 3.0, 7.0, 15.0, 9.0, -4.0, 2.0, 4.0, 0.0, 47.0];
                let (parts, output) = fm(&v);
                let mut patch = Patch::new(&parts, output, 48_000.0).unwrap();
                let mut note = patch.note();
                let mut out = [0.0; 512];
                patch.start(&mut note, 220.0);
                patch.render(&mut note, &mut out);
                assert!(out.iter().all(|v| v.is_finite()) && out.iter().any(|v| v.abs() > 0.01));
            }
        }
    }
}
