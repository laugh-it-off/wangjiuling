// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    setBubbleSizeMode: vi.fn(),
    setBubbleSize: vi.fn(),
    setActionFrequency: vi.fn(),
    setSkin: vi.fn(),
  pickSkinVideo: vi.fn(),
  pickSkinVideos: vi.fn(),
  generateSkinActionLines: vi.fn(),
  getSkinActionLineJobs: vi.fn().mockResolvedValue({ ok: true, jobs: [] }),
  ackSkinActionLineJob: vi.fn().mockResolvedValue({ ok: true }),
    manageSkin: vi.fn(),
    getSkinDetail: vi.fn(),
    getPersona: vi.fn().mockResolvedValue({
      ok: true,
      persona: { id: 'INTP', name: '王久灵' }
    })
  }
}))

vi.mock('../../../console/src/api', () => ({ api: apiMock }))

import Settings from '../../../console/src/pages/Settings'

const state: any = {
  scale: 80,
  bubbleOpacity: 0.3,
  bubbleOffset: { x: 0, y: 0 },
  innerMonologueMode: 'rules',
  schedule: {
    nightSleepStart: '22:00',
    nightSleepEnd: '08:00',
    napStart: '12:00',
    napEnd: '13:00',
    nightSleepEnabled: true,
    napEnabled: true
  },
  actionFrequency: 1,
  permission: { masterEnabled: true, allowAllYellow: false },
  ttsEnabled: false,
  ttsMuted: false,
  ttsRate: 1,
  ttsVolume: 50,
  ttsVoice: '',
  recording: { enabled: false, mode: 'screen', systemAudio: true, microphone: false, active: null },
  skins: [],
  skin: ''
}

afterEach(() => {
  cleanup()
  apiMock.setActionFrequency.mockClear()
  apiMock.setSkin.mockClear()
  apiMock.manageSkin.mockClear()
})

