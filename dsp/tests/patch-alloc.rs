//! Purpose: prove that starting, retriggering, releasing and playing patch notes never allocates.

use gritforge_dsp::filter::Pass;
use gritforge_dsp::patch::{Input::*, KeySpeed, Osc, Part, Patch, Pitch, Shape, Stage};
use gritforge_dsp::pitch::{Interpolation, PitchCurve};
use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

struct Counting;
static CALLS: AtomicUsize = AtomicUsize::new(0);

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        CALLS.fetch_add(1, Ordering::Relaxed);
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

#[test]
fn playing_notes_never_allocates() {
    let sweep = PitchCurve::new(&[(0.0, 400.0), (5.0, 80.0)], Interpolation::LinearSemitones).unwrap();
    let parts = [
        Part::Osc(Osc { shape: Shape::Pulse { width: Fixed(0.3) }, phase: From(1), level: From(4), ..Osc::default() }),
        Part::Osc(Osc { pitch: Pitch::Hz(From(3)), phase: Previous(1), level: From(2), ..Osc::default() }),
        Part::Fade { start: Fixed(2.0), end: Fixed(0.1), ms: Fixed(40.0) },
        Part::Curve(Arc::new(sweep)),
        Part::Envelope {
            stages: vec![Stage { ms: 1.0, to: 1.0, bend: 0.0 }, Stage { ms: 3.0, to: 0.5, bend: -4.0 }],
            release: Stage { ms: 2.0, to: 0.0, bend: -4.0 },
            level: Fixed(1.0),
            key_speed: KeySpeed::NONE,
        },
        Part::Drive { input: From(0), drive: Fixed(6.0), level: Fixed(0.5) },
        Part::Mix(vec![(From(5), Fixed(0.7)), (From(9), Fixed(0.3)), (From(10), From(8))]),
        Part::Noise { seed: 1 },
        Part::Random { seed: 1 },
        Part::Filter { pass: Pass::Low, input: From(7), hz: From(3), resonance: Fixed(2.0) },
        Part::Osc(Osc { shape: Shape::Table([1.0, -1.0, 0.5].into()), ..Osc::default() }),
        Part::Delay { input: From(6), ms: 3.0 },
    ];
    let mut patch = Patch::new(&parts, 6, 48_000.0).unwrap();
    let mut note = patch.note();
    let mut out = [0.0; 512];
    let before = CALLS.load(Ordering::Relaxed);
    for _ in 0..100 {
        patch.start(&mut note, 440.0);
        patch.render(&mut note, &mut out);
        patch.retrigger(&mut note, 220.0);
        patch.render(&mut note, &mut out);
        patch.release(&mut note);
        patch.render(&mut note, &mut out);
    }
    assert_eq!(CALLS.load(Ordering::Relaxed) - before, 0);
}
