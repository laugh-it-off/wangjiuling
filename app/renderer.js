import * as THREE from 'three'
import { GLTFLoader } from './assets/jsm/loaders/GLTFLoader.js'

const stage = document.getElementById('stage')
const fatalEl = document.getElementById('fatal')
const micDot = document.getElementById('mic-dot')

function setMicIndicator(on) {
  if (micDot) micDot.style.display = on ? 'block' : 'none'
}

// 形象包参数由主进程通过查询串传入：?skin=名字&model=../skins/名字/model.glb&fov=32&margin=1.2
const params = new URLSearchParams(location.search)
const MODEL_URL = params.get('model') || './assets/model.glb'
const CAM_FOV = Number(params.get('fov')) || 32
const CAM_MARGIN = Number(params.get('margin')) || 1.2

// ---- 渲染模式：3d（glb） / sprite（透明视频或动图） ----
const MODE = params.get('renderer') === 'sprite' ? 'sprite' : '3d'
const SPRITE_KIND = params.get('spriteKind') || 'image'
const SPRITE_URL = params.get('sprite') || ''
// 自动裁掉素材四周的透明边（人物撑满窗口）；skin.json 里 "crop": "none" 可关闭
const SPRITE_CROP = params.get('crop') !== 'none'
// 裁剪后四周留一点余量，给动作视频（伸手/跳/尾巴）用；skin.json 里可用 cropPad 覆盖
const SPRITE_PAD = Math.max(0, Math.min(0.8, Number(params.get('cropPad')) || 0.3))

function failSprite(msg) {
  const el = document.getElementById('fatal')
  if (!el) return
  el.style.display = 'block'
  el.textContent = '形象加载失败：\n' + msg
  console.error(msg)
}

function clearFatal() {
  const el = document.getElementById('fatal')
  if (!el) return
  el.style.display = 'none'
  el.textContent = ''
}

// edge-tts 生成的 mp3：用 Chromium 音频播放；在线失败不再回退系统语音
let ttsAudio = null
let ttsPlayToken = 0

// 两种朗读方式（音频文件 / speechSynthesis）互斥；开始新的朗读前先停掉旧的，避免叠音。
function stopTtsPlayback() {
  ttsPlayToken += 1
  try {
    if (ttsAudio) {
      ttsAudio.pause()
      ttsAudio = null
    }
  } catch {}
  try {
    window.speechSynthesis?.cancel()
  } catch {}
}

function playTtsFile(file, volume = 50) {
  try {
    const startedAt = performance.now()
    const elapsed = () => Math.round(performance.now() - startedAt)
    stopTtsPlayback()
    const token = ttsPlayToken
    const url = 'file:///' + encodeURI(String(file).replace(/\\/g, '/'))
    console.log('tts play file: ' + url)
    const audio = new Audio(url)
    ttsAudio = audio
    const vol = Number(volume)
    audio.volume = Number.isFinite(vol) ? Math.max(0, Math.min(1, vol / 100)) : 0.5
    audio.addEventListener('loadedmetadata', () => {
      if (token === ttsPlayToken) console.log('tts audio loaded +' + elapsed() + 'ms')
    })
    audio.addEventListener('playing', () => {
      if (token === ttsPlayToken) console.log('tts audio playing +' + elapsed() + 'ms')
    })
    audio.onerror = () => {
      if (token !== ttsPlayToken) return
      console.error(
        'tts audio error code=' +
          (audio && audio.error ? audio.error.code : '?') +
          ' +' +
          elapsed() +
          'ms'
      )
      try {
        window.pet.ttsEnded()
      } catch {}
    }
    audio.onended = () => {
      if (token !== ttsPlayToken) return
      try {
        window.pet.ttsEnded()
      } catch {}
    }
    audio
      .play()
      .then(() => {
        if (token === ttsPlayToken) console.log('tts play resolved +' + elapsed() + 'ms')
      })
      .catch((e) =>
        console.error(
          'tts audio failed: ' +
            (e && e.message ? e.message : e) +
            ' +' +
            elapsed() +
            'ms'
        )
      )
  } catch (e) {
    console.error('tts audio failed: ' + (e && e.message ? e.message : e))
  }
}

function speakOut(text, rate = 1, voiceHint = '', volume = 50) {
  const synth = window.speechSynthesis
  const t = String(text || '').trim()
  if (!synth || !t) return
  try {
    stopTtsPlayback()
    const token = ttsPlayToken
    const u = new SpeechSynthesisUtterance(t)
    u.lang = 'zh-CN'
    u.rate = Math.max(0.5, Math.min(2, Number(rate) || 1))
    const vol = Number(volume)
    u.volume = Number.isFinite(vol) ? Math.max(0, Math.min(1, vol / 100)) : 0.5
    const voices = synth.getVoices()
    console.log('tts: ' + t.slice(0, 30) + ' · voices=' + voices.length)
    const v =
      (voiceHint && voices.find((x) => x.name.includes(voiceHint) || x.voiceURI.includes(voiceHint))) ||
      voices.find((x) => /zh|Chinese|Huihui|Yaoyao|Kangkang/i.test(x.name + ' ' + x.lang))
    if (v) u.voice = v
    u.onend = () => {
      if (token !== ttsPlayToken) return
      try {
        window.pet.ttsEnded()
      } catch {}
    }
    u.onerror = () => {
      if (token !== ttsPlayToken) return
      try {
        window.pet.ttsEnded()
      } catch {}
    }
    synth.speak(u)
  } catch (e) {
    console.error('tts failed: ' + (e && e.message ? e.message : e))
  }
}

/* ---------- 语义播放器（P1.6-1）：play(语义名) / 序列接力 / 被打断 ---------- */
const SKIN_ID = params.get('skin') || ''
let skinAnims = {}
let playerMode = '3d'
let spriteLayoutFor = null
let spriteMediaEl = null
let playToken = 0
let currentSemantic = ''
let onSemantic3d = null
let faceHook = null // 3D：设置模型朝向（度）
let faceOffset = 0 // 新模型朝向基准不同时，在 skin.json 里用 facing.offset 修正

