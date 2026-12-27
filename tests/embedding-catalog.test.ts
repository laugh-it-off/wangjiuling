import { describe, expect, it, vi } from 'vitest'
import {
  listOllamaEmbeddingModels,
  looksLikeEmbeddingModel
} from '../app/features/embedding-catalog.mjs'

function jsonResponse(data: unknown) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(data)
  }
}

describe('embedding catalog', () => {
  it('recognizes common embedding model names and excludes rerankers', () => {
    for (const name of [
      'text-embedding-3-small',
      'text-embedding-v4',
      'BAAI/bge-m3',
      'bge-m3',
      'nomic-embed-text',
      'e5-mistral-7b-instruct',
      'gte-large-en-v1.5',
      'all-MiniLM-L6-v2',
      'voyage-3'
    ]) {
      expect(looksLikeEmbeddingModel(name), name).toBe(true)
    }
    for (const name of ['deepseek-chat', 'qwen2.5:7b', 'qwen3.8-flash', 'bge-reranker-v2-m3']) {
      expect(looksLikeEmbeddingModel(name), name).toBe(false)
    }
  })

  it('reads Ollama capabilities and keeps only embedding models', async () => {
    const fetchMock = vi.fn(async (url: string, init?: { body?: string }) => {
      if (url.endsWith('/api/tags')) {
        return jsonResponse({
          models: [{ name: 'bge-m3:latest' }, { name: 'qwen2.5:7b' }]
        })
      }
      if (url.endsWith('/api/show')) {
        const name = JSON.parse(String(init?.body || '{}')).name
        return jsonResponse({
          capabilities: String(name).startsWith('bge') ? ['embedding'] : ['completion', 'tools']
        })
      }
      throw new Error(`unexpected URL ${url}`)
    })

    await expect(
      listOllamaEmbeddingModels({
        baseURL: 'http://127.0.0.1:11434/v1',
        fetchImpl: fetchMock
      })
    ).resolves.toEqual({
      baseURL: 'http://127.0.0.1:11434',
      models: ['bge-m3'],
      error: ''
    })
  })

  it('reports Ollama list errors instead of throwing', async () => {
    const result = await listOllamaEmbeddingModels({
      baseURL: 'http://127.0.0.1:11434',
      fetchImpl: vi.fn(async () => {
        throw new Error('connect ECONNREFUSED')
      })
    })
    expect(result.baseURL).toBe('http://127.0.0.1:11434')
    expect(result.models).toEqual([])
    expect(result.error).toContain('ECONNREFUSED')
  })
})
