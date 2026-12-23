//! Purpose: write a kick/pop demo or compare kick attacks and saturation as mono PCM16 WAV. LLM-built.

use gritforge_dsp::percussion::{KICK, POP, SAMPLE_RATE};
use std::fs::File;
use std::io::{self, BufWriter, Write};

#[derive(Clone, Copy)]
enum Shape {
    Dry,
    Tanh { drive: f32, gain: f32 },
}

impl Shape {
    fn apply(self, x: f32) -> f32 {
        match self {
            Self::Dry => x,
            Self::Tanh { drive, gain } => gain * (drive * x).tanh(),
        }
    }
}

fn saturation() -> [Shape; 3] {
    // Match 20..200 ms once per drive so neither attack nor tail sets the gain.
    let mut dry = [0.0; SAMPLE_RATE / 5];
    KICK.start().render(&mut dry);
    let energy = |shape: Shape| {
        dry[SAMPLE_RATE / 50..]
            .iter()
            .map(|&x| f64::from(shape.apply(x)).powi(2))
            .sum::<f64>()
    };
    let target = energy(Shape::Dry);
    let [mild, strong] = [2.0, 6.0].map(|drive| {
        let gain = (target / energy(Shape::Tanh { drive, gain: 1.0 })).sqrt() as f32;
        Shape::Tanh { drive, gain }
    });
    [Shape::Dry, mild, strong]
}

fn main() -> io::Result<()> {
    let mut args = std::env::args_os().skip(1);
    let usage = || {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            "usage: kick-pop [--ab|--abc|--saturation] OUTPUT.wav",
        )
    };
    let first = args.next().ok_or_else(usage)?;
    let kicks = [KICK, KICK.with_noise_attack(42), KICK.with_tight_click(42)];
    let mut shapes = [Shape::Dry; 3];
    let (path, hits) = if first == "--saturation" {
        shapes = saturation();
        (args.next().ok_or_else(usage)?, &[KICK; 3][..])
    } else if first == "--abc" {
        (args.next().ok_or_else(usage)?, &kicks[..])
    } else if first == "--ab" {
        (args.next().ok_or_else(usage)?, &kicks[..2])
    } else {
        (first, &[KICK, POP][..])
    };
    if args.next().is_some() {
        return Err(usage());
    }
    let gap = SAMPLE_RATE / 4;
    let total = hits.iter().map(|hit| hit.frames()).sum::<usize>() + gap * (hits.len() - 1);
    let bytes = (total * 2) as u32;
    let mut wav = BufWriter::new(File::create(path)?);
    wav.write_all(b"RIFF")?;
    wav.write_all(&(36 + bytes).to_le_bytes())?;
    wav.write_all(b"WAVEfmt ")?;
    wav.write_all(&16_u32.to_le_bytes())?;
    wav.write_all(&1_u16.to_le_bytes())?;
    wav.write_all(&1_u16.to_le_bytes())?;
    wav.write_all(&(SAMPLE_RATE as u32).to_le_bytes())?;
    wav.write_all(&(2 * SAMPLE_RATE as u32).to_le_bytes())?;
    wav.write_all(&2_u16.to_le_bytes())?;
    wav.write_all(&16_u16.to_le_bytes())?;
    wav.write_all(b"data")?;
    wav.write_all(&bytes.to_le_bytes())?;

    let mut block = [0.0; 128];
    for (i, hit) in hits.iter().enumerate() {
        let frames = hit.frames() + if i + 1 < hits.len() { gap } else { 0 };
        let mut renderer = hit.start();
        for start in (0..frames).step_by(block.len()) {
            let count = (frames - start).min(block.len());
            renderer.render(&mut block[..count]);
            for &sample in &block[..count] {
                let pcm = (shapes[i].apply(sample) * i16::MAX as f32).round() as i16;
                wav.write_all(&pcm.to_le_bytes())?;
            }
        }
    }
    wav.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn render(shape: Shape, block: usize) -> Vec<f32> {
        let mut samples = vec![0.0; KICK.frames()];
        let mut renderer = KICK.start();
        for chunk in samples.chunks_mut(block) {
            renderer.render(chunk);
            for x in chunk {
                *x = shape.apply(*x);
            }
        }
        samples
    }

    #[test]
    fn matched_body_rms_and_headroom() {
        let rms = |samples: &[f32]| {
            let body = &samples[960..9600];
            (body.iter().map(|&x| f64::from(x).powi(2)).sum::<f64>() / body.len() as f64).sqrt()
        };
        let mut dry = vec![0.0; KICK.frames()];
        KICK.start().render(&mut dry);
        let [a, b, c] = saturation().map(|shape| render(shape, 128));
        assert_eq!(a, dry);
        for samples in [&a, &b, &c] {
            assert!(samples.iter().all(|x| x.is_finite() && x.abs() < 1.0));
            assert!((rms(samples) - rms(&dry)).abs() < 1e-6);
        }
        assert!(a != b && b != c && a != c);
    }

    #[test]
    fn fixed_tanh_shapes_are_block_independent() {
        let [dry, mild, strong] = saturation();
        let x = render(dry, 128);
        for (shape, drive) in [(mild, 2.0), (strong, 6.0)] {
            let y = render(shape, 128);
            assert_eq!(y, render(shape, 37));
            let gain = y[100] / (drive * x[100]).tanh();
            for (&a, b) in x.iter().zip(y) {
                assert!((gain * (drive * a).tanh() - b).abs() < 1e-6);
            }
        }
    }
}
