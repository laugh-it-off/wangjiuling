import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** 物理鼠标点击/键盘按键监听；用于“用户接手时自动暂停”。 */
export function createInputWatcher({ log = () => {}, onInput = () => {} } = {}) {
  let proc = null

  function start() {
    if (proc) return
    const exe = path.join(__dirname, '..', '..', 'hands', 'bin', 'inputwatch.exe')
    if (!fs.existsSync(exe)) {
      log('inputwatch.exe missing, human pause disabled')
      return
    }
    try {
      const p = spawn(exe, [String(process.pid)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      proc = p
      let buf = ''
      p.stdout.on('data', (d) => {
        buf += String(d)
        const lines = buf.split(/\r?\n/)
        buf = lines.pop() || ''
        for (const line of lines) {
          try {
            const j = JSON.parse(line)
            if (j.input) onInput(String(j.kind || 'input'), Number(j.x), Number(j.y))
          } catch {}
        }
      })
      p.stderr.on('data', (d) => log('inputwatch: ' + String(d).slice(0, 160)))
      p.on('exit', () => {
        if (proc === p) proc = null
      })
      log('inputwatch started')
    } catch (e) {
      log('inputwatch start failed: ' + (e && e.message ? e.message : e))
    }
  }

  function stop() {
    if (!proc) return
    try {
      proc.kill()
    } catch {}
    proc = null
  }

  return { start, stop, isRunning: () => !!proc }
}
