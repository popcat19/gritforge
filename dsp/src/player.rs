//! Purpose: play a track's events through one patch, reusing a fixed pool of notes.

use crate::moves::Moves;
use crate::patch::{Note, Patch};
use crate::{event_range, EVENT_STRIDE};

struct Slot {
    note: Note,
    event: usize,
    /// Next sample to render, counted from the start of the event.
    at: usize,
}

pub struct Player {
    patch: Patch,
    slots: Vec<Slot>,
    /// Slot for each event. Events that sound together never share one.
    slot_of: Vec<usize>,
    scratch: Vec<f64>,
    bend: Vec<f64>,
}

impl Player {
    pub fn new(patch: Patch, max_block: usize) -> Player {
        Player { patch, slots: Vec::new(), slot_of: Vec::new(), scratch: vec![0.0; max_block.max(1)], bend: vec![0.0; max_block.max(1)] }
    }

    pub fn tail(&self) -> usize {
        self.patch.release_frames()
    }

    /// Creates enough notes for the busiest moment. Allocates, so call it before playback.
    pub fn prepare(&mut self, events: &[f64]) {
        let ranges: Vec<_> = events.chunks_exact(EVENT_STRIDE).map(event_range).collect();
        let mut order: Vec<usize> = (0..ranges.len()).filter(|&i| ranges[i].1 > ranges[i].0).collect();
        order.sort_by_key(|&i| ranges[i].0);
        self.slot_of = vec![0; ranges.len()];
        let mut free_at: Vec<usize> = Vec::new();
        for i in order {
            let (start, end) = ranges[i];
            let slot = free_at.iter().position(|&free| free <= start).unwrap_or_else(|| {
                free_at.push(0);
                free_at.len() - 1
            });
            free_at[slot] = end + self.tail().min(limit(events[i * EVENT_STRIDE + 5]));
            self.slot_of[i] = slot;
        }
        self.slots = free_at.iter().map(|_| Slot { note: self.patch.note(), event: usize::MAX, at: 0 }).collect();
    }

    /// Renders samples `from..to` of an event that is released after `len` samples.
    /// Continues from the previous block. After a jump it replays the event from its start.
    pub fn render(&mut self, event: usize, freq: f64, len: usize, from: usize, to: usize, moves: &Moves) -> &[f64] {
        let slot = &mut self.slots[self.slot_of[event]];
        if slot.event != event || slot.at != from {
            self.patch.start_numbered(&mut slot.note, freq, event as u32);
            (slot.event, slot.at) = (event, 0);
        }
        let block = self.scratch.len();
        let mut play_to = |slot: &mut Slot, end: usize| {
            let bend = &mut self.bend[..end - slot.at];
            let bend = moves.pitch(event, slot.at, bend).then_some(&*bend);
            advance(&mut self.patch, slot, len, end, &mut self.scratch, bend);
        };
        while slot.at < from {
            let end = from.min(slot.at + block);
            play_to(slot, end);
        }
        play_to(slot, to);
        &self.scratch[..to - from]
    }
}

/// A note's own release time in samples. A note without one lets the patch ring out.
pub fn limit(release: f64) -> usize {
    if release.is_finite() { release.max(0.0).ceil() as usize } else { usize::MAX }
}

fn advance(patch: &mut Patch, slot: &mut Slot, len: usize, end: usize, out: &mut [f64], bend: Option<&[f64]>) {
    let held = len.clamp(slot.at, end) - slot.at;
    let (before, after) = out[..end - slot.at].split_at_mut(held);
    patch.render_bent(&mut slot.note, before, bend.map(|b| &b[..held]));
    if !after.is_empty() {
        patch.release(&mut slot.note);
        patch.render_bent(&mut slot.note, after, bend.map(|b| &b[held..]));
    }
    slot.at = end;
}
