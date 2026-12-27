import fs from 'node:fs'

import path from 'node:path'
import { Helper } from '../hands/helper.js'
import { fileURLToPath } from 'node:url'
import { ocrImage } from '../hands/ocr.js'
import { Knowledge } from '../knowledge/index.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

async function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  const hands = new Helper()
  const kb = new Knowledge()
  // pet-* 调试命令、clean 不需要 helper：别让缺 helper 的环境把它们拖住
  const noHelper = !!cmd && (cmd.startsWith('pet-') || cmd === 'clean')
  if (!noHelper) await kb.init(hands)
  try {
    switch (cmd) {
      case 'windows': {
        const list = await hands.windows()
        for (const w of list) console.log(`${w.hwnd}\t${w.process}\t${w.title}`)
        break
      }
      case 'fg': {
        const w = await hands.foreground()
        console.log(JSON.stringify(w, null, 2))
        break
      }
      case 'shot': {
        const r = await hands.screenshot(rest[0] ? { hwnd: Number(rest[0]) } : {})
        console.log(JSON.stringify(r))
        break
      }
      case 'elements': {
        const hwnd = rest[0] ? Number(rest[0]) : undefined
        const r = await hands.elements(hwnd, 120)
        console.log(`${r.title} · ${r.count} 个元素`)
        for (const el of r.elements) console.log(`${el.role}\t${el.name}\t${el.rect.x},${el.rect.y}`)
        break
      }
      case 'ocr': {
        if (!rest[0]) throw new Error('用法: cli ocr <图片路径>')
        const r = await ocrImage(rest[0])
        console.log(r.text || JSON.stringify(r))
        break
      }
      case 'app-windows': {
        if (!rest[0]) throw new Error('用法: cli app-windows <进程名>')
        const r = await hands.call({ cmd: 'appWindows', process: rest[0] })
        console.log(JSON.stringify(r, null, 2))
        break
      }
      case 'activate-app': {
        if (!rest[0]) throw new Error('用法: cli activate-app <进程名>')
        console.log(JSON.stringify(await hands.activateApp(rest[0])))
        break
      }
      case 'dismiss': {
        let n = 0
        const unsafe = /保存|删除|覆盖|另存为|是否|save|delete|overwrite/i
        for (let i = 0; i < 3; i++) {
          const d = await hands.dialogs()
          const list = d.dialogs || []
          if (!list.length) break
          for (const dlg of list) {
            if (unsafe.test(dlg.title || '')) {
              console.log('跳过可能丢数据的对话框：' + dlg.title)
              continue
            }
            let clicked = false
            for (const name of ['确定', 'OK', '关闭', 'Close']) {
              const r = await hands.clickElement({ hwnd: dlg.hwnd, role: 'Button', nameContains: name })
              if (r.ok) { clicked = true; break }
            }
            if (!clicked) {
              console.log('没找到安全按钮，保留对话框：' + (dlg.title || dlg.hwnd))
              continue
            }
            n++
          }
          await new Promise((r) => setTimeout(r, 300))
        }
        console.log('关闭了 ' + n + ' 个弹窗')
        break
      }
      case 'dialogs': {
        const r = await hands.dialogs()
        console.log(JSON.stringify(r, null, 2))
        break
      }
      case 'click': {
        if (!rest[0] || !rest[1]) throw new Error('用法: cli click <x> <y>')
        const r = await hands.click(Number(rest[0]), Number(rest[1]))
        console.log(JSON.stringify(r))
        break
      }
      case 'key': {
        if (!rest[0]) throw new Error('用法: cli key <按键>')
        const r = await hands.key(rest[0])
        console.log(JSON.stringify(r))
        break
      }
      case 'pet-play': {
        const sem = rest[0] || 'state.idle'
        fs.writeFileSync(path.join(ROOT, '.tmp', 'pet-cmd.json'), JSON.stringify({ op: 'play', semantic: sem }), 'utf8')
        console.log('已发送「' + sem + '」，桌宠应在 1 秒内开始播')
        break
      }
      case 'pet-stop': {
        fs.writeFileSync(path.join(ROOT, '.tmp', 'pet-cmd.json'), JSON.stringify({ op: 'stop' }), 'utf8')
        console.log('已发送停止（回到 idle）')
        break
      }
      case 'pet-mood': {
        const dataDir = process.env.WANGJIULING_DATA_DIR || path.join(ROOT, 'data')
        const f = path.join(dataDir, 'persona', 'mood.json')
        try {
          const j = JSON.parse(fs.readFileSync(f, 'utf8'))
          console.log(
            `精力 ${j.energy} / 心情 ${j.mood} / 亲密 ${j.bond}（更新于 ${new Date(j.updatedAt).toLocaleString()}）`
          )
        } catch {
          console.log('还没有心情存档（桌宠启动后才会写）')
        }
        break
      }
      case 'pet-face': {
        const deg = Number(rest[0] ?? 0)
        fs.writeFileSync(path.join(ROOT, '.tmp', 'pet-cmd.json'), JSON.stringify({ op: 'face', deg }), 'utf8')
        console.log('已设置朝向 ' + deg + '°（0=面向你，90/-90=左右转）')
        break
      }
      case 'pet-say': {
        const text = rest.join(' ') || '测试气泡'
        fs.writeFileSync(path.join(ROOT, '.tmp', 'pet-cmd.json'), JSON.stringify({ op: 'say', text }), 'utf8')
        console.log('已让桌宠说：' + text)
        break
      }
      case 'pet-anim': {
        // 预览某个素材：pet-anim 月饼  → 找到 skins\*\webm\*月饼*.webm 播一遍
        const key = rest[0] || ''
        if (!key) {
          console.log('用法: cli pet-anim <文件名关键字>')
          break
        }
        const found: Array<{ skin: string; rel: string }> = []
        const skinsDir = path.join(ROOT, 'skins')
        for (const d of fs.readdirSync(skinsDir, { withFileTypes: true })) {
          if (!d.isDirectory()) continue
          const webmDir = path.join(skinsDir, d.name, 'webm')
          if (!fs.existsSync(webmDir)) continue
          for (const f of fs.readdirSync(webmDir)) {
            if (f.toLowerCase().includes(key.toLowerCase())) found.push({ skin: d.name, rel: 'webm/' + f })
          }
        }
        if (!found.length) {
          console.log('没找到包含「' + key + '」的素材')
          break
        }
        fs.writeFileSync(
          path.join(ROOT, '.tmp', 'pet-cmd.json'),
          JSON.stringify({ op: 'playfile', file: found[0].rel }),
          'utf8'
        )
        console.log('正在播放：' + found[0].rel + (found.length > 1 ? '（另有 ' + (found.length - 1) + ' 个匹配）' : ''))
        break
      }
      case 'pet-sleep': {
        fs.writeFileSync(path.join(ROOT, '.tmp', 'pet-cmd.json'), JSON.stringify({ op: 'sleep' }), 'utf8')
        console.log('已发送睡觉（测试用）')
        break
      }
      case 'pet-wake': {
        fs.writeFileSync(path.join(ROOT, '.tmp', 'pet-cmd.json'), JSON.stringify({ op: 'wake' }), 'utf8')
        console.log('已发送唤醒')
        break
      }
      case 'pet-busy': {
        const v = Number(rest[0] ?? 1)
        fs.writeFileSync(path.join(ROOT, '.tmp', 'pet-cmd.json'), JSON.stringify({ op: 'busy', value: v }), 'utf8')
        console.log('已设置 busy=' + !!v + '（忙时调度器不乱动）')
        break
      }
      case 'clean': {
        const days = Number(rest[0] ?? 3)
        const cutoff = Date.now() - days * 24 * 3600 * 1000
        const dirs = [
          path.join(ROOT, 'data', 'runs'),
          path.join(ROOT, '.tmp', 'shots'),
          path.join(ROOT, '.tmp', 'dev'),
          path.join(ROOT, '.tmp')
        ]
        let removed = 0
        let freed = 0
        for (const dir of dirs) {
          let files: string[] = []
          try {
            files = fs.readdirSync(dir)
          } catch {
            continue
          }
          for (const f of files) {
            if (!/\.(png|json)$/i.test(f)) continue
            if (dir.endsWith('runs') && !/\.(png|json)$/i.test(f)) continue
            const full = path.join(dir, f)
            try {
              const st = fs.statSync(full)
              if (st.isFile() && st.mtimeMs < cutoff) {
                freed += st.size
                fs.unlinkSync(full)
                removed++
              }
            } catch {
              /* 删不掉就跳过 */
            }
          }
        }
        console.log(`清理完成：删除 ${removed} 个文件，释放 ${(freed / 1024 / 1024).toFixed(1)} MB（${days} 天前）`)
        break
      }
      case 'apps': {
        const list = kb.list()
        for (const a of list.slice(0, 80)) {
          console.log(`${a.id}\t${a.name}\t${(a.process || []).join(',')}\tuses=${a.stats?.uses ?? 0}`)
        }
        console.log(`共 ${list.length} 个实体`)
        break
      }
      case 'resolve': {
        if (!rest[0]) throw new Error('用法: cli resolve <说法>')
        const hits = kb.resolve(rest.join(' '))
        if (!hits.length) {
          console.log('没认出来')
          process.exitCode = 1
          break
        }
        for (const h of hits) {
          console.log(`${h.score.toFixed(1)}\t${h.entity.id}\t${h.entity.name}\t${h.reason}`)
        }
        break
      }
      case 'doctor': {
        const rows: Array<[string, boolean, string]> = []
        const wins = await hands.windows()
        rows.push(['helper', wins.length > 0, `${wins.length} 个窗口`])
        const icons = await hands.desktopIcons(200)
        rows.push(['desktop-icons', !!icons.ok && icons.count > 0, `${icons.count || 0} 个`])
        const shot = await hands.screenshot({ path: path.join(ROOT, '.tmp', 'doctor-shot.png') })
        rows.push(['screenshot', !!shot.ok, String(shot.path || '')])
        const ocr = shot.ok ? await ocrImage(String(shot.path)) : ({ ok: false, error: 'no shot' } as { ok: boolean; error?: string })
        rows.push(['ocr', !!ocr.ok, ocr.ok ? `lang=${(ocr as { lang?: string }).lang}` : String((ocr as { error?: string }).error)])
        rows.push(['knowledge', kb.list().length > 0, `${kb.list().length} 个实体`])
        rows.push(['powershell', !!process.env.PSModulePath, process.env.PSModulePath ? '已安装' : '未检测到'])
        for (const [name, ok, detail] of rows) console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' · ' + detail : ''}`)
        process.exitCode = rows.every((r) => r[1]) ? 0 : 1
        break
      }
      default:
        console.log(`用法:
  cli windows            列出窗口
  cli fg                 当前前台窗口
  cli shot [hwnd]        截图
  cli elements [hwnd]    列出 UIA 元素
  cli ocr <图片>         识别文字
  cli apps               列出应用实体
  cli resolve <说法>      把中文/拼音解析成应用
  cli doctor             诊断 helper/截图/OCR/知识库`)
    }
  } finally {
    await hands.stop()
  }
}

main().catch((e) => {
  console.error('ERROR', e)
  process.exit(1)
})
