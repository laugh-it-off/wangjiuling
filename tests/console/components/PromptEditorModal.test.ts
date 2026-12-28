// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('../../../console/src/api', () => {
  const prompts = {
    intent: '意图',
    chat: '聊天',
    task: '任务',
    cua: '电脑操作提示词',
    memory: '记忆',
    daily: '摘要',
    monologue: '主动说话提示词',
    interaction: '互动提示词',
    sticker: '表情包提示词',
    research: '联网修复提示词'
  }
  return {
    api: {
      getPrompts: async () => ({ ok: true, prompts, defaults: prompts }),
      savePrompts: async () => ({ ok: true })
    }
  }
})

import PromptEditorModal from '../../../console/src/components/PromptEditorModal'

afterEach(() => cleanup())

describe('prompt editor modal', () => {
  it('shows every editable model prompt type and opens the selected one', async () => {
    render(createElement(PromptEditorModal, { open: true, onClose: () => {} }))
    const labels = Array.from(document.querySelectorAll('.prompt-tabs .add-tab')).map(
      (el) => el.textContent
    )
    expect(labels).toEqual([
      '聊天回复',
      '意图判断',
      '任务编排',
      '电脑操作',
      '联网修复',
      '表情挑选',
      '主动说话',
      '互动回应',
      '记忆整理',
      '每日摘要'
    ])
    expect(document.querySelector('.prompt-tabs .add-tab.active')?.textContent).toBe('聊天回复')
    fireEvent.click(screen.getByRole('button', { name: '电脑操作' }))
    expect(screen.getByText(/电脑操作执行器的系统规则/)).toBeTruthy()
    await waitFor(() => {
      expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('电脑操作提示词')
    })
  })
})
