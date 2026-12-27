//! Purpose: run an oscillator through its cycles and draw the wave shapes.

use crate::poly_blep;
use std::f64::consts::TAU;

#[derive(Clone, Copy, PartialEq)]
pub enum Feedback {
    Off,
    Last,
    /// The average of the last two outputs.
    Average,
}

pub struct Knobs<'a> {
    pub pitch: &'a [f64],
    pub phase: &'a [f64],
    pub level: &'a [f64],
    pub feedback: &'a [f64],
}

/// `wave` takes radians, cycles per sample and the index in this chunk.
#[inline(always)]
pub fn oscillate(
    dest: &mut [f64],
    knobs: Knobs,
    scale: f64,
    feedback: Feedback,
    cycles: &mut f64,
    last: &mut [f64; 2],
    wave: impl Fn(f64, f64, usize) -> f64,
) {
    for (i, out) in dest.iter_mut().enumerate() {
        let step = knobs.pitch[i] * scale;
        let mut radians = TAU * *cycles + knobs.phase[i];
        // Reading `last` makes each sample wait for the one before, so skip it when unused.
        match feedback {
            Feedback::Off => {}
            Feedback::Last => radians += knobs.feedback[i] * last[0],
            Feedback::Average => radians += knobs.feedback[i] * 0.5 * (last[0] + last[1]),
        }
        *out = finite(knobs.level[i] * wave(radians, step, i));
        if feedback != Feedback::Off {
            *last = [*out, last[0]];
        }
        *cycles = finite((*cycles + step).fract());
    }
}

#[inline(always)]
pub fn saw(cycles: f64, step: f64) -> f64 {
    let t = cycles - cycles.floor();
    2.0 * t - 1.0 - poly_blep(t, step.abs().min(0.5))
}

#[inline(always)]
pub fn pulse(cycles: f64, step: f64, width: f64) -> f64 {
    let width = width.clamp(0.01, 0.99);
    (saw(cycles - width, step) - saw(cycles, step)) / (2.0 * width.max(1.0 - width))
}

#[inline(always)]
pub fn table(values: &[f64], cycles: f64) -> f64 {
    // The nudge keeps rounding from repeating a value when one is read per sample.
    let at = (cycles - cycles.floor()) * values.len() as f64 + 1e-6;
    values[at as usize % values.len()]
}

/// `sums` holds the running total before each value, then the total of all.
#[inline(always)]
pub fn smooth_table(sums: &[f64], cycles: f64, step: f64) -> f64 {
    let count = sums.len() - 1;
    let start = cycles - cycles.floor();
    let total = |cycles: f64| {
        let at = (cycles - cycles.floor()) * count as f64;
        let i = (at as usize).min(count - 1);
        cycles.floor() * sums[count] + sums[i] + (sums[i + 1] - sums[i]) * (at - i as f64)
    };
    // Below this the difference would be mostly rounding.
    let step = if step.abs() < 1e-7 { 1e-7 } else { step };
    (total(start + step) - total(start)) / (step * count as f64)
}

#[inline(always)]
pub fn finite(v: f64) -> f64 {
    if v.is_finite() { v } else { 0.0 }
}
