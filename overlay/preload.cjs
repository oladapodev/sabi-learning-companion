const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('sabi', {
  getState: () => ipcRenderer.invoke('get-state'),
  overlay: (show) => ipcRenderer.invoke('overlay', show),
  clickThrough: (on) => ipcRenderer.invoke('click-through', on),
  mode: (m) => ipcRenderer.invoke('mode', m),
  callout: (c) => ipcRenderer.invoke('callout', c),
  clear: () => ipcRenderer.invoke('clear'),
  emergencyStop: () => ipcRenderer.invoke('emergency-stop'),
  capturing: (on) => ipcRenderer.invoke('capturing', on),
  openSheet: () => ipcRenderer.invoke('open-sheet'),
  checkSheet: () => ipcRenderer.invoke('check-sheet'),
  pointed: (p) => ipcRenderer.send('pointed', p),
  escape: () => ipcRenderer.send('overlay-escape'),
  on: (ch, fn) => ipcRenderer.on(ch, (_e, v) => fn(v)),
});
