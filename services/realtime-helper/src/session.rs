//! One game session: its own iroh endpoint and key, and one remote player.
//!
//! The binding from AgentPubKey to endpoint id is decided by the hub, which
//! checks the player's signature. This process enforces it: iroh proves the
//! remote holds the endpoint key, and the mesh refuses any other key.

use std::sync::Arc;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use bytes::Bytes;
use holochain_moq_mesh::{
    ConnectionKind, DeliveryMode, MeshConfig, MeshEvent, MeshSession, PeerBinding, RaceId,
    TrackName, TrackPublisher, TrackSubscription,
};
use holochain_moq_mesh_iroh::{
    iroh_addr, iroh_endpoint, IrohConfig, IrohMeshTransport, Reach, RelayMap, RelayUrl,
};
use holochain_moq_protocol::{Endpoint, EndpointKind, TransportIdentity};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{broadcast, mpsc};
use tokio::task::{JoinHandle, JoinSet};

use crate::frame;

/// How long a player waits for the other to appear before the attempt fails.
const DIAL_DEADLINE: Duration = Duration::from_secs(60);
const STATS_INTERVAL: Duration = Duration::from_millis(500);

pub type Output = mpsc::Sender<Vec<u8>>;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenArgs {
    pub agent: String,
    /// Names the MoQ broadcasts of this match. The hub derives it from the
    /// game's DNA, so two games can never share one.
    pub scope: String,
    pub relay_url: Option<String>,
    /// Sends everything through the relay, so peers do not learn IP addresses.
    #[serde(default)]
    pub relay_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Address {
    pub id: String,
    pub address: String,
}

#[derive(Debug, Deserialize)]
pub struct Peer {
    pub agent: String,
    pub endpoint: Address,
}

struct Live {
    mesh: Arc<MeshSession<IrohMeshTransport>>,
    unreliable: TrackPublisher,
    reliable: TrackPublisher,
    driver: JoinHandle<()>,
}

pub struct Session {
    id: u32,
    args: OpenArgs,
    transport: Option<IrohMeshTransport>,
    live: Option<Live>,
}

pub fn control(out: &Output, session: u32, value: Value) {
    let _ = out.try_send(frame::encode(
        frame::CONTROL,
        session,
        value.to_string().as_bytes(),
    ));
}

fn kind_name(kind: Option<ConnectionKind>) -> Option<&'static str> {
    kind.map(|k| match k {
        ConnectionKind::Direct => "direct",
        ConnectionKind::Relayed => "relay",
    })
}

/// A fresh endpoint with a key of its own, and the address that peers need.
pub async fn bind(args: &OpenArgs) -> Result<(IrohMeshTransport, Address)> {
    RaceId::new(args.scope.clone())?;
    let relay = match &args.relay_url {
        Some(u) => Some(RelayMap::from(u.parse::<RelayUrl>().context("relay url")?)),
        None => None,
    };
    let has_relay = relay.is_some();
    let reach = match (relay, args.relay_only) {
        (Some(map), true) => Reach::RelayOnly(map),
        (Some(map), false) => Reach::DirectAndRelay(map),
        (None, false) => Reach::DirectOnly,
        (None, true) => bail!("relay only, but no relay is configured"),
    };
    let transport = IrohMeshTransport::bind(IrohConfig::new(reach), &args.agent).await?;
    let wait = if has_relay {
        Duration::from_secs(5)
    } else {
        Duration::ZERO
    };
    let record = iroh_endpoint(&transport.addr(wait).await)?;
    let hex = record
        .transport_identity
        .fingerprint
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let address = Address {
        id: hex,
        address: record.address,
    };
    Ok((transport, address))
}

impl Session {
    /// Binds a fresh endpoint and returns the address that peers need.
    pub async fn open(id: u32, args: OpenArgs) -> Result<(Self, Address)> {
        let (transport, address) = bind(&args).await?;
        Ok((
            Self {
                id,
                args,
                transport: Some(transport),
                live: None,
            },
            address,
        ))
    }

    pub fn connect(&mut self, peer: Peer, out: Output) -> Result<()> {
        let transport = self
            .transport
            .take()
            .context("this session already has a peer")?;
        let addr = iroh_addr(&Endpoint {
            kind: EndpointKind::Iroh,
            address: peer.endpoint.address,
            transport_identity: TransportIdentity {
                fingerprint: parse_id(&peer.endpoint.id)?,
            },
        })?;
        let config = MeshConfig {
            dial_attempts: u32::MAX,
            dial_retry: Duration::from_millis(500),
            dial_deadline: Some(DIAL_DEADLINE),
            ..MeshConfig::default()
        };
        let (mesh, events) = MeshSession::start(
            transport,
            self.args.agent.clone(),
            RaceId::new(self.args.scope.clone())?,
            vec![PeerBinding {
                agent: peer.agent.clone(),
                addr,
            }],
            config,
        )?;
        let mesh = Arc::new(mesh);
        let publish = |mode| mesh.publish(TrackName::new(track_name(mode))?, mode);
        let unreliable = publish(DeliveryMode::Latest)?;
        let reliable = publish(DeliveryMode::ReliableOrdered)?;
        let driver = tokio::spawn(drive(self.id, mesh.clone(), events, peer.agent, out));
        self.live = Some(Live {
            mesh,
            unreliable,
            reliable,
            driver,
        });
        Ok(())
    }

