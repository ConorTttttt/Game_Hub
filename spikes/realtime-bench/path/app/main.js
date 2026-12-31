const { app, BrowserWindow, MessageChannelMain, protocol, net, utilityProcess, ipcMain } = require('electron');
const path = require('path'); const { spawn } = require('child_process'); const { framer, frame } = require('./frames');
const BIN = process.env.ECHO_BIN, SECS = +(process.env.SECS || 10);
protocol.registerSchemesAsPrivileged([{ scheme: 'game', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.whenReady().then(async () => {
  protocol.handle('game', (r) => net.fetch('file://' + path.join(__dirname, new URL(r.url).pathname)));
  const win = new BrowserWindow({ webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false } }); await win.loadFile('host.html');
  const wait = (name) => new Promise((r) => { const h = (_e, m) => { if (m.name === name) { ipcMain.off('result', h); r(m.r); } }; ipcMain.on('result', h); });
  const viaMain = () => { const { port1, port2 } = new MessageChannelMain(); const p = spawn(BIN, ['stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
    p.stdout.on('data', framer((f) => port1.postMessage(new Uint8Array(f)))); port1.on('message', (e) => p.stdin.write(frame(e.data))); port1.start(); return port2; };
  const viaUtility = () => { const { port1, port2 } = new MessageChannelMain(); const u = utilityProcess.fork(path.join(__dirname, 'utility.js')); u.postMessage({ bin: BIN }, [port1]); return port2; };
  const ws = spawn(BIN, ['ws']); const wsPort = await new Promise((r) => ws.stdout.once('data', (d) => r(+String(d))));
  const cases = [['main process -> page', 'page', viaMain], ['utility process -> page', 'page', viaUtility], ['utility process -> page -> worker', 'worker', viaUtility], ['main process -> worker', 'worker', viaMain], ['loopback WebSocket -> page', 'ws'], ['WebRTC data channel, both ends in page (no helper)', 'rtc']];
  for (const busy of [false, true]) {
    // Busy: the main process blocks for 30 ms ten times a second, as synchronous file or crypto work would.
    const t = busy && setInterval(() => { const e = Date.now() + 30; while (Date.now() < e); }, 100);
    for (const [name, kind, mk] of cases) { const w = wait(name); win.webContents.postMessage('port', { name, kind, secs: SECS, port: wsPort }, mk ? [mk()] : []); console.log(JSON.stringify({ busy, name, ...(await w) })); }
    if (t) clearInterval(t); }
  ws.kill(); app.quit();
});
