//! A livestream: one player publishes video, and a few viewers subscribe.
//!
//! The video is one MoQ track. Each key frame starts a group, so a viewer who
//! joins starts at the newest key frame, and one who falls behind skips to it.
//! The publisher sends every viewer their own copy. It serves only endpoint
//! keys that the hub admitted; iroh proves that the remote holds the key.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use holochain_moq_mesh_iroh::{iroh_addr, moq_version, IrohMeshTransport};
use holochain_moq_protocol::{Endpoint, EndpointKind, TransportIdentity};
use iroh::endpoint::{Connection, VarInt};
use iroh::EndpointId;
use moq_net::{broadcast, group, origin, track, Timestamp, Versions};
use serde_json::json;
use tokio::task::JoinHandle;

use crate::frame;
use crate::session::{bind, control, parse_id, Address, OpenArgs, Output, Peer};

/// Uploading one copy for each viewer is what limits this.
pub const MAX_VIEWERS: usize = 3;
const TRACK: &str = "video";
/// The first byte of a packet has this bit when the packet is a key frame.
const KEY_FRAME: u8 = 1;
/// How far a viewer may fall behind before the publisher drops old groups.
const MAX_AGE: Duration = Duration::from_secs(3);
/// How long a viewer still waits for the rest of a group once a newer one is there.
const GROUP_GRACE: Duration = Duration::from_millis(250);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const STATS_INTERVAL: Duration = Duration::from_secs(1);
const CODE_NOT_ADMITTED: u32 = 1;

fn new_origin() -> origin::Producer {
    let (producer, driver) = origin::Producer::new(origin::Config::default());
    drive(driver);
    producer
}

fn drive<D: moq_net::time::Driver + Send + 'static>(driver: D) {
    tokio::spawn(async move {
        let _ = moq_net::time::run(driver).await;
    });
}

struct Watching {
    agent: String,
    connection: Option<Connection>,
}

type Viewers = Arc<Mutex<HashMap<EndpointId, Watching>>>;

pub struct Broadcast {
    transport: IrohMeshTransport,
    broadcast: broadcast::Producer,
    track: track::Producer,
    group: Option<group::Producer>,
    viewers: Viewers,
    tasks: Vec<JoinHandle<()>>,
}

impl Broadcast {
    pub async fn open(id: u32, args: OpenArgs, out: Output) -> Result<(Self, Address)> {
        let (transport, address) = bind(&args).await?;
        let origin = new_origin();
        let broadcast = origin.create_broadcast(args.scope.as_str())?;
        let track = broadcast.create_track(TRACK, track::Info::default().with_max_age(MAX_AGE))?;
        broadcast.announce(Default::default())?;
        let viewers = Viewers::default();
        let accept = tokio::spawn(accept(
            transport.endpoint().clone(),
            origin,
            viewers.clone(),
        ));
        let report = tokio::spawn(report_viewers(id, viewers.clone(), out));
        let tasks = vec![accept, report];
        Ok((
            Self {
                transport,
                broadcast,
                track,
                group: None,
                viewers,
                tasks,
            },
            address,
        ))
    }

    pub fn admit(&mut self, agent: String, id: &str) -> Result<()> {
        let key = EndpointId::from_bytes(&parse_id(id)?)?;
        // A member who watches again comes with a new key.
        self.evict(&agent);
        let mut viewers = self.viewers.lock().unwrap();
        if viewers.len() >= MAX_VIEWERS {
            bail!("the stream has {MAX_VIEWERS} viewers already");
        }
        viewers.insert(
            key,
            Watching {
                agent,
                connection: None,
            },
        );
        Ok(())
    }

    pub fn evict(&mut self, agent: &str) {
        self.viewers.lock().unwrap().retain(|_, v| {
            if v.agent != agent {
                return true;
            }
            close(v.connection.take());
            false
        });
    }

    /// Queues a video packet for every viewer. It never waits for one.
    pub fn send(&mut self, packet: Vec<u8>) -> Result<()> {
        if packet.first().context("an empty packet")? & KEY_FRAME != 0 {
            if let Some(old) = self.group.take() {
                old.finish()?;
            }
            self.group = Some(self.track.append_group()?);
        }
        let group = self
            .group
            .as_mut()
            .context("the stream must start with a key frame")?;
        group.write_frame(Timestamp::now(), packet)?;
        Ok(())
    }
}

