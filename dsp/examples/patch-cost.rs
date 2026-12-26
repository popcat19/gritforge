//! Purpose: time 64 patch notes against the handwritten fm-ratio voice, on one CPU thread.

use gritforge_dsp::filter::Pass;
use gritforge_dsp::patch::{Input::*, KeySpeed, Osc, Part, Patch, Pitch, Shape, Stage};
use gritforge_dsp::{Engine, Voice, EVENT_STRIDE, VOICE_FM_RATIO, VOICE_FM4, VOICE_KICK};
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

fn pluck(modulator: Osc) -> [Part; 3] {
    [
        Part::Osc(Osc { phase: From(1), ..Osc::default() }),
        Part::Osc(Osc { pitch: Pitch::Ratio(Fixed(3.0)), level: From(2), ..modulator }),
        Part::Fade { start: Fixed(1.7), end: Fixed(0.085), ms: Fixed(40.0) },
    ]
}

fn time_patch(name: &str, parts: &[Part]) {
    let mut patch = Patch::new(parts, 0, SR).unwrap();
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

fn time_voice(name: &str, voice: Voice) {
    let mut engine = Engine::new(SR, BLOCK, TOTAL);
    let track = engine.add_track(voice, NOTES);
    for (i, e) in engine.tracks[track].events.chunks_exact_mut(EVENT_STRIDE).enumerate() {
        e.copy_from_slice(&[0.0, TOTAL as f64, 110.0 + i as f64, 1.0, 0.0, 0.0]);
    }
    report(name, |at| {
        engine.process(at, BLOCK);
        black_box(&engine.out);
    });
}

fn main() {
    println!("{NOTES} notes, {BLOCK} samples per block, budget {:.3} ms", BLOCK as f64 / SR * 1000.0);
    time_voice("fm-ratio, handwritten", Voice::from_slice(VOICE_FM_RATIO, &[1.0, 3.0, 1.7, 40.0, 0.05]));
    time_voice("kick, in a song", Voice::from_slice(VOICE_KICK, &[]));
    time_voice("fm4, in a song", Voice::from_slice(VOICE_FM4, &[]));
    time_patch("same sound as a patch", &pluck(Osc::default()));
    time_patch("with the feedback knob", &pluck(Osc { feedback: Fixed(1.0), ..Osc::default() }));
    time_patch("with a wired loop", &pluck(Osc { phase: Previous(1), ..Osc::default() }));
    let stage = |ms, to, bend| Stage { ms, to, bend };
    let envelope = Part::Envelope { stages: vec![stage(5.0, 1.0, 0.0), stage(3900.0, 0.2, -4.0)], release: stage(20.0, 0.0, -4.0), level: Fixed(1.0), key_speed: KeySpeed::NONE };
    time_patch("envelope", &[envelope]);
    let mut frame = [0u64; NOTES];
    let mut mix = [0f32; BLOCK];
    report("envelope with exact exp", |at| {
        mix.fill(0.0);
        for frame in &mut frame {
            if at == 0 {
                *frame = 0;
            }
            for m in &mut mix {
                let t = black_box(*frame) as f64 / (3.9 * SR);
                *m += (0.2 * (1.0 - 0.8 * (-4.0 * t).exp_m1() / black_box(-0.981_684_361_111_265_8))) as f32;
                *frame += 1;
            }
        }
        black_box(&mix);
    });
    time_patch("drive then sine", &[Part::Osc(Osc { phase: From(1), ..Osc::default() }), Part::Drive { input: Fixed(0.3), drive: Fixed(6.0), level: Fixed(1.0) }]);
    time_patch("mix then sine", &[Part::Osc(Osc { phase: From(1), ..Osc::default() }), Part::Mix(vec![(Fixed(0.3), Fixed(0.5)); 4])]);
    time_patch("noise", &[Part::Noise { seed: 1 }]);
    let filter = |hz| Part::Filter { pass: Pass::Low, input: From(1), hz, resonance: Fixed(2.0) };
    time_patch("filtered noise", &[filter(Fixed(2_000.0)), Part::Noise { seed: 1 }]);
    time_patch("noise, moving filter", &[filter(From(2)), Part::Noise { seed: 1 }, Part::Fade { start: Fixed(8_000.0), end: Fixed(200.0), ms: Fixed(900.0) }]);
    for (name, shape) in [("sine", Shape::Sine), ("saw", Shape::Saw), ("pulse", Shape::Pulse { width: Fixed(0.25) })] {
        time_patch(name, &[Part::Osc(Osc { shape, ..Osc::default() })]);
    }
}
