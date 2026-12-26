//! Purpose: prove that starting and playing patch notes never allocates.

use gritforge_dsp::patch::{Input::*, Part, Patch};
use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};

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
    let parts = [
        Part::Sine { ratio: Fixed(1.0), phase: From(1), level: Fixed(1.0) },
        Part::Sine { ratio: Fixed(3.0), phase: Previous(1), level: From(2) },
        Part::Fade { start: Fixed(2.0), end: Fixed(0.1), ms: Fixed(40.0) },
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
