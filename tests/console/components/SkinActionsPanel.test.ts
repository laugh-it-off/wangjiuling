// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    getSkinDetail: vi.fn(),
    pickSkinVideo: vi.fn(),
    pickSkinVideos: vi.fn(),
    generateSkinActionLines: vi.fn(),
    getSkinActionLineJobs: vi.fn().mockResolvedValue({ ok: true, jobs: [] }),
    ackSkinActionLineJob: vi.fn().mockResolvedValue({ ok: true }),
    manageSkin: vi.fn(),
    setSkin: vi.fn()
  }
}))

vi.mock('../../../console/src/api', () => ({ api: apiMock }))

import SkinActionsPanel from '../../../console/src/components/SkinActionsPanel'

function makeState(skinId = 'demo'): any {
  return {
    skin: skinId,
    skins: [{ id: skinId, name: '演示形象', isBuiltin: true }]
  }
}

function makeDetail(editable = true): any {
  return {
    ok: true,
    skin: {
      id: 'demo',
      name: '演示形象',
      renderer: 'sprite',
      isBuiltin: true,
      editable,
      canDelete: false,
      thumbnailSrc: 'data:image/png;base64,AA=='
    },
    core: {
      idle: [
        {
          semantic: 'state.idle',
          file: 'actions/idle.webm',
          src: 'file:///demo/actions/idle.webm',
          previewSrc: 'file:///demo/actions/idle.webm',
          label: '待机',
          loop: true
        }
      ],
      click: [
        {
          semantic: 'click.a1',
          file: 'actions/smile.webm',
          src: 'file:///demo/actions/smile.webm',
          previewSrc: 'file:///demo/actions/smile.webm',
          label: '推眼镜浅笑'
        }
      ],
      mutter: [],
      dragged: [],
      sleep: []
    },
    customActions: [
      {
        id: 'wave',
        semantic: 'custom.wave',
        name: '挥手',
        file: 'actions/wave.webm',
        src: 'file:///demo/actions/wave.webm',
        label: '挥手',
        enabled: true,
        triggers: [{ type: 'auto', weight: 1, minEnergy: 20, moodBias: 0, social: false }]
      },
      {
        id: 'mooncake',
        semantic: 'custom.mooncake',
        name: '吃月饼',
        file: 'actions/mooncake.webm',
        src: 'file:///demo/actions/mooncake.webm',
        label: '吃月饼',
        enabled: true,
        triggers: [{ type: 'festival', holiday: 'mid-autumn', oncePerOccurrence: true }]
      }
    ],
    festivals: [{ id: 'mid-autumn', name: '中秋节' }]
  }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  apiMock.getSkinActionLineJobs.mockResolvedValue({ ok: true, jobs: [] })
})