// 诊断：页面启动后前 10 分钟记录合成器/渲染帧间隔，超过 300ms 记一笔
;(() => {
  let last = performance.now()
  const started = last
  function tick(now) {
    const gap = now - last
    if (gap > 300 && gap < 30000 && document.visibilityState === 'visible') {
      console.log(`frame gap: ${Math.round(gap)}ms sem=${currentSemantic || '-'}`)
    }
    last = now
    if (now - started < 10 * 60 * 1000) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
})()

function setSkinAnims(json) {
  try {
    skinAnims = JSON.parse(json) || {}
  } catch {
    skinAnims = {}
  }
}

// 缺动作降级：目标 → state.idle → 该形象第一个可用（见需求 §12.4）
function pickAnim(sem) {
  if (skinAnims[sem]) return skinAnims[sem]
  if (skinAnims['state.idle']) return skinAnims['state.idle']
  const keys = Object.keys(skinAnims)
  return keys.length ? skinAnims[keys[0]] : null
}

function animFile(file) {
  return '../skins/' + encodeURIComponent(SKIN_ID) + '/' + String(file).split('/').map(encodeURIComponent).join('/')
}

async function playSemantic(sem, opts = {}) {
  // 拖拽松手：先补播“慢慢落下”的一段，再回待机
  if (sem === 'state.idle' && opts.fall && playerMode === 'sprite') {
    const dragEntry = skinAnims['emote.dragged']
    const holdEnd = Number(dragEntry && dragEntry.holdEnd)
    if (dragEntry && Number.isFinite(holdEnd) && holdEnd >= 0) {
      currentSemantic = 'emote.dragged'
      try {
        window.pet.animState(false)
      } catch {}
      const fallToken = ++playToken
      if (spriteLayoutFor) spriteLayoutFor('emote.dragged')
      const fallStart = Number(dragEntry.fallStart)
      const fallSeg = {
        ...dragEntry,
        loop: false,
        startAt: Number.isFinite(fallStart) && fallStart >= 0 ? fallStart : holdEnd
      }
      await spriteRun(fallSeg, fallToken, false)
      if (fallToken === playToken) return await playSemantic('state.idle')
      return false
    }
  }
  currentSemantic = sem
  try {
    window.pet.animState(sem !== 'state.idle')
  } catch {}
  const entry = pickAnim(sem)
  const token = ++playToken
  if (playerMode === 'sprite') {
    if (spriteLayoutFor) spriteLayoutFor(sem)
    const finished = await spriteRun(entry, token, !!opts.loop)
    // 失败且没被新命令打断：必须把 busy 放掉，否则主进程会一直以为在动作
    if (!finished && token === playToken) {
      currentSemantic = 'state.idle'
      try {
        window.pet.animState(false)
      } catch {}
      return false
    }
    // 一次性动作播完（没被打断）→ 自动回 idle
    if (finished && token === playToken && sem !== 'state.idle') playSemantic('state.idle')
    return finished
  }
  if (onSemantic3d) onSemantic3d(sem, entry)
  return true
}

async function spriteRun(entry, token, forceLoop = false) {
  const media = spriteMediaEl
  if (!media || !entry) return false
  const segs = entry.seq && entry.seq.length ? entry.seq : [entry]
  for (const seg of segs) {
    if (token !== playToken) return false
    if (!seg || !seg.file) continue
    const ok = await playSpriteSeg(media, seg, token, forceLoop)
    if (!ok) return false
  }
  return true
}

function playSpriteSeg(media, seg, token, forceLoop = false) {
  const loop = forceLoop || !!seg.loop
  // 图片形象（webp/png/apng/gif）没有 video API，不能调 play()/currentTime
  if (SPRITE_KIND !== 'video') {
    return new Promise((resolve) => {
      let settled = false
      let timer = null
      let watch = null
      const finish = (ok) => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        if (watch) clearInterval(watch)
        media.removeEventListener('error', onError)
        resolve(ok)
      }
      const onError = () => finish(false)
      media.addEventListener('error', onError)
      try {
        media.src = animFile(seg.file)
      } catch {
        finish(false)
        return
      }
      if (loop) {
        watch = setInterval(() => {
          if (token !== playToken) finish(false)
        }, 200)
      } else {
        timer = setTimeout(() => finish(true), 2500)
      }
    })
  }
  return new Promise((resolve) => {
    let settled = false
    let overlay = null
    let overlayTimer = null
    const cleanupOverlay = () => {
      if (overlayTimer) {
        clearTimeout(overlayTimer)
        overlayTimer = null
      }
      if (overlay) {
        const clone = overlay
        overlay = null
        try {
          clone.pause()
          clone.removeAttribute('src')
          clone.load()
          clone.remove()
        } catch {}
      }
    }
    const finish = (ok) => {
      if (settled) return
      settled = true
      media.removeEventListener('ended', onEnded)
      media.removeEventListener('error', onError)
      clearTimeout(timer)
      if (watch) clearInterval(watch)
      if (holdWatch) clearInterval(holdWatch)
      cleanupOverlay()
      resolve(ok)
    }
    // 强制循环的单段视频（如拖拽悬空反馈）用一次叠化重播，避免一轮播完硬切回开头
    const smoothLoop = forceLoop && !seg.loop
    const holdStart = Number(seg.holdStart)
    const holdEnd = Number(seg.holdEnd)
    const hasHold = smoothLoop && Number.isFinite(holdStart) && Number.isFinite(holdEnd) && holdEnd > holdStart
    let overlayStart = 0
    const swapOverlay = () => {
      if (!overlay || settled) return
      const clone = overlay
      const t = Number.isFinite(clone.currentTime) ? clone.currentTime : 0
      let done = false
      const apply = () => {
        if (done || settled) return
        done = true
        try {
          media.currentTime = t
          media.play().catch(() => {})
        } catch {}
        cleanupOverlay()
      }
      try {
        media.addEventListener('seeked', apply, { once: true })
        media.currentTime = t
        setTimeout(apply, 80)
      } catch {
        apply()
      }
    }
    const startOverlay = () => {
      if (settled || !overlay) return
      const clone = overlay
      try {
        clone.currentTime = overlayStart
        clone.play().catch(() => {})
      } catch {}
      requestAnimationFrame(() => {
        try {
          clone.style.opacity = '1'
        } catch {}
      })
      overlayTimer = setTimeout(swapOverlay, 130)
    }
    const restartSmooth = (startAt = 0) => {
      if (settled || overlay) return
      overlayStart = startAt
      try {
        const clone = document.createElement('video')
        clone.muted = true
        clone.playsInline = true
        clone.preload = 'auto'
        clone.style.cssText = media.style.cssText
        clone.style.opacity = '0'
        clone.style.transition = 'opacity 110ms linear'
        clone.style.zIndex = '2'
        clone.style.pointerEvents = 'none'
        clone.src = media.currentSrc || media.src
        ;(media.parentNode || document.body).appendChild(clone)
        overlay = clone
        if (clone.readyState >= 1) startOverlay()
        else clone.addEventListener('loadedmetadata', startOverlay, { once: true })
      } catch {
        finish(true)
      }
    }
    const onEnded = () => {
      if (smoothLoop) {
        if (token === playToken) restartSmooth(hasHold ? holdStart : 0)
        else finish(false)
        return
      }
      finish(true)
    }
    const onError = () => finish(false)
    let watch = null
    // 非循环段：播完（或超时 8 秒）进下一段
    const timer = loop ? setTimeout(() => {}, 0) : setTimeout(() => finish(true), 8000)
    media.loop = loop && !smoothLoop
    let holdWatch = null
    media.addEventListener('ended', onEnded)
    media.addEventListener('error', onError)
    media.src = animFile(seg.file)
    try {
      console.log(`sprite seg: ${seg.file} sem=${currentSemantic} loop=${loop}`)
    } catch {}
    const startAt = Number(seg.startAt)
    if (Number.isFinite(startAt) && startAt > 0) {
      media.addEventListener(
        'loadedmetadata',
        () => {
          try {
            const dur = Number.isFinite(media.duration) ? media.duration : startAt
            media.currentTime = Math.max(0, Math.min(startAt, dur - 0.05))
          } catch {}
          media.play().catch(() => finish(false))
        },
        { once: true }
      )
    } else {
      media.play().catch(() => finish(false))
    }
    if (loop) {
      // 循环段：一直播到被打断（新的 play 会改 token 并换 src）
      watch = setInterval(() => {
        if (token !== playToken) finish(false)
      }, 200)
    }
    if (hasHold) {
      // 拖拽悬空反馈：先播站起/飘起，到悬空段末尾后只循环中间的悬空段，不反复落下再升起
      holdWatch = setInterval(() => {
        if (settled || overlay || token !== playToken) return
        if (media.currentTime >= holdEnd - 0.02) restartSmooth(holdStart)
      }, 60)
    }
  })
}

