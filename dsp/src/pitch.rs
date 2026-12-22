//! Purpose: evaluate pitch breakpoints in elapsed milliseconds with explicit Hz or semitone interpolation. LLM-built.

#[derive(Clone, Copy)]
pub enum Interpolation {
    LinearHz,
    LinearSemitones,
}

struct Point {
    ms: f64,
    hz: f64,
    value: f64,
}

pub struct PitchCurve {
    points: Box<[Point]>,
    mode: Interpolation,
}

impl PitchCurve {
    /// Requires nonempty (ms, Hz) points starting at zero, with strictly increasing
    /// finite times and finite positive pitches. Invalid curves return None.
    pub fn new(points: &[(f64, f64)], mode: Interpolation) -> Option<Self> {
        if points.first()?.0 != 0.0 {
            return None;
        }
        let mut previous = -1.0;
        let mut prepared = Vec::with_capacity(points.len());
        for &(ms, hz) in points {
            if !ms.is_finite() || ms <= previous || !hz.is_finite() || hz <= 0.0 {
                return None;
            }
            let value = match mode {
                Interpolation::LinearHz => hz,
                Interpolation::LinearSemitones => hz.log2(),
            };
            prepared.push(Point { ms, hz, value });
            previous = ms;
        }
        Some(Self {
            points: prepared.into_boxed_slice(),
            mode,
        })
    }

    /// Holds the last pitch, including single-point curves. Negative or non-finite
    /// elapsed times return None.
    pub fn hz_at(&self, elapsed_ms: f64) -> Option<f64> {
        if !elapsed_ms.is_finite() || elapsed_ms < 0.0 {
            return None;
        }
        let next = self.points.partition_point(|p| p.ms <= elapsed_ms);
        let a = &self.points[next - 1];
        let Some(b) = self.points.get(next) else {
            return Some(a.hz);
        };
        if elapsed_ms == a.ms || a.hz == b.hz {
            return Some(a.hz);
        }
        let t = (elapsed_ms - a.ms) / (b.ms - a.ms);
        let value = a.value + (b.value - a.value) * t;
        let hz = match self.mode {
            Interpolation::LinearHz => value,
            Interpolation::LinearSemitones => value.exp2(),
        };
        // Rounding at extreme pitches can otherwise yield zero or infinity.
        Some(hz.clamp(a.hz.min(b.hz), a.hz.max(b.hz)))
    }
}

#[cfg(test)]
mod tests {
    use super::{Interpolation::*, PitchCurve};

    // Synthetic reference: exp-music research/tests.py, test_shaped_body.
    const BODY: &[(f64, f64)] = &[
        (0.0, 160.0),
        (5.0, 200.0),
        (105.0, 50.0),
        (185.0, 50.0),
        (200.0, 40.0),
    ];

    #[test]
    fn shaped_body_distinguishes_semitones_from_hz() {
        let body = PitchCurve::new(BODY, LinearSemitones).unwrap();
        for (ms, expected) in [
            (5., 200.),
            (55., 100.),
            (105., 50.),
            (130., 50.),
            (200., 40.),
        ] {
            let hz = body.hz_at(ms).unwrap();
            assert!((hz - expected).abs() < 1e-10, "{ms} ms: {hz} vs {expected}");
        }
        let linear = PitchCurve::new(BODY, LinearHz).unwrap();
        assert_eq!(linear.hz_at(55.), Some(125.));
    }

    #[test]
    fn exact_knots_and_endpoint_hold_in_any_order() {
        for mode in [LinearHz, LinearSemitones] {
            let curve = PitchCurve::new(BODY, mode).unwrap();
            assert_eq!(curve.hz_at(f64::MAX), Some(40.));
            for &(ms, hz) in BODY.iter().rev() {
                assert_eq!(curve.hz_at(ms), Some(hz));
            }
            assert_eq!(curve.hz_at(130.), Some(50.));
            let constant = PitchCurve::new(&[(0., 440.)], mode).unwrap();
            assert_eq!(constant.hz_at(0.), Some(440.));
            assert_eq!(constant.hz_at(5.5), Some(440.));
        }
    }

    #[test]
    fn fractional_reads_are_independent_of_history() {
        let points = &[(0., 100.), (1.5, 400.)];
        for (mode, midpoint) in [(LinearHz, 250.), (LinearSemitones, 200.)] {
            let curve = PitchCurve::new(points, mode).unwrap();
            let first = curve.hz_at(0.75).unwrap();
            assert!((first - midpoint).abs() < 1e-10);
            assert_eq!(curve.hz_at(1.5), Some(400.));
            assert_eq!(curve.hz_at(0.75), Some(first));
        }
    }

    #[test]
    fn partitioning_queries_does_not_change_pitch() {
        for mode in [LinearHz, LinearSemitones] {
            let curve = PitchCurve::new(BODY, mode).unwrap();
            let times = [0., 2.5, 5., 55., 105., 130., 190., 205.];
            let expected = times.map(|ms| curve.hz_at(ms).unwrap());
            for size in [1, 3, 5] {
                for (block, pitches) in times.chunks(size).zip(expected.chunks(size)).rev() {
                    for (&ms, &hz) in block.iter().zip(pitches) {
                        assert_eq!(curve.hz_at(ms), Some(hz));
                    }
                }
            }
        }
    }

    #[test]
    fn malformed_points_and_invalid_queries_are_rejected() {
        let invalid = |points: &[(f64, f64)]| PitchCurve::new(points, LinearHz).is_none();
        assert!(invalid(&[]));
        assert!(invalid(&[(1., 100.)]));
        assert!(invalid(&[(0., 100.), (1., 200.), (1., 300.)]));
        assert!(invalid(&[(0., 100.), (2., 200.), (1., 300.)]));
        assert!(invalid(&[(0., 0.)]));
        let curve = PitchCurve::new(BODY, LinearHz).unwrap();
        for bad in [-1., f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert!(invalid(&[(0., 100.), (bad, 100.)]));
            assert!(invalid(&[(0., 100.), (1., bad)]));
            assert_eq!(curve.hz_at(bad), None);
        }
    }
}
