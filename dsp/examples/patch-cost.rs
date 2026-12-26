//! Purpose: time 64 patch notes against the handwritten fm-ratio voice, on one CPU thread.

use gritforge_dsp::patch::{Input, Input::*, Part, Patch};
use gritforge_dsp::{Engine, Voice, EVENT_STRIDE, VOICE_FM_RATIO};
use std::hint::black_box;
use std::time::Instant;

const SR: f64 = 48_000.0;
const BLOCK: usize = 128;
const NOTES: usize = 64;
const TOTAL: usize = 48_000 * 4;

fn report(name: &str, mut block: impl FnMut(usize)) {
    let mut best = f64::MAX;
    for _ in 0..5 {
        let started = Instant::now();
        for at in (0..TOTAL).step_by(BLOCK) {
            block(at);
        }
        best = best.min(started.elapsed().as_secs_f64() * 1000.0 / (TOTAL / BLOCK) as f64);
    }
    println!("{name:<26} {best:.4} ms per block");
}

fn time_patch(name: &str, modulator_phase: Input) {
    let parts = [
        Part::Sine { ratio: Fixed(1.0), phase: From(1), level: Fixed(1.0) },
        Part::Sine { ratio: Fixed(3.0), phase: modulator_phase, level: From(2) },
        Part::Fade { start: Fixed(1.7), end: Fixed(0.085), ms: Fixed(40.0) },
    ];
    let mut patch = Patch::new(&parts, 0, SR).unwrap();
    let mut notes: Vec<_> = (0..NOTES).map(|_| patch.note()).collect();
    let mut one = [0.0; BLOCK];
    let mut mix = [0f32; BLOCK];
    report(name, |at| {
        mix.fill(0.0);
        for (i, note) in notes.iter_mut().enumerate() {
            if at == 0 {
                patch.start(note, 110.0 + i as f64);
            }
            patch.render(note, &mut one);
            for (m, v) in mix.iter_mut().zip(&one) {
                *m += (0.2 * v) as f32;
            }
        }
        black_box(&mix);
    });
}

fn main() {
    println!("{NOTES} notes, {BLOCK} samples per block, budget {:.3} ms", BLOCK as f64 / SR * 1000.0);
    let mut engine = Engine::new(SR, BLOCK, TOTAL);
    let voice = Voice::from_slice(VOICE_FM_RATIO, &[1.0, 3.0, 1.7, 40.0, 0.05]);
    let track = engine.add_track(voice, NOTES);
    for (i, e) in engine.tracks[track].events.chunks_exact_mut(EVENT_STRIDE).enumerate() {
        e.copy_from_slice(&[0.0, TOTAL as f64, 110.0 + i as f64, 1.0, 0.0, 0.0]);
    }
    report("fm-ratio, handwritten", |at| {
        engine.process(at, BLOCK);
        black_box(&engine.out);
    });
    time_patch("same sound as a patch", Fixed(0.0));
    time_patch("patch with feedback", Previous(1));
}