describe('Settings action frequency', () => {
  it('shows the frequency label, default 1x, and non-uniform gear ticks', () => {
    render(createElement(Settings, { state, onRefresh: vi.fn() }))
    expect(screen.getByText('动作频率')).toBeTruthy()
    expect(screen.getByText('默认 1×；档位越高，桌宠自己做动作越频繁。')).toBeTruthy()
    const label = screen.getByText('动作频率').closest('.field') as HTMLElement
    const slider = label.querySelector('[role="slider"]') as HTMLElement
    expect(slider.getAttribute('aria-valuenow')).toBe('1')
    const ticks = Array.from(label.querySelectorAll('.freq-tick')) as HTMLElement[]
    expect(ticks.map((tick) => tick.dataset.frequency)).toEqual([
      '0.1',
      '0.2',
      '0.3',
      '0.5',
      '1',
      '2',
      '3',
      '4',
      '5'
    ])
    const lefts = ticks.map((tick) => Number.parseFloat(tick.style.left))
    expect(lefts[0]).toBe(0)
    expect(lefts[1] - lefts[0]).toBeCloseTo(2.0408, 3)
    expect(lefts[5] - lefts[4]).toBeCloseTo(20.4082, 3)
    expect(lefts[8]).toBe(100)
  })

  it('updates frequency with keyboard and never sends an interval multiplier', () => {
    render(createElement(Settings, { state, onRefresh: vi.fn() }))
    const label = screen.getByText('动作频率').closest('.field') as HTMLElement
    const slider = label.querySelector('[role="slider"]') as HTMLElement
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(apiMock.setActionFrequency).toHaveBeenCalledWith(2)
    fireEvent.keyDown(slider, { key: 'ArrowLeft' })
    expect(apiMock.setActionFrequency).toHaveBeenLastCalledWith(1)
    fireEvent.keyDown(slider, { key: 'End' })
    expect(apiMock.setActionFrequency).toHaveBeenLastCalledWith(5)
  })

  it('maps pointer position to the numeric frequency scale and snaps to a gear', () => {
    render(createElement(Settings, { state, onRefresh: vi.fn() }))
    const label = screen.getByText('动作频率').closest('.field') as HTMLElement
    const slider = label.querySelector('[role="slider"]') as HTMLElement
    const track = label.querySelector('.freq-track') as HTMLElement
    track.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 490,
        bottom: 4,
        width: 490,
        height: 4,
        x: 0,
        y: 0,
        toJSON: () => ({})
      }) as DOMRect
    fireEvent.pointerDown(slider, { button: 0, pointerId: 1, clientX: 0 })
    expect(apiMock.setActionFrequency).toHaveBeenLastCalledWith(0.1)
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 100 })
    expect(apiMock.setActionFrequency).toHaveBeenLastCalledWith(1)
    fireEvent.pointerUp(slider, { pointerId: 1 })
  })

  it('puts the permission checkboxes on one row and compacts the hint', () => {
    render(createElement(Settings, { state, onRefresh: vi.fn() }))
    const allow = screen.getByText('允许操作电脑').closest('label') as HTMLElement
    const yellow = screen.getByText('黄档全部放行').closest('label') as HTMLElement
    expect(allow.parentElement?.classList.contains('permission-row')).toBe(true)
    expect(yellow.parentElement).toBe(allow.parentElement)
    expect(screen.queryByText(/默认关闭；Computer Use 任务和直接工具黄档都受它控制/)).toBeNull()
    expect(screen.queryByText(/直接工具黄档和普通 Computer Use 任务跳过确认/)).toBeNull()
    expect(
      screen.getByText('红档和敏感操作仍逐次确认；普通电脑操作不再每次询问目标或范围。')
    ).toBeTruthy()
  })

  it('keeps recording toggles on one row with short labels', () => {
    render(createElement(Settings, { state, onRefresh: vi.fn() }))
    const auto = screen.getByText('自动录屏').closest('label') as HTMLElement
    const systemAudio = screen.getByText('录制系统声音').closest('label') as HTMLElement
    const microphone = screen.getByText('录制麦克风').closest('label') as HTMLElement
    expect(auto.parentElement).toBe(systemAudio.parentElement)
    expect(auto.parentElement).toBe(microphone.parentElement)
    expect(auto.textContent).toBe('自动录屏')
    expect(microphone.textContent).toBe('录制麦克风')
    expect(screen.getByText('全屏')).toBeTruthy()
    expect(screen.getByText('目标窗口')).toBeTruthy()
    expect(screen.queryByText(/仅目标 GUI/)).toBeNull()
  })

  it('defaults the online voice to Xiaoxiao and drops the persona suffix', () => {
    render(createElement(Settings, { state, onRefresh: vi.fn() }))
    const label = screen.getByText('音色').closest('label') as HTMLElement
    const select = label.querySelector('select') as HTMLSelectElement
    expect(select.value).toBe('zh-CN-XiaoxiaoNeural')
    const options = Array.from(select.querySelectorAll('option')).map((option) => option.textContent)
    expect(options).toContain('晓伊 · 在线女声')
    expect(options).not.toContain('晓伊 · 在线女声 · 王久灵')
    expect(options).toContain('晓晓 · 在线女声')
    expect(
      screen.getByText('在线默认晓晓（需要联网）；断网时手动切「Huayan · 本地离线」。')
    ).toBeTruthy()
  })

  it('opens edit and delete from the skin right-click menu', async () => {
    apiMock.getSkinDetail.mockResolvedValue({
      ok: true,
      skin: {
        id: 'demo',
        name: '演示形象',
        renderer: 'sprite',
        isBuiltin: true,
        editable: false,
        canDelete: true,
        thumbnailSrc: ''
      },
      core: {
        idle: [
          {
            semantic: 'state.idle',
            file: 'actions/idle.webm',
            label: '待机',
            loop: true
          }
        ],
        click: [],
        mutter: [],
        dragged: [],
        sleep: []
      },
      customActions: [],
      festivals: []
    })
    const skinState: any = {
      ...state,
      skin: 'demo',
      skins: [
        {
          id: 'demo',
          name: '演示形象',
          isBuiltin: false,
          canDelete: true,
          canRename: true
        },
        { id: 'other', name: '另一个形象', isBuiltin: false, canDelete: true }
      ]
    }
    render(createElement(Settings, { state: skinState, onRefresh: vi.fn() }))
    fireEvent.contextMenu(screen.getByRole('button', { name: '演示形象' }))
    expect(screen.getByRole('menuitem', { name: '编辑' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '删除' })).toBeTruthy()

    fireEvent.click(screen.getByRole('menuitem', { name: '编辑' }))
    await waitFor(() => expect(apiMock.getSkinDetail).toHaveBeenCalledWith('demo'))
    await waitFor(() =>
      expect(document.querySelector('.skin-edit-modal h2')?.textContent).toBe('演示形象')
    )
  })

  it('disables deleting when the skin cannot be deleted', () => {
    const skinState: any = {
      ...state,
      skin: 'demo',
      skins: [{ id: 'demo', name: '演示形象', isBuiltin: false, canDelete: false }]
    }
    render(createElement(Settings, { state: skinState, onRefresh: vi.fn() }))
    fireEvent.contextMenu(screen.getByRole('button', { name: '演示形象' }))
    expect(screen.getByRole('menuitem', { name: '删除' })).toHaveProperty('disabled', true)
  })

  it('does not request a reload when clicking the already selected skin', () => {
    const skinState: any = {
      ...state,
      skin: 'demo',
      skins: [
        { id: 'demo', name: '演示形象', isBuiltin: false, canDelete: true },
        { id: 'other', name: '另一个形象', isBuiltin: false, canDelete: true }
      ]
    }
    render(createElement(Settings, { state: skinState, onRefresh: vi.fn() }))
    fireEvent.click(screen.getByRole('button', { name: '演示形象' }))
    expect(apiMock.setSkin).not.toHaveBeenCalled()
  })

  it('uses the project confirmation dialog before deleting a skin', async () => {
    apiMock.manageSkin.mockResolvedValue({ ok: true })
    const skinState: any = {
      ...state,
      skin: 'demo',
      skins: [
        { id: 'demo', name: '演示形象', isBuiltin: false, canDelete: true },
        { id: 'other', name: '另一个形象', isBuiltin: false, canDelete: true }
      ]
    }
    render(createElement(Settings, { state: skinState, onRefresh: vi.fn() }))
    fireEvent.contextMenu(screen.getByRole('button', { name: '演示形象' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }))
    const dialog = await screen.findByRole('dialog', { name: '删除形象' })
    expect(within(dialog).getByText(/演示形象/)).toBeTruthy()
    expect(apiMock.manageSkin).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: '删除' }))
    await waitFor(() =>
      expect(apiMock.manageSkin).toHaveBeenCalledWith({
        op: 'delete-skin',
        skinId: 'demo'
      })
    )
  })

  it('renames a skin from the right-click menu', async () => {
    apiMock.manageSkin.mockResolvedValue({ ok: true })
    const skinState: any = {
      ...state,
      skin: 'demo',
      skins: [
        { id: 'demo', name: '演示形象', isBuiltin: false, canDelete: true, canRename: true },
        { id: 'other', name: '另一个形象', isBuiltin: false, canDelete: true, canRename: true }
      ]
    }
    render(createElement(Settings, { state: skinState, onRefresh: vi.fn() }))
    fireEvent.contextMenu(screen.getByRole('button', { name: '演示形象' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }))
    const dialog = await screen.findByRole('dialog', { name: '重命名形象' })
    const input = within(dialog).getByRole('textbox')
    fireEvent.change(input, { target: { value: '改名后的形象' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() =>
      expect(apiMock.manageSkin).toHaveBeenCalledWith({
        op: 'rename-skin',
        skinId: 'demo',
        name: '改名后的形象'
      })
    )
  })

  it('does not offer rename for the built-in default skin', () => {
    const skinState: any = {
      ...state,
      skin: 'demo',
      skins: [
        {
          id: 'demo',
          name: '王久灵',
          isBuiltin: true,
          canEdit: true,
          canDelete: false,
          canRename: false
        }
      ]
    }
    render(createElement(Settings, { state: skinState, onRefresh: vi.fn() }))
    fireEvent.contextMenu(screen.getByRole('button', { name: '王久灵' }))
    expect(screen.queryByRole('menuitem', { name: '重命名' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '删除' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: '编辑' })).toBeTruthy()
  })

  it('does not open a context menu for the read-only built-in skin', () => {
    const skinState: any = {
      ...state,
      skin: 'demo',
      skins: [
        {
          id: 'demo',
          name: '王久灵',
          isBuiltin: true,
          canEdit: false,
          canDelete: false,
          canRename: false
        }
      ]
    }
    render(createElement(Settings, { state: skinState, onRefresh: vi.fn() }))
    fireEvent.contextMenu(screen.getByRole('button', { name: '王久灵' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.queryByRole('menuitem')).toBeNull()
  })
})

describe('Settings bubble size', () => {
  it('dims and disables manual size while following pet appearance', async () => {
    render(createElement(Settings, { state, onRefresh: vi.fn() }))
    const follow = screen.getByLabelText('气泡跟随外观大小') as HTMLInputElement
    expect(follow.checked).toBe(true)
    expect(screen.getByRole('button', { name: '恢复默认' })).toBeTruthy()
    const field = screen.getByText('气泡大小').closest('.field') as HTMLElement
    expect(field.classList.contains('field-disabled')).toBe(true)
    expect((field.querySelector('input[type=range]') as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText('跟随外观')).toBeTruthy()
    const opacityField = screen.getByText('透明度').closest('.field') as HTMLElement
    expect(
      field.compareDocumentPosition(opacityField) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    fireEvent.click(follow)
    expect(apiMock.setBubbleSizeMode).toHaveBeenCalledWith('manual')
    await waitFor(() => {
      const manualField = screen.getByText('气泡大小').closest('.field') as HTMLElement
      expect((manualField.querySelector('input[type=range]') as HTMLInputElement).disabled).toBe(
        false
      )
    })
    const slider = screen
      .getByText('气泡大小')
      .closest('.field')
      ?.querySelector('input[type=range]') as HTMLInputElement
    fireEvent.change(slider, { target: { value: '120' } })
    expect(apiMock.setBubbleSize).toHaveBeenCalledWith(120)
  })
})

describe('Settings behavior layout', () => {
  it('puts active speaking and interaction options inside the behavior panel', () => {
    render(createElement(Settings, { state, onRefresh: vi.fn() }))
    const behavior = screen.getByText('行为').closest('.panel') as HTMLElement
    expect(behavior.querySelector('h2 + .behavior-row')).toBeTruthy()
    const row = within(behavior).getByText('点击/拖拽用模型').closest('.behavior-row') as HTMLElement
    expect(row).toBeTruthy()
    expect(within(row).getByText('表情包用模型')).toBeTruthy()
    expect(within(behavior).queryByText(/失败自动回退预设台词/)).toBeNull()
    expect(within(behavior).queryByText(/失败\/未开启时走关键词/)).toBeNull()
    expect(within(behavior).getByText('主动说话')).toBeTruthy()
    expect(within(behavior).getByText('现在说一句')).toBeTruthy()
    const bubble = screen.getByText('气泡').closest('.panel') as HTMLElement
    expect(within(bubble).queryByText('主动说话')).toBeNull()
  })
})