function handlePetCommand(cmd) {
  if (!cmd || typeof cmd !== 'object') return
  if (cmd.op === 'micState') {
    setMicIndicator(!!cmd.on)
    return
  }
  if (cmd.op === 'playTtsFile' && cmd.file) {
    playTtsFile(String(cmd.file), Number(cmd.volume))
    return
  }
  if (cmd.op === 'speak') {
    speakOut(String(cmd.text || ''), Number(cmd.rate) || 1, String(cmd.voice || ''), Number(cmd.volume))
    return
  }
  if (cmd.op === 'speakStop') {
    stopTtsPlayback()
    return
  }
  if (cmd.op === 'stop') {
    handlePetCommand.token = (handlePetCommand.token || 0) + 1
    playToken++
    playSemantic('state.idle')
    return
  }
  if (cmd.op === 'face' && faceHook) {
    faceHook(Number(cmd.deg) || 0)
    return
  }
  // 直接播某个素材文件（不经过语义映射），用于预览/挑动作
  if (cmd.op === 'playfile' && cmd.file) {
    const token = ++playToken
    currentSemantic = 'file:' + cmd.file
    if (playerMode !== 'sprite') {
      // 3D 没有 webm 播放器：明确回 idle，别把 animBusy 永久锁死
      currentSemantic = 'state.idle'
      try {
        window.pet.animState(false)
      } catch {}
      return
    }
    try {
      window.pet.animState(true)
    } catch {}
    spriteRun({ file: String(cmd.file), loop: false }, token).then((ok) => {
      if (!ok && token === playToken) {
        currentSemantic = 'state.idle'
        try {
          window.pet.animState(false)
        } catch {}
        playSemantic('state.idle')
        return
      }
      if (ok && token === playToken) playSemantic('state.idle')
    })
    return
  }
  if (cmd.op !== 'play' || !cmd.semantic) return
  const sem = String(cmd.semantic)
  playSemantic(sem, { loop: !!cmd.loop, fall: !!cmd.fall }).catch(() => {
    currentSemantic = 'state.idle'
    try {
      window.pet.animState(false)
    } catch {}
  })
  // 任何新的播放命令都要让上一条命令的 10 秒回 idle 定时器失效，
  // 否则先点桌宠（点了笑脸）再点睡觉时，旧定时器会把睡着的动画顶回 idle
  const token = (handlePetCommand.token = (handlePetCommand.token || 0) + 1)
  // 手工播"循环类"状态（如 state.walk）时，10 秒后自动回 idle，
  // 否则会一直走个不停；idle / sleep 系列保持不动
  if (sem !== 'state.idle' && !sem.startsWith('state.sleep') && !cmd.hold) {
    setTimeout(() => {
      if (handlePetCommand.token === token) playSemantic('state.idle')
    }, 10000)
  }
}

window.addEventListener('DOMContentLoaded', () => {})

