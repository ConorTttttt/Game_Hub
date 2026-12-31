//! `realtime-helper`: started by the hub only. Speaks [`frame`] on stdin and
//! stdout, writes logs to stderr, and exits when stdin closes, so it can never
//! outlive the hub.

mod frame;
mod session;
mod stream;

use std::collections::HashMap;

use anyhow::{bail, Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc;

use session::{OpenArgs, Output, Peer, Session};
use stream::{Broadcast, Viewer};

const OUTPUT_QUEUE: usize = 256;

#[derive(Deserialize)]
struct Request {
    id: u64,
    #[serde(flatten)]
    op: Op,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case")]
enum Op {
    Open(OpenArgs),
    /// Livestream: open the endpoint that viewers connect to.
    Publish(OpenArgs),
    /// Livestream: let the holder of this endpoint key watch, or no longer.
    Admit {
        agent: String,
        key: String,
    },
    Evict {
        agent: String,
    },
    /// Livestream: open an endpoint to watch from; `connect` then starts it.
    Watch(OpenArgs),
    Connect {
        peer: Peer,
    },
    Sever,
    Close,
}

enum Kind {
    Game(Session),
    Broadcast(Broadcast),
    Viewer(Viewer),
}

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() {
    let (out, mut rx) = mpsc::channel::<Vec<u8>>(OUTPUT_QUEUE);
    let writer = tokio::spawn(async move {
        let mut stdout = tokio::io::stdout();
        while let Some(f) = rx.recv().await {
            if stdout.write_all(&f).await.is_err() || stdout.flush().await.is_err() {
                return;
            }
        }
    });
    let mut stdin = tokio::io::BufReader::new(tokio::io::stdin());
    let mut sessions: HashMap<u32, Kind> = HashMap::new();
    while let Some(f) = frame::read(&mut stdin).await {
        if f.kind == frame::CONTROL {
            let Ok(req) = serde_json::from_slice::<Request>(&f.body) else {
                eprintln!("ignored a malformed control frame");
                continue;
            };
            let reply = match handle(&mut sessions, f.session, req.op, &out).await {
                Ok(v) => json!({"id": req.id, "ok": v}),
                Err(e) => json!({"id": req.id, "error": format!("{e:#}")}),
            };
            let bytes = frame::encode(frame::CONTROL, f.session, reply.to_string().as_bytes());
            if out.send(bytes).await.is_err() {
                break;
            }
        } else if let Some(s) = sessions.get_mut(&f.session) {
            let sent = match s {
                Kind::Game(s) if f.kind != frame::VIDEO => s.send(f.kind, f.body),
                Kind::Broadcast(b) if f.kind == frame::VIDEO => b.send(f.body),
                _ => Err(anyhow::anyhow!(
                    "this session does not send that kind of packet"
                )),
            };
            if let Err(e) = sent {
                eprintln!("session {}: {e:#}", f.session);
            }
        }
    }
    // Lets the peers see a leave instead of waiting for a timeout.
    sessions.clear();
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    writer.abort();
    std::process::exit(0);
}

async fn handle(sessions: &mut HashMap<u32, Kind>, id: u32, op: Op, out: &Output) -> Result<Value> {
    let (kind, address) = match op {
        Op::Open(args) => {
            let (session, address) = Session::open(id, args).await?;
            (Kind::Game(session), address)
        }
        Op::Publish(args) => {
            let (broadcast, address) = Broadcast::open(id, args, out.clone()).await?;
            (Kind::Broadcast(broadcast), address)
        }
        Op::Watch(args) => {
            let (viewer, address) = Viewer::open(id, args).await?;
            (Kind::Viewer(viewer), address)
        }
        Op::Close => {
            sessions.remove(&id);
            return Ok(Value::Null);
        }
        other => {
            match (other, sessions.get_mut(&id).context("unknown session")?) {
                (Op::Connect { peer }, Kind::Game(s)) => s.connect(peer, out.clone())?,
                (Op::Connect { peer }, Kind::Viewer(v)) => v.connect(peer, out.clone())?,
                (Op::Sever, Kind::Game(s)) => s.sever(),
                (Op::Admit { agent, key }, Kind::Broadcast(b)) => b.admit(agent, &key)?,
                (Op::Evict { agent }, Kind::Broadcast(b)) => b.evict(&agent),
                _ => bail!("this session does not support the operation"),
            }
            return Ok(Value::Null);
        }
    };
    sessions.insert(id, kind);
    Ok(serde_json::to_value(address)?)
}
