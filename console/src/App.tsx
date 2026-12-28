import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, consoleApiMissing, type PetState } from './api'
import Home from './pages/Home'
import Chat from './pages/Chat'
import Settings from './pages/Settings'
import Runs from './pages/Runs'
import Models from './pages/Models'
import Memory from './pages/Memory'
import Knowledge from './pages/Knowledge'
import ContextMenu from './components/ContextMenu'

type Tab = 'home' | 'chat' | 'knowledge' | 'runs' | 'models' | 'memory' | 'settings'

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'home', label: '首页' },
  { id: 'chat', label: '聊天' },
  { id: 'memory', label: '记忆' },
  { id: 'knowledge', label: '知识库' },
  { id: 'runs', label: '运行记录' },
  { id: 'models', label: '模型' },
  { id: 'settings', label: '设置' }
]

function initialTab(): Tab {
  const v = new URLSearchParams(location.search).get('tab')
  return v === 'chat' || v === 'knowledge' || v === 'runs' || v === 'models' || v === 'memory' || v === 'settings'
    ? v
    : 'home'
}

export default function App() {
  const [tab, setTab] = useState<Tab>(initialTab)
  const [state, setState] = useState<PetState | null>(null)
  const [error, setError] = useState('')
  const mainRef = useRef<HTMLElement | null>(null)

  useLayoutEffect(() => {
    // 切换菜单时主滚动区回到顶部，避免下一个菜单沿用上一个菜单的滚动位置。
    if (mainRef.current) mainRef.current.scrollTop = 0
  }, [tab])

  async function refresh() {
    try {
      setState(await api.getState())
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  useEffect(() => {
    void refresh()
    api.onTab((next) => {
      if (
        next === 'home' ||
        next === 'chat' ||
        next === 'knowledge' ||
        next === 'runs' ||
        next === 'models' ||
        next === 'memory' ||
        next === 'settings'
      )
        setTab(next)
    })
    api.onState((next) => setState(next))
  }, [])

  if (consoleApiMissing) {
    return (
      <>
        <div className="shell">
          <header className="titlebar">
            <span aria-hidden="true" />
          </header>
          <div className="app">
            <main className="main">
              <div className="error">
                控制台接口未加载，请完全退出桌宠后重新启动（刷新页面无效）。
              </div>
            </main>
          </div>
        </div>
        <ContextMenu />
      </>
    )
  }

  return (
    <>
      <div className="shell">
      <header className="titlebar">
        <span aria-hidden="true" />
        <div className="titlebar-toggles">
          {state?.recording?.active && (
            <span className="rec-badge" title="正在录屏；可在设置里关闭下一次自动录屏，或停止当前任务">
              ● REC
            </span>
          )}
          <label className="top-permission" title="黄档任务需要打开这个开关；开启状态会保存，红档仍然每次确认">
            <input
              type="checkbox"
              checked={!!state?.permission?.masterEnabled}
              onChange={(e) => {
                const on = e.target.checked
                void api.setPermission({ masterEnabled: on }).then(() => refresh())
              }}
            />
            允许操作电脑
          </label>
          <label
            className="top-permission"
            title="开启后所有黄档操作不再逐个确认；红档仍然每次确认。关闭「允许操作电脑」会同时关闭本项。"
          >
            <input
              type="checkbox"
              checked={!!state?.permission?.allowAllYellow}
              disabled={!state?.permission?.masterEnabled}
              onChange={(e) => {
                const on = e.target.checked
                void api.setPermission({ allowAllYellow: on }).then(() => refresh())
              }}
            />
            黄档全部放行
          </label>
          <label
            className="top-permission"
            title={
              state?.modelEnabled === true
                ? '开启：对话和视觉都先试各自选中的联网模型，失败后再试各自本地模型；关闭：都只使用各自本地模型'
                : '先在“模型”页打开“允许调用模型”'
            }
          >
            <input
              type="checkbox"
              checked={state?.preferCloud === true}
              disabled={state?.modelEnabled !== true}
              onChange={(e) => {
                const on = e.target.checked
                void api.setPreferCloud(on).then(() => refresh())
              }}
            />
            优先联网模型
          </label>
        </div>
        <div className="win-actions">
          <button className="win-minimize" onClick={() => api.minimize()} aria-label="最小化" title="最小化">
            −
          </button>
          <button className="win-close" onClick={() => api.close()} aria-label="关闭" title="关闭">
            ✕
          </button>
        </div>
      </header>
      <div className="app">
        <aside className="sidebar">
          <div className="brand">
            <span className="brand-dot" />
            <div>
              <b>控制台</b>
            </div>
          </div>
          <nav>
            {TABS.map((t) => (
              <button key={t.id} className={tab === t.id ? 'nav on' : 'nav'} onClick={() => setTab(t.id)}>
                <span>{t.label}</span>
              </button>
            ))}
          </nav>
        </aside>

        <main
          ref={mainRef}
          className={
            tab === 'knowledge' ? 'main main-fill' : tab === 'home' || tab === 'runs' ? 'main main-fit' : 'main'
          }
        >
          {error && <div className="error">读取失败：{error}</div>}
          {tab === 'home' && <Home state={state} onRefresh={refresh} />}
          <div className="chat-tab" hidden={tab !== 'chat'}>
            <Chat
              chatSpeakReply={state?.chatSpeakReply}
              active={tab === 'chat'}
              personaName={state?.personaName}
            />
          </div>
          {tab === 'runs' && <Runs />}
          <div className="knowledge-tab" hidden={tab !== 'knowledge'}>
            <Knowledge active={tab === 'knowledge'} />
          </div>
          {tab === 'models' && <Models preferCloud={state?.preferCloud} modelEnabled={state?.modelEnabled} />}
          <div hidden={tab !== 'memory'}>
            <Memory active={tab === 'memory'} />
          </div>
          {tab === 'settings' && <Settings state={state} onRefresh={refresh} />}
        </main>
      </div>
      </div>
      <ContextMenu />
    </>
  )
}
