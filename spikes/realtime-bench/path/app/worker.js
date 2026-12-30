importScripts('run.js'); onmessage = async (e) => postMessage(await overPort(e.ports[0], e.data.secs));
