// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const { apiMock, config } = vi.hoisted(() => {
  const config = {
    providers: [
      {
        id: 'deepseek',
        name: 'DeepSeek',
        protocol: 'openai-completions',
        baseURL: 'https://api.deepseek.com/v1',
        hasKey: true,
        keyTail: 'test'
      }
    ],
    models: [
      {
        id: 'deepseek/deepseek-flash',
        providerId: 'deepseek',
        model: 'deepseek-flash',
        name: 'deepseek-flash',
        reasoning: 'off',
        reasoningLevels: [],
        contextWindow: 1048576,
        maxOutputTokens: 262144,
        inputTypes: ['text']
      }
    ],
    routing: {
      online: 'deepseek/deepseek-flash',
      local: '',
      visionOnline: '',
      visionLocal: ''
    },
    routes: { chat: ['deepseek/deepseek-flash'], vision: [] },
    modelEnabled: true,
    preferCloud: true,
    webSearch: {
      enabled: true,
      provider: 'deepseek',
      providerId: '',
      providers: [{ id: 'deepseek', name: 'DeepSeek', keyTail: 'test' }],
      usage: { webSearch: 4, webFetch: 2 }
    },
    limits: { inputTokens: 16384, outputTokens: 8192 },
    budget: {
      inputTokens: 16384,
      outputTokens: 8192,
      maxPromptChars: 20480,
      contextTokens: 1048576,
      maxOutputTokens: 262144
    },
    embedding: {
      providers: [
        { id: 'deepseek', name: 'DeepSeek', keyTail: 'test', hasKey: true },
        { id: 'ollama', name: '本地 Ollama', keyTail: '', hasKey: false }
      ],
      online: {
        providerId: '',
        model: ''
      },
      local: {
        providerId: '',
        model: '',
        baseURL: 'http://127.0.0.1:11434'
      },
      customModels: [],
      active: 'off',
      status: null
    },
    encryption: 'dpapi',
    protocols: [],
    presets: []
  }
  return {
    config,
    apiMock: {
      getModels: vi.fn(async () => config),
      listEmbeddingModels: vi.fn(async () => ({
        ok: true,
        local: { baseURL: 'http://127.0.0.1:11434', models: ['bge-m3'], error: '' },
        online: {
          providers: [
            { id: 'deepseek', name: 'DeepSeek', models: ['text-embedding-3-small'] }
          ]
        }
      })),
      setWebSearchEnabled: vi.fn(async (enabled: boolean) => ({ ok: true, enabled })),
      setWebSearchProvider: vi.fn(async (providerId: string) => ({ ok: true, providerId })),
      setEmbedding: vi.fn(async () => ({ ok: true }))
    }
  }
})

vi.mock('../../../console/src/api', () => ({ api: apiMock }))

import Models from '../../../console/src/pages/Models'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  apiMock.getModels.mockResolvedValue(config)
})

