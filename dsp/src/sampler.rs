//! Purpose: play slices of a stereo recording, joined by crossfades that add up to the recording again.

use crate::moves::Moves;
use crate::{event_range, EVENT_STRIDE};

const CROSSFADE_SECONDS: f64 = 0.002;

/// Events carry a slice number instead of a frequency. A reversed slice `n` is written as `-1 - n`.
/// An attack or release that is not finite asks for the crossfade.
pub struct Sampler {
    /// The whole left side, then the whole right side.
    pub data: Vec<f32>,
    slices: usize,
    crossfade: f64,
}

/// The mix a block is added to.
pub struct Mix<'a> {
    pub left: &'a mut [f32],
    pub right: &'a mut [f32],
    pub gains: (f32, f32),
}

impl Sampler {
    pub fn new(slices: usize, sample_rate: f64) -> Sampler {
        Sampler { data: Vec::new(), slices: slices.max(1), crossfade: (CROSSFADE_SECONDS * sample_rate).round().max(1.0) }
    }

    /// Slices of a loop run on into each other, also from the last to the first. A single slice has silence around it.
    fn at(&self, side: &[f32], index: i64) -> f64 {
        let n = side.len() as i64;
        let index = if self.slices > 1 { index.rem_euclid(n) } else { index };
        if (0..n).contains(&index) { side[index as usize] as f64 } else { 0.0 }
    }

    fn read(&self, side: &[f32], position: f64) -> f64 {
        let (whole, t) = (position.floor(), position - position.floor());
        let i = whole as i64;
        let b = self.at(side, i);
        if t == 0.0 {
            return b;
        }
        let (a, c, d) = (self.at(side, i - 1), self.at(side, i + 1), self.at(side, i + 2));
        b + 0.5 * t * (c - a + t * (2.0 * a - 5.0 * b + 4.0 * c - d + t * (3.0 * (b - c) + d - a)))
    }

