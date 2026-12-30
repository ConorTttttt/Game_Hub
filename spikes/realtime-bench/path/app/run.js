// Sends 60 packets/s of 800 bytes each way and times each round trip.
self.measure = (send, setRecv, secs) => new Promise((res) => { const WARM = 60, N = secs * 60 + WARM, rtt = []; let i = 0;
  setRecv((u8) => { const v = new DataView(u8.buffer, u8.byteOffset); if (v.getUint32(8) >= WARM) rtt.push(performance.now() - v.getFloat64(0)); });
  const t0 = performance.now(); const tick = () => { while (i < N && performance.now() - t0 >= i * 1000 / 60) { const u = new Uint8Array(800); new DataView(u.buffer).setFloat64(0, performance.now()); new DataView(u.buffer).setUint32(8, i); send(u); i++; }
    if (i < N) setTimeout(tick, 4); else setTimeout(() => { rtt.sort((a, b) => a - b); const q = (p) => +rtt[Math.min(rtt.length - 1, Math.floor(p * rtt.length))].toFixed(3);
      res({ sent: N - WARM, got: rtt.length, p50: q(.5), p95: q(.95), p99: q(.99), max: q(1) }); }, 500); }; tick(); });
self.overPort = (port, secs) => { const p = measure((u) => port.postMessage(u), (cb) => { port.onmessage = (e) => cb(e.data); }, secs); return p; };
