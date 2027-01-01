/**
 * Starts an installed Game Hub and waits until it shows its first page, which needs
 * lair and the Holochain conductor to run. Then opens a livestream that nobody watches,
 * which needs the packaged realtime helper. Fails if it does not get there, and saves
 * a screenshot next to the installers either way.
 *
 * Usage: node scripts/check-installed-app.mjs <executable> [arguments...]
 */
import fs from 'fs';
import { spawn } from 'child_process';

const PORT = 9333;
const TIMEOUT_MS = 180_000;
const READY = ['InitialSetup', 'Running'];
const SCREENSHOT = 'dist/first-page.png';

const [executable, ...args] = process.argv.slice(2);
const child = spawn(executable, [...args, `--remote-debugging-port=${PORT}`], {
  stdio: 'inherit',
});
let exited = false;
child.on('exit', (code) => {
  exited = true;
  console.log(`The app exited with code ${code}`);
});
child.on('error', (e) => {
  exited = true;
  console.error(e);
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sends one command of the DevTools protocol to a page. */
function command(url, method, params) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 10_000);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method, params }));
    socket.onerror = () => reject(new Error(`${method} failed`));
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== 1) return;
      clearTimeout(timer);
      socket.close();
      resolve(message.result);
    };
  });
}

async function mainPage() {
  const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  return pages.find((p) => p.type === 'page' && p.url.includes('index.html'));
}

let state;
const deadline = Date.now() + TIMEOUT_MS;
while (Date.now() < deadline && !exited && !READY.includes(state) && state !== 'Error') {
  await sleep(1000);
  try {
    const page = await mainPage();
    if (!page) continue;
    const { result } = await command(page.webSocketDebuggerUrl, 'Runtime.evaluate', {
      expression: `document.querySelector('moss-app')?.getAttribute('data-state')`,
    });
    if (result.value !== state) console.log(`State: ${result.value}`);
    state = result.value;
  } catch {
    // The app is not listening yet.
  }
}

try {
  await sleep(2000);
  const page = await mainPage();
  const { data } = await command(page.webSocketDebuggerUrl, 'Page.captureScreenshot', {});
  fs.writeFileSync(SCREENSHOT, Buffer.from(data, 'base64'));
} catch (e) {
  console.error('No screenshot:', e);
}

/** Opens and closes a stream, as the Go live button does, and returns its network address. */
const OPEN_STREAM = `(async () => {
  const call = (op, args) => window.electronAPI.serviceCall({
    service: 'livestream', op, args, callId: crypto.randomUUID(),
    caller: { kind: 'moss' }, frameKey: 'moss:installed-app-check',
  });
  const agent = 'uhCAk' + 'A'.repeat(48);
  const { sessionId, endpoint } = await call('publish', { agent, stream: '0'.repeat(32) });
  await call('close', { sessionId });
  return endpoint.address;
})()`;

let streams = false;
try {
  const page = await mainPage();
  const { result, exceptionDetails } = await command(
    page.webSocketDebuggerUrl,
    'Runtime.evaluate',
    { expression: OPEN_STREAM, awaitPromise: true },
  );
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description);
  streams = !!result.value;
  // A public address has no place in a log that anyone can read.
  const kinds = [...new Set(result.value.match(/\b(ip|relay)(?=:)/g))];
  console.log(`A livestream opened. It can be reached by: ${kinds.join(', ')}`);
} catch (e) {
  console.error('No livestream:', e);
}

child.kill();
const started = READY.includes(state);
const ok = started && streams;
console.log(started ? 'The installed app started.' : `The installed app did not start: ${state}`);
process.exit(ok ? 0 : 1);