function startSprite() {
  const stageEl = document.getElementById('stage')
  if (stageEl) stageEl.style.display = 'none'

  const cv = document.createElement('canvas')
  const ctx = cv.getContext('2d', { willReadFrequently: true })
  const media = SPRITE_KIND === 'video'
    ? document.getElementById('spriteVideo')
    : document.getElementById('spriteImg')
  let layout = null // { s, bx, by, sw, sh }
  let currentBox = null
  let spriteReadyForIdle = false
  let idleResumeTimer = null

  function resumeIdleVideo() {
    if (SPRITE_KIND !== 'video' || !spriteReadyForIdle || !media) return
    if (document.visibilityState === 'hidden') return
    if (currentSemantic && currentSemantic !== 'state.idle') return
    if (!media.paused && !media.ended) {
      if (!media.loop) media.loop = true
      return
    }
    try {
      if (
        media.ended ||
        (Number.isFinite(media.duration) && media.currentTime >= media.duration - 0.05)
      ) {
        media.currentTime = 0
      }
      media.loop = true
      media
        .play()
        .then(() => {
          try {
            console.log(
              `sprite idle video resumed ended=${media.ended} t=${Number(media.currentTime || 0).toFixed(2)} loop=${media.loop}`
            )
          } catch {}
        })
        .catch(() => {})
    } catch {}
  }

  function scheduleIdleResume() {
    if (SPRITE_KIND !== 'video' || idleResumeTimer) return
    // 持续看门狗：单 idle 视频一旦意外停住/播完，没有别的动画能兜住，自动把它拉回播放。
    idleResumeTimer = setInterval(resumeIdleVideo, 1000)
  }

  if (SPRITE_KIND === 'video') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) scheduleIdleResume()
    })
    window.addEventListener('focus', scheduleIdleResume)
    window.addEventListener('pageshow', scheduleIdleResume)
  }

  // P1.6-1：sprite 播放器接外部命令（主进程转发）
  playerMode = 'sprite'
  spriteLayoutFor = applySemanticLayout
  spriteMediaEl = media
  if (SPRITE_KIND === 'video') {
    // 待机视频正常循环时每个周期都会触发 waiting/canplay/playing，逐个事件打日志会在空闲时刷屏；
    // 这里只保留真正的媒体错误，循环/缓冲过程不再打印。
    media.addEventListener('error', () => {
      try {
        console.log(
          `sprite media error: sem=${currentSemantic || '-'} ready=${media.readyState} t=${Number(media.currentTime || 0).toFixed(2)}`
        )
      } catch {}
    })
  }
  window.pet.onAnimations(setSkinAnims)
