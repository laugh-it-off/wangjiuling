import path from 'node:path'
import { DATA_DIR } from '../core/data-store.mjs'
import { KnowledgeService } from '../../dist/kb/index.js'
import { createEmbeddingProvider } from './embedding-provider.mjs'

/**
 * 主进程唯一的知识库服务持有者。
 * 知识库 IPC 适配层、聊天（2B）和任务/CUA（2B）共用同一个实例，避免各自 new 出多个数据库连接。
 */
export function createKnowledgeBase(options = {}) {
  const { log = () => {}, dataDir, seedBasicKnowledge = true } = options
  const root = path.join(String(dataDir || DATA_DIR), 'knowledge')
  let service = null
  let initError = ''
  let embeddingConfigGetter = null
  let embeddingConfigError = ''
  try {
    service = new KnowledgeService({ root, log, seedBasicKnowledge })
    log(`knowledge db ready: ${path.join(root, 'knowledge.db')}`)
  } catch (e) {
    initError = e && e.message ? e.message : String(e)
    log('knowledge db init failed: ' + initError)
  }

  function requireService() {
    if (!service) throw new Error(initError || '知识库服务未就绪')
    return service
  }

  function emptySearch(query) {
    return { query: String(query || ''), ftsTerms: [], likeTerms: [], results: [], folders: [] }
  }

  function bindEmbeddingConfig(getter) {
    embeddingConfigGetter = typeof getter === 'function' ? getter : null
  }

  function refreshEmbeddingConfig() {
    if (!service || !embeddingConfigGetter) return
    let runtime = null
    try {
      runtime = embeddingConfigGetter()
    } catch (e) {
      log('embedding config read failed: ' + (e && e.message ? e.message : String(e)))
    }
    const { provider, error } = createEmbeddingProvider(runtime)
    embeddingConfigError = error || ''
    if (embeddingConfigError) {
      log('embedding config invalid: ' + embeddingConfigError)
      service.setEmbeddingProvider(null)
      return
    }
    service.setEmbeddingProvider(provider)
  }

  return {
    root,
    getService: () => service,
    isReady: () => !!service,
    getInitError: () => initError,
    bindEmbeddingConfig,
    refreshEmbeddingConfig,
    search: async (options) => (service ? await service.searchHybrid(options) : emptySearch(options?.query)),
    searchFts: (options) => (service ? service.search(options) : emptySearch(options?.query)),
    searchDocuments: async (options) =>
      service ? await service.searchDocuments(options) : { results: [], folders: [] },
    getEmbeddingStatus: () => {
      if (!service) {
        return {
          status: 'off',
          configured: false,
          modelKey: '',
          indexVersion: 0,
          totalChunks: 0,
          embeddedChunks: 0,
          ...(embeddingConfigError ? { error: embeddingConfigError } : {})
        }
      }
      const status = service.getEmbeddingStatus()
      if (!embeddingConfigError) return status
      return { ...status, status: 'failed', configured: true, error: embeddingConfigError }
    },
    getDocument: (id) => requireService().getDocument(id),
    close: () => {
      const current = service
      service = null
      embeddingConfigError = ''
      try {
        current?.close()
      } catch {}
    }
  }
}
