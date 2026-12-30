// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    exportPersonalData: vi.fn(async () => ({
      ok: true,
      filePath: 'E:\\tmp\\feiyu.zip',
      sections: ['config'],
      labels: ['设置与提示词'],
      fileCount: 1,
      requiresPassphrase: false,
      providerKeyCount: 0
    })),
    pickPersonalDataImport: vi.fn(
      async (): Promise<{
        ok: boolean
        canceled?: boolean
        filePath?: string
        sections?: string[]
        labels?: string[]
        error?: string
      }> => ({ ok: false, canceled: true })
    ),
    applyPersonalDataImport: vi.fn(
      async (): Promise<{ ok: boolean; canceled?: boolean; error?: string }> => ({
        ok: false,
        canceled: true
      })
    )
  }
}))

vi.mock('../../../console/src/api', () => ({ api: apiMock }))

import DataTransferPanel from '../../../console/src/components/DataTransferPanel'

function inputFor(labelText: string): HTMLInputElement {
  const label = screen.getByText(labelText).closest('label') as HTMLElement
  return label.querySelector('input') as HTMLInputElement
}

afterEach(() => {
  cleanup()
  apiMock.exportPersonalData.mockClear()
  apiMock.pickPersonalDataImport.mockClear()
  apiMock.applyPersonalDataImport.mockClear()
})

