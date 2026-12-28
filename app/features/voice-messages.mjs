import { ipcMain } from 'electron'
import { readVoiceMessageAudio, saveVoiceMessageAudio } from '../core/voice-message-store.mjs'

export function initVoiceMessages(hooks = {}) {
  const { log = () => {}, getConsoleWin = () => null } = hooks

  function isConsoleSender(event) {
    const win = getConsoleWin()
    return !!(win && !win.isDestroyed() && event && event.sender === win.webContents)
  }

  ipcMain.handle('console:voice-message:save', (event, base64) => {
    if (!isConsoleSender(event)) return { ok: false, error: '无效的控制台来源' }
    try {
      const audio = saveVoiceMessageAudio(base64)
      log(`voice message saved: ${audio.id} ${audio.durationMs}ms`)
      return { ok: true, audio }
    } catch (error) {
      const message = error && error.message ? error.message : String(error)
      log('voice message save failed: ' + message)
      return { ok: false, error: '语音消息保存失败' }
    }
  })

  ipcMain.handle('console:voice-message:read', (event, id) => {
    if (!isConsoleSender(event)) return { ok: false, error: '无效的控制台来源' }
    try {
      const audio = readVoiceMessageAudio(id)
      return { ok: true, mime: audio.mime, data: audio.base64 }
    } catch (error) {
      const message = error && error.message ? error.message : String(error)
      log('voice message read failed: ' + message)
      return { ok: false, error: '语音消息读取失败' }
    }
  })

  return {}
}
