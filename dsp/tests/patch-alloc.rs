//! Purpose: prove that starting and playing patch notes never allocates.

use gritforge_dsp::patch::{Input::*, Osc, Part, Patch, Pitch, Shape};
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
fn starting_and_rendering_never_allocates() {
    let sweep = PitchCurve::new(&[(0.0, 400.0), (5.0, 80.0)], Interpolation::LinearSemitones).unwrap();
    let parts = [
        Part::Osc(Osc { shape: Shape::Pulse { width: Fixed(0.3) }, phase: From(1), ..Osc::default() }),
        Part::Osc(Osc { pitch: Pitch::Hz(From(3)), phase: Previous(1), level: From(2), ..Osc::default() }),
        Part::Fade { start: Fixed(2.0), end: Fixed(0.1), ms: Fixed(40.0) },
        Part::Curve(Arc::new(sweep)),
    ];
    let mut patch = Patch::new(&parts, 0, 48_000.0).unwrap();
    let mut note = patch.note();
    let mut out = [0.0; 512];
    let before = CALLS.load(Ordering::Relaxed);
    for _ in 0..100 {
        patch.start(&mut note, 440.0);
        patch.render(&mut note, &mut out);
    }
    assert_eq!(CALLS.load(Ordering::Relaxed) - before, 0);
}