describe('DataTransferPanel', () => {
  it('uses menu-level export options with the requested defaults', () => {
    const { container } = render(createElement(DataTransferPanel, { notify: vi.fn() }))
    expect(screen.queryByText('聊天记录与记忆')).toBeNull()
    expect(screen.queryByRole('button', { name: '设置口令' })).toBeNull()
    expect(screen.getByRole('button', { name: '导出个人数据' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '导入个人数据' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '导出个人数据' }))
    expect(screen.getByRole('dialog', { name: '导出个人数据' })).toBeTruthy()
    expect(inputFor('聊天记录与记忆').checked).toBe(true)
    expect(inputFor('人设').checked).toBe(true)
    expect(inputFor('知识库').checked).toBe(true)
    expect(inputFor('模型配置').checked).toBe(true)
    expect(inputFor('设置').checked).toBe(true)
    expect(inputFor('表情包').checked).toBe(true)
    expect(inputFor('运行记录').checked).toBe(false)
    expect(inputFor('日志').checked).toBe(false)
    expect(screen.queryByText('应用目录（新电脑可重新扫描）')).toBeNull()
    expect(screen.queryByText('模型 API 密钥（含密钥时需口令）')).toBeNull()
    expect(screen.queryByText('权限与白名单')).toBeNull()
    expect(screen.getByRole('button', { name: '设置口令' })).toBeTruthy()
    expect(
      Array.from(container.querySelectorAll('.data-transfer-options label')).map((label) =>
        label.textContent.trim()
      )
    ).toEqual([
      '聊天记录与记忆',
      '表情包',
      '知识库',
      '模型配置',
      '人设',
      '设置',
      '运行记录',
      '日志'
    ])
  })

  it('requires a passphrase before exporting the model', () => {
    render(createElement(DataTransferPanel, { notify: vi.fn() }))
    fireEvent.click(screen.getByRole('button', { name: '导出个人数据' }))
    fireEvent.click(screen.getByRole('button', { name: '导出' }))
    expect(screen.getByText('导出模型配置需要设置导出口令')).toBeTruthy()
    expect(screen.getByText('输入口令')).toBeTruthy()
    expect(screen.getByText('再次输入口令以确认')).toBeTruthy()
    expect(apiMock.exportPersonalData).not.toHaveBeenCalled()
  })

  it('shows the password and hides confirmation when requested', () => {
    render(createElement(DataTransferPanel, { notify: vi.fn() }))
    fireEvent.click(screen.getByRole('button', { name: '导出个人数据' }))
    fireEvent.click(screen.getByRole('button', { name: '设置口令' }))
    expect(inputFor('输入口令').type).toBe('password')
    expect(screen.getByText('再次输入口令以确认')).toBeTruthy()

    fireEvent.click(inputFor('显示密码'))
    expect(screen.queryByText('再次输入口令以确认')).toBeNull()
    expect(inputFor('输入口令').type).toBe('text')
  })

  it('exports selected modules with API keys and a short passphrase', async () => {
    const notify = vi.fn()
    render(createElement(DataTransferPanel, { notify }))
    fireEvent.click(screen.getByRole('button', { name: '导出个人数据' }))
    fireEvent.click(screen.getByRole('button', { name: '设置口令' }))
    fireEvent.change(inputFor('输入口令'), { target: { value: 'pw' } })
    fireEvent.click(inputFor('显示密码'))
    fireEvent.click(screen.getByRole('button', { name: '导出' }))

    await waitFor(() => expect(apiMock.exportPersonalData).toHaveBeenCalledTimes(1))
    expect(apiMock.exportPersonalData).toHaveBeenCalledWith(
      {
        config: true,
        models: true,
        apiKeys: true,
        permissions: true,
        persona: true,
        memory: true,
        knowledge: true,
        stickers: true,
        appCatalog: false,
        runs: false,
        logs: false
      },
      'pw'
    )
    expect(notify).toHaveBeenCalledWith('个人数据已导出')
    expect(screen.queryByText(/个人数据已导出。文件：/)).toBeNull()
    expect(screen.queryByText(/模型 API 密钥/)).toBeNull()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('shows the mismatch error and does not export', () => {
    render(createElement(DataTransferPanel, { notify: vi.fn() }))
    fireEvent.click(screen.getByRole('button', { name: '导出个人数据' }))
    fireEvent.click(screen.getByRole('button', { name: '设置口令' }))
    fireEvent.change(inputFor('输入口令'), { target: { value: 'pw' } })
    fireEvent.change(inputFor('再次输入口令以确认'), { target: { value: 'px' } })
    fireEvent.click(screen.getByRole('button', { name: '导出' }))
    expect(screen.getByText('两次导出口令不一致')).toBeTruthy()
    expect(apiMock.exportPersonalData).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: '导出个人数据' })).toBeTruthy()
  })

  it('can clear the password and return to the unset state', () => {
    render(createElement(DataTransferPanel, { notify: vi.fn() }))
    fireEvent.click(screen.getByRole('button', { name: '导出个人数据' }))
    fireEvent.click(screen.getByRole('button', { name: '设置口令' }))
    fireEvent.change(inputFor('输入口令'), { target: { value: 'pw' } })
    fireEvent.click(screen.getByRole('button', { name: '不设置口令' }))

    expect(screen.getByRole('button', { name: '设置口令' })).toBeTruthy()
    expect(screen.queryByText('输入口令')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '设置口令' }))
    expect(inputFor('输入口令').value).toBe('')
  })

  it('confirms only the modules that will be replaced before importing', async () => {
    const notify = vi.fn()
    apiMock.pickPersonalDataImport.mockResolvedValueOnce({
      ok: true,
      filePath: 'E:\\tmp\\backup.zip',
      sections: [
        'config',
        'models',
        'apiKeys',
        'permissions',
        'persona',
        'memory',
        'knowledge',
        'stickers',
        'runs',
        'logs'
      ]
    })
    apiMock.applyPersonalDataImport.mockResolvedValueOnce({ ok: true })
    render(createElement(DataTransferPanel, { notify }))
    fireEvent.click(screen.getByRole('button', { name: '导入个人数据' }))
    expect(screen.getByRole('dialog', { name: '导入个人数据' })).toBeTruthy()
    expect(
      screen.getByText('导入前会自动备份当前数据，完成后桌宠会重启；导出时包含 API 密钥才需要导入口令。')
    ).toBeTruthy()
    fireEvent.change(inputFor('导入口令（导出时包含 API 密钥才需要）'), {
      target: { value: 'password123' }
    })
    fireEvent.click(screen.getByRole('button', { name: '导入' }))
    await waitFor(() => expect(apiMock.pickPersonalDataImport).toHaveBeenCalledWith('password123'))
    await waitFor(() => expect(screen.getByText('将替换以下内容：')).toBeTruthy())
    expect(
      screen.getByText(
        '聊天记录与记忆、表情包、知识库、模型配置、人设、设置、运行记录、日志'
      )
    ).toBeTruthy()
    expect(screen.getByText('导入前会自动备份当前数据，完成后桌宠会重启。')).toBeTruthy()
    expect(screen.queryByText(/API 密钥/)).toBeNull()
    expect(screen.queryByText(/供应商/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '导入并重启' }))
    await waitFor(() =>
      expect(apiMock.applyPersonalDataImport).toHaveBeenCalledWith(
        'E:\\tmp\\backup.zip',
        'password123'
      )
    )
    expect(notify).toHaveBeenCalledWith('导入包已准备，桌宠正在重启…')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('closes the export and import dialogs with Escape', () => {
    render(createElement(DataTransferPanel, { notify: vi.fn() }))
    fireEvent.click(screen.getByRole('button', { name: '导出个人数据' }))
    expect(screen.getByRole('dialog', { name: '导出个人数据' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '导入个人数据' }))
    expect(screen.getByRole('dialog', { name: '导入个人数据' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