window.pet.onFacing((deg) => {
  faceOffset = Number(deg) || 0
})
  window.pet.onPlay(handlePetCommand)

  function nativeSize() {
    return SPRITE_KIND === 'video'
      ? { w: media.videoWidth || 0, h: media.videoHeight || 0 }
      : { w: media.naturalWidth || 0, h: media.naturalHeight || 0 }
  }

  function drawToCanvas() {
    const { w, h } = nativeSize()
    if (!w || !h) return false
    if (cv.width !== w || cv.height !== h) {
      cv.width = w
      cv.height = h
    }
    ctx.clearRect(0, 0, w, h)
    try {
      ctx.drawImage(media, 0, 0, w, h)
      return true
    } catch {
      return false
    }
  }

  function alphaBbox() {
    const { w, h } = nativeSize()
    if (!drawToCanvas()) return null
    const d = ctx.getImageData(0, 0, w, h).data
    let minX = w
    let minY = h
    let maxX = -1
    let maxY = -1
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        if (d[(y * w + x) * 4 + 3] > 16) {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
    }
    if (maxX < minX || maxY < minY) return null
    return { x: minX, y: minY, w: maxX - minX + 2, h: maxY - minY + 2 }
  }

  function unionBbox(a, b) {
    if (!a) return b
    if (!b) return a
    const x = Math.min(a.x, b.x)
    const y = Math.min(a.y, b.y)
    const r = Math.max(a.x + a.w, b.x + b.w)
    const bt = Math.max(a.y + a.h, b.y + b.h)
    return { x, y, w: r - x, h: bt - y }
  }

  function padBox(box, pad) {
    if (!box) return box
    const { w, h } = nativeSize()
    if (!w || !h) return box
    const dx = (box.w * pad) / 2
    const dy = (box.h * pad) / 2
    const x = Math.max(0, Math.floor(box.x - dx))
    const y = Math.max(0, Math.floor(box.y - dy))
    const r = Math.min(w, Math.ceil(box.x + box.w + dx))
    const b = Math.min(h, Math.ceil(box.y + box.h + dy))
    return { x, y, w: Math.max(1, r - x), h: Math.max(1, b - y) }
  }

  function applyLayout(box) {    currentBox = box
    const { w: sw, h: sh } = nativeSize()
    if (!box || !sw || !sh) {
      layout = { s: 1, bx: 0, by: 0, sw, sh }
      media.style.position = ''
      media.style.transform = 'none'
      media.style.width = '100%'
      media.style.height = '100%'
      media.style.objectFit = 'contain'
      return
    }
    const s = Math.min(window.innerWidth / box.w, window.innerHeight / box.h)
    layout = { s, bx: box.x, by: box.y, sw, sh }
    media.style.position = 'absolute'
    media.style.left = '0'
    media.style.top = '0'
    media.style.width = sw + 'px'
    media.style.height = sh + 'px'
    media.style.maxWidth = 'none'
    media.style.maxHeight = 'none'
    media.style.objectFit = 'none'
    media.style.transformOrigin = '0 0'
    media.style.transform = 'translate(' + -box.x * s + 'px,' + -box.y * s + 'px) scale(' + s + ')'
  }

  function sampleAlpha(clientX, clientY) {
    const L = layout
    if (!L || !L.sw) return false
    const x = Math.floor(clientX / L.s + L.bx)
    const y = Math.floor(clientY / L.s + L.by)
    if (x < 0 || y < 0 || x >= L.sw || y >= L.sh) return false
    if (!drawToCanvas()) return false
    try {
      return ctx.getImageData(x, y, 1, 1).data[3] > 24
    } catch {
      return false
    }
  }

  function setupInteraction() {
    let lastHit = false
    let hitAt = 0
    let dragging = false
    let dragMoved = 0
    let scaling = false
    let scaleStartY = 0

    window.addEventListener('pointermove', (e) => {
      const now = performance.now()
      // 拖拽/缩放期间不切穿透，否则窗口被屏幕边缘夹住、光标离开鱼身时会收不到 pointerup
      if (!dragging && !scaling && now - hitAt > 30) {
        hitAt = now
        const hit = sampleAlpha(e.clientX, e.clientY)
        if (hit !== lastHit) {
          lastHit = hit
          window.pet.hit(hit)
        }
      }
      if (scaling) {
        window.pet.scaleDrag(e.screenY - scaleStartY)
        return
      }
      if (!dragging) return
      dragMoved += Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0)
    })

    window.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !lastHit) return
      try {
        e.target.setPointerCapture(e.pointerId)
      } catch {}
      if (e.ctrlKey || e.altKey) {
        scaling = true
        scaleStartY = e.screenY
        window.pet.scaleDragStart()
        return
      }
      dragMoved = 0
      dragging = true
      window.pet.dragStart()
    })

    window.addEventListener('pointerup', () => {
      if (scaling) {
        scaling = false
        window.pet.scaleDragEnd()
        return
      }
      if (!dragging) return
      dragging = false
      window.pet.dragEnd()
      if (dragMoved < 5) {
        try {
          window.pet.interact()
        } catch {}
      }
    })

    window.addEventListener('pointercancel', () => {
      if (scaling) {
        scaling = false
        window.pet.scaleDragEnd()
        return
      }
      if (!dragging) return
      dragging = false
      window.pet.dragEnd()
    })

    // 微信截图等全局热键会抢走鼠标输入，pointerup 可能收不到；
    // 失焦、捕获丢失、页面隐藏时也要结束拖拽/缩放，避免主进程继续让窗口跟鼠标走。
    function endPointerActions() {
      if (scaling) {
        scaling = false
        window.pet.scaleDragEnd()
      }
      if (dragging) {
        dragging = false
        window.pet.dragEnd()
      }
    }
    window.addEventListener('blur', endPointerActions)
    window.addEventListener('lostpointercapture', endPointerActions, true)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) endPointerActions()
    })

    window.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        if (e.deltaY) window.pet.scaleBy(e.deltaY)
      },
      { passive: false }
    )
    window.addEventListener('resize', () => {
      if (currentBox) applyLayout(currentBox)
    })
  }

  // 视频要采样多帧求并集（角色会动），并且要躲开「seek 不触发」的极端情况
  function sampleVideoBox(done) {
    const dur = isFinite(media.duration) ? media.duration : 0
    if (!dur) return done(null)
    const times = [0.02, 0.18, 0.36, 0.54, 0.72, 0.9].map((p) =>
      Math.max(0, Math.min(dur - 0.03, dur * p))
    )
    let union = null
    let i = 0
    const next = () => {
      if (i >= times.length) {
        try {
          media.currentTime = 0
        } catch {}
        media.play().catch(() => {})
        return done(union)
      }
      const t = times[i++]
      let fired = false
      const finish = () => {
        if (fired) return
        fired = true
        media.removeEventListener('seeked', finish)
        const b = alphaBbox()
        union = unionBbox(union, b)
        next()
      }
      media.addEventListener('seeked', finish)
      try {
        media.currentTime = t
      } catch {
        finish()
      }
      setTimeout(finish, 500)
    }
    try {
      media.pause()
    } catch {}
    next()
  }

  const semanticBoxes = new Map()
  let idleBox = null

  function waitSeek(video, t) {
    return new Promise((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        video.removeEventListener('seeked', finish)
        resolve()
      }
      video.addEventListener('seeked', finish)
      try {
        video.currentTime = t
      } catch {
        finish()
      }
      setTimeout(finish, 350)
    })
  }

  function sampleFileBox(file) {
    return new Promise((resolve) => {
      const video = document.createElement('video')
      video.muted = true
      video.preload = 'auto'
      video.playsInline = true
      video.style.position = 'fixed'
      video.style.left = '-9999px'
      video.style.width = '1px'
      video.style.height = '1px'
      document.body.appendChild(video)
      const cleanup = () => {
        try {
          video.pause()
          video.removeAttribute('src')
          video.load()
          video.remove()
        } catch {}
      }
      video.addEventListener(
        'error',
        () => {
          cleanup()
          resolve(null)
        },
        { once: true }
      )
      video.addEventListener(
        'loadeddata',
        async () => {
          const w = video.videoWidth
          const h = video.videoHeight
          if (!w || !h) {
            cleanup()
            resolve(null)
            return
          }
          const tmp = document.createElement('canvas')
          tmp.width = w
          tmp.height = h
          const tctx = tmp.getContext('2d', { willReadFrequently: true })
          const dur = isFinite(video.duration) ? video.duration : 0
          const times = dur
            ? [0.02, 0.25, 0.5, 0.75, 0.92].map((p) => Math.max(0, Math.min(dur - 0.03, dur * p)))
            : [0]
          let union = null
          for (const t of times) {
            await waitSeek(video, t)
            try {
              tctx.clearRect(0, 0, w, h)
              tctx.drawImage(video, 0, 0, w, h)
              const d = tctx.getImageData(0, 0, w, h).data
              let minX = w
              let minY = h
              let maxX = -1
              let maxY = -1
              for (let y = 0; y < h; y += 2) {
                for (let x = 0; x < w; x += 2) {
                  if (d[(y * w + x) * 4 + 3] > 16) {
                    if (x < minX) minX = x
                    if (x > maxX) maxX = x
                    if (y < minY) minY = y
                    if (y > maxY) maxY = y
                  }
                }
              }
              if (maxX >= minX && maxY >= minY) {
                union = unionBbox(union, { x: minX, y: minY, w: maxX - minX + 2, h: maxY - minY + 2 })
              }
            } catch {}
          }
          cleanup()
          resolve(union)
        },
        { once: true }
      )
      video.src = animFile(file)
    })
  }

  async function prepareSemanticLayout(sem) {
    const entry = pickAnim(sem)
    if (!entry) return
    const segs = entry.seq && entry.seq.length ? entry.seq : [entry]
    let union = null
    for (const seg of segs) {
      if (!seg || !seg.file) continue
      union = unionBbox(union, await sampleFileBox(seg.file))
    }
    const padded = padBox(union, SPRITE_PAD)
    if (padded) {
      semanticBoxes.set(sem, padded)
      console.log('sprite layout ready: ' + sem + ' ' + padded.w + 'x' + padded.h)
    }
  }

  function applySemanticLayout(sem) {
    if (sem === 'state.sleep' || sem === 'state.sleep.start') {
      const box = semanticBoxes.get('state.sleep') || semanticBoxes.get('state.sleep.start')
      if (box) {
        window.pet.resizeForAspect(box.w / box.h)
        setTimeout(() => applyLayout(box), 40)
        return
      }
    }
    if (sem === 'state.idle' || sem === 'state.sleep.end') {
      if (idleBox) {
        window.pet.resizeForAspect(idleBox.w / idleBox.h)
        setTimeout(() => applyLayout(idleBox), 40)
      }
    }
  }

  function afterReady(mediaW, mediaH) {    if (!mediaW || !mediaH) {
      failSprite('素材尺寸为 0：' + SPRITE_URL)
      return
    }
    clearFatal()
    setupInteraction()
    const signalReady = () => {
      // 等布局真正应用完（含缩放/裁剪）再通知，避免主进程过早显示造成的"变形"
      setTimeout(() => {
        try {
          window.pet.ready()
        } catch {}
      }, 80)
    }
    if (!SPRITE_CROP) {
      window.pet.resizeForAspect(mediaW / mediaH)
      applyLayout(null)
      spriteReadyForIdle = true
      signalReady()
      scheduleIdleResume()
      return
    }
    if (SPRITE_KIND === 'video') {
      sampleVideoBox((box) => {
        const padded = padBox(box, SPRITE_PAD)
        idleBox = padded
        window.pet.resizeForAspect(padded ? padded.w / padded.h : mediaW / mediaH)
        setTimeout(() => {
          applyLayout(padded)
          spriteReadyForIdle = true
          signalReady()
          scheduleIdleResume()
          console.log(
            `sprite idle ready current=${currentSemantic || '-'} paused=${media.paused} ended=${media.ended} loop=${media.loop} vis=${document.visibilityState}`
          )
          void prepareSemanticLayout('state.sleep')
          if (skinAnims['emote.dragged']) void prepareSemanticLayout('emote.dragged')
        }, 80)
      })
    } else {
      const padded = padBox(alphaBbox(), SPRITE_PAD)
      idleBox = padded
      window.pet.resizeForAspect(padded ? padded.w / padded.h : mediaW / mediaH)
      applyLayout(padded)
      spriteReadyForIdle = true
      signalReady()
      scheduleIdleResume()
      void prepareSemanticLayout('state.sleep')
      if (skinAnims['emote.dragged']) void prepareSemanticLayout('emote.dragged')
    }
  }

  if (SPRITE_KIND === 'video') {
    const onInitialError = () => failSprite('视频加载失败：' + SPRITE_URL)
    media.addEventListener('error', onInitialError)
    media.src = SPRITE_URL
    media.style.display = 'block'
    media.addEventListener('loadedmetadata', () => {
      media.removeEventListener('error', onInitialError)
      media.play().catch(() => {})
      afterReady(media.videoWidth, media.videoHeight)
    }, { once: true })
    return
  }

  const onInitialImgError = () => failSprite('图片加载失败：' + SPRITE_URL)
  media.addEventListener('error', onInitialImgError)
  media.addEventListener(
    'load',
    () => {
      media.removeEventListener('error', onInitialImgError)
      afterReady(media.naturalWidth, media.naturalHeight)
    },
    { once: true }
  )
  media.src = SPRITE_URL
  media.style.display = 'block'
}

