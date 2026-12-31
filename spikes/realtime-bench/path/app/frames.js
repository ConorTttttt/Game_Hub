// Splits a stream of u32-LE length-prefixed frames.
exports.framer = (onFrame) => { let b = Buffer.alloc(0); return (c) => { b = b.length ? Buffer.concat([b, c]) : c;
  while (b.length >= 4) { const n = b.readUInt32LE(0); if (b.length < 4 + n) break; onFrame(b.subarray(4, 4 + n)); b = b.subarray(4 + n); } }; };
exports.frame = (u8) => { const f = Buffer.allocUnsafe(4 + u8.byteLength); f.writeUInt32LE(u8.byteLength, 0); f.set(u8, 4); return f; };
