const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('pet', {
  hit: (hit) => ipcRenderer.send('hit', !!hit),
  ttsEnded: () => ipcRenderer.send('tts:ended'),
  ready: () => ipcRenderer.send('pet:ready'),
  mood: () => ipcRenderer.invoke('pet:mood:get'),
  interact: () => ipcRenderer.send('pet:interact'),
  animState: (busy) => ipcRenderer.send('pet:anim-busy', !!busy),
  anchor: (a) => ipcRenderer.send('pet:anchor', a),
  onAnimations: (cb) => ipcRenderer.on('skin:animations', (_e, json) => cb(json)),
  onFacing: (cb) => ipcRenderer.on('skin:facing', (_e, deg) => cb(deg)),
  onPlay: (cb) => ipcRenderer.on('pet:do', (_e, cmd) => cb(cmd)),
  dragStart: () => ipcRenderer.send('drag:start'),
  dragEnd: () => ipcRenderer.send('drag:end'),
  resizeForAspect: (ratio, heightFactor, allowOverflow, anchor, footprintAspect) =>
    ipcRenderer.send(
      'resize:aspect',
      Number(ratio),
      Number.isFinite(Number(heightFactor)) && Number(heightFactor) > 0
        ? Number(heightFactor)
        : 1,
      !!allowOverflow,
      anchor && typeof anchor === 'object'
        ? { x: Number(anchor.x), y: Number(anchor.y) }
        : null,
      Number.isFinite(Number(footprintAspect)) && Number(footprintAspect) > 0
        ? Number(footprintAspect)
        : null
    ),
  scaleBy: (delta) => ipcRenderer.send('scale:by', Number(delta)),
  scaleDragStart: () => ipcRenderer.send('scale:drag:start'),
  scaleDrag: (dy) => ipcRenderer.send('scale:drag', Number(dy)),
  scaleDragEnd: () => ipcRenderer.send('scale:drag:end')
})
