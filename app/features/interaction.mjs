import { ipcMain } from 'electron'
import { bumpMood, touchCare, recordCare, nextTouchMoodGain } from '../stores/mood.mjs'

const OFFLINE_CLICK_SEMANTIC = 'interaction.click'

export function initInteraction(hooks = {}) {
  const {
    behaviorCtl,
    monologueCtl,
    skinCtl,
    bubbleCtl,
    settingsCtl,
    recordChatEntry = () => null,
    onUserEngagement = () => {}
  } = hooks

  // 点击回应：多个可选，随机不重复（视频形象用；3D 由渲染层自己播 contact）
  let lastInteractAt = 0
  let lastClickFace = ''

  function clickCandidates() {
    const skin = skinCtl.getCurrentSkin()
    if (skin && skin.actions && skin.actions.core && Array.isArray(skin.actions.core.click)) {
      return skin.actions.core.click.filter((sem) => behaviorCtl.hasAnim(sem))
    }
    return []
  }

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
    return ''
  }

  async function replyInteraction(kind, fallback, actionLabel = '') {
    const actionText = kind === 'drag' ? '（把你从桌面上拖了起来）' : '（戳了戳你）'
    let recordedActionId = 0
    try {
      const recorded = recordChatEntry({ role: 'user', content: actionText, source: 'interaction' })
      recordedActionId = Number(recorded && recorded.id) || 0
      onUserEngagement()
    } catch {}
    let text = ''
    try {
      const reply = recordedActionId
        ? await monologueCtl.generateInteractionReply(kind, actionLabel, {
            excludeMessageId: recordedActionId
          })
        : await monologueCtl.generateInteractionReply(kind, actionLabel)
      text = String(reply || '').trim()
      if (text) {
        bubbleCtl.showBubble(text, 3200, false, 2)
      }
    } catch {}
    if (!text && fallback) {
      try {
        text = String(fallback() || '').trim()
      } catch {}
    }
    if (text) {
      try {
        recordChatEntry({ role: 'assistant', content: text, source: 'interaction' })
      } catch {}
    }
  }

  function playClickFace() {
    if (!skinCtl.getCurrentSkin() || skinCtl.getCurrentSkin().renderer !== 'sprite') return
    const cands = clickCandidates()
    let pick = ''
    if (cands.length) {
      const pool = cands.filter((s) => s !== lastClickFace)
      const list = pool.length ? pool : cands
      pick = list[Math.floor(Math.random() * list.length)]
      lastClickFace = pick
      behaviorCtl.petPlay(pick, {
        forceBubble: true,
        silentBubble: true
      })
    }
    const actionLabel = pick ? clickActionLabel(pick) : ''
    // 点击一定进聊天记录；没有互动模型或模型失败时用预设台词兜底。
    void replyInteraction(
      'click',
      () => monologueCtl.maybeBubbleFor(pick || OFFLINE_CLICK_SEMANTIC, true),
      actionLabel
    )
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
      const cands = clickCandidates()
      const pick = cands.length ? cands[Math.floor(Math.random() * cands.length)] : ''
      void replyInteraction(
        'click',
        () => monologueCtl.maybeBubbleFor(pick || OFFLINE_CLICK_SEMANTIC, true),
        clickActionLabel(pick)
      )
    }
  })

  ipcMain.on('pet:anim-busy', (_e, busy) => {
    behaviorCtl.setAnimBusy(busy)
    if (
      !busy &&
      typeof behaviorCtl.setCurrentSem === 'function' &&
      !(typeof behaviorCtl.isBehaviorSleeping === 'function' && behaviorCtl.isBehaviorSleeping())
    ) {
      behaviorCtl.setCurrentSem('state.idle')
    }
  })

  ipcMain.on('pet:anchor', (_e, a) => {
    if (!a || typeof a.x !== 'number') return
    // 只有 3D 形象会算 Head 锚点；sprite 形象用默认/手动锚点，避免旧页面晚到的消息改坏
    if (!skinCtl.getCurrentSkin() || skinCtl.getCurrentSkin().renderer !== '3d') return
    bubbleCtl.setAutoAnchor(a)
  })

  return { replyInteraction, playClickFace, handleDragInteract }
}
