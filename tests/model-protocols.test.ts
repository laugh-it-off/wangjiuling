import { describe, expect, it } from 'vitest'
import {
  buildModelRequest,
  listProviderModels,
  parseModelResponse,
  requestModel,
  resolveReasoning
} from '../app/features/model-protocols.mjs'

const cloud = (protocol: string, baseURL: string) => ({ protocol, baseURL })
const tools = [
  {
    type: 'function',
    function: {
      name: 'run_skill',
      description: '调用技能',
      parameters: {
        type: 'object',
        properties: { skill_id: { type: 'string' }, args: { type: 'object', additionalProperties: { type: 'string' } } },
        required: ['skill_id'],
        additionalProperties: false
      }
    }
  }
]

describe('model protocol adapters', () => {
  it('builds OpenAI Chat Completions requests and parses responses', () => {
    const req = buildModelRequest({
      provider: cloud('openai-completions', 'https://api.deepseek.com/v1/'),
      model: { model: 'deepseek-chat', reasoning: 'off', reasoningLevels: [] },
      messages: [{ role: 'system', content: '系统' }, { role: 'user', content: '你好' }],
      opts: { maxTokens: 200, temperature: 0.2, tools, toolChoice: 'auto' },
      apiKey: 'test-key'
    })
    expect(req.url).toBe('https://api.deepseek.com/v1/chat/completions')
    expect(req.headers.Authorization).toBe('Bearer test-key')
    expect(req.body.model).toBe('deepseek-chat')
    expect(req.body.max_tokens).toBe(200)
    expect(req.body.tools[0].function.name).toBe('run_skill')
    expect(req.body.tool_choice).toBe('auto')

    const parsed = parseModelResponse('openai-completions', {
      model: 'deepseek-chat',
      choices: [
        {
          message: {
            content: '好的',
            reasoning_content: '推理',
            tool_calls: [{ id: 'c1', function: { name: 'run_skill', arguments: '{"skill_id":"app.open"}' } }]
          }
        }
      ],
      usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 }
    })
    expect(parsed.content).toBe('好的')
    expect(parsed.reasoning).toBe('推理')
    expect(parsed.toolCalls[0]).toEqual({ id: 'c1', name: 'run_skill', argsText: '{"skill_id":"app.open"}' })
    expect(parsed.usage).toMatchObject({ prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 })
  })

  it('uses the requested output budget when model capability is unknown and caps by configured capability', () => {
    const unknown = buildModelRequest({
      provider: cloud('openai-completions', 'https://127.0.0.1:11434/v1'),
      model: { model: 'local-test', reasoning: 'off', reasoningLevels: [] },
      messages: [{ role: 'user', content: '你好' }],
      opts: { maxTokens: 8192 }
    })
    expect(unknown.body.max_tokens).toBe(8192)
    const capped = buildModelRequest({
      provider: cloud('openai-completions', 'https://api.deepseek.com/v1'),
      model: { model: 'capped', reasoning: 'off', reasoningLevels: [], maxOutputTokens: 2048 },
      messages: [{ role: 'user', content: '你好' }],
      opts: { maxTokens: 8192 }
    })
    expect(capped.body.max_tokens).toBe(2048)
  })

  it('builds OpenAI Responses requests, including reasoning and tool format', () => {
    const req = buildModelRequest({
      provider: cloud('openai-responses', 'https://api.openai.com/v1'),
      model: {
        model: 'gpt-test',
        reasoning: 'low',
        reasoningLevels: [{ level: 'low', apiValue: 'high' }]
      },
      messages: [{ role: 'user', content: '查一下' }],
      opts: { maxTokens: 100, temperature: 0.7, jsonMode: true, tools, toolChoice: 'auto' },
      apiKey: 'test-key'
    })
    expect(req.url).toBe('https://api.openai.com/v1/responses')
    expect(req.body.max_output_tokens).toBe(100)
    expect(req.body.temperature).toBeUndefined()
    expect(req.body.reasoning).toEqual({ effort: 'high' })
    expect(req.body.tools[0]).toEqual({
      type: 'function',
      name: 'run_skill',
      description: '调用技能',
      parameters: tools[0].function.parameters
    })
    expect(req.body.text).toEqual({ format: { type: 'json_object' } })
    expect(req.body.tool_choice).toBe('auto')

    const parsed = parseModelResponse('openai-responses', {
      model: 'gpt-test',
      output: [
        { type: 'message', content: [{ type: 'output_text', text: '你好' }] },
        { type: 'function_call', id: 'fc1', call_id: 'call1', name: 'run_skill', arguments: '{"skill_id":"app.open"}' }
      ],
      usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 }
    })
    expect(parsed.content).toBe('你好')
    expect(parsed.toolCalls[0]).toEqual({ id: 'call1', name: 'run_skill', argsText: '{"skill_id":"app.open"}' })
    expect(parsed.usage).toMatchObject({ prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 })
  })

  it('builds Anthropic requests with system, tools, thinking budget and parses blocks', () => {
    const req = buildModelRequest({
      provider: cloud('anthropic-messages', 'https://api.anthropic.com'),
      model: {
        model: 'claude-test',
        reasoning: 'high',
        reasoningLevels: [{ level: 'high', apiValue: '4096' }],
        maxOutputTokens: 8192
      },
      messages: [{ role: 'system', content: '系统' }, { role: 'user', content: '你好' }],
      opts: { maxTokens: 512, temperature: 0.3, tools },
      apiKey: 'anthropic-key'
    })
    expect(req.url).toBe('https://api.anthropic.com/v1/messages')
    expect(req.headers['x-api-key']).toBe('anthropic-key')
    expect(req.headers['anthropic-version']).toBe('2023-06-01')
    expect(req.body.system).toBe('系统')
    expect(req.body.messages).toEqual([{ role: 'user', content: '你好' }])
    expect(req.body.thinking).toEqual({ type: 'enabled', budget_tokens: 4096 })
    expect(req.body.max_tokens).toBeGreaterThan(4096)
    expect(req.body.temperature).toBeUndefined()
    expect(req.body.tools[0]).toMatchObject({ name: 'run_skill', input_schema: tools[0].function.parameters })

    const parsed = parseModelResponse('anthropic-messages', {
      model: 'claude-test',
      content: [
        { type: 'thinking', thinking: '先想一下' },
        { type: 'text', text: '你好' },
        { type: 'tool_use', id: 'tu1', name: 'run_skill', input: { skill_id: 'app.open' } }
      ],
      usage: { input_tokens: 20, output_tokens: 6 }
    })
    expect(parsed.content).toBe('你好')
    expect(parsed.reasoning).toBe('先想一下')
    expect(parsed.toolCalls[0]).toEqual({ id: 'tu1', name: 'run_skill', argsText: '{"skill_id":"app.open"}' })
    expect(parsed.usage).toMatchObject({ prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 })
  })

  it('does not double /v1 for Anthropic base URLs that already include it', () => {
    const req = buildModelRequest({
      provider: cloud('anthropic-messages', 'https://gateway.example/v1/'),
      model: { model: 'claude-test' },
      messages: [{ role: 'user', content: '你好' }],
      opts: { maxTokens: 64 }
    })
    expect(req.url).toBe('https://gateway.example/v1/messages')
  })

  it('builds Gemini requests, sanitizes schemas and parses parts', () => {
    const req = buildModelRequest({
      provider: cloud('google-generative-ai', 'https://generativelanguage.googleapis.com/v1beta'),
      model: {
        model: 'gemini-test',
        reasoning: 'low',
        reasoningLevels: [{ level: 'low', apiValue: '1024' }],
        maxOutputTokens: 8192
      },
      messages: [
        { role: 'system', content: '系统' },
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '在的' },
        { role: 'user', content: '继续' }
      ],
      opts: { maxTokens: 512, temperature: 0.5, tools, jsonMode: true, toolChoice: 'auto' },
      apiKey: 'gemini-key'
    })
    expect(req.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent'
    )
    expect(req.headers['x-goog-api-key']).toBe('gemini-key')
    expect(req.body.systemInstruction).toEqual({ parts: [{ text: '系统' }] })
    expect(req.body.contents.map((x: { role: string }) => x.role)).toEqual(['user', 'model', 'user'])
    expect(req.body.generationConfig.responseMimeType).toBe('application/json')
    expect(req.body.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 1024 })
    const declaration = req.body.tools[0].functionDeclarations[0]
    expect(declaration.name).toBe('run_skill')
    expect(JSON.stringify(declaration.parameters)).not.toContain('additionalProperties')
    expect(req.body.toolConfig.functionCallingConfig.mode).toBe('AUTO')

    const parsed = parseModelResponse('google-generative-ai', {
      modelVersion: 'gemini-test',
      candidates: [
        {
          content: {
            parts: [
              { text: '想想', thought: true },
              { text: '你好' },
              { functionCall: { name: 'run_skill', args: { skill_id: 'app.open' } } }
            ]
          }
        }
      ],
      usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 3, totalTokenCount: 15 }
    })
    expect(parsed.content).toBe('你好')
    expect(parsed.reasoning).toBe('想想')
    expect(parsed.toolCalls[0].name).toBe('run_skill')
    expect(parsed.usage).toMatchObject({ prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 })
  })

  it('resolves model reasoning mappings and skips when disabled', () => {
    expect(resolveReasoning({ reasoning: 'off', reasoningLevels: [] })).toBeNull()
    expect(resolveReasoning({ reasoning: 'low', reasoningLevels: [{ level: 'low', apiValue: 'high' }] })).toMatchObject({
      apiValue: 'high',
      budget: 1024
    })
    expect(resolveReasoning({ reasoning: 'low', reasoningLevels: [{ level: 'low', apiValue: 'high' }] }, true)).toBeNull()
  })

  it('marks a successful model request as ok for callers that check it', async () => {
    const result = await requestModel({
      provider: cloud('openai-completions', 'https://api.deepseek.com/v1'),
      model: { model: 'deepseek-flash', reasoning: 'off', reasoningLevels: [] },
      messages: [{ role: 'user', content: '你好' }],
      opts: { maxTokens: 64 },
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            model: 'deepseek-flash',
            choices: [{ message: { content: '收到' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 }
          })
      })
    })
    expect(result.ok).toBe(true)
    expect(result.content).toBe('收到')
  })

  it('lists provider models for OpenAI-compatible and Gemini endpoints', async () => {
    const calls: Array<{ url: string; init: Record<string, unknown> }> = []
    const openaiFetch = async (url: string, init: Record<string, unknown>) => {
      calls.push({ url, init })
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [{ id: 'm1' }, { id: 'm2' }] })
      }
    }
    const openai = await listProviderModels({
      provider: cloud('openai-completions', 'https://api.deepseek.com/v1'),
      apiKey: 'test-key',
      fetchImpl: openaiFetch
    })
    expect(openai).toEqual(['m1', 'm2'])
    expect(calls[0].url).toBe('https://api.deepseek.com/v1/models')
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer test-key')

    const geminiFetch = async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          models: [
            { name: 'models/gemini-a', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/embedding', supportedGenerationMethods: ['embedContent'] }
          ]
        })
    })
    const gemini = await listProviderModels({
      provider: cloud('google-generative-ai', 'https://generativelanguage.googleapis.com/v1beta'),
      apiKey: 'gemini-key',
      fetchImpl: geminiFetch
    })
    expect(gemini).toEqual(['gemini-a'])
  })

  it('serializes tool calls and tool results for all four protocols', () => {
    const messages = [
      { role: 'system', content: '系统' },
      { role: 'user', content: '查天气' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'call_1', name: 'web_search', argsText: '{"query":"嘉兴天气"}' }]
      },
      { role: 'tool', toolCallId: 'call_1', name: 'web_search', content: '资料' }
    ]
    const model = { model: 'test-model' }
    const openai = buildModelRequest({
      provider: cloud('openai-completions', 'https://api.deepseek.com/v1'),
      model,
      messages,
      opts: { maxTokens: 64 },
      apiKey: 'k'
    })
    expect(openai.body.messages[2]).toMatchObject({
      role: 'assistant',
      tool_calls: [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'web_search', arguments: '{"query":"嘉兴天气"}' }
        }
      ]
    })
    expect(openai.body.messages[3]).toEqual({
      role: 'tool',
      tool_call_id: 'call_1',
      content: '资料'
    })

    const responses = buildModelRequest({
      provider: cloud('openai-responses', 'https://api.openai.com/v1'),
      model,
      messages,
      opts: { maxTokens: 64 },
      apiKey: 'k'
    })
    expect(responses.body.input).toContainEqual({
      type: 'function_call',
      call_id: 'call_1',
      name: 'web_search',
      arguments: '{"query":"嘉兴天气"}'
    })
    expect(responses.body.input).toContainEqual({
      type: 'function_call_output',
      call_id: 'call_1',
      output: '资料'
    })

    const anthropic = buildModelRequest({
      provider: cloud('anthropic-messages', 'https://api.anthropic.com'),
      model,
      messages,
      opts: { maxTokens: 64 },
      apiKey: 'k'
    })
    expect(anthropic.body.messages[1]).toEqual({
      role: 'assistant',
      content: [
        { type: 'tool_use', id: 'call_1', name: 'web_search', input: { query: '嘉兴天气' } }
      ]
    })
    expect(anthropic.body.messages[2]).toEqual({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'call_1', content: '资料' }]
    })

    const gemini = buildModelRequest({
      provider: cloud('google-generative-ai', 'https://generativelanguage.googleapis.com/v1beta'),
      model,
      messages,
      opts: { maxTokens: 64 },
      apiKey: 'k'
    })
    const modelContent = gemini.body.contents.find((c: { role: string }) => c.role === 'model')
    expect(modelContent.parts[0]).toEqual({
      functionCall: { name: 'web_search', args: { query: '嘉兴天气' } }
    })
    const toolContent = gemini.body.contents.find(
      (c: { role: string; parts?: Array<{ functionResponse?: unknown }> }) =>
        c.role === 'user' && c.parts?.some((p) => p.functionResponse)
    )
    expect(toolContent.parts[0]).toEqual({
      functionResponse: { name: 'web_search', response: { result: '资料' } }
    })
  })

  it('sends image attachments in each protocol and keeps text-only messages as strings', () => {
    const image = {
      dataUrl: 'data:image/png;base64,AAAA',
      mediaType: 'image/png',
      path: 'C:/runs/observe.png',
      width: 800,
      height: 600,
      bytes: 123
    }
    const messages = [{ role: 'user', content: '看这张图', images: [image] }]
    const model = { model: 'vision-model', reasoning: 'off', reasoningLevels: [] }
    const common = { opts: { maxTokens: 64 }, apiKey: 'k' }

    const openai = buildModelRequest({
      provider: cloud('openai-completions', 'https://api.example.com/v1'),
      model,
      messages,
      ...common
    })
    expect(openai.body.messages[0].content).toEqual([
      { type: 'text', text: '看这张图' },
      { type: 'image_url', image_url: { url: image.dataUrl } }
    ])
    expect(openai.body.messages[0].images).toBeUndefined()

    const textOnly = buildModelRequest({
      provider: cloud('openai-completions', 'https://api.example.com/v1'),
      model,
      messages: [{ role: 'user', content: '你好' }],
      ...common
    })
    expect(textOnly.body.messages[0].content).toBe('你好')

    const responses = buildModelRequest({
      provider: cloud('openai-responses', 'https://api.openai.com/v1'),
      model,
      messages,
      ...common
    })
    expect(responses.body.input[0].content).toEqual([
      { type: 'input_text', text: '看这张图' },
      { type: 'input_image', image_url: image.dataUrl }
    ])

    const anthropic = buildModelRequest({
      provider: cloud('anthropic-messages', 'https://api.anthropic.com'),
      model,
      messages,
      ...common
    })
    expect(anthropic.body.messages[0].content).toEqual([
      { type: 'text', text: '看这张图' },
      {
        type: 'image',
        source: { type: 'base64', media_type: 'image/png', data: 'AAAA' }
      }
    ])

    const gemini = buildModelRequest({
      provider: cloud('google-generative-ai', 'https://generativelanguage.googleapis.com/v1beta'),
      model,
      messages,
      ...common
    })
    expect(gemini.body.contents[0].parts).toEqual([
      { text: '看这张图' },
      { inlineData: { mimeType: 'image/png', data: 'AAAA' } }
    ])
  })
})
