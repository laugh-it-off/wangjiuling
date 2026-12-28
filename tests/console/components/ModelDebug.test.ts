// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  ModelDebugCalls,
  callImageRefs,
  debugCallTitle,
  debugMessagesText,
  modelUsageSummary
} from '../../../console/src/components/ModelDebug'
import type { ModelDebugCall } from '../../../console/src/api'

const deepseekCall: ModelDebugCall = {
  stage: 'cua-native',
  modelLabel: 'bailian-token · deepseek-v4.1-flash-1214',
  promptTokens: 3276,
  completionTokens: 42,
  latencyMs: 800,
  response: {
    content: '',
    usage: {
      prompt_tokens: 3276,
      completion_tokens: 42,
      total_tokens: 3318,
      prompt_tokens_details: { cached_tokens: 512, image_tokens: 0, text_tokens: 3276 },
      completion_tokens_details: { reasoning_tokens: 0, text_tokens: 41 },
      prompt_cache_hit_tokens: 512,
      prompt_cache_miss_tokens: 2764
    }
  }
}

afterEach(() => cleanup())

describe('model call usage', () => {
  it('extracts cached, uncached and total tokens from provider usage', () => {
    const usage = modelUsageSummary(deepseekCall)
    expect(usage).toMatchObject({
      promptTokens: 3276,
      completionTokens: 42,
      totalTokens: 3318,
      cachedTokens: 512,
      uncachedTokens: 2764
    })
    expect(usage?.cacheHitRate).toBeCloseTo(512 / 3276, 5)
  })

  it('renders a collapsed usage chip that expands to the detail line', () => {
    render(createElement(ModelDebugCalls, { calls: [deepseekCall] }))
    const chip = screen.getByText('用量 3,318 tok')
    const details = chip.closest('details') as HTMLDetailsElement | null
    expect(details).toBeTruthy()
    expect(details?.open).toBe(false)
    expect(document.querySelector('.chat-usage-icon')).toBeTruthy()
    expect(screen.queryByText('输入 3276 tok')).toBeNull()
    expect(screen.queryByText('回复 42 tok')).toBeNull()
    fireEvent.click(chip)
    expect(details?.open).toBe(true)
    expect(screen.queryByText('本次用量 3,318 tok')).toBeNull()
    expect(screen.getByText('缓存命中 15.6%')).toBeTruthy()
    expect(screen.getByText('缓存读取 512 tok')).toBeTruthy()
    expect(screen.getByText('未缓存输入 2,764 tok')).toBeTruthy()
    expect(screen.getByText('输出 42 tok')).toBeTruthy()
  })

  it('falls back to prompt_tokens_details.cached_tokens and derives uncached input', () => {
    const usage = modelUsageSummary({
      response: {
        usage: {
          prompt_tokens: 1000,
          completion_tokens: 10,
          prompt_tokens_details: { cached_tokens: 400 }
        }
      }
    })
    expect(usage).toMatchObject({
      totalTokens: 1010,
      cachedTokens: 400,
      uncachedTokens: 600
    })
    expect(usage?.cacheHitRate).toBeCloseTo(0.4, 5)
  })

  it('handles Anthropic-style cache read tokens', () => {
    const usage = modelUsageSummary({
      response: {
        usage: {
          prompt_tokens: 800,
          completion_tokens: 20,
          input_tokens: 800,
          output_tokens: 20,
          cache_read_input_tokens: 200,
          cache_creation_input_tokens: 50
        }
      }
    })
    expect(usage).toMatchObject({
      cachedTokens: 200,
      uncachedTokens: 800,
      cacheWriteTokens: 50
    })
    expect(usage?.cacheHitRate).toBeCloseTo(0.2, 5)
  })

  it('returns null when a call has no usage data', () => {
    expect(modelUsageSummary({ response: { content: 'hi' } })).toBeNull()
  })

  it('extracts image token usage and shows it in the usage details', () => {
    const summary = modelUsageSummary({
      response: {
        usage: {
          prompt_tokens: 1000,
          completion_tokens: 10,
          prompt_tokens_details: { image_tokens: 1200, cached_tokens: 100 }
        }
      }
    })
    expect(summary?.imageTokens).toBe(1200)
  })

  it('marks vision calls and prints image references without base64', () => {
    const call: ModelDebugCall = {
      stage: 'cua-native',
      round: 2,
      observationMode: 'vision',
      imageCount: 1,
      messages: [
        {
          role: 'user',
          content: '当前观察',
          images: [{ path: 'C:/runs/observe-002-vision.png', width: 1280, height: 720 }]
        }
      ]
    }
    expect(debugCallTitle(call, 0)).toBe('第 2 轮 · 电脑操作决策（原生工具） · 视觉')
    const text = debugMessagesText(call)
    expect(text).toContain('附图 1')
    expect(text).toContain('C:/runs/observe-002-vision.png')
    expect(text).not.toContain('data:image')
  })

  it('matches the exact image sent in the call to run files', () => {
    const call: ModelDebugCall = {
      messages: [
        {
          role: 'user',
          content: '当前观察',
          images: [
            {
              path: 'E:\\runs\\task-1\\cua\\observe-003-vision.png',
              width: 1280,
              height: 720
            }
          ]
        }
      ]
    }
    expect(
      callImageRefs(call, [
        { name: 'task-1/cua/observe-003.png', url: '/runs/observe-003.png' },
        { name: 'task-1/cua/observe-003-vision.png', url: '/runs/observe-003-vision.png' }
      ])
    ).toEqual([
      {
        name: 'task-1/cua/observe-003-vision.png',
        url: '/runs/observe-003-vision.png'
      }
    ])
  })

  it('renders the model image inside the call card', () => {
    const call: ModelDebugCall = {
      stage: 'cua-native',
      observationMode: 'vision',
      imageCount: 1,
      messages: [
        {
          role: 'user',
          content: '当前观察',
          images: [{ path: 'C:/runs/task-1/cua/observe-003.png' }]
        }
      ]
    }
    render(
      createElement(ModelDebugCalls, {
        calls: [call],
        images: [{ name: 'task-1/cua/observe-003.png', url: '/runs/observe-003.png' }]
      })
    )
    const imageDetails = screen.getByText('发给模型的图片（1 张）').closest('details') as HTMLDetailsElement | null
    expect(imageDetails).toBeTruthy()
    expect(imageDetails?.open).toBe(false)
    expect(document.querySelector('.run-image img')?.getAttribute('src')).toBe('/runs/observe-003.png')
  })
})