    pub fn send(&mut self, kind: u8, body: Vec<u8>) -> Result<()> {
        let live = self.live.as_mut().context("no peer yet")?;
        let track = if kind == frame::RELIABLE {
            &mut live.reliable
        } else {
            &mut live.unreliable
        };
        track.send(Bytes::from(body))?;
        Ok(())
    }

    /// Breaks the connection as a network failure would, to exercise reconnecting.
    pub fn sever(&self) {
        if let Some(live) = &self.live {
            live.mesh.peers().iter().for_each(|p| {
                live.mesh.sever(&p.agent);
            });
        }
    }
}

impl Drop for Session {
    /// Dropping the mesh closes the connection as a deliberate leave.
    fn drop(&mut self) {
        if let Some(live) = &self.live {
            live.driver.abort();
        }
    }
}

/// Reports the connection's life cycle and statistics, and starts reading the
/// peer's two tracks once it has joined. The reads survive reconnects.
async fn drive(
    id: u32,
    mesh: Arc<MeshSession<IrohMeshTransport>>,
    mut events: broadcast::Receiver<MeshEvent>,
    peer: String,
    out: Output,
) {
    let mut readers = JoinSet::new();
    let mut ticker = tokio::time::interval(STATS_INTERVAL);
    loop {
        tokio::select! {
            event = events.recv() => {
                let event = match event {
                    Ok(e) => e,
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(broadcast::error::RecvError::Closed) => return,
                };
                if matches!(event, MeshEvent::PeerJoined { .. }) {
                    for mode in [DeliveryMode::Latest, DeliveryMode::ReliableOrdered] {
                        let Ok(name) = TrackName::new(track_name(mode)) else { continue };
                        match mesh.subscribe(&peer, name, mode) {
                            Ok(sub) => {
                                readers.spawn(read_track(id, sub, out.clone()));
                            }
                            Err(e) => control(&out, id, json!({"event": "error", "message": e.to_string()})),
                        }
                    }
                }
                if let Some(v) = describe(&event) {
                    control(&out, id, v);
                }
            }
            _ = ticker.tick() => {
                if let Some(p) = mesh.peers().into_iter().find(|p| p.connected) {
                    let c = p.counters.unwrap_or_default();
                    control(&out, id, json!({
                        "event": "stats", "rttMs": p.rtt_ms, "path": kind_name(p.kind),
                        "packetsSent": c.tx_packets, "packetsLost": c.lost_packets,
                    }));
                }
            }
        }
    }
}

async fn read_track(id: u32, mut sub: TrackSubscription, out: Output) {
    let mode = sub.mode();
    loop {
        match sub.recv().await {
            // A game that reads too slowly loses old state, never events.
            Ok(Some(b)) if mode == DeliveryMode::Latest => {
                let _ = out.try_send(frame::encode(frame::UNRELIABLE, id, &b));
            }
            Ok(Some(b)) => {
                if out
                    .send(frame::encode(frame::RELIABLE, id, &b))
                    .await
                    .is_err()
                {
                    return;
                }
            }
            Ok(None) => return,
            Err(e) => {
                return control(
                    &out,
                    id,
                    json!({"event": "error", "message": e.to_string()}),
                );
            }
        }
    }
}

fn describe(event: &MeshEvent) -> Option<Value> {
    let state = |state: &str, reason: Option<String>| {
        Some(json!({"event": "state", "state": state, "reason": reason}))
    };
    match event {
        MeshEvent::PeerJoined { .. } | MeshEvent::ReconnectSucceeded { .. } => {
            state("connected", None)
        }
        MeshEvent::PeerDisconnected { reason, .. } => state("reconnecting", Some(reason.clone())),
        MeshEvent::PeerLeft { .. } => state("closed", Some("the other player left".into())),
        MeshEvent::DialFailed { error, .. } => state("closed", Some(error.clone())),
        MeshEvent::ReconnectGiveUp { .. } => {
            state("closed", Some("the connection was lost".into()))
        }
        _ => None,
    }
}

fn track_name(mode: DeliveryMode) -> &'static str {
    match mode {
        DeliveryMode::Latest => "unreliable",
        DeliveryMode::ReliableOrdered => "reliable",
    }
}

pub fn parse_id(hex: &str) -> Result<[u8; 32]> {
    if hex.len() != 64 || !hex.is_ascii() {
        bail!("an endpoint id has 64 hex digits");
    }
    let mut id = [0u8; 32];
    for (i, b) in id.iter_mut().enumerate() {
        *b = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16)?;
    }
    Ok(id)
}