function start3d() {
  let baseYaw = 0
  let faceTarget = 0

function fail(msg) {
  fatalEl.style.display = 'block'
  fatalEl.textContent = '3D 加载失败：\n' + msg
  console.error(msg)
}

/* ---------- 渲染器 ---------- */
const renderer = (() => {
  try {
    return new THREE.WebGLRenderer({ antialias: true, alpha: true, premultipliedAlpha: false })
  } catch (e) {
    fail('WebGL 初始化失败：' + (e && e.message ? e.message : e))
    return null
  }
})()
if (!renderer) return
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
renderer.setSize(window.innerWidth, window.innerHeight)
renderer.setClearColor(0x000000, 0)
renderer.outputColorSpace = THREE.SRGBColorSpace
stage.appendChild(renderer.domElement)

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(CAM_FOV, window.innerWidth / window.innerHeight, 0.01, 100)

scene.add(new THREE.AmbientLight(0xffffff, 0.92))
const key = new THREE.DirectionalLight(0xfff4e6, 1.85)
key.position.set(1.6, 2.6, 2.4)
scene.add(key)
const fill = new THREE.DirectionalLight(0x9fc4ff, 0.85)
fill.position.set(-2, 1.2, 1.2)
scene.add(fill)
const rim = new THREE.DirectionalLight(0xbcd8ff, 0.8)
rim.position.set(0, 1.5, -3)
scene.add(rim)

/* ---------- 状态 ---------- */
let model = null
let mixer = null
const actions = {}
let currentAction = null
let modelH = 1
let modelW = 1
let fitLogged = false
let baseY = 0
let paused = false
let rafId = 0
let lastFrame = 0
const clock = new THREE.Clock()

const raycaster = new THREE.Raycaster()
const ndc = new THREE.Vector2()
let lastHit = false
let hitCheckAt = 0

/* ---------- 取景 ---------- */
function fitCamera() {
  if (!model) return
  const W = window.innerWidth
  const H = window.innerHeight
  const aspect = W / Math.max(1, H)
  camera.aspect = aspect

  const vFov = (camera.fov * Math.PI) / 180
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect)
  // 留边距：鱼身离窗口边缘留一点（太小会让鱼头贴到窗口上沿，点鱼头容易点到窗口边）
  const margin = CAM_MARGIN
  const distV = (modelH * margin * 0.5) / Math.tan(vFov / 2)
  const distH = (modelW * margin * 0.5) / Math.tan(hFov / 2)
  const dist = Math.max(distV, distH)
  if (!fitLogged) {
    fitLogged = true
    console.log(
      `fit model=${modelW.toFixed(3)}x${modelH.toFixed(3)} aspect=${(modelW / modelH).toFixed(3)} win=${aspect.toFixed(3)} by=${distH >= distV ? 'width' : 'height'}`
    )
  }

  const visibleH = 2 * dist * Math.tan(vFov / 2)
  const targetY = visibleH * 0.5 - visibleH * 0.01

  camera.position.set(0, targetY + modelH * 0.04, dist)
  camera.lookAt(0, targetY, 0)
  camera.updateProjectionMatrix()
}

