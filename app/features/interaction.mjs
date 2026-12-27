import { ipcMain } from 'electron'
import { bumpMood, touchCare, recordCare, nextTouchMoodGain } from '../stores/mood.mjs'

export function initInteraction(hooks = {}) {
  const {
    behaviorCtl,
    monologueCtl,
    skinCtl,
    bubbleCtl,
    settingsCtl
  } = hooks

  // 点击回应：多个可选，随机不重复（视频形象用；3D 由渲染层自己播 contact）
  const CLICK_FACES = ['emote.happy', 'emote.shy', 'emote.excited', 'emote.laugh', 'emote.angry']
  const CLICK_FACE_LABELS = {
    'emote.happy': '开心地回应',
    'emote.shy': '害羞地缩了一下',
    'emote.excited': '开心地跳了一下',
    'emote.laugh': '被逗得咯咯笑',
    'emote.angry': '有点傲娇地生气'
  }
  let lastInteractAt = 0
  let lastClickFace = ''

  function clickActionLabel(sem) {
    try {
      const skin = skinCtl.getCurrentSkin()
      const entry = skin && skin.anims ? skin.anims[sem] : null
      if (entry && typeof entry === 'object' && entry.label) return String(entry.label).trim()
      if (skin && skin.renderer === 'sprite' && entry && typeof entry === 'object' && entry.file) {
        const base = String(entry.file).split(/[\\/]/).pop().replace(/\.[^.]+$/, '')
        const cleaned = base.replace(/^(?:点击|拖拽)?回应[-_—\s]*/u, '').trim()
        if (cleaned) return cleaned
      }
    } catch {}
    return CLICK_FACE_LABELS[sem] || ''
  }

  async function replyInteraction(kind, fallback, actionLabel = '') {
    try {
      const text = await monologueCtl.generateInteractionReply(kind, actionLabel)
      if (text) {
        bubbleCtl.showBubble(text, 3200, false, 2)
        return
      }
    } catch {}
    if (fallback) fallback()
  }

  function playClickFace() {
    if (!skinCtl.getCurrentSkin() || skinCtl.getCurrentSkin().renderer !== 'sprite') return
    const cands = CLICK_FACES.filter((s) => behaviorCtl.hasAnim(s))
    let pick = ''
    if (cands.length) {
      const pool = cands.filter((s) => s !== lastClickFace)
      const list = pool.length ? pool : cands
      pick = list[Math.floor(Math.random() * list.length)]
      lastClickFace = pick
      behaviorCtl.petPlay(pick, {
        forceBubble: true,
        silentBubble: settingsCtl.getInteractionModelEnabled()
      })
    }
    const actionLabel = pick ? clickActionLabel(pick) : ''
    if (settingsCtl.getInteractionModelEnabled()) {
      void replyInteraction(
        'click',
        () => monologueCtl.maybeBubbleFor(pick || 'emote.happy', true),
        actionLabel
      )
    } else if (!pick) {
      // 形象没有点击表情动画时，仍然要有互动回应；动画是可选表现，不是说话的前置条件。
      monologueCtl.maybeBubbleFor('emote.happy', true)
    }
  }

  function applyTouch(now) {
    const moodGain = nextTouchMoodGain()
    const bondGain = recordCare('click', now)
    bumpMood({ mood: moodGain, bond: bondGain, energy: -0.3 })
  }

  function handleDragInteract() {
    const now = Date.now()
    behaviorCtl.wakeUp()
    applyTouch(now)
  }

  ipcMain.on('pet:interact', () => {
    const now = Date.now()
    // 连点保护：700ms 内只算一次
    if (now - lastInteractAt < 700) return
    lastInteractAt = now
    touchCare(now)
    behaviorCtl.wakeUp()
    // 正在做动作：点了不打断，也不刷数值（防止疯狂点击刷心情/掉精力）
    if (behaviorCtl.isAnimBusy()) return
    applyTouch(now)
    if (skinCtl.getCurrentSkin() && skinCtl.getCurrentSkin().renderer === 'sprite') {
      playClickFace()
    } else {
      // 3D：contact 由渲染层自己播，这里补一句点击台词
      const cands = CLICK_FACES.filter((s) => behaviorCtl.hasAnim(s))
      const pick = cands.length ? cands[Math.floor(Math.random() * cands.length)] : 'emote.happy'
      if (settingsCtl.getInteractionModelEnabled()) {
        void replyInteraction(
          'click',
          () => monologueCtl.maybeBubbleFor(pick, true),
          clickActionLabel(pick)
        )
      } else {
        monologueCtl.maybeBubbleFor(pick, true)
      }
    }
  })

  ipcMain.on('pet:anim-busy', (_e, busy) => {
    behaviorCtl.setAnimBusy(busy)
  })

  ipcMain.on('pet:anchor', (_e, a) => {
    if (!a || typeof a.x !== 'number') return
    // 只有 3D 形象会算 Head 锚点；sprite 形象用默认/手动锚点，避免旧页面晚到的消息改坏
    if (!skinCtl.getCurrentSkin() || skinCtl.getCurrentSkin().renderer !== '3d') return
    bubbleCtl.setAutoAnchor(a)
  })

  return { replyInteraction, playClickFace, handleDragInteract }
}