describe('Models page web search panel', () => {
  it('shows the DeepSeek web tools switch and cumulative call counts', async () => {
    render(createElement(Models, { preferCloud: true, modelEnabled: true }))
    expect(await screen.findByText('联网搜索')).toBeTruthy()
    expect(screen.getByText(/web_search 4 次/)).toBeTruthy()
    expect(screen.getByText(/web_fetch 2 次/)).toBeTruthy()
    expect(screen.getByText(/未选 DeepSeek 时用 Bing 兜底/)).toBeTruthy()
    expect(screen.queryByRole('switch', { name: '允许调用模型' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '模型开关' }))
    expect(screen.getByRole('switch', { name: '允许调用模型' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: '优先联网模型' })).toBeTruthy()
    const provider = screen.getByLabelText('DS') as HTMLSelectElement
    expect(provider.value).toBe('')
    expect(provider.selectedOptions[0]?.textContent).toContain('请选择')

    fireEvent.change(provider, { target: { value: 'deepseek' } })
    await waitFor(() => expect(apiMock.setWebSearchProvider).toHaveBeenCalledWith('deepseek'))

    const webSearchSwitch = screen.getByRole('switch', { name: '允许联网搜索' })
    fireEvent.click(webSearchSwitch)
    await waitFor(() => expect(apiMock.setWebSearchEnabled).toHaveBeenCalledWith(false))
    expect(screen.getByRole('switch', { name: '允许联网搜索' })).toBeTruthy()
    fireEvent.mouseDown(document.body)
    await waitFor(() => expect(screen.queryByRole('switch', { name: '允许联网搜索' })).toBeNull())
  })

  it('saves the optional knowledge embedding slots', async () => {
    render(createElement(Models, { preferCloud: true, modelEnabled: true }))
    await screen.findByText('知识库嵌入')
    expect(screen.queryByRole('button', { name: '刷新模型' })).toBeNull()
    expect(screen.queryByText('先选择供应商，模型下拉会自动读取；也可以手动添加模型。')).toBeNull()
    expect(screen.queryByText('手动添加的模型会保存，并同时出现在联网和本地模型下拉里。')).toBeNull()
    const panel = screen.getByText('知识库嵌入').closest('.panel') as HTMLElement
    expect(within(panel).queryByRole('button', { name: '添加模型' })).toBeNull()
    for (const label of ['联网嵌入供应商', '本地嵌入供应商']) {
      const values = Array.from(
        (screen.getByLabelText(label) as HTMLSelectElement).options
      ).map((option) => option.value)
      expect(values).toContain('deepseek')
      expect(values).toContain('ollama')
    }
    fireEvent.change(screen.getByLabelText('联网嵌入供应商'), {
      target: { value: 'deepseek' }
    })
    await waitFor(() =>
      expect(apiMock.listEmbeddingModels).toHaveBeenCalledWith({
        source: 'online',
        providerId: 'deepseek'
      })
    )
    fireEvent.click(screen.getByLabelText('联网嵌入模型'))
    fireEvent.click(await screen.findByRole('option', { name: 'text-embedding-3-small' }))
    fireEvent.change(screen.getByLabelText('本地嵌入供应商'), {
      target: { value: 'ollama' }
    })
    const local = screen.getByLabelText('本地嵌入模型') as HTMLButtonElement
    await waitFor(() => expect(local.disabled).toBe(false))
    fireEvent.click(local)
    fireEvent.click(await screen.findByRole('option', { name: 'bge-m3' }))
    fireEvent.click(within(panel).getByRole('button', { name: '保存' }))
    await waitFor(() =>
      expect(apiMock.setEmbedding).toHaveBeenCalledWith({
        online: { providerId: 'deepseek', model: 'text-embedding-3-small' },
        local: { providerId: 'ollama', model: 'bge-m3' },
        customModels: []
      })
    )
  })

  it('adds a manual online model that is shared with the local dropdown', async () => {
    apiMock.listEmbeddingModels.mockResolvedValueOnce({
      ok: true,
      local: { baseURL: '', models: [], error: '' },
      online: {
        providers: [{ id: 'deepseek', name: 'DeepSeek', models: [] }]
      }
    })
    render(createElement(Models, { preferCloud: true, modelEnabled: true }))
    await screen.findByText('知识库嵌入')
    fireEvent.change(screen.getByLabelText('联网嵌入供应商'), {
      target: { value: 'deepseek' }
    })
    fireEvent.click(screen.getByLabelText('联网嵌入模型'))
    fireEvent.change(screen.getByLabelText('联网嵌入模型搜索'), {
      target: { value: 'custom-embed' }
    })
    fireEvent.click(await screen.findByRole('option', { name: /添加.*custom-embed/ }))
    await waitFor(() =>
      expect(apiMock.setEmbedding).toHaveBeenCalledWith({
        customModels: ['custom-embed']
      })
    )
    fireEvent.change(screen.getByLabelText('本地嵌入供应商'), {
      target: { value: 'ollama' }
    })
    const local = screen.getByLabelText('本地嵌入模型') as HTMLButtonElement
    await waitFor(() => expect(local.disabled).toBe(false))
    fireEvent.click(local)
    expect(await screen.findByRole('option', { name: 'custom-embed' })).toBeTruthy()
  })

  it('deletes manual models but not provider-fetched models', async () => {
    render(createElement(Models, { preferCloud: true, modelEnabled: true }))
    await screen.findByText('知识库嵌入')
    fireEvent.change(screen.getByLabelText('联网嵌入供应商'), {
      target: { value: 'deepseek' }
    })
    fireEvent.click(screen.getByLabelText('联网嵌入模型'))
    await screen.findByRole('option', { name: 'text-embedding-3-small' })
    expect(
      screen.queryByRole('button', { name: '删除手动模型 text-embedding-3-small' })
    ).toBeNull()
    fireEvent.change(screen.getByLabelText('联网嵌入模型搜索'), {
      target: { value: 'custom-embed' }
    })
    fireEvent.click(await screen.findByRole('option', { name: /添加.*custom-embed/ }))
    await waitFor(() =>
      expect(apiMock.setEmbedding).toHaveBeenLastCalledWith({
        customModels: ['custom-embed']
      })
    )
    fireEvent.click(screen.getByLabelText('联网嵌入模型'))
    await screen.findByRole('option', { name: 'custom-embed' })
    expect(
      screen.queryByRole('button', { name: '删除手动模型 text-embedding-3-small' })
    ).toBeNull()
    fireEvent.click(
      screen.getByRole('button', { name: '删除手动模型 custom-embed' })
    )
    await waitFor(() =>
      expect(apiMock.setEmbedding).toHaveBeenLastCalledWith({
        customModels: []
      })
    )
    await waitFor(() =>
      expect(screen.queryByRole('option', { name: 'custom-embed' })).toBeNull()
    )
  })

  it('refreshes the embedding panel while vectors are rebuilding', async () => {
    const local = { model: 'bge-m3', baseURL: 'http://127.0.0.1:11434' }
    const rebuilding = {
      ...config,
      embedding: {
        ...config.embedding,
        local,
        active: 'local',
        status: {
          status: 'rebuilding',
          configured: true,
          modelKey: 'local:bge-m3',
          indexVersion: 1,
          totalChunks: 23,
          embeddedChunks: 0
        }
      }
    }
    const ready = {
      ...config,
      embedding: {
        ...config.embedding,
        local,
        active: 'local',
        status: {
          status: 'ready',
          configured: true,
          modelKey: 'local:bge-m3',
          indexVersion: 1,
          totalChunks: 23,
          embeddedChunks: 23
        }
      }
    }
    apiMock.getModels.mockResolvedValueOnce(rebuilding as any).mockResolvedValue(ready as any)
    render(createElement(Models, { preferCloud: true, modelEnabled: true }))
    const rebuildingHint = await screen.findByText('（正在重建向量）')
    expect(rebuildingHint.className).toContain('pending')
    await waitFor(() => expect(screen.getByText(/向量 23\/23/)).toBeTruthy(), { timeout: 3500 })
    const readyHint = screen.getByText('（嵌入成功）')
    expect(readyHint.className).toContain('embedding-status')
    expect(readyHint.className).toContain('ok')
  })

  it('shows the failed hint inline and keeps the detail in the tooltip', async () => {
    const local = { model: 'bge-m3', baseURL: 'http://127.0.0.1:11434' }
    const failed = {
      ...config,
      embedding: {
        ...config.embedding,
        local,
        active: 'local',
        status: {
          status: 'failed',
          configured: true,
          modelKey: 'local:bge-m3',
          indexVersion: 1,
          totalChunks: 23,
          embeddedChunks: 0,
          error: 'HTTP 404: Model not exist'
        }
      }
    }
    apiMock.getModels.mockResolvedValueOnce(failed as any)
    render(createElement(Models, { preferCloud: true, modelEnabled: true }))
    const hint = await screen.findByText('（嵌入失败）')
    expect(hint.className).toContain('embedding-status')
    expect(hint.className).toContain('bad')
    expect(hint.getAttribute('title')).toBe('HTTP 404: Model not exist')
    expect(screen.queryByText(/嵌入失败：HTTP 404/)).toBeNull()
  })

  it('reloads knowledge embedding model lists from the top refresh button', async () => {
    render(createElement(Models, { preferCloud: true, modelEnabled: true }))
    await screen.findByText('知识库嵌入')
    fireEvent.change(screen.getByLabelText('联网嵌入供应商'), { target: { value: 'deepseek' } })
    fireEvent.change(screen.getByLabelText('本地嵌入供应商'), { target: { value: 'ollama' } })
    await waitFor(() => {
      expect(apiMock.listEmbeddingModels).toHaveBeenCalledWith({
        source: 'online',
        providerId: 'deepseek'
      })
      expect(apiMock.listEmbeddingModels).toHaveBeenCalledWith({
        source: 'local',
        providerId: 'ollama'
      })
    })

    apiMock.listEmbeddingModels.mockClear()
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    await waitFor(() => {
      expect(apiMock.listEmbeddingModels).toHaveBeenCalledWith({
        source: 'online',
        providerId: 'deepseek'
      })
      expect(apiMock.listEmbeddingModels).toHaveBeenCalledWith({
        source: 'local',
        providerId: 'ollama'
      })
    })
  })
})