/* ---------- 动画 ---------- */
// 一次性动作：播完要回 idle，否则会一直停在那个姿势
const ONE_SHOT = new Set(['contact', 'pet', 'play', 'look', 'listen'])

function play(name, fade = 0.25) {
  const next = actions[name]
  if (!next || next === currentAction) return false
  next.reset()
  next.setEffectiveWeight(1)
  if (ONE_SHOT.has(name)) {
    next.setLoop(THREE.LoopOnce, 1)
    next.clampWhenFinished = true
  } else {
    next.setLoop(THREE.LoopRepeat, Infinity)
  }
  next.fadeIn(fade)
  next.play()
  if (currentAction) currentAction.fadeOut(fade)
  currentAction = next
  return true
}

/* ---------- 脸的尺寸锁 ----------
 * 脸是 5 张整脸网格（WhaleFace/Smile/ClosedEyes/Blink/SmileBlink），靠 scale 0↔1 切换。
 * 两段动画交叉淡入时 three.js 会把两个脸的 scale 都插到 0.5，脸就缩一半。
 * 每帧只保留最大那张、并强制满尺寸；全 0 时兜底回默认脸。
 */
const FACE_NAMES = ['WhaleFace', 'Smile', 'ClosedEyes', 'Blink', 'SmileBlink']
const faces = {}
let bodyNode = null
let headNode = null

// 保险：Body/Head 的缩放轨道只该在 0.9~1.15 之间（模型原本 0.954~1.105）。
// 超出这个范围说明交叉淡入把缩放串了，直接卡回来，不让它越点越大。
function clampSquash() {
  for (const n of [bodyNode, headNode]) {
    if (!n) continue
    const s = n.scale
    if (s.x < 0.9 || s.x > 1.15 || s.y < 0.9 || s.y > 1.15 || s.z < 0.9 || s.z > 1.15) {
      s.set(
        THREE.MathUtils.clamp(s.x, 0.9, 1.15),
        THREE.MathUtils.clamp(s.y, 0.9, 1.15),
        THREE.MathUtils.clamp(s.z, 0.9, 1.15)
      )
    }
  }
}

function lockFaceScale() {
  let best = null
  let bestScale = 0
  for (const name of FACE_NAMES) {
    const node = faces[name]
    if (!node) continue
    if (node.scale.x > bestScale) {
      bestScale = node.scale.x
      best = node
    }
  }
  if (!best || bestScale <= 0.01) {
    const base = faces.WhaleFace
    if (base && base.scale.x < 0.01) base.scale.setScalar(1)
    return
  }
  const want = bestScale >= 1 ? bestScale : 1
  for (const name of FACE_NAMES) {
    const node = faces[name]
    if (!node) continue
    const target = node === best ? want : 0
    if (Math.abs(node.scale.x - target) > 0.001) node.scale.setScalar(target)
  }
}

/* ---------- 命中：只有鱼身接鼠标 ---------- */
function checkHit(e) {
  // 拖拽/缩放期间不要按“鼠标是否还在鱼身上”切穿透：
  // 窗口被屏幕边缘夹住后光标会离开鱼身，切了穿透就收不到 pointerup，拖拽会“丢鼠标”
  if (dragging || scaling) return
  if (!model) return
  const now = performance.now()
  if (now - hitCheckAt < 30) return
  hitCheckAt = now

  const rect = renderer.domElement.getBoundingClientRect()
  ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
  ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
  raycaster.setFromCamera(ndc, camera)
  const hit = raycaster.intersectObject(model, true).length > 0

  if (hit !== lastHit) {
    lastHit = hit
    window.pet.hit(hit)
  }
}

window.addEventListener('pointermove', checkHit)

/* 窗口默认整窗穿透，鼠标移进来时先收到转发的 move，命中后立刻取消穿透 */
let dragging = false
let dragMoved = 0
let scaling = false
let scaleStartY = 0

window.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  if (!lastHit) return
  try {
    e.target.setPointerCapture(e.pointerId)
  } catch {}

  // Ctrl / Alt + 拖动 = 缩放（每 5px 1%）
  // 必须用 screenY：窗口在缩放过程中位置和尺寸都在变，clientY 会自己漂
  if (e.ctrlKey || e.altKey) {
    scaling = true
    scaleStartY = e.screenY
    window.pet.scaleDragStart()
    return
  }

  dragMoved = 0
  dragging = true
  window.pet.dragStart()
})

window.addEventListener('pointermove', (e) => {
  if (scaling) {
    window.pet.scaleDrag(e.screenY - scaleStartY)
    return
  }
  if (!dragging) return
  dragMoved += Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0)
})

window.addEventListener('pointerup', () => {
  if (scaling) {
    scaling = false
    window.pet.scaleDragEnd()
    return
  }
  if (!dragging) return
  dragging = false
  window.pet.dragEnd()
  if (dragMoved < 5) {
    // 正在做别的动作时不打断它
    if (!currentSemantic || currentSemantic === 'state.idle') {
      play('contact', 0.1)
      // contact 播完自己回 idle（3D clip 播完会停最后一帧，看着像卡住）
      setTimeout(() => {
        if (!currentSemantic || currentSemantic === 'state.idle') play('idle', 0.2)
      }, 1200)
    }
    try {
      window.pet.interact()
    } catch {}
  }
})

window.addEventListener('pointercancel', () => {
  if (scaling) {
    scaling = false
    window.pet.scaleDragEnd()
    return
  }
  if (!dragging) return
  dragging = false
  window.pet.dragEnd()
})

window.addEventListener('contextmenu', (e) => e.preventDefault())

// 滚轮调大小（只在鱼身上滚，不抢页面/桌面滚动）
window.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    if (e.deltaY === 0) return
    window.pet.scaleBy(e.deltaY)
  },
  { passive: false }
)

