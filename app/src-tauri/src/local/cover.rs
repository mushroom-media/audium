//! Covers of the local music, made small once (64, 256 and 600 px wide, JPEG) and kept in the
//! app's data folder under a hash of the picture, like the server's cover cache. The same picture
//! in many files is stored once.

use image::ImageFormat;
use std::io::Cursor;
use std::path::PathBuf;

pub const SIZES: [u32; 3] = [64, 256, 600];

pub struct Covers {
    dir: PathBuf,
}

impl Covers {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    pub fn dir(&self) -> &std::path::Path {
        &self.dir
    }

    pub fn path(&self, hash: &str, size: u32) -> PathBuf {
        self.dir.join(format!("{hash}_{size}.jpg"))
    }

    /// Stores a picture in all sizes; its hash, or None if it is no picture.
    pub fn store(&self, bytes: &[u8]) -> Option<String> {
        let hash = format!("{:016x}", fnv1a(bytes));
        if SIZES.iter().all(|s| self.path(&hash, *s).exists()) {
            return Some(hash);
        }
        let img = image::load_from_memory(bytes).ok()?;
        std::fs::create_dir_all(&self.dir).ok()?;
        for size in SIZES {
            let small = img.thumbnail(size, size).to_rgb8();
            let mut out = Cursor::new(Vec::new());
            small.write_to(&mut out, ImageFormat::Jpeg).ok()?;
            // Written aside first: a scan cut off midway leaves no half picture that counts as done.
            let tmp = self.dir.join(format!("{hash}_{size}.part"));
            std::fs::write(&tmp, out.into_inner()).ok()?;
            std::fs::rename(&tmp, self.path(&hash, size)).ok()?;
        }
        Some(hash)
    }
}

/// FNV-1a, 64 bit: stable across Rust versions (unlike the standard hasher).
fn fnv1a(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}
