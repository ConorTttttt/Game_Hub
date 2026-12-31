const { spawn } = require('child_process'); const { framer, frame } = require('./frames');
process.parentPort.on('message', (e) => { const port = e.ports[0]; const p = spawn(e.data.bin, ['stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
  p.stdout.on('data', framer((f) => port.postMessage(new Uint8Array(f)))); port.on('message', (m) => p.stdin.write(frame(m.data))); port.start(); });