/* ---------- 加载模型 ---------- */
const loader = new GLTFLoader()
loader.load(
  MODEL_URL,
  (gltf) => {
    model = gltf.scene
    baseYaw = model.rotation.y
    faceTarget = baseYaw
    faceHook = (deg) => {
      faceTarget = baseYaw + ((Number(deg) + faceOffset) * Math.PI) / 180
    }
    model.traverse((o) => {
      if (o.isMesh) o.frustumCulled = false
      // FaceInk 是模型里一张纯黑的“描边脸”，缩放动画一掺和就从脸里透出来
      if (o.name === 'FaceInk') o.visible = false
      if (FACE_NAMES.includes(o.name)) faces[o.name] = o
      if (o.name === 'Body') bodyNode = o
      if (o.name === 'Head') headNode = o
    })

    const box = new THREE.Box3().setFromObject(model)
    const size = new THREE.Vector3()
    const center = new THREE.Vector3()
    box.getSize(size)
    box.getCenter(center)
    model.position.x -= center.x
    model.position.z -= center.z
    model.position.y -= box.min.y
    baseY = model.position.y
    scene.add(model)

    modelH = size.y || 1
    modelW = size.x || 1

    // 让窗口宽度跟着模型宽高比走，避免"宽度先顶住、上下被迫留白"
    try {
      window.pet.resizeForAspect(modelW / modelH)
    } catch (e) {
      /* 旧壳没有这个接口时忽略 */
    }
    fitCamera()

    // 模型自带“挤压回弹”的缩放轨道（Head/Body 的 0.95~1.1），交叉淡入时会放大这个幅度。
    // 把所有“贴近 1”的缩放轨道往 1 收；道具那种 0↔1 的开关轨道不动。
    const SQUASH_KEEP = 0.12
    let softened = 0
    for (const clip of gltf.animations) {
      for (const track of clip.tracks) {
        if (!/\.scale$/.test(track.name)) continue
        const v = track.values
        let nearOne = true
        for (let i = 0; i < v.length; i++) {
          if (Math.abs(v[i] - 1) > 0.35) {
            nearOne = false
            break
          }
        }
        if (!nearOne) continue
        for (let i = 0; i < v.length; i++) v[i] = 1 + (v[i] - 1) * SQUASH_KEEP
        softened++
      }
    }

    mixer = new THREE.AnimationMixer(model)
    for (const clip of gltf.animations) actions[clip.name] = mixer.clipAction(clip)

    mixer.addEventListener('finished', (e) => {
      // 一次性动作播完回待机；必须走 playSemantic，才能把 animState/busy 一起放掉
      if (e.action && e.action === currentAction) playSemantic('state.idle')
    })

    play('idle', 0)
    clearFatal()

    console.log('model ready: ' + modelH.toFixed(2) + ' high, ' + Object.keys(actions).length + ' animations')
    // 把"头顶中心"报给主进程：气泡按它定位。
    // 优先用 Head 骨骼的包围盒——整体包围盒会被尾巴/后发拉偏。
    try {
      const proj = (v) => {
        const p = v.clone().project(camera)
        return { x: (p.x + 1) / 2, y: (1 - p.y) / 2 }
      }
      let box = null
      const headNode = model.getObjectByName('Head') || model.getObjectByName('Neck')
      if (headNode) {
        box = new THREE.Box3().setFromObject(headNode)
      }
      if (!box || !isFinite(box.max.y)) box = new THREE.Box3().setFromObject(model)
      // 水平用头骨中心（避开尾巴/后发）；垂直用整体最高点（头发/发饰比头骨高）
      const whole = new THREE.Box3().setFromObject(model)
      const c = box.getCenter(new THREE.Vector3())
      const topY = isFinite(whole.max.y) ? whole.max.y : box.max.y
      const top = new THREE.Vector3(c.x, topY, c.z)
      const pc = proj(c)
      const pt = proj(top)
      window.pet.anchor({ x: Math.max(0.1, Math.min(0.9, pc.x)), top: Math.max(0, Math.min(0.5, pt.y)) })
    } catch {}
  },
  undefined,
  (err) => fail(String(err && err.message ? err.message : err))
)

/* ---------- 主循环：30 帧 ---------- */
const FRAME_MS = 1000 / 30

function loop(t) {
  if (paused) return
  rafId = requestAnimationFrame(loop)
  if (lastFrame && t - lastFrame < FRAME_MS - 4) return
  const dt = lastFrame ? Math.min(0.06, (t - lastFrame) / 1000) : 0.016
  lastFrame = t

  if (mixer) {
    mixer.update(dt)
    lockFaceScale()
    clampSquash()
  }
  if (model && faceHook && Math.abs(model.rotation.y - faceTarget) > 0.001) {
    model.rotation.y += (faceTarget - model.rotation.y) * Math.min(1, dt * 14)
  }
  renderer.render(scene, camera)
  // 3D：必须等模型加载完、真正画出第一帧再报就绪（否则主进程过早显示会看到"空场景→模型突然出现"）
  if (!window.__petReady && model) { window.__petReady = true; try { window.pet.ready() } catch {} }
}

function startLoop() {
  if (rafId) return
  paused = false
  lastFrame = 0
  rafId = requestAnimationFrame(loop)
}

function stopLoop() {
  paused = true
  if (rafId) cancelAnimationFrame(rafId)
  rafId = 0
  lastFrame = 0
}

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight)
  fitCamera()
  if (model) renderer.render(scene, camera)
})

// P1.6-1：3D 播放器——语义名映射到 clip，再交给现有的 play() 交叉淡入
playerMode = '3d'
onSemantic3d = (sem, entry) => {
  const name = typeof entry === 'string' ? entry : entry && entry.clip
  if (name && actions[name]) play(name, 0.25)
}
window.pet.onAnimations(setSkinAnims)
window.pet.onFacing((deg) => {
  faceOffset = Number(deg) || 0
})
window.pet.onPlay(handlePetCommand)

// 指针捕获丢失/窗口失焦时也必须结束拖拽，否则主进程会一直让窗口跟着鼠标
function endPointerActions() {
  try {
    window.pet.dragEnd()
    window.pet.scaleDragEnd()
  } catch {}
}
window.addEventListener('blur', endPointerActions)
window.addEventListener('lostpointercapture', endPointerActions, true)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) endPointerActions()
})

startLoop()

}

if (MODE === 'sprite') startSprite()
else start3d()
