// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ChatSources, { chatSourceSummary } from '../../../console/src/components/ChatSources'

const knowledgeRefs = [
  {
    docId: 'kb-1',
    title: '截图与剪贴板',
    version: 2,
    folderPath: '基础知识'
  }
]
const webRefs = [{ title: '示例网页', url: 'https://example.com', snippet: '摘要' }]

afterEach(() => cleanup())

describe('chat sources', () => {
  it('summarizes reference types and stays collapsed by default', () => {
    expect(chatSourceSummary(2, 0)).toBe('内容来源（2）')
    expect(chatSourceSummary(0, 3)).toBe('内容来源（3）')
    expect(chatSourceSummary(2, 3)).toBe('内容来源（5）')
    expect(chatSourceSummary(0, 0)).toBe('')

    render(createElement(ChatSources, { knowledgeRefs, webRefs }))
    const details = document.querySelector('details') as HTMLDetailsElement
    expect(details.open).toBe(false)
    const summary = screen.getByText('内容来源（2）')
    expect(summary).toBeTruthy()
    fireEvent.click(summary)
    expect(details.open).toBe(true)
    expect(screen.getByText('截图与剪贴板（v2）')).toBeTruthy()
    expect(screen.getByText('https://example.com')).toBeTruthy()
    expect(document.querySelectorAll('.chat-source-label')).toHaveLength(2)
    expect(screen.getByText('知识库来源')).toBeTruthy()
    expect(screen.getByText('网页来源')).toBeTruthy()
  })

  it('shows the specific source type once expanded, even when only one type is present', () => {
    const { container } = render(createElement(ChatSources, { webRefs }))
    fireEvent.click(screen.getByText('内容来源（1）'))
    expect(container.querySelectorAll('.chat-source-label')).toHaveLength(1)
    expect(screen.getByText('网页来源')).toBeTruthy()
    expect(screen.getByText('https://example.com')).toBeTruthy()
  })

  it('renders nothing when there are no references', () => {
    const { container } = render(createElement(ChatSources, {}))
    expect(container.innerHTML).toBe('')
  })
})
