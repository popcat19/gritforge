//! Purpose: run a patch over everything a track plays, once per side.

use crate::patch::{Note, Patch};

pub struct Effect {
    patch: Patch,
    sides: [Note; 2],
    sound: Vec<f64>,
    out: Vec<f64>,
    /// Where the next block starts when playing on without a jump.
    next: usize,
}

impl Effect {
    pub fn new(patch: Patch, max_block: usize) -> Effect {
        let mut sides = [patch.note(), patch.note()];
        for side in &mut sides {
            patch.start(side, 0.0);
        }
        Effect { patch, sides, sound: vec![0.0; max_block], out: vec![0.0; max_block], next: 0 }
    }

    /// Forgets what is still sounding when the song jumps.
    pub fn seek(&mut self, start: usize, frames: usize) {
        if start != self.next {
            for side in &mut self.sides {
                self.patch.start(side, 0.0);
            }
        }
        self.next = start + frames;
    }

    /// `side` 0 is left or mono, 1 is right.
    pub fn run(&mut self, side: usize, wave: &mut [f32]) {
        let (sound, out) = (&mut self.sound[..wave.len()], &mut self.out[..wave.len()]);
        for (sound, v) in sound.iter_mut().zip(&*wave) {
            *sound = if v.is_finite() { *v as f64 } else { 0.0 };
        }
        self.patch.render_effect(&mut self.sides[side], sound, out);
        for (v, out) in wave.iter_mut().zip(out) {
            *v = *out as f32;
        }
    }
}