describe('SkinActionsPanel', () => {
  it('shows a read-only built-in skin without edit controls', async () => {
    apiMock.getSkinDetail.mockResolvedValue(makeDetail(false))
    const onClose = vi.fn()
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose
      })
    )
    await waitFor(() => expect(apiMock.getSkinDetail).toHaveBeenCalledWith('demo'))
    expect(await screen.findByText(/发布版的默认形象/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '替换' })).toBeNull()
    expect(screen.queryByRole('button', { name: '新增点击回应' })).toBeNull()
    expect(screen.queryByRole('button', { name: '生成台词' })).toBeNull()
    expect(screen.getByRole('button', { name: '关闭' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('renders click and custom actions and adds multiple click videos through the API', async () => {
    const detail = makeDetail(true)
    apiMock.getSkinDetail.mockResolvedValue(detail)
    apiMock.pickSkinVideos.mockResolvedValue({
      ok: true,
      videos: [
        {
          path: 'C:\\tmp\\click.webm',
          name: '点击回应-微笑.webm',
          duration: 3,
          size: 1000,
          url: 'file:///tmp/click.webm'
        },
        {
          path: 'C:\\tmp\\click2.webm',
          name: '点击回应-挥手.webm',
          duration: 3,
          size: 1000,
          url: 'file:///tmp/click2.webm'
        }
      ]
    })
    apiMock.manageSkin.mockResolvedValue({ ok: true, detail })
    const onRefresh = vi.fn()
    const notify = vi.fn()
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh,
        notify,
        onClose: vi.fn()
      })
    )
    expect(await screen.findByText('推眼镜浅笑')).toBeTruthy()
    expect(await screen.findByText('挥手')).toBeTruthy()
    expect(await screen.findByText('吃月饼')).toBeTruthy()
    expect(screen.queryByText(/日常池：权重 1/)).toBeNull()
    expect(screen.getByText(/节日：中秋节/)).toBeTruthy()
    expect(screen.getByText('说话')).toBeTruthy()
    expect(screen.queryByText('碎碎念')).toBeNull()
    expect(screen.queryByText('主动说话时触发')).toBeNull()
    expect(screen.getByText('说话时循环播放')).toBeTruthy()
    expect(screen.getByRole('button', { name: '添加说话' })).toBeTruthy()
    expect(screen.getByText('悬空循环、松手落下')).toBeTruthy()
    expect(screen.getByText('睡眠-开始')).toBeTruthy()
    expect(screen.getByText('睡眠-循环')).toBeTruthy()
    expect(screen.getByText('睡眠-起来')).toBeTruthy()
    expect(screen.getByRole('button', { name: '新增日常动作' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '新增节日动作' })).toBeTruthy()
    expect(
      Array.from(document.querySelectorAll('.skin-fixed-row .skin-group-head b')).map(
        (item) => item.textContent
      )
    ).toEqual(['待机', '拖拽', '说话', '睡眠'])

    expect(screen.getByRole('button', { name: '删除 推眼镜浅笑' })).toBeTruthy()
    const reuploadIdle = screen.getByRole('button', { name: '重新上传 待机' })
    expect(reuploadIdle.className).not.toContain('danger')
    fireEvent.click(screen.getByRole('button', { name: '添加点击回应' }))
    await waitFor(() => {
      expect(apiMock.manageSkin).toHaveBeenCalledWith(
        expect.objectContaining({
          skinId: 'demo',
          op: 'add-click',
          files: [
            { filePath: 'C:\\tmp\\click.webm', name: '点击回应-微笑' },
            { filePath: 'C:\\tmp\\click2.webm', name: '点击回应-挥手' }
          ]
        })
      )
    })
    expect(onRefresh).toHaveBeenCalled()
  })

  it('generates action lines with the model from the header button', async () => {
    apiMock.getSkinDetail.mockResolvedValue(makeDetail(true))
    apiMock.generateSkinActionLines.mockResolvedValue({
      ok: true,
      generated: 2,
      total: 2,
      missing: 0
    })
    const notify = vi.fn()
    const onRefresh = vi.fn()
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh,
        notify,
        onClose: vi.fn()
      })
    )
    fireEvent.click(await screen.findByRole('button', { name: '生成台词' }))
    await waitFor(() => expect(apiMock.generateSkinActionLines).toHaveBeenCalledWith('demo'))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('已为 2 个动作生成台词'))
    expect(onRefresh).toHaveBeenCalled()
  })

  it('can generate action lines for fixed click, drag and sleep actions without custom actions', async () => {
    const detail = makeDetail(true)
    detail.customActions = []
    detail.core.dragged = [{ semantic: 'emote.dragged', label: '拖拽' }]
    detail.core.sleep = [{ semantic: 'state.sleep', label: '睡眠-循环' }]
    apiMock.getSkinDetail.mockResolvedValue(detail)
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose: vi.fn()
      })
    )
    const button = await screen.findByRole('button', { name: '生成台词' })
    expect(button.hasAttribute('disabled')).toBe(false)
  })

  it('keeps the editor closable while action lines are generating in the background', async () => {
    apiMock.getSkinDetail.mockResolvedValue(makeDetail(true))
    let resolveGeneration: (value: any) => void = () => {}
    apiMock.generateSkinActionLines.mockReturnValue(
      new Promise((resolve) => {
        resolveGeneration = resolve
      })
    )
    const onClose = vi.fn()
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose
      })
    )
    fireEvent.click(await screen.findByRole('button', { name: '生成台词' }))
    await waitFor(() => expect(apiMock.generateSkinActionLines).toHaveBeenCalledWith('demo'))
    expect(screen.getByRole('button', { name: '生成中…' }).hasAttribute('disabled')).toBe(true)
    const close = screen.getByRole('button', { name: '关闭' })
    expect(close.hasAttribute('disabled')).toBe(false)
    fireEvent.click(close)
    expect(onClose).toHaveBeenCalled()
    resolveGeneration({ ok: true, generated: 1, total: 1, missing: 0 })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '生成台词' }).hasAttribute('disabled')).toBe(false)
    )
  })

  it('shows the background generation state after reopening the editor', async () => {
    apiMock.getSkinDetail.mockResolvedValue(makeDetail(true))
    apiMock.getSkinActionLineJobs.mockResolvedValue({
      ok: true,
      jobs: [{ skinId: 'demo', running: true, total: 2, generated: 1 }]
    })
    const notify = vi.fn()
    const onRefresh = vi.fn()
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh,
        notify,
        onClose: vi.fn()
      })
    )
    expect(
      await screen.findByRole('button', { name: '生成中…' })
    ).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: '关闭' })).toHaveProperty('disabled', false)
    apiMock.getSkinActionLineJobs.mockResolvedValue({
      ok: true,
      jobs: [{ skinId: 'demo', running: false, ok: true, total: 2, generated: 2 }]
    })
    await waitFor(
      () => expect(notify).toHaveBeenCalledWith('后台动作台词生成完成：2/2 个动作'),
      { timeout: 2500 }
    )
    expect(onRefresh).toHaveBeenCalled()
  })

  it('announces a background generation that finished while the console was closed', async () => {
    apiMock.getSkinDetail.mockResolvedValue(makeDetail(true))
    apiMock.getSkinActionLineJobs.mockResolvedValue({
      ok: true,
      jobs: [{ skinId: 'demo', running: false, ok: true, total: 2, generated: 2, seen: false }]
    })
    const notify = vi.fn()
    const onRefresh = vi.fn()
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh,
        notify,
        onClose: vi.fn()
      })
    )
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith('后台动作台词生成完成：2/2 个动作')
    )
    expect(apiMock.ackSkinActionLineJob).toHaveBeenCalledWith('demo')
    expect(onRefresh).toHaveBeenCalled()
  })

  it('hides the empty-slot hint once a fixed action video is uploaded', async () => {
    const detail = makeDetail(true)
    const uploaded = makeDetail(true)
    uploaded.core.dragged = [
      {
        semantic: 'emote.dragged',
        file: 'actions/drag.webm',
        src: 'file:///demo/actions/drag.webm',
        previewSrc: 'file:///demo/actions/drag.webm',
        label: 'drag.webm'
      }
    ]
    apiMock.getSkinDetail.mockResolvedValue(detail)
    apiMock.pickSkinVideo.mockResolvedValue({
      ok: true,
      path: 'C:\\tmp\\drag.webm',
      name: 'drag.webm',
      duration: 2,
      size: 1000,
      url: 'file:///tmp/drag.webm'
    })
    apiMock.manageSkin.mockResolvedValue({ ok: true, detail: uploaded })
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose: vi.fn()
      })
    )
    expect(await screen.findByText('悬空循环、松手落下')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '添加拖拽' }))
    await waitFor(() => expect(apiMock.manageSkin).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText('悬空循环、松手落下')).toBeNull())
    expect(screen.queryByRole('button', { name: '添加拖拽' })).toBeNull()
  })

  it('adds multiple daily custom actions directly without opening the settings dialog', async () => {
    const detail = makeDetail(true)
    apiMock.getSkinDetail.mockResolvedValue(detail)
    apiMock.pickSkinVideos.mockResolvedValue({
      ok: true,
      videos: [
        {
          path: 'C:\\tmp\\daily.webm',
          name: '点击回应-别头发害羞.webm',
          duration: 3,
          size: 1000,
          url: 'file:///tmp/daily.webm'
        },
        {
          path: 'C:\\tmp\\daily2.webm',
          name: '挥手.webm',
          duration: 3,
          size: 1000,
          url: 'file:///tmp/daily2.webm'
        }
      ]
    })
    apiMock.manageSkin.mockResolvedValue({ ok: true, detail })
    const onRefresh = vi.fn()
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh,
        notify: vi.fn(),
        onClose: vi.fn()
      })
    )
    fireEvent.click(await screen.findByRole('button', { name: '新增日常动作' }))
    await waitFor(() =>
      expect(apiMock.manageSkin).toHaveBeenCalledWith(
        expect.objectContaining({
          skinId: 'demo',
          op: 'add-custom',
          files: [
            { filePath: 'C:\\tmp\\daily.webm', name: '点击回应-别头发害羞' },
            { filePath: 'C:\\tmp\\daily2.webm', name: '挥手' }
          ],
          triggers: [
            expect.objectContaining({
              type: 'auto',
              weight: 1,
              minEnergy: 20,
              moodBias: 0,
              social: false
            })
          ],
          enabled: true
        })
      )
    )
    expect(screen.queryByText('新增日常动作')).toBeNull()
    expect(screen.queryByRole('button', { name: '添加动作' })).toBeNull()
    expect(onRefresh).toHaveBeenCalled()
  })

  it('requires a festival when adding a festival action', async () => {
    const detail = makeDetail(true)
    apiMock.getSkinDetail.mockResolvedValue(detail)
    apiMock.pickSkinVideo.mockResolvedValue({
      ok: true,
      path: 'C:\\tmp\\festival.webm',
      name: '中秋月饼.webm',
      duration: 3,
      size: 1000,
      url: 'file:///tmp/festival.webm'
    })
    apiMock.manageSkin.mockResolvedValue({ ok: true, detail })
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose: vi.fn()
      })
    )
    fireEvent.click(await screen.findByRole('button', { name: '新增节日动作' }))
    const heading = await screen.findByRole('heading', { name: '新增节日动作' })
    const dialog = heading.closest('.modal') as HTMLElement
    expect(within(dialog).queryByText('日常动作池（随机播放）')).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: '添加动作' }))
    expect(within(dialog).getByText('请至少选择一个节日')).toBeTruthy()
    expect(apiMock.manageSkin).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '中秋节' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '添加动作' }))
    await waitFor(() =>
      expect(apiMock.manageSkin).toHaveBeenCalledWith(
        expect.objectContaining({
          skinId: 'demo',
          op: 'add-custom',
          filePath: 'C:\\tmp\\festival.webm',
          triggers: [{ type: 'festival', holiday: 'mid-autumn', oncePerOccurrence: true }],
          enabled: true
        })
      )
    )
  })

  it('does not let a festival action lose its last festival while editing', async () => {
    const detail = makeDetail(true)
    apiMock.getSkinDetail.mockResolvedValue(detail)
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose: vi.fn()
      })
    )
    await screen.findByText('吃月饼')
    fireEvent.click(screen.getByRole('button', { name: '编辑 吃月饼' }))
    const heading = await screen.findByRole('heading', { name: '编辑节日动作' })
    const dialog = heading.closest('.modal') as HTMLElement
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '中秋节' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(within(dialog).getByText('请至少选择一个节日')).toBeTruthy()
    expect(apiMock.manageSkin).not.toHaveBeenCalled()
  })

  it('opens a preview in a modal and closes it', async () => {
    apiMock.getSkinDetail.mockResolvedValue(makeDetail(true))
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose: vi.fn()
      })
    )
    fireEvent.click(await screen.findByRole('button', { name: '预览 推眼镜浅笑' }))
    const dialog = await screen.findByRole('dialog', { name: '推眼镜浅笑' })
    expect(dialog.querySelector('video')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
    expect(screen.queryByRole('dialog', { name: '推眼镜浅笑' })).toBeNull()
  })

  it('opens the drag timeline in a modal from the tile icon', async () => {
    const detail = makeDetail(true)
    detail.core.dragged = [
      {
        semantic: 'emote.dragged',
        file: 'actions/drag.webm',
        src: 'file:///demo/actions/drag.webm',
        previewSrc: 'file:///demo/actions/drag.webm',
        label: '拖拽视频',
        holdStart: 1,
        holdEnd: 2,
        fallStart: 2.5
      }
    ]
    apiMock.getSkinDetail.mockResolvedValue(detail)
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose: vi.fn()
      })
    )
    fireEvent.click(await screen.findByRole('button', { name: '编辑拖拽时间线' }))
    const dialog = await screen.findByRole('dialog', { name: '拖拽时间线' })
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
    expect(screen.queryByRole('dialog', { name: '拖拽时间线' })).toBeNull()
  })

  it('uploads each sleep clip into its fixed slot', async () => {
    const detail = makeDetail(true)
    const uploaded = makeDetail(true)
    uploaded.core.sleep = [
      {
        semantic: 'state.sleep.start',
        file: 'actions/sleep-start.webm',
        src: 'file:///demo/actions/sleep-start.webm',
        previewSrc: 'file:///demo/actions/sleep-start.webm',
        label: 'sleep-start.webm'
      }
    ]
    apiMock.getSkinDetail.mockResolvedValue(detail)
    apiMock.pickSkinVideo.mockResolvedValue({
      ok: true,
      path: 'C:\\tmp\\sleep-start.webm',
      name: 'sleep-start.webm',
      duration: 2,
      size: 1000,
      url: 'file:///tmp/sleep-start.webm'
    })
    apiMock.manageSkin.mockResolvedValue({ ok: true, detail: uploaded })
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose: vi.fn()
      })
    )
    fireEvent.click(await screen.findByRole('button', { name: '上传睡眠-开始' }))
    await waitFor(() =>
      expect(apiMock.manageSkin).toHaveBeenCalledWith(
        expect.objectContaining({
          skinId: 'demo',
          op: 'set-sleep-clip',
          part: 'start',
          filePath: 'C:\\tmp\\sleep-start.webm'
        })
      )
    )
  })

  it('uses the project confirmation dialog before deleting an action', async () => {
    const detail = makeDetail(true)
    apiMock.getSkinDetail.mockResolvedValue(detail)
    apiMock.manageSkin.mockResolvedValue({ ok: true, detail })
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose: vi.fn()
      })
    )
    fireEvent.click(await screen.findByRole('button', { name: '删除 推眼镜浅笑' }))
    const dialog = await screen.findByRole('dialog', { name: '删除动作' })
    expect(within(dialog).getByText(/推眼镜浅笑/)).toBeTruthy()
    expect(apiMock.manageSkin).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog', { name: '删除动作' })).toBeNull()
    expect(apiMock.manageSkin).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '删除 推眼镜浅笑' }))
    const second = await screen.findByRole('dialog', { name: '删除动作' })
    fireEvent.click(within(second).getByRole('button', { name: '删除' }))
    await waitFor(() =>
      expect(apiMock.manageSkin).toHaveBeenCalledWith(
        expect.objectContaining({ op: 'remove', semantic: 'click.a1' })
      )
    )
  })

  it('uploads one speaking video and hides the add tile', async () => {
    const detail = makeDetail(true)
    const uploaded = makeDetail(true)
    uploaded.core.mutter = [
      {
        semantic: 'emote.mutter',
        file: 'actions/speak1.webm',
        src: 'file:///demo/actions/speak1.webm',
        previewSrc: 'file:///demo/actions/speak1.webm',
        label: 'speak1'
      }
    ]
    apiMock.getSkinDetail.mockResolvedValue(detail)
    apiMock.pickSkinVideo.mockResolvedValue({
      ok: true,
      path: 'C:\\tmp\\speak1.webm',
      name: 'speak1.webm',
      duration: 2,
      size: 1000,
      url: 'file:///tmp/speak1.webm'
    })
    apiMock.manageSkin.mockResolvedValue({ ok: true, detail: uploaded })
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose: vi.fn()
      })
    )
    expect(await screen.findByText('说话时循环播放')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '添加说话' }))
    await waitFor(() =>
      expect(apiMock.manageSkin).toHaveBeenCalledWith(
        expect.objectContaining({
          skinId: 'demo',
          op: 'set-fixed',
          group: 'mutter',
          filePath: 'C:\\tmp\\speak1.webm'
        })
      )
    )
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '添加说话' })).toBeNull()
    )
    expect(screen.queryByText('说话时循环播放')).toBeNull()
  })

  it('closes the nested custom action dialog before the edit modal on Escape', async () => {
    apiMock.getSkinDetail.mockResolvedValue(makeDetail(true))
    const onClose = vi.fn()
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose
      })
    )
    expect(await screen.findByText('挥手')).toBeTruthy()
    const editButton = screen.getByRole('button', { name: '编辑 挥手' })
    expect(editButton.className).toContain('skin-tile-icon')
    fireEvent.click(editButton)
    expect(screen.getByText('编辑日常动作')).toBeTruthy()
    expect(screen.queryByText('日常动作池（随机播放）')).toBeNull()
    expect(screen.queryByText('节日限定（对应节日触发一次）')).toBeNull()
    expect(screen.queryByText('社交动作')).toBeNull()
    expect(screen.queryByText('循环播放这个动作')).toBeNull()
    expect(screen.queryByText('启用这个动作')).toBeNull()
    expect(screen.getByLabelText('权重')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByText('编辑日常动作')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('scopes daily and festival edits but keeps the other trigger types', async () => {
    const detail = makeDetail(true)
    detail.customActions.push({
      id: 'both',
      semantic: 'custom.both',
      name: '日常节日',
      file: 'actions/both.webm',
      src: 'file:///demo/actions/both.webm',
      previewSrc: 'file:///demo/actions/both.webm',
      label: '日常节日',
      enabled: true,
      triggers: [
        { type: 'auto', weight: 2, minEnergy: 30, moodBias: 0.2, social: false },
        { type: 'festival', holiday: 'mid-autumn', oncePerOccurrence: true }
      ]
    })
    apiMock.getSkinDetail.mockResolvedValue(detail)
    apiMock.manageSkin.mockResolvedValue({ ok: true, detail })
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose: vi.fn()
      })
    )
    await screen.findAllByText('日常节日')

    fireEvent.click(screen.getAllByRole('button', { name: '编辑 日常节日' })[0])
    const dailyHeading = await screen.findByRole('heading', { name: '编辑日常动作' })
    const dailyDialog = dailyHeading.closest('.modal') as HTMLElement
    expect(within(dailyDialog).queryByText('日常动作池（随机播放）')).toBeNull()
    expect(within(dailyDialog).queryByText('节日限定（对应节日触发一次）')).toBeNull()
    fireEvent.click(within(dailyDialog).getByRole('button', { name: '保存' }))
    await waitFor(() => {
      const payload = apiMock.manageSkin.mock.calls[0][0]
      expect(payload).toMatchObject({ op: 'update', semantic: 'custom.both' })
      expect(payload.patch.triggers).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: 'auto', weight: 2, minEnergy: 30, moodBias: 0.2 }),
          { type: 'festival', holiday: 'mid-autumn', oncePerOccurrence: true }
        ])
      )
    })

    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: '编辑日常动作' })).toBeNull()
    )
    fireEvent.click(screen.getAllByRole('button', { name: '编辑 日常节日' })[1])
    const festivalHeading = await screen.findByRole('heading', { name: '编辑节日动作' })
    const festivalDialog = festivalHeading.closest('.modal') as HTMLElement
    expect(within(festivalDialog).queryByText('日常动作池（随机播放）')).toBeNull()
    expect(
      (within(festivalDialog).getByRole('checkbox', { name: '中秋节' }) as HTMLInputElement)
        .checked
    ).toBe(true)
    fireEvent.click(within(festivalDialog).getByRole('button', { name: '保存' }))
    await waitFor(() => {
      const payload = apiMock.manageSkin.mock.calls[1][0]
      expect(payload).toMatchObject({ op: 'update', semantic: 'custom.both' })
      expect(payload.patch.triggers).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: 'auto', weight: 2, minEnergy: 30, moodBias: 0.2 }),
          { type: 'festival', holiday: 'mid-autumn', oncePerOccurrence: true }
        ])
      )
    })
  })

  it('toggles a custom action from its top-right corner', async () => {
    const detail = makeDetail(true)
    const disabled = makeDetail(true)
    disabled.customActions[0].enabled = false
    apiMock.getSkinDetail.mockResolvedValue(detail)
    apiMock.manageSkin.mockResolvedValue({ ok: true, detail: disabled })
    render(
      createElement(SkinActionsPanel, {
        state: makeState(),
        targetSkinId: 'demo',
        onRefresh: vi.fn(),
        notify: vi.fn(),
        onClose: vi.fn()
      })
    )
    const toggle = await screen.findByRole('switch', { name: '启用 挥手' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(apiMock.manageSkin).toHaveBeenCalledWith({
        skinId: 'demo',
        op: 'update',
        semantic: 'custom.wave',
        patch: { enabled: false }
      })
    )
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: '启用 挥手' }).getAttribute('aria-checked')
      ).toBe('false')
    )
  })
})
