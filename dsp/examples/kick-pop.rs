//! Purpose: write a native kick, silence and pop demo as mono PCM16 WAV. LLM-built.

use gritforge_dsp::percussion::{KICK, POP, SAMPLE_RATE};
use std::fs::File;
use std::io::{self, BufWriter, Write};

fn main() -> io::Result<()> {
    let path = std::env::args_os()
        .nth(1)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "usage: kick-pop OUTPUT.wav"))?;
    let gap = SAMPLE_RATE / 4;
    let bytes = ((KICK.frames() + gap + POP.frames()) * 2) as u32;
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
    for (hit, frames) in [(KICK, KICK.frames() + gap), (POP, POP.frames())] {
        let mut renderer = hit.start();
        for start in (0..frames).step_by(block.len()) {
            let count = (frames - start).min(block.len());
            renderer.render(&mut block[..count]);
            for &sample in &block[..count] {
                let pcm = (sample * i16::MAX as f32).round() as i16;
                wav.write_all(&pcm.to_le_bytes())?;
            }
        }
    }
    wav.flush()
}
