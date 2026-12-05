// The only bridge between Sabi's pages and the engine: the Sabi web app from the configured server (main window
// and bar) and the bundled pages (ring.html, offline.html). Exactly what APP_CONTRACT.md names:
// window.sabi.call(name, payload) and window.sabi.on(event, handler). Pages of any other origin get nothing, and
// the main process checks the sender's origin again on every call. Web pages in Sabi's browser never get this
// preload; its toolbar has its own (browserbar-preload.cjs).
const { contextBridge, ipcRenderer } = require('electron');
const arg = process.argv.find((a) => a.startsWith('--sabi-origin='));
const origin = arg ? arg.slice('--sabi-origin='.length) : '';
const ours = location.protocol === 'sabi:' || (!!origin && location.origin === origin);
if (ours) {
  contextBridge.exposeInMainWorld('sabi', {
    async call(name, payload) {
      const r = await ipcRenderer.invoke('sabi:call', String(name), payload === undefined ? null : payload);
      if (!r || r.ok === false) throw new Error(r?.error || 'That did not work. Try again.');
      return r.value;
    },
    on(event, handler) {
      if (typeof handler !== 'function') return;
      ipcRenderer.on('sabi:event', (_e, name, data) => { if (name === event) handler(data); });
    },
  });
}
