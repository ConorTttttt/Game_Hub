//! Echoes binary frames so the path between a game page and a native helper can be timed.
//! `stdio`: u32-LE length-prefixed frames on stdin/stdout. `ws`: loopback WebSocket; prints its port.
use futures_util::{SinkExt, StreamExt};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() {
    if std::env::args().nth(1).as_deref() == Some("ws") {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        println!("{}", l.local_addr().unwrap().port());
        while let Ok((s, _)) = l.accept().await {
            s.set_nodelay(true).unwrap();
            tokio::spawn(async move {
                let mut ws = tokio_tungstenite::accept_async(s).await.unwrap();
                while let Some(Ok(m)) = ws.next().await {
                    if m.is_binary() && ws.send(m).await.is_err() { break; }
                }
            });
        }
        return;
    }
    let (mut r, mut w) = (tokio::io::stdin(), tokio::io::stdout());
    let mut buf = Vec::new();
    while let Ok(n) = r.read_u32_le().await {
        buf.clear();
        buf.extend_from_slice(&n.to_le_bytes());
        buf.resize(4 + n as usize, 0);
        if r.read_exact(&mut buf[4..]).await.is_err() { break; }
        if w.write_all(&buf).await.is_err() || w.flush().await.is_err() { break; }
    }
}
