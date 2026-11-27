//! Purpose: native timing of the same stress workload the TS bench dumps to target/stress.bin.

use gritforge_dsp::{Engine, Voice, EVENT_STRIDE};
use std::time::Instant;

fn main() {
    let path = std::env::args().nth(1).expect("usage: bench <stress.bin>");
    let bytes = std::fs::read(path).expect("read workload");
    let v: Vec<f64> = bytes.chunks_exact(8).map(|c| f64::from_le_bytes(c.try_into().unwrap())).collect();
    let (sr, block, total, n_tracks) = (v[0], v[1] as usize, v[2] as usize, v[3] as usize);
    let mut engine = Engine::new(sr, block, total);
    let mut at = 4;
    for _ in 0..n_tracks {
        let (kind, a, b, c, n) = (v[at] as u32, v[at + 1], v[at + 2], v[at + 3], v[at + 4] as usize);
        at += 5;
        let t = engine.add_track(Voice::from_params(kind, a, b, c), n);
        engine.tracks[t].events.copy_from_slice(&v[at..at + n * EVENT_STRIDE]);
        at += n * EVENT_STRIDE;
    }
    let mut times = Vec::with_capacity(total / block + 1);
    let mut sink = 0f32;
    let t0 = Instant::now();
    let mut s = 0;
    while s < total {
        let b0 = Instant::now();
        let n = engine.process(s, block.min(total - s));
        times.push(b0.elapsed().as_secs_f64() * 1000.0);
        sink += engine.out[..n].iter().sum::<f32>();
        s += block;
    }
    let wall = t0.elapsed().as_secs_f64();
    times.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let mean = times.iter().sum::<f64>() / times.len() as f64;
    println!("native   realtime x {:.1}  mean ms {:.4}  p99 ms {:.4}  max ms {:.4}  (sink {sink:.3})",
        total as f64 / sr / wall, mean, times[times.len() * 99 / 100], times[times.len() - 1]);
}
