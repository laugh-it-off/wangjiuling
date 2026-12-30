// @vitest-environment jsdom
import { createElement } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import DragTimelineEditor from '../../../console/src/components/DragTimelineEditor'

const originalDuration = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'duration')

beforeAll(() => {
  Object.defineProperty(HTMLMediaElement.prototype, 'duration', {
    configurable: true,
    get: () => 10
  })
})

afterAll(() => {
  if (originalDuration) Object.defineProperty(HTMLMediaElement.prototype, 'duration', originalDuration)
})

afterEach(() => cleanup())

function inputFor(label: string): HTMLInputElement {
  const span = screen.getByText(label)
  return span.parentElement?.querySelector('input') as HTMLInputElement
}

describe('DragTimelineEditor', () => {
  it('loads saved times and saves edited times', async () => {
    const onSave = vi.fn()
    render(
      createElement(DragTimelineEditor, {
        entry: {
          semantic: 'emote.dragged',
          src: 'file:///demo/drag.webm',
          holdStart: 1,
          holdEnd: 5,
          fallStart: 6
        },
        busy: false,
        onSave,
        onClose: vi.fn()
      })
    )
    const video = document.querySelector('video') as HTMLVideoElement
    fireEvent.loadedMetadata(video)
    await waitFor(() => expect(screen.getByText('视频时长 10.00s')).toBeTruthy())

    fireEvent.change(inputFor('悬空开始（秒）'), { target: { value: '0.5' } })
    fireEvent.change(inputFor('悬空结束（秒）'), { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: '保存时间线' }))
    expect(onSave).toHaveBeenCalledWith({ holdStart: 0.5, holdEnd: 4, fallStart: 6 })
  })

  it('blocks saving invalid time ordering', async () => {
    const onSave = vi.fn()
    render(
      createElement(DragTimelineEditor, {
        entry: {
          semantic: 'emote.dragged',
          src: 'file:///demo/drag.webm',
          holdStart: 1,
          holdEnd: 5
        },
        busy: false,
        onSave,
        onClose: vi.fn()
      })
    )
    const video = document.querySelector('video') as HTMLVideoElement
    fireEvent.loadedMetadata(video)
    await waitFor(() => expect(screen.getByText('视频时长 10.00s')).toBeTruthy())
    fireEvent.change(inputFor('悬空结束（秒）'), { target: { value: '0.5' } })
    fireEvent.click(screen.getByRole('button', { name: '保存时间线' }))
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByText('悬空结束点必须大于开始点')).toBeTruthy()
  })

  it('rounds dragged marker times to two decimal places', async () => {
    const onSave = vi.fn()
    render(
      createElement(DragTimelineEditor, {
        entry: {
          semantic: 'emote.dragged',
          src: 'file:///demo/drag.webm',
          holdStart: 1,
          holdEnd: 5,
          fallStart: 6
        },
        busy: false,
        onSave,
        onClose: vi.fn()
      })
    )
    const video = document.querySelector('video') as HTMLVideoElement
    fireEvent.loadedMetadata(video)
    await waitFor(() => expect(screen.getByText('视频时长 10.00s')).toBeTruthy())
    const track = document.querySelector('.timeline-track') as HTMLElement
    track.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 100,
        bottom: 18,
        width: 100,
        height: 18,
        x: 0,
        y: 0,
        toJSON: () => ({})
      }) as DOMRect
    fireEvent.pointerDown(screen.getByLabelText('悬空结束'))
    fireEvent.pointerMove(window, { clientX: 33.333 })
    fireEvent.pointerUp(window)
    await waitFor(() => expect(inputFor('悬空结束（秒）').value).toBe('3.33'))
    fireEvent.click(screen.getByRole('button', { name: '保存时间线' }))
    expect(onSave).toHaveBeenCalledWith({
      holdStart: 1,
      holdEnd: 3.33,
      fallStart: 6
    })
  })
})
