//! Purpose: pitch and volume that move while a note plays.

use std::f64::consts::TAU;
use std::ops::Range;

/// Numbers per move: event, kind, samples from the start of the note, then two values.
pub const MOVE_STRIDE: usize = 5;
pub const BEND: f64 = 0.0;
const VOLUME: f64 = 1.0;
pub const VIBRATO: f64 = 2.0;

/// The numbers of one event after another.
pub fn by_event(numbers: &[f64]) -> impl Iterator<Item = &[f64]> {
    let mut rest = &numbers[..numbers.len() / MOVE_STRIDE * MOVE_STRIDE];
    std::iter::from_fn(move || {
        let event = *rest.first()?;
        let rows = rest.chunks_exact(MOVE_STRIDE).take_while(|m| m[0].to_bits() == event.to_bits()).count();
        let (run, after) = rest.split_at(rows * MOVE_STRIDE);
        rest = after;
        Some(run)
    })
}

const MAX_SEMITONES: f64 = 240.0;

/// The value reached at a time. Two points at one time make a jump.
#[derive(Clone, Copy)]
struct Point {
    at: f64,
    to: f64,
}

#[derive(Clone, Copy)]
struct Vibrato {
    at: f64,
    /// Cycles per sample.
    speed: f64,
    /// Semitones to either side.
    depth: f64,
    /// Cycles already done when this one takes over.
    done: f64,
}

#[derive(Clone, Default)]
struct NoteMoves {
    bend: Range<usize>,
    volume: Range<usize>,
    vibrato: Range<usize>,
}

impl NoteMoves {
    fn bends(&self) -> bool {
        !self.bend.is_empty() || !self.vibrato.is_empty()
    }
}

/// How far a voice without its own state has turned, kept so a bent note need not start over every block.
#[derive(Clone, Copy, Default)]
struct Turned {
    at: usize,
    samples: f64,
}

#[derive(Default)]
pub struct Moves {
    points: Vec<Point>,
    vibratos: Vec<Vibrato>,
    /// One per event, or empty when no note moves.
    notes: Vec<NoteMoves>,
    turned: Vec<Turned>,
}

/// Fills `out` with the value from sample `from` on: straight lines between points, starting at `start`.
fn follow(points: &[Point], start: f64, from: usize, out: &mut [f64]) {
    let mut next = points.partition_point(|p| p.at <= from as f64);
    let mut i = 0;
    while i < out.len() {
        let before = if next > 0 { points[next - 1] } else { Point { at: 0.0, to: start } };
        let Some(&after) = points.get(next) else {
            out[i..].fill(before.to);
            return;
        };
        let until = ((after.at.ceil() as usize).saturating_sub(from)).min(out.len());
        let slope = (after.to - before.to) / (after.at - before.at);
        for (k, v) in out.iter_mut().enumerate().take(until).skip(i) {
            *v = before.to + slope * ((from + k) as f64 - before.at);
        }
        i = until.max(i);
        while points.get(next).is_some_and(|p| p.at <= (from + i) as f64) {
            next += 1;
        }
    }
}

impl Moves {
    /// Moves of one note must follow each other, ordered by kind and then time. Unusable ones are left out.
    pub fn new(numbers: &[f64], events: usize, sample_rate: f64) -> Moves {
        let mut moves = Moves::default();
        if numbers.len() < MOVE_STRIDE {
            return moves;
        }
        moves.notes = vec![NoteMoves::default(); events];
        moves.turned = vec![Turned::default(); events];
        for m in numbers.chunks_exact(MOVE_STRIDE) {
            let &[event, kind, at, a, b] = m else { continue };
            if !m.iter().all(|v| v.is_finite()) || at < 0.0 {
                continue;
            }
            let Some(note) = moves.notes.get_mut(event as usize) else { continue };
            if kind == VIBRATO {
                let list = &mut note.vibrato;
                if list.start == list.end {
                    *list = moves.vibratos.len()..moves.vibratos.len();
                }
                let last = moves.vibratos[list.clone()].last();
                if list.end == moves.vibratos.len() && last.is_none_or(|v| v.at <= at) {
                    let done = last.map_or(0.0, |v| v.done + (at - v.at) * v.speed);
                    moves.vibratos.push(Vibrato { at, speed: a / sample_rate, depth: b, done });
                    list.end += 1;
                }
                continue;
            }
            let (list, to) = if kind == BEND {
                (&mut note.bend, a.clamp(-MAX_SEMITONES, MAX_SEMITONES))
            } else if kind == VOLUME {
                (&mut note.volume, a.max(0.0))
            } else {
                continue;
            };
            if list.start == list.end {
                *list = moves.points.len()..moves.points.len();
            }
            if list.end == moves.points.len() && moves.points[list.clone()].last().is_none_or(|p| p.at <= at) {
                moves.points.push(Point { at, to });
                list.end += 1;
            }
        }
        moves
    }

    /// Fills `out` with how loud the note is from sample `from` on, or returns false when that never changes.
    pub fn volume(&self, event: usize, from: usize, out: &mut [f64]) -> bool {
        match self.notes.get(event) {
            Some(note) if !note.volume.is_empty() => {
                follow(&self.points[note.volume.clone()], 1.0, from, out);
                true
            }
            _ => false,
        }
    }

    /// Whether anything changes inside the note.
    pub fn moves(&self, event: usize) -> bool {
        self.notes.get(event).is_some_and(|note| note.bends() || !note.volume.is_empty())
    }

