// The toolbar of Sabi's own browser (browserbar.html): back, forward, reload, the address box, the theme.
// Kept apart from the app bridge on purpose. The web page below the toolbar gets no preload at all.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('sabi', {
  nav: (cmd, arg) => ipcRenderer.send('browser-nav', { cmd, arg }),
  getState: () => ipcRenderer.invoke('browser-state'),
  browserInfo: () => ipcRenderer.invoke('browser-info'),
  on: (ch, fn) => { if (['browser', 'theme'].includes(ch)) ipcRenderer.on(ch, (_e, v) => fn(v)); },
});
