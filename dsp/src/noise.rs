//! Purpose: seeded random numbers, so noise plays the same way every time.

/// SplitMix64. The same seed and note always give the same numbers, and any two differ.
#[derive(Clone, Copy)]
pub struct Random(u64);

fn scramble(mut z: u64) -> u64 {
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}

impl Random {
    pub fn new(seed: u32, note: u32) -> Random {
        Random(scramble(((seed as u64) << 32) | note as u64))
    }

    /// From 0 up to, but not including, 1.
    #[inline(always)]
    pub fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        (scramble(self.0) >> 11) as f64 / (1u64 << 53) as f64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_are_even_and_unrelated_to_the_ones_before() {
        for (seed, note) in [(0, 0), (1, 0), (0, 1), (u32::MAX, u32::MAX)] {
            let mut random = Random::new(seed, note);
            let v: Vec<f64> = (0..100_000).map(|_| random.next() * 2.0 - 1.0).collect();
            let mean = |f: &dyn Fn(usize) -> f64| (0..v.len() - 7).map(f).sum::<f64>() / (v.len() - 7) as f64;
            assert!(mean(&|i| v[i]).abs() < 0.01);
            assert!((mean(&|i| v[i] * v[i]) - 1.0 / 3.0).abs() < 0.01);
            for lag in [1, 2, 7] {
                assert!(mean(&|i| v[i] * v[i + lag]).abs() < 0.01);
            }
        }
    }
}