impl Drop for Broadcast {
    fn drop(&mut self) {
        self.tasks.iter().for_each(JoinHandle::abort);
        for (_, v) in self.viewers.lock().unwrap().drain() {
            close(v.connection);
        }
        self.broadcast.close();
        close_endpoint(&self.transport);
    }
}

fn close(connection: Option<Connection>) {
    if let Some(c) = connection {
        c.close(VarInt::from_u32(0), b"the stream ended");
    }
}

fn close_endpoint(transport: &IrohMeshTransport) {
    let endpoint = transport.endpoint().clone();
    tokio::spawn(async move { endpoint.close().await });
}

async fn accept(endpoint: iroh::Endpoint, origin: origin::Producer, viewers: Viewers) {
    while let Some(incoming) = endpoint.accept().await {
        let (origin, viewers) = (origin.clone(), viewers.clone());
        tokio::spawn(async move {
            let Ok(connection) = incoming.await else {
                return;
            };
            let key = connection.remote_id();
            match viewers.lock().unwrap().get_mut(&key) {
                Some(v) => close(v.connection.replace(connection.clone())),
                None => {
                    let code = VarInt::from_u32(CODE_NOT_ADMITTED);
                    return connection.close(code, b"not admitted");
                }
            }
            if let Err(e) = serve(connection.clone(), &origin).await {
                eprintln!("a viewer's session failed: {e:#}");
            }
            // The place is free again, unless the viewer came back meanwhile.
            let mut viewers = viewers.lock().unwrap();
            let same = |v: &Watching| {
                v.connection
                    .as_ref()
                    .is_some_and(|c| c.stable_id() == connection.stable_id())
            };
            if viewers.get(&key).is_some_and(same) {
                viewers.remove(&key);
            }
        });
    }
}

async fn serve(connection: Connection, origin: &origin::Producer) -> Result<()> {
    let session = web_transport_iroh::QuicRequest::accept(connection.clone()).ok();
    let (_session, driver) = moq_net::Server::new()
        .with_versions(Versions::from(moq_version()))
        .with_publisher(origin)
        .accept(Instant::now(), moq_tokio::transport::Session::new(session))
        .await?;
    drive(driver);
    connection.closed().await;
    Ok(())
}

/// Tells the hub who watches and what their connections are like.
async fn report_viewers(id: u32, viewers: Viewers, out: Output) {
    let mut ticker = tokio::time::interval(STATS_INTERVAL);
    loop {
        ticker.tick().await;
        let list: Vec<_> = viewers
            .lock()
            .unwrap()
            .values()
            .filter_map(|v| v.connection.as_ref().map(|c| (v.agent.clone(), c.clone())))
            .map(|(agent, c)| {
                let mut stats = connection_stats(&c);
                stats["agent"] = json!(agent);
                stats
            })
            .collect();
        control(&out, id, json!({"event": "viewers", "viewers": list}));
    }
}

fn connection_stats(connection: &Connection) -> serde_json::Value {
    let paths = connection.paths();
    let path = paths.iter().find(|p| p.is_selected());
    let stats = connection.stats();
    json!({
        "path": path.as_ref().map(|p| if p.is_relay() { "relay" } else { "direct" }),
        "rttMs": path.as_ref().map(|p| p.rtt().as_secs_f64() * 1000.0),
        "bytesSent": stats.udp_tx.bytes,
        "bytesReceived": stats.udp_rx.bytes,
    })
}

pub struct Viewer {
    id: u32,
    scope: String,
    transport: IrohMeshTransport,
    task: Option<JoinHandle<()>>,
}

impl Viewer {
    pub async fn open(id: u32, args: OpenArgs) -> Result<(Self, Address)> {
        let (transport, address) = bind(&args).await?;
        Ok((
            Self {
                id,
                scope: args.scope,
                transport,
                task: None,
            },
            address,
        ))
    }

