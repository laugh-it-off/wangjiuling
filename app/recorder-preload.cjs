const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('recorderApi', {
  onStart: (cb) => ipcRenderer.on('recorder:start', (_e, opts) => cb(opts || {})),
  onStop: (cb) => ipcRenderer.on('recorder:stop', () => cb()),
  started: (payload) => ipcRenderer.send('recorder:started', payload || {}),
  chunk: (data) => ipcRenderer.send('recorder:chunk', data),
  done: (payload) => ipcRenderer.send('recorder:done', payload || {}),
  error: (message) => ipcRenderer.send('recorder:error', String(message || 'recording error'))
})