    pub fn bends(&self, event: usize) -> bool {
        self.notes.get(event).is_some_and(NoteMoves::bends)
    }

    /// Fills `out` with what to multiply the note's frequency by from sample `from` on. False when it never changes.
    pub fn pitch(&self, event: usize, from: usize, out: &mut [f64]) -> bool {
        let Some(note) = self.notes.get(event).filter(|note| note.bends()) else { return false };
        follow(&self.points[note.bend.clone()], 0.0, from, out);
        let vibratos = &self.vibratos[note.vibrato.clone()];
        let mut next = vibratos.partition_point(|v| v.at <= from as f64);
        let (mut semitones, mut factor) = (0.0, 1.0);
        for (i, v) in out.iter_mut().enumerate() {
            let at = (from + i) as f64;
            while vibratos.get(next).is_some_and(|v| v.at <= at) {
                next += 1;
            }
            if let Some(vibrato) = next.checked_sub(1).map(|n| vibratos[n]) {
                *v += vibrato.depth * (TAU * (vibrato.done + (at - vibrato.at) * vibrato.speed)).sin();
            }
            if *v != semitones {
                semitones = *v;
                factor = (semitones.clamp(-MAX_SEMITONES, MAX_SEMITONES) / 12.0).exp2();
            }
            *v = factor;
        }
        true
    }

    /// Like `pitch`, but fills `out` with the average since the start of the note.
    /// A voice that works out its phase from frequency times time then lands on the right phase.
    pub fn average_pitch(&mut self, event: usize, from: usize, out: &mut [f64]) -> bool {
        if !self.bends(event) || out.is_empty() {
            return false;
        }
        let mut turned = self.turned[event];
        if turned.at != from {
            turned = Turned::default();
            while turned.at < from {
                let count = out.len().min(from - turned.at);
                self.pitch(event, turned.at, &mut out[..count]);
                turned.samples = out[..count].iter().fold(turned.samples, |sum, v| sum + v);
                turned.at += count;
            }
        }
        self.pitch(event, from, out);
        for v in out.iter_mut() {
            let now = *v;
            if turned.at > 0 {
                *v = turned.samples / turned.at as f64;
            }
            turned.samples += now;
            turned.at += 1;
        }
        self.turned[event] = turned;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f64 = 48_000.0;

    #[test]
    fn values_run_straight_between_points_and_jump_at_a_shared_time() {
        let moves = Moves::new(
            &[
                [0.0, VOLUME, 4.0, 0.0, 0.0],
                [0.0, VOLUME, 4.0, 1.0, 0.0],
                [0.0, VOLUME, 6.0, 0.5, 0.0],
            ]
            .concat(),
            2,
            SR,
        );
        let mut out = [9.0; 9];
        assert!(moves.volume(0, 0, &mut out));
        assert_eq!(out, [1.0, 0.75, 0.5, 0.25, 1.0, 0.75, 0.5, 0.5, 0.5]);
        assert!(!moves.volume(1, 0, &mut out));
        assert!(!moves.pitch(0, 0, &mut out));
    }

    #[test]
    fn any_block_size_gives_the_same_values() {
        let numbers = [
            [1.0, BEND, 0.0, 12.0, 0.0],
            [1.0, BEND, 90.5, 0.0, 0.0],
            [1.0, BEND, 200.0, -7.0, 0.0],
            [1.0, VIBRATO, 100.0, 300.0, 0.5],
            [1.0, VIBRATO, 250.0, 500.0, 2.0],
        ]
        .concat();
        let mut moves = Moves::new(&numbers, 2, SR);
        let mut whole = [0.0; 400];
        moves.pitch(1, 0, &mut whole);
        assert_eq!(whole[0], 2.0);
        assert!((whole[200] / (-7.0f64 / 12.0).exp2() - 1.0).abs() < 0.03);
        let mut average = [0.0; 400];
        moves.average_pitch(1, 0, &mut average);
        for size in [1, 7, 64] {
            for (n, expected) in whole.chunks(size).enumerate() {
                let mut part = vec![0.0; expected.len()];
                moves.pitch(1, n * size, &mut part);
                assert_eq!(part, expected);
                moves.average_pitch(1, n * size, &mut part);
                assert_eq!(part, average[n * size..][..part.len()]);
            }
        }
        // A jump back starts over and lands on the same values, up to rounding of the sum.
        let mut part = [0.0; 50];
        moves.average_pitch(1, 300, &mut part);
        assert_eq!(part, average[300..350]);
        let turned: f64 = whole[..300].iter().sum();
        assert!((average[300] * 300.0 - turned).abs() < 1e-9);
    }

    #[test]
    fn broken_moves_are_left_out() {
        let numbers = [
            [0.0, BEND, 10.0, f64::NAN, 0.0],
            [0.0, BEND, -1.0, 5.0, 0.0],
            [9.0, BEND, 0.0, 5.0, 0.0],
            [0.0, 7.0, 0.0, 5.0, 0.0],
            [0.0, BEND, 20.0, 1e9, 0.0],
            [0.0, BEND, 10.0, 3.0, 0.0],
        ]
        .concat();
        let moves = Moves::new(&numbers, 1, SR);
        let mut out = [0.0; 40];
        assert!(moves.pitch(0, 0, &mut out));
        assert!(out.iter().all(|v| v.is_finite()));
        assert_eq!(out[39], 2f64.powi(20));
    }
}
