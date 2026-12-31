//! Purpose: read a patch from the flat list of numbers written by src/patch.ts.
//! Layout: output part, then every part as a tag and its fields. An input is two numbers, a kind and a value.

use crate::filter::Pass;
use crate::patch::{Input, KeySpeed, Osc, Part, Pitch, Shape, Stage};
use crate::pitch::{Interpolation, PitchCurve};
use std::sync::Arc;

struct Reader<'a>(&'a [f64]);

impl Reader<'_> {
    fn number(&mut self) -> Option<f64> {
        let (&first, rest) = self.0.split_first()?;
        self.0 = rest;
        Some(first)
    }

    fn index(&mut self) -> Option<usize> {
        let v = self.number()?;
        (v >= 0.0 && v <= u32::MAX as f64 && v.fract() == 0.0).then_some(v as usize)
    }

    fn input(&mut self) -> Option<Input> {
        match self.index()? {
            0 => Some(Input::Fixed(self.number()?)),
            1 => Some(Input::From(self.index()?)),
            2 => Some(Input::Previous(self.index()?)),
            _ => None,
        }
    }

    fn stage(&mut self) -> Option<Stage> {
        Some(Stage { ms: self.number()?, to: self.number()?, bend: self.number()? })
    }

    /// A count, then that many items. A wrong count runs out of numbers, so it cannot reserve memory.
    fn list<T>(&mut self, item: impl Fn(&mut Self) -> Option<T>) -> Option<Vec<T>> {
        let count = self.index()?;
        (0..count).map(|_| item(self)).collect()
    }

    fn part(&mut self) -> Option<Part> {
        Some(match self.index()? {
            0 => Part::Osc(Osc {
                shape: match self.index()? {
                    0 => Shape::Sine,
                    1 => Shape::Saw,
                    2 => Shape::Pulse { width: self.input()? },
                    3 => Shape::Table(self.list(Self::number)?.into()),
                    4 => Shape::smooth(&self.list(Self::number)?),
                    _ => return None,
                },
                pitch: match self.index()? {
                    0 => Pitch::Ratio(self.input()?),
                    1 => Pitch::Hz(self.input()?),
                    _ => return None,
                },
                phase: self.input()?,
                feedback: self.input()?,
                feedback_average: self.index()? == 1,
                level: self.input()?,
            }),
            1 => Part::Fade { start: self.input()?, end: self.input()?, ms: self.input()? },
            2 => Part::Envelope {
                stages: self.list(Self::stage)?,
                release: self.stage()?,
                level: self.input()?,
                key_speed: KeySpeed { hz: self.number()?, power: self.number()? },
            },
            3 => Part::Drive { input: self.input()?, drive: self.input()?, level: self.input()? },
            4 => Part::Mix(self.list(|r| Some((r.input()?, r.input()?)))?),
            5 => {
                let mode = match self.index()? {
                    0 => Interpolation::LinearHz,
                    1 => Interpolation::LinearSemitones,
                    _ => return None,
                };
                let points = self.list(|r| Some((r.number()?, r.number()?)))?;
                Part::Curve(Arc::new(PitchCurve::new(&points, mode)?))
            }
            6 => Part::Twang { speed: self.input()?, level: self.input()? },
            7 => Part::KeyLevel { hz: self.number()?, power: self.number()? },
            8 => Part::Noise { seed: self.index()? as u32 },
            9 => Part::Random { seed: self.index()? as u32 },
            10 => {
                let pass = match self.index()? {
                    0 => Pass::Low,
                    1 => Pass::Band,
                    2 => Pass::High,
                    3 => Pass::Soft,
                    _ => return None,
                };
                Part::Filter { pass, input: self.input()?, hz: self.input()?, resonance: self.input()? }
            }
            11 => {
                // 0 holds the last value, anything else is one more than the value to return to.
                let repeat = self.index()?.checked_sub(1);
                Part::Steps { repeat, ms: self.number()?, values: self.list(Self::number)?.into() }
            }
            12 => Part::Sound,
            13 => Part::Delay { ms: self.number()?, input: self.input()? },
            _ => return None,
        })
    }
}

/// Parts and the index of the output, or `None` when the numbers are malformed. `Patch::new` checks the wiring.
pub fn read(numbers: &[f64]) -> Option<(Vec<Part>, usize)> {
    let mut reader = Reader(numbers);
    let output = reader.index()?;
    let mut parts = Vec::new();
    while !reader.0.is_empty() {
        parts.push(reader.part()?);
    }
    Some((parts, output))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::patch::Patch;
    use proptest::prelude::*;

    fn play(parts: &[Part], output: usize) -> Vec<f64> {
        let mut patch = Patch::new(parts, output, 48_000.0).unwrap();
        let mut note = patch.note();
        let mut out = vec![0.0; 2_000];
        patch.start(&mut note, 220.0);
        patch.render(&mut note, &mut out);
        out
    }

    #[test]
    fn saw_and_pulse_read_back_as_written() {
        let numbers = [
            2.0, // output
            0.0, 1.0, 0.0, 0.0, 2.0, 0.0, 0.1, 0.0, 0.2, 0.0, 0.0, 0.5, // saw at ratio 2
            0.0, 2.0, 0.0, 0.3, 1.0, 0.0, 330.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, // pulse at 330 Hz, phase from the saw
            4.0, 2.0, 1.0, 0.0, 0.0, 0.7, 2.0, 1.0, 0.0, 0.4, // mix with the last pulse sample
        ];
        let (parts, output) = read(&numbers).unwrap();
        let fixed = Input::Fixed;
        let expected = [
            Part::Osc(Osc { shape: Shape::Saw, pitch: Pitch::Ratio(fixed(2.0)), phase: fixed(0.1), feedback: fixed(0.2), feedback_average: false, level: fixed(0.5) }),
            Part::Osc(Osc { shape: Shape::Pulse { width: fixed(0.3) }, pitch: Pitch::Hz(fixed(330.0)), phase: Input::From(0), ..Osc::default() }),
            Part::Mix(vec![(Input::From(0), fixed(0.7)), (Input::Previous(1), fixed(0.4))]),
        ];
        assert_eq!(play(&parts, output), play(&expected, 2));
        for end in [0, 5, 20, numbers.len() - 1] {
            assert!(read(&numbers[..end]).is_none());
        }
    }

    proptest! {
        #[test]
        fn any_numbers_are_read_or_refused_without_a_panic(
            numbers in proptest::collection::vec(
                prop_oneof![8 => (0u8..12).prop_map(f64::from), 1 => any::<f64>(), 1 => Just(4_294_967_295.0)], 0..60
            ),
        ) {
            if let Some((parts, output)) = read(&numbers) {
                if let Ok(mut patch) = Patch::new(&parts, output, 48_000.0) {
                    let (mut note, mut out) = (patch.note(), [0.0; 200]);
                    patch.start(&mut note, 220.0);
                    patch.render(&mut note, &mut out);
                    prop_assert!(out.iter().all(|v| v.is_finite()));
                }
            }
        }
    }
}