    pub fn connect(&mut self, streamer: Peer, out: Output) -> Result<()> {
        if self.task.is_some() {
            bail!("this session watches a stream already");
        }
        let addr = iroh_addr(&Endpoint {
            kind: EndpointKind::Iroh,
            address: streamer.endpoint.address,
            transport_identity: TransportIdentity {
                fingerprint: parse_id(&streamer.endpoint.id)?,
            },
        })?;
        let (id, scope) = (self.id, self.scope.clone());
        let endpoint = self.transport.endpoint().clone();
        self.task = Some(tokio::spawn(async move {
            let reason = match watch(id, endpoint, addr, &scope, &out).await {
                Ok(()) => "the stream ended".to_string(),
                Err(e) => format!("{e:#}"),
            };
            control(
                &out,
                id,
                json!({"event": "state", "state": "closed", "reason": reason}),
            );
        }));
        Ok(())
    }
}

impl Drop for Viewer {
    fn drop(&mut self) {
        if let Some(task) = &self.task {
            task.abort();
        }
        close_endpoint(&self.transport);
    }
}

async fn watch(
    id: u32,
    endpoint: iroh::Endpoint,
    addr: iroh::EndpointAddr,
    scope: &str,
    out: &Output,
) -> Result<()> {
    let origin = new_origin();
    let connecting = async {
        let connection = endpoint
            .connect(addr, moq_version().alpn().as_bytes())
            .await?;
        let transport = web_transport_iroh::Session::raw(connection.clone());
        let (session, driver) = moq_net::Client::new()
            .with_versions(Versions::from(moq_version()))
            .with_subscriber(origin.clone())
            .connect(
                Instant::now(),
                moq_tokio::transport::Session::new(transport),
            )
            .await?;
        drive(driver);
        let broadcast = origin.consume().routed_broadcast(scope).await?;
        let track = broadcast.track(TRACK)?.subscribe(None).await?;
        anyhow::Ok((connection, session, track))
    };
    let (connection, _session, mut track) = tokio::time::timeout(CONNECT_TIMEOUT, connecting)
        .await
        .context("the streamer could not be reached")??;
    control(out, id, json!({"event": "state", "state": "connected"}));
    let mut ticker = tokio::time::interval(STATS_INTERVAL);
    let stats = async {
        loop {
            ticker.tick().await;
            let mut stats = connection_stats(&connection);
            stats["event"] = json!("stats");
            control(out, id, stats);
        }
    };
    tokio::select! {
        r = read_video(id, &mut track, out) => match connection.close_reason() {
            Some(iroh::endpoint::ConnectionError::ApplicationClosed(_)) => Ok(()),
            _ => r,
        },
        _ = connection.closed() => Ok(()),
        _ = stats => Ok(()),
    }
}

/// Reads group after group. Within a group nothing is skipped, because each
/// picture builds on the one before; a late group is given up for a newer one.
async fn read_video(id: u32, track: &mut track::Subscriber, out: &Output) -> Result<()> {
    let mut newer: Option<group::Consumer> = None;
    let mut newest = None;
    loop {
        let mut group = match newer.take() {
            Some(g) => g,
            None => match track.recv_group().await? {
                Some(g) => g,
                None => return Ok(()),
            },
        };
        if newest.is_some_and(|n| group.sequence <= n) {
            continue;
        }
        newest = Some(group.sequence);
        let give_up = tokio::time::sleep(Duration::MAX);
        tokio::pin!(give_up);
        loop {
            tokio::select! {
                biased;
                packet = group.read_frame() => match packet {
                    Ok(Some(p)) => {
                        if out.send(frame::encode(frame::VIDEO, id, &p.payload)).await.is_err() {
                            return Ok(());
                        }
                    }
                    // The end of the group, or the publisher dropped it as too old.
                    Ok(None) | Err(_) => break,
                },
                next = track.recv_group(), if newer.is_none() => {
                    newer = next?;
                    if newer.is_none() {
                        return Ok(());
                    }
                    give_up.as_mut().reset(tokio::time::Instant::now() + GROUP_GRACE);
                }
                _ = &mut give_up => break,
            }
        }
    }
}
