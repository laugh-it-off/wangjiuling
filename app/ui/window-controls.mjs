import { ipcMain } from 'electron'

export function initWindowControls(hooks = {}) {
  const { log = () => {}, getWin = () => null } = hooks

  /* ---------- 鼠标穿透 ---------- */
  // 命中切换做迟滞：进鱼身立刻响应，离开鱼身延迟 120ms，
  // 避免贴着轮廓移动时疯狂切 setIgnoreMouseEvents。
  let ignoring = true
  let ignoreTimer = null
  ipcMain.on('hit', (_e, hit) => {
    const win = getWin()
    if (!win || win.isDestroyed()) return
    if (hit) {
      if (ignoreTimer) {
        clearTimeout(ignoreTimer)
        ignoreTimer = null
      }
      if (!ignoring) return
      ignoring = false
      win.setIgnoreMouseEvents(false, { forward: true })
      return
    }
    if (ignoring || ignoreTimer) return
    ignoreTimer = setTimeout(() => {
      ignoreTimer = null
      const w = getWin()
      if (!w || w.isDestroyed()) return
      ignoring = true
      w.setIgnoreMouseEvents(true, { forward: true })
    }, 120)
  })

  /* ---------- 窗口就绪信号 ---------- */
  // 渲染层首帧就绪信号（切换形象时用来决定何时显示窗口）
  const petReadyWaiters = new Set()
  ipcMain.on('pet:ready', () => {
    for (const cb of petReadyWaiters) cb()
    petReadyWaiters.clear()
  })

  function waitPetReady(ms = 1500) {
    return new Promise((resolve) => {
      let done = false
      const fire = () => {
        if (done) return
        done = true
        petReadyWaiters.delete(fire)
        resolve()
      }
      petReadyWaiters.add(fire)
      setTimeout(fire, ms)
    })
  }

  function showPet() {
    const win = getWin()
    if (!win || win.isDestroyed()) return
    win.show()
    try {
      win.setAlwaysOnTop(true, 'screen-saver')
    } catch {}
  }

  // 看门狗：Windows 有时会把老窗口的 topmost 状态丢掉（全屏应用、切桌面、hide/show）。
  // 只做"丢了才补"，不反复抢焦点，也不去压别的 topmost 窗口。
  function ensurePetOnTop() {
    try {
      const win = getWin()
      if (!win || win.isDestroyed() || !win.isVisible()) return
      if (!win.isAlwaysOnTop()) {
        win.setAlwaysOnTop(true, 'screen-saver')
        log('topmost re-applied')
      }
    } catch {}
  }

  return { waitPetReady, showPet, ensurePetOnTop }
}
