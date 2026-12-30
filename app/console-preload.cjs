const { contextBridge, ipcRenderer, webUtils } = require('electron')

contextBridge.exposeInMainWorld('consoleApi', {
  getState: () => ipcRenderer.invoke('console:state'),
  getPersona: () => ipcRenderer.invoke('console:persona:get'),
  savePersona: (id, card, prompt) => ipcRenderer.invoke('console:persona:save', String(id), card, String(prompt || '')),
  activatePersona: (id) => ipcRenderer.invoke('console:persona:activate', String(id)),
  deletePersona: (id) => ipcRenderer.invoke('console:persona:delete', String(id)),
  getPrompts: () => ipcRenderer.invoke('console:prompts:get'),
  savePrompts: (prompts) => ipcRenderer.invoke('console:prompts:save', prompts && typeof prompts === 'object' ? prompts : {}),
  resetPrompts: (key) => ipcRenderer.invoke('console:prompts:reset', String(key || 'all')),
  listMemories: (limit, kind) => ipcRenderer.invoke('console:memory:list', Number(limit) || 100, kind || ''),
  addMemory: (item) => ipcRenderer.invoke('console:memory:add', item),
  deleteMemory: (id) => ipcRenderer.invoke('console:memory:delete', Number(id)),
  searchMemories: (q, limit) => ipcRenderer.invoke('console:memory:search', String(q || ''), Number(limit) || 20),
  getCoreMemory: () => ipcRenderer.invoke('console:memory:core:get'),
  listStickers: () => ipcRenderer.invoke('console:stickers:list'),
  setCoreMemory: (key, content) => ipcRenderer.invoke('console:memory:core:set', String(key), String(content || '')),
  listDaily: (limit) => ipcRenderer.invoke('console:daily:list', Number(limit) || 30),
  runDaily: (date, force) => ipcRenderer.invoke('console:daily:run', String(date || ''), !!force),
  consolidateMemory: (date, force) =>
    ipcRenderer.invoke('console:memory:consolidate', String(date || ''), !!force),
  getRuns: (query) => ipcRenderer.invoke('console:runs', query || {}),
  getRunChildren: (name) => ipcRenderer.invoke('console:run:children', String(name)),
  readRun: (name) => ipcRenderer.invoke('console:run:read', String(name)),
  setScale: (v) => ipcRenderer.send('scale:set', Number(v)),
  setSkin: (id) => ipcRenderer.send('skin:set', String(id)),
  getSkinDetail: (skinId) => ipcRenderer.invoke('console:skins:detail', String(skinId || '')),
  pickSkinVideo: () => ipcRenderer.invoke('console:skins:pick-video'),
  pickSkinVideos: () => ipcRenderer.invoke('console:skins:pick-videos'),
  generateSkinActionLines: (skinId) =>
    ipcRenderer.invoke('console:skins:generate-action-lines', String(skinId || '')),
  getSkinActionLineJobs: () => ipcRenderer.invoke('console:skins:action-lines-status'),
  ackSkinActionLineJob: (skinId) =>
    ipcRenderer.invoke('console:skins:action-lines-ack', String(skinId || '')),
  manageSkin: (payload) =>
    ipcRenderer.invoke('console:skins:manage', payload && typeof payload === 'object' ? payload : {}),
  setBubbleOpacity: (v) => ipcRenderer.send('bubble:set', Number(v)),
  setBubbleOffset: (o) => ipcRenderer.send('bubble:offset', o),
  setBubbleSizeMode: (mode) => ipcRenderer.send('bubble:size-mode', String(mode || 'follow')),
  setBubbleSize: (v) => ipcRenderer.send('bubble:size', Number(v)),
  resetBubble: () => ipcRenderer.send('bubble:reset'),
  setMonologue: (v) => ipcRenderer.send('monologue:set', String(v)),
  setSchedule: (patch) => ipcRenderer.invoke('console:schedule:set', patch && typeof patch === 'object' ? patch : {}),
  setPermission: (patch) => ipcRenderer.invoke('console:permission:set', patch && typeof patch === 'object' ? patch : {}),
  setRecording: (patch) => ipcRenderer.invoke('console:recording:set', patch && typeof patch === 'object' ? patch : {}),
  setActionFrequency: (v) => ipcRenderer.send('action:frequency', Number(v)),
  testMonologue: () => ipcRenderer.invoke('monologue:test'),
  setTts: (v) => ipcRenderer.send('console:tts:set', v),
  setChatSpeakReply: (v) => ipcRenderer.send('console:chat:speak:set', !!v),
  setInteractionModel: (v) => ipcRenderer.send('console:interaction-model:set', !!v),
  setStickerModel: (v) => ipcRenderer.send('console:sticker-model:set', !!v),
  speak: (text) => ipcRenderer.send('console:speak', String(text)),
  stopSpeak: () => ipcRenderer.send('console:speak-stop'),
  exportPersonalData: (options, passphrase) =>
    ipcRenderer.invoke('console:data:export', {
      options: options && typeof options === 'object' ? options : {},
      passphrase: String(passphrase || '')
    }),
  pickPersonalDataImport: (passphrase) =>
    ipcRenderer.invoke('console:data:import:pick', { passphrase: String(passphrase || '') }),
  applyPersonalDataImport: (filePath, passphrase) =>
    ipcRenderer.invoke('console:data:import:apply', {
      filePath: String(filePath || ''),
      passphrase: String(passphrase || '')
    }),
  getDiagnostics: () => ipcRenderer.invoke('console:diagnostics:get'),
  checkModelIntegrity: () => ipcRenderer.invoke('console:diagnostics:check-models'),
  exportDiagnosticLogs: () => ipcRenderer.invoke('console:diagnostics:export-logs'),
  openDiagnosticsDocs: () => ipcRenderer.invoke('console:diagnostics:open-docs'),
  onTab: (cb) => ipcRenderer.on('console:tab', (_e, tab) => cb(String(tab))),
  onState: (cb) => ipcRenderer.on('console:update', (_e, state) => cb(state)),
  onBack: (cb) => {
    const listener = () => cb()
    ipcRenderer.on('console:back', listener)
    return () => ipcRenderer.removeListener('console:back', listener)
  },
  onTaskEvent: (cb) => ipcRenderer.on('console:task:event', (_e, event) => cb(event)),
  onChatSticker: (cb) => ipcRenderer.on('console:chat:sticker', (_e, update) => cb(update)),
  onChatMessage: (cb) => ipcRenderer.on('console:chat:message', (_e, message) => cb(message)),
  getModels: () => ipcRenderer.invoke('console:models:get'),
  testModel: (id) => ipcRenderer.invoke('console:model:test', String(id)),
  saveProvider: (form) => ipcRenderer.invoke('console:provider:save', form),
  deleteProvider: (id) => ipcRenderer.invoke('console:provider:delete', String(id)),
  listProviderModels: (form, apiKey) => ipcRenderer.invoke('console:provider:models', form, apiKey),
  listEmbeddingModels: (target) =>
    ipcRenderer.invoke('console:embedding:models', target),
  setRouting: (patch) => ipcRenderer.invoke('console:models:routing', patch || {}),
  setModelLimits: (patch) => ipcRenderer.invoke('console:models:limits', patch || {}),
  contextMenu: (action) => ipcRenderer.send('console:edit-action', String(action || '')),
  chatModel: (message, route) => ipcRenderer.invoke('console:model:chat', String(message), route),
  chatSend: (messages, route) => ipcRenderer.invoke('console:chat:send', messages, route),
  chatAnswer: (text) => ipcRenderer.invoke('console:chat:answer', String(text || '')),
  taskSend: (text) => ipcRenderer.invoke('console:task:send', String(text || '')),
  taskStop: () => ipcRenderer.invoke('console:task:stop'),
  voiceStart: (options) =>
    ipcRenderer.invoke('console:voice:start', { partial: options?.partial === true }),
  voiceChunk: (chunk) => ipcRenderer.send('console:voice:chunk', String(chunk || '')),
  voiceEnd: () => ipcRenderer.invoke('console:voice:end'),
  voiceCancel: () => ipcRenderer.invoke('console:voice:cancel'),
  saveVoiceMessage: (audio) => ipcRenderer.invoke('console:voice-message:save', String(audio || '')),
  getVoiceMessage: (id) => ipcRenderer.invoke('console:voice-message:read', String(id || '')),
  getVoiceState: () => ipcRenderer.invoke('console:voice:state'),
  onVoiceState: (cb) => {
    const listener = (_e, state) => cb(state)
    ipcRenderer.on('console:voice:state', listener)
    return () => ipcRenderer.removeListener('console:voice:state', listener)
  },
  onVoicePartial: (cb) => {
    const listener = (_e, text) => cb(String(text || ''))
    ipcRenderer.on('console:voice:partial', listener)
    return () => ipcRenderer.removeListener('console:voice:partial', listener)
  },
  getTaskQueue: () => ipcRenderer.invoke('console:task:queue'),
  cancelQueuedTask: (id) => ipcRenderer.invoke('console:task:queue:cancel', String(id || '')),
  taskConfirm: (id, decision) => ipcRenderer.invoke('console:task:confirm', String(id || ''), String(decision || '')),
  getChatHistory: (options) =>
    ipcRenderer.invoke(
      'console:chat:history',
      options && typeof options === 'object' ? options : Number(options) || 20
    ),
  kbFolders: () => ipcRenderer.invoke('console:knowledge:folders'),
  kbFolderCreate: (payload) =>
    ipcRenderer.invoke('console:knowledge:folder-create', payload && typeof payload === 'object' ? payload : {}),
  kbFolderUpdate: (id, payload) =>
    ipcRenderer.invoke('console:knowledge:folder-update', String(id || ''), payload && typeof payload === 'object' ? payload : {}),
  kbFolderDelete: (id, payload) =>
    ipcRenderer.invoke('console:knowledge:folder-delete', String(id || ''), payload && typeof payload === 'object' ? payload : {}),
  kbList: (filters) => ipcRenderer.invoke('console:knowledge:list', filters && typeof filters === 'object' ? filters : {}),
  kbGet: (id) => ipcRenderer.invoke('console:knowledge:get', String(id || '')),
  kbCreate: (payload) => ipcRenderer.invoke('console:knowledge:create', payload && typeof payload === 'object' ? payload : {}),
  kbUpdate: (id, payload) =>
    ipcRenderer.invoke('console:knowledge:update', String(id || ''), payload && typeof payload === 'object' ? payload : {}),
  kbRenameDocument: (id, title) =>
    ipcRenderer.invoke('console:knowledge:rename-document', String(id || ''), String(title || '')),
  kbMoveDocument: (id, folderId) =>
    ipcRenderer.invoke(
      'console:knowledge:move-document',
      String(id || ''),
      folderId == null ? null : String(folderId || '')
    ),
  kbDelete: (id) => ipcRenderer.invoke('console:knowledge:delete', String(id || '')),
  kbPickFiles: () => ipcRenderer.invoke('console:knowledge:pick-files'),
  kbPathsFromFiles: (files) => {
    try {
      return Array.from(files || [])
        .map((file) => {
          try {
            return webUtils.getPathForFile(file)
          } catch {
            return ''
          }
        })
        .filter(Boolean)
    } catch {
      return []
    }
  },
  kbImportConflicts: (payload) =>
    ipcRenderer.invoke('console:knowledge:import-conflicts', payload && typeof payload === 'object' ? payload : {}),
  kbImportFiles: (payload) =>
    ipcRenderer.invoke('console:knowledge:import-files', payload && typeof payload === 'object' ? payload : {}),
  kbImportFolder: (payload) =>
    ipcRenderer.invoke('console:knowledge:import-folder', payload && typeof payload === 'object' ? payload : {}),
  kbImportWeb: (payload) =>
    ipcRenderer.invoke('console:knowledge:import-web', payload && typeof payload === 'object' ? payload : {}),
  kbRetryIndex: (id, version) =>
    ipcRenderer.invoke('console:knowledge:retry-index', String(id || ''), version == null ? null : Number(version)),
  setPreferCloud: (v) => ipcRenderer.invoke('console:models:preferCloud', !!v),
  setWebSearchEnabled: (v) => ipcRenderer.invoke('console:models:web-search-enabled', !!v),
  setWebSearchProvider: (id) => ipcRenderer.invoke('console:models:web-search-provider', String(id || '')),
  setModelEnabled: (v) => ipcRenderer.invoke('console:models:enabled', !!v),
  setEmbedding: (patch) =>
    ipcRenderer.invoke('console:models:embedding', patch && typeof patch === 'object' ? patch : {}),
  minimize: () => ipcRenderer.send('console:minimize'),
  close: () => ipcRenderer.send('console:close')
})
