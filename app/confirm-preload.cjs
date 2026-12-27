const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('confirmBubble', {
  choose: (id, decision, text) =>
    ipcRenderer.send('confirm-bubble:choice', {
      id,
      decision,
      ...(text != null ? { text: String(text) } : {})
    })
})
