const { ipcRenderer, contextBridge } = require('electron');
ipcRenderer.on('port', (e, d) => window.postMessage({ t: 'port', ...d }, '*', e.ports));
contextBridge.exposeInMainWorld('bench', { result: (r) => ipcRenderer.send('result', r) });