    /// Adds samples `block.0..block.1` of the song. `volume` and `pitch` are scratch space for one block.
    pub fn render(&self, events: &[f64], moves: &mut Moves, block: (usize, usize), volume: &mut [f64], pitch: &mut [f64], mix: &mut Mix) {
        let frames = self.data.len() / 2;
        if frames == 0 {
            return;
        }
        let (left, right) = self.data.split_at(frames);
        let fade = self.crossfade;
        // Edges that fall between two samples go to the earlier one, as notes at a rounded tempo do.
        let edge = |slice: usize| (slice as f64 * frames as f64 / self.slices as f64 - 0.05).round().max(0.0);
        for (event, e) in events.chunks_exact(EVENT_STRIDE).enumerate() {
            let (start, end) = event_range(e);
            let (place, vel, attack, release) = (e[2], e[3], e[4], e[5]);
            let reverse = place < 0.0;
            let slice = if reverse { -1.0 - place } else { place };
            if end <= start || !(0.0..self.slices as f64).contains(&slice) {
                continue;
            }
            let (first, last) = (edge(slice as usize), edge(slice as usize + 1));
            // The fade in happens before the note, so the hit itself keeps its full force.
            let early = if attack.is_finite() { 0 } else { fade as i64 };
            let from = (block.0 as i64 - start as i64).max(-early);
            let to = end.min(block.1) as i64 - start as i64;
            if from >= to {
                continue;
            }
            let (mut speed_before, mut volume_before) = ([1.0], [1.0]);
            if from < 0 {
                if !moves.average_pitch(event, 0, &mut speed_before) {
                    speed_before = [1.0];
                }
                if !moves.volume(event, 0, &mut volume_before) {
                    volume_before = [1.0];
                }
            }
            let inside = from.max(0) as usize;
            let count = (to.max(0) as usize).saturating_sub(inside);
            let volume = moves.volume(event, inside, &mut volume[..count]).then_some(&volume[..count]);
            let pitch = moves.average_pitch(event, inside, &mut pitch[..count]).then_some(&pitch[..count]);
            for i in from..to {
                let (speed, loud) = if i < 0 {
                    (speed_before[0], volume_before[0])
                } else {
                    let k = i as usize - inside;
                    (pitch.map_or(1.0, |p| p[k]), volume.map_or(1.0, |v| v[k]))
                };
                let (now, played) = (i as f64, i as f64 * speed);
                // A long note stops where its slice does, give or take rounding, or the next hit would sound twice.
                let slice_left = last - first + 0.5 * fade - played;
                if slice_left <= 0.0 {
                    break;
                }
                let note_left = (end - start) as f64 - now;
                let fade_in = if i < 0 {
                    (now + fade) / fade
                } else if attack.is_finite() && attack > 0.0 {
                    now / attack
                } else {
                    1.0
                };
                let fade_out = if !release.is_finite() {
                    note_left / fade
                } else if release > 0.0 {
                    note_left / release
                } else {
                    1.0
                };
                let level = vel * loud * fade_in.min(fade_out).min(slice_left / fade).min(1.0);
                let position = if reverse { last - 1.0 - played } else { first + played };
                let at = (start as i64 + i - block.0 as i64) as usize;
                for (side, out, gain) in [(left, &mut *mix.left, mix.gains.0), (right, &mut *mix.right, mix.gains.1)] {
                    let s = level * self.read(side, position);
                    if s.is_finite() {
                        out[at] += s as f32 * gain;
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::{Engine, Voice, VOICE_SAMPLE};

    const RATE: f64 = 48_000.0;
    const HELD: f64 = f64::INFINITY;

    fn recording(frames: usize) -> Vec<f32> {
        (0..2 * frames).map(|i| ((i * 7919) % 1000) as f32 / 1000.0 - 0.5).collect()
    }

    fn play(slices: f64, data: &[f32], events: &[[f64; 6]], moves: &[f64], total: usize, block: usize) -> (Vec<f32>, Vec<f32>) {
        let mut engine = Engine::new(RATE, block, total);
        let t = engine.add_track(Voice::from_slice(VOICE_SAMPLE, &[slices]), events.len());
        engine.tracks[t].events = events.concat();
        engine.tracks[t].moves = moves.to_vec();
        engine.tracks[t].sampler.as_mut().unwrap().data = data.to_vec();
        let (mut left, mut right) = (Vec::new(), Vec::new());
        for start in (0..total).step_by(block) {
            let n = engine.process(start, block.min(total - start));
            left.extend_from_slice(&engine.out_l[..n]);
            right.extend_from_slice(&engine.out_r[..n]);
        }
        (left, right)
    }

    #[test]
    fn slices_in_order_give_the_recording_back_twice() {
        let data = recording(4_000);
        let events: Vec<_> = (0..8).map(|i| [i as f64 * 1_000.0, (i + 1) as f64 * 1_000.0, (i % 4) as f64, 1.0, HELD, HELD]).collect();
        for block in [100, 256, 8_000] {
            let (left, right) = play(4.0, &data, &events, &[], 8_000, block);
            // The very end has no next slice to fade into.
            for i in 0..7_900 {
                assert!((left[i] - data[i % 4_000]).abs() < 1e-6, "left {i}");
                assert!((right[i] - data[4_000 + i % 4_000]).abs() < 1e-6, "right {i}");
            }
        }
    }

    #[test]
    fn a_long_note_stops_with_its_slice() {
        let (left, _) = play(4.0, &recording(4_000), &[[0.0, 4_000.0, 1.0, 1.0, HELD, HELD]], &[], 4_000, 256);
        assert!(left[..900].iter().any(|v| v.abs() > 0.1));
        assert!(left[1_050..].iter().all(|&v| v == 0.0));
    }

    #[test]
    fn a_reversed_slice_runs_backwards_and_missing_slices_are_silent() {
        let data = recording(4_000);
        let (left, _) = play(4.0, &data, &[[0.0, 1_000.0, -2.0, 1.0, HELD, HELD], [2_000.0, 3_000.0, 9.0, 1.0, HELD, HELD]], &[], 4_000, 256);
        assert!((0..800).all(|i| (left[i] - data[1_999 - i]).abs() < 1e-6));
        assert!(left[1_000..].iter().all(|&v| v == 0.0));
    }

    #[test]
    fn a_bent_slice_plays_faster_the_same_way_in_every_block_size() {
        let data: Vec<f32> = (0..8_000).map(|i| (i % 4_000) as f32 / 4_000.0).collect();
        let events = [[200.0, 1_400.0, 0.0, 1.0, HELD, HELD]];
        let moves = [0.0, 0.0, 0.0, 12.0, 0.0];
        let (whole, _) = play(1.0, &data, &events, &moves, 2_000, 2_000);
        assert!((whole[700] - 1_000.0 / 4_000.0).abs() < 1e-4, "{}", whole[700]);
        for block in [64, 333] {
            assert_eq!(play(1.0, &data, &events, &moves, 2_000, block).0, whole);
        }
    }
}
