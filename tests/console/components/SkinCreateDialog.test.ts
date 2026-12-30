// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    pickSkinVideo: vi.fn(),
    pickSkinVideos: vi.fn(),
    manageSkin: vi.fn(),
    setSkin: vi.fn()
  }
}))

vi.mock('../../../console/src/api', () => ({ api: apiMock }))

import SkinCreateDialog from '../../../console/src/components/SkinCreateDialog'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('SkinCreateDialog', () => {
  it('creates a skin without switching to it', async () => {
    apiMock.pickSkinVideo.mockResolvedValue({
      ok: true,
      path: 'C:\\tmp\\idle.webm',
      name: 'idle.webm',
      duration: 2,
      size: 1000,
      url: ''
    })
    apiMock.manageSkin.mockResolvedValue({ ok: true, id: 'custom-new' })
    const notify = vi.fn()
    const onClose = vi.fn()
    render(
      createElement(SkinCreateDialog, {
        notify,
        onRefresh: vi.fn(),
        onClose
      })
    )
    expect(screen.getByRole('button', { name: '选择待机 WebM' })).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('例如：我的形象'), {
      target: { value: '新形象' }
    })
    fireEvent.click(screen.getByRole('button', { name: '选择待机 WebM' }))
    await waitFor(() => expect(apiMock.pickSkinVideo).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: '选择待机 WebM' })).toBeNull()
    expect(screen.getByRole('button', { name: '移除待机视频' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    await waitFor(() =>
      expect(apiMock.manageSkin).toHaveBeenCalledWith(
        expect.objectContaining({
          op: 'create',
          name: '新形象',
          filePath: 'C:\\tmp\\idle.webm'
        })
      )
    )
    expect(apiMock.setSkin).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith('已创建视频形象')
    expect(onClose).toHaveBeenCalled()
  })
})
