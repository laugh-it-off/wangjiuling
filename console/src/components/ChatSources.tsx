import type { ChatKnowledgeRef, ChatWebRef } from '../api'

interface Props {
  knowledgeRefs?: ChatKnowledgeRef[]
  webRefs?: ChatWebRef[]
}

export function chatSourceSummary(knowledgeCount: number, webCount: number): string {
  const total = knowledgeCount + webCount
  return total > 0 ? `内容来源（${total}）` : ''
}

export default function ChatSources({ knowledgeRefs = [], webRefs = [] }: Props) {
  if (!knowledgeRefs.length && !webRefs.length) return null
  return (
    <details className="chat-sources">
      <summary className="chat-sources-summary">
        {chatSourceSummary(knowledgeRefs.length, webRefs.length)}
      </summary>
      <div className="chat-sources-body">
        {!!knowledgeRefs.length && (
          <div className="chat-source-group">
            <span className="chat-source-label">知识库来源</span>
            {knowledgeRefs.map((ref) => (
              <span
                key={`${ref.docId}@${ref.version}`}
                className="chat-source-item"
                title={[ref.folderPath, `v${ref.version}`].filter(Boolean).join(' · ')}
              >
                {ref.title}
                {ref.version ? `（v${ref.version}）` : ''}
              </span>
            ))}
          </div>
        )}
        {!!webRefs.length && (
          <div className="chat-source-group">
            <span className="chat-source-label">网页来源</span>
            {webRefs.map((ref) => (
              <span key={ref.url} className="chat-source-item" title={ref.url}>
                {ref.title ? `${ref.title} · ` : ''}
                <span className="chat-source-url">{ref.url}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </details>
  )
}
