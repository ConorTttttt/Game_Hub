//! Frames on stdin and stdout: `u32 LE length | u8 kind | u32 LE session | body`.
//!
//! Standard streams work the same on Linux, macOS and Windows, open no port
//! and no named pipe, and end when either process dies.

use tokio::io::{AsyncRead, AsyncReadExt};

pub const HEADER: usize = 5;
/// Fits a key frame of a livestream.
pub const MAX_FRAME: usize = 1024 * 1024;

pub const CONTROL: u8 = 0;
pub const UNRELIABLE: u8 = 1;
pub const RELIABLE: u8 = 2;
pub const VIDEO: u8 = 3;

#[derive(Debug, PartialEq)]
pub struct Frame {
    pub kind: u8,
    pub session: u32,
    pub body: Vec<u8>,
}

pub fn encode(kind: u8, session: u32, body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + HEADER + body.len());
    out.extend_from_slice(&((HEADER + body.len()) as u32).to_le_bytes());
    out.push(kind);
    out.extend_from_slice(&session.to_le_bytes());
    out.extend_from_slice(body);
    out
}

/// The next frame, or `None` at the end of the stream or on a malformed length.
pub async fn read<R: AsyncRead + Unpin>(r: &mut R) -> Option<Frame> {
    let len = r.read_u32_le().await.ok()? as usize;
    if !(HEADER..=MAX_FRAME).contains(&len) {
        return None;
    }
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf).await.ok()?;
    let session = u32::from_le_bytes(buf[1..5].try_into().ok()?);
    let body = buf.split_off(HEADER);
    Some(Frame {
        kind: buf[0],
        session,
        body,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn round_trips_and_refuses_bad_lengths() {
        let bytes = encode(UNRELIABLE, 7, b"abc");
        let got = read(&mut bytes.as_slice()).await.unwrap();
        assert_eq!(
            got,
            Frame {
                kind: UNRELIABLE,
                session: 7,
                body: b"abc".to_vec()
            }
        );
        for len in [0u32, 4, MAX_FRAME as u32 + 1, u32::MAX] {
            assert!(
                read(&mut len.to_le_bytes().as_slice()).await.is_none(),
                "{len}"
            );
        }
    }
}
