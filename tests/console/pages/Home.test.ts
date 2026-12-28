// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    openDiagnosticsDocs: vi.fn(async () => ({ ok: true }))
  }
}))

vi.mock('../../../console/src/api', () => ({ api: apiMock }))

import Home from '../../../console/src/pages/Home'

const state: any = {
  skins: [],
  skin: '',
  scale: 50,
  sleepLabel: '打盹中',
  energy: 9.9,
  mood: 72.5,
  bond: 31.9,
  bondLevel: '认识',
  nextSchedulePhase: 'nap',
  nextScheduleAt: '12:00',
  schedule: {
    napEnabled: true,
    napStart: '12:00',
    napEnd: '13:00',
    nightSleepEnabled: false,
    nightSleepStart: '22:00',
    nightSleepEnd: '08:00'
  },
  version: '0.1.0',
  dataDir: 'D:\\wangjiuling-test\\data'
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  apiMock.openDiagnosticsDocs.mockClear()
})

describe('Home auto refresh', () => {
  it('pulls state periodically while the page is visible', () => {
    vi.useFakeTimers()
    const onRefresh = vi.fn()
    render(createElement(Home, { state, onRefresh }))
    vi.advanceTimersByTime(4999)
    expect(onRefresh).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    cleanup()
    vi.advanceTimersByTime(5000)
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it('shows program info and opens the license and privacy documents', async () => {
    render(createElement(Home, { state, onRefresh: vi.fn() }))
    expect(screen.getByText('程序信息')).toBeTruthy()
    expect(screen.queryByText('运行信息')).toBeNull()
    expect(screen.getByText('服务协议')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '打开许可与隐私说明' })).toBeNull()
    fireEvent.click(screen.getByRole('link', { name: '许可与隐私说明' }))
    await waitFor(() => expect(apiMock.openDiagnosticsDocs).toHaveBeenCalledTimes(1))
  })
})
