import React, { useEffect, useState } from 'react'
import { FileCode2, Image as ImageIcon, Loader2, Sparkles, X } from 'lucide-react'
import type { SeriesDetail } from '@shared/types'

interface EditMetadataModalProps {
  open: boolean
  seriesId: number | null
  onClose: () => void
  onSaved?: () => void
}

export const EditMetadataModal: React.FC<EditMetadataModalProps> = ({
  open,
  seriesId,
  onClose,
  onSaved
}) => {
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [detail, setDetail] = useState<SeriesDetail | null>(null)

  const [canonicalTitle, setCanonicalTitle] = useState('')
  const [originalTitle, setOriginalTitle] = useState('')
  const [year, setYear] = useState('')
  const [rating, setRating] = useState('')
  const [tmdbId, setTmdbId] = useState('')
  const [tagsText, setTagsText] = useState('')
  const [summary, setSummary] = useState('')
  const [coverSourcePath, setCoverSourcePath] = useState<string | null>(null)
  const [backdropSourcePath, setBackdropSourcePath] = useState<string | null>(null)
  const [fetchingBackdrop, setFetchingBackdrop] = useState(false)
  const [exportNfo, setExportNfo] = useState(false)
  const [exportArtwork, setExportArtwork] = useState(true)

  useEffect(() => {
    if (!open || seriesId === null) return
    let cancelled = false
    setLoading(true)
    setCoverSourcePath(null)
    setBackdropSourcePath(null)
    setExportNfo(false)
    setExportArtwork(true)

    void window.anishelf
      .getSeriesDetail(seriesId)
      .then((res) => {
        if (cancelled || !res) return
        setDetail(res)
        setCanonicalTitle(res.canonicalTitle || '')
        setOriginalTitle(res.originalTitle || '')
        setYear(res.year || '')
        setRating(res.rating > 0 ? String(Number(res.rating.toFixed(1))) : '')
        setTmdbId(res.seasons[0]?.tmdbId ? String(res.seasons[0].tmdbId) : '')
        setTagsText((res.tags || []).join(', '))
        setSummary(res.summary || '')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [open, seriesId])

  if (!open || seriesId === null) return null

  const handlePickCover = async (): Promise<void> => {
    const picked = await window.anishelf.pickFile('选择本地封面图片', ['jpg', 'jpeg', 'png', 'webp'])
    if (picked) setCoverSourcePath(picked)
  }

  const handlePickBackdrop = async (): Promise<void> => {
    const picked = await window.anishelf.pickFile('选择本地横幅图片', ['jpg', 'jpeg', 'png', 'webp'])
    if (picked) setBackdropSourcePath(picked)
  }

  const handleFetchBackdrop = async (): Promise<void> => {
    if (fetchingBackdrop) return
    setFetchingBackdrop(true)
    try {
      const res = await window.anishelf.cycleSeriesBackdrop(seriesId, 'auto')
      if (res.ok) {
        setBackdropSourcePath(null)
        const refreshed = await window.anishelf.getSeriesDetail(seriesId)
        if (refreshed) setDetail(refreshed)
        onSaved?.()
      }
    } finally {
      setFetchingBackdrop(false)
    }
  }

  const handleSave = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!canonicalTitle.trim() || saving) return

    setSaving(true)
    try {
      const parsedRating = parseFloat(rating)
      const parsedTmdb = parseInt(tmdbId.trim(), 10)
      const tags = tagsText
        .split(/[,，/、]+/)
        .map((t) => t.trim())
        .filter(Boolean)

      await window.anishelf.updateSeriesMetadata({
        seriesId,
        canonicalTitle: canonicalTitle.trim(),
        originalTitle: originalTitle.trim(),
        summary: summary.trim(),
        year: year.trim(),
        rating: Number.isFinite(parsedRating) ? parsedRating : 0,
        tags,
        coverSourcePath,
        backdropSourcePath,
        tmdbId: Number.isFinite(parsedTmdb) && parsedTmdb > 0 ? parsedTmdb : null,
        exportNfo,
        exportArtwork: exportNfo && exportArtwork
      })
      onSaved?.()
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[88vh] rounded-2xl border flex flex-col overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-popover)'
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-5 py-3.5 border-b shrink-0"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <h3 className="text-sm font-semibold">编辑作品元信息</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        {loading ? (
          <div className="py-16 flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>加载元信息...</span>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSave(e)} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <label className="text-xs font-medium">中文主标题</label>
                <input
                  type="text"
                  required
                  value={canonicalTitle}
                  onChange={(e) => setCanonicalTitle(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg text-xs border outline-none"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium">日文 / 原标题</label>
                <input
                  type="text"
                  value={originalTitle}
                  onChange={(e) => setOriginalTitle(e.target.value)}
                  placeholder="可选"
                  className="w-full h-9 px-3 rounded-lg text-xs border outline-none"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium">年份</label>
                <input
                  type="text"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  placeholder="如 2024"
                  className="w-full h-9 px-3 rounded-lg text-xs border outline-none font-mono"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium">评分 (0-10)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="10"
                  value={rating}
                  onChange={(e) => setRating(e.target.value)}
                  placeholder="如 8.5"
                  className="w-full h-9 px-3 rounded-lg text-xs border outline-none font-mono"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium">TMDB ID</label>
                <input
                  type="text"
                  value={tmdbId}
                  onChange={(e) => setTmdbId(e.target.value)}
                  placeholder="用于精确抓取剧照"
                  className="w-full h-9 px-3 rounded-lg text-xs border outline-none font-mono"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium">标签（逗号或斜杠分隔）</label>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="奇幻, 冒险, 治愈"
                className="w-full h-9 px-3 rounded-lg text-xs border outline-none"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium">作品简介</label>
              <textarea
                rows={4}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="输入简介..."
                className="w-full px-3 py-2 rounded-lg text-xs border outline-none resize-y leading-relaxed"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>

            {/* Artwork pickers */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div
                className="p-3 rounded-xl border flex items-center justify-between gap-3"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-hairline)'
                }}
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium">竖版封面</div>
                  <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {coverSourcePath
                      ? coverSourcePath.split(/[\\/]/).pop()
                      : detail?.coverUrl
                        ? '已缓存当前封面'
                        : '暂无封面'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handlePickCover()}
                  className="px-2.5 h-8 rounded-lg text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer inline-flex items-center gap-1 shrink-0"
                  style={{
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)'
                  }}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>替换</span>
                </button>
              </div>

              <div
                className="p-3 rounded-xl border flex items-center justify-between gap-3"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-hairline)'
                }}
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium">16:9 横幅图</div>
                  <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {backdropSourcePath
                      ? backdropSourcePath.split(/[\\/]/).pop()
                      : detail?.backdropUrl
                        ? '已缓存当前横幅'
                        : '暂无横幅'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={fetchingBackdrop}
                    onClick={() => void handleFetchBackdrop()}
                    className="px-2.5 h-8 rounded-lg text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                    style={{
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)'
                    }}
                    title="在线拉取或补全该作品横幅"
                  >
                    {fetchingBackdrop ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{detail?.backdropUrl ? '重拉' : '补全'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePickBackdrop()}
                    className="px-2.5 h-8 rounded-lg text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer inline-flex items-center gap-1"
                    style={{
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)'
                    }}
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>替换</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Optional tvshow.nfo export */}
            <div
              className="p-3 rounded-xl border space-y-2.5"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                borderColor: exportNfo ? 'var(--accent)' : 'var(--border-hairline)'
              }}
            >
              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={exportNfo}
                  onChange={(e) => setExportNfo(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[var(--accent)] cursor-pointer"
                />
                <div className="flex items-center gap-1.5 text-xs font-medium">
                  <FileCode2 className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                  <span>同时导出 tvshow.nfo 到作品目录</span>
                </div>
              </label>

              {exportNfo && (
                <label
                  className="flex items-center gap-2 pl-6.5 pt-2 border-t text-xs cursor-pointer select-none"
                  style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-secondary)' }}
                >
                  <input
                    type="checkbox"
                    checked={exportArtwork}
                    onChange={(e) => setExportArtwork(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[var(--accent)] cursor-pointer"
                  />
                  <span>同步导出封面与横幅（poster.jpg / fanart.jpg）</span>
                </label>
              )}
            </div>

            {/* Footer */}
            <div
              className="flex items-center justify-end gap-2 pt-3 border-t"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              <button
                type="button"
                onClick={onClose}
                className="px-4 h-9 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-secondary)'
                }}
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving || !canonicalTitle.trim()}
                className="px-4.5 h-9 rounded-xl text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-1.5"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)'
                }}
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>保存元信息</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
