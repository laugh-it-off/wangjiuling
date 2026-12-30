import { useState } from 'react'
import { api, type SkinVideoPick } from '../api'
import { captureFirstFrameDataUrl, probeVideoSize } from '../lib/skin-video'
import { useEscapeKey } from '../hooks/useEscapeKey'
import VideoThumb from './VideoThumb'
import { TrashIcon } from './SkinIcons'

interface Props {
  notify: (message: string) => void
  onRefresh: () => void
  onClose: () => void
}

function formatSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return ''
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + 'MB'
  return Math.round(bytes / 1024) + 'KB'
}

function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds)) return ''
  return seconds.toFixed(1) + 's'
}

export default function SkinCreateDialog({ notify, onRefresh, onClose }: Props) {
  const [name, setName] = useState('')
  const [video, setVideo] = useState<SkinVideoPick | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEscapeKey(true, () => {
    if (!busy) onClose()
  })

  async function chooseVideo() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const picked = await api.pickSkinVideo()
      if (picked.canceled) return
      if (!picked.ok) throw new Error(picked.error || '无法读取视频')
      setVideo(picked)
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setError(message)
      notify(message)
    } finally {
      setBusy(false)
    }
  }

  async function submit() {
    if (busy) return
    const cleanName = name.trim()
    if (!cleanName) {
      setError('请填写形象名称')
      return
    }
    if (!video?.path) {
      setError('请先选择待机视频')
      return
    }
    setBusy(true)
    setError('')
    try {
      let width = 640
      let height = 360
      let thumbnailDataUrl = ''
      if (video.url) {
        const [size, thumbnail] = await Promise.all([
          probeVideoSize(video.url).catch(() => null),
          captureFirstFrameDataUrl(video.url)
        ])
        if (size && size.width > 0 && size.height > 0) {
          width = size.width
          height = size.height
        }
        thumbnailDataUrl = thumbnail
      }
      const result = await api.manageSkin({
        op: 'create',
        name: cleanName,
        filePath: video.path,
        width,
        height,
        ...(thumbnailDataUrl ? { thumbnailDataUrl } : {})
      })
      if (!result.ok) throw new Error(result.error || '创建形象失败')
      if (!result.id) throw new Error('创建形象后没有返回 id')
      notify('已创建视频形象')
      onRefresh()
      window.setTimeout(onRefresh, 1000)
      onClose()
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setError(message)
      notify(message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-mask" role="dialog" aria-modal="true">
      <div className="modal skin-create-modal">
        <div className="skin-edit-head">
          <div className="skin-edit-title">
            <div>
              <h2>新建视频形象</h2>
              <span className="muted">先上传待机视频；其他动作可以创建后再添加</span>
            </div>
          </div>
          <button type="button" className="btn skin-mini-btn" disabled={busy} onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="skin-modal-form">
          <label className="field-block">
            <span>形象名称</span>
            <input
              className="text"
              type="text"
              value={name}
              maxLength={40}
              placeholder="例如：我的形象"
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <div className="skin-create-upload">
            {video ? (
              <div className="skin-video-card">
                <div className="skin-video-frame">
                  <VideoThumb src={video.url || ''} />
                  <div className="skin-tile-actions">
                    <button
                      type="button"
                      className="skin-tile-icon danger"
                      aria-label="移除待机视频"
                      title="移除后重新选择"
                      disabled={busy}
                      onClick={() => setVideo(null)}
                    >
                      <TrashIcon />
                    </button>
                  </div>
                </div>
                <div className="skin-tile-caption">
                  <span className="skin-tile-name" title={video.name}>
                    {video.name}
                  </span>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="skin-video-add"
                aria-label="选择待机 WebM"
                title="选择待机 WebM"
                disabled={busy}
                onClick={chooseVideo}
              >
                <span className="skin-video-add-plus" aria-hidden="true">
                  +
                </span>
              </button>
            )}
            <div className="skin-create-upload-hint">
              {video
                ? [formatDuration(video.duration), formatSize(video.size)].filter(Boolean).join(' · ') ||
                  '待机视频已选择'
                : '必须；时长 ≤ 15 秒，大小 ≤ 50MB'}
            </div>
          </div>
          {error && <div className="error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn" disabled={busy} onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn kb-primary"
              disabled={busy || !name.trim() || !video}
              onClick={submit}
            >
              创建
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
