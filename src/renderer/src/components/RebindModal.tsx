import React, { useEffect, useState } from 'react'
import { Check, ExternalLink, Loader2, Search, Star, X } from 'lucide-react'
import type { BangumiSearchCandidate } from '@shared/types'

interface RebindModalProps {
  open: boolean
  title: string
  initialKeyword: string
  initialBgmId?: number | null
  initialOffset?: number
  initialSeasonNumber?: number
  showSeasonNumberInput?: boolean
  presetCandidates?: BangumiSearchCandidate[]
  onClose: () => void
  onConfirm: (payload: {
    bgmSubjectId: number
    episodeOffset: number
    seasonNumber: number
  }) => Promise<void>
}

function normalizeKeywordOrSubjectUrl(raw: string): string {
  const m = /bgm\.tv\/subject\/(\d+)|bangumi\.tv\/subject\/(\d+)/i.exec(raw.trim())
  if (m) return m[1] || m[2]
  return raw.trim()
}

export const RebindModal: React.FC<RebindModalProps> = ({
  open,
  title,
  initialKeyword,
  initialBgmId,
  initialOffset = 0,
  initialSeasonNumber = 1,
  showSeasonNumberInput = false,
  presetCandidates = [],
  onClose,
  onConfirm
}) => {
  const [keyword, setKeyword] = useState(initialKeyword)
  const [candidates, setCandidates] = useState<BangumiSearchCandidate[]>(presetCandidates)
  const [selectedId, setSelectedId] = useState<number | null>(initialBgmId ?? null)
  const [episodeOffset, setEpisodeOffset] = useState<number>(initialOffset)
  const [seasonNumber, setSeasonNumber] = useState<number>(initialSeasonNumber)
  const [searching, setSearching] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setKeyword(initialKeyword)
    setCandidates(presetCandidates)
    setSelectedId(initialBgmId ?? presetCandidates[0]?.id ?? null)
    setEpisodeOffset(initialOffset)
    setSeasonNumber(initialSeasonNumber)
    setError('')

    if (presetCandidates.length === 0 && initialKeyword.trim()) {
      void runSearch(initialKeyword)
    }
  }, [open, initialKeyword, initialBgmId, initialOffset, initialSeasonNumber])

  const runSearch = async (rawQuery?: string): Promise<void> => {
    const q = normalizeKeywordOrSubjectUrl(rawQuery ?? keyword)
    if (!q) return
    setSearching(true)
    setError('')
    try {
      const list = await window.anishelf.searchBangumiSubjects(q)
      setCandidates(list)
      if (list.length > 0 && !selectedId) {
        setSelectedId(list[0].id)
      }
      if (list.length === 0) {
        setError('未搜索到匹配的 Bangumi 动画条目，可尝试日文原名或直接输入 Subject ID')
      }
    } catch (err) {
      setError(`检索失败：${(err as Error).message}`)
    } finally {
      setSearching(false)
    }
  }

  const handleSubmit = async (): Promise<void> => {
    if (!selectedId) {
      setError('请先选择一个 Bangumi 条目')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      await onConfirm({
        bgmSubjectId: selectedId,
        episodeOffset,
        seasonNumber
      })
      onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  if (!open) return null

  const sampleRawEp = episodeOffset < 0 ? 1 - episodeOffset : 1
  const sampleMappedEp = Math.max(1, sampleRawEp + episodeOffset)

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.55)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-2xl border flex flex-col max-h-[84vh] overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-modal)'
        }}
      >
        {/* Header */}
        <div
          className="px-5 py-4 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div>
            <h3 className="text-sm font-semibold">{title}</h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              支持搜索番剧名称、直接输入数字 Subject ID 或粘贴 bgm.tv 条目链接
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search Input */}
        <div className="px-5 pt-4 pb-3 flex gap-2">
          <div
            className="flex-1 flex items-center rounded-lg px-3 h-9 border"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-hairline)'
            }}
          >
            <Search className="w-3.5 h-3.5 mr-2 shrink-0" style={{ color: 'var(--text-muted)' }} />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void runSearch()
              }}
              placeholder="输入番剧名、日文原名或 Bangumi Subject ID..."
              className="w-full bg-transparent text-xs outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>
          <button
            type="button"
            disabled={searching}
            onClick={() => void runSearch()}
            className="px-4 h-9 rounded-lg text-xs font-medium cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50 flex items-center gap-1.5"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--accent-fg)'
            }}
          >
            {searching && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>搜索</span>
          </button>
        </div>

        {/* Candidate List */}
        <div className="px-5 py-2 overflow-y-auto flex-1 space-y-1.5 min-h-[220px]">
          {candidates.map((c) => {
            const isSelected = selectedId === c.id
            return (
              <div
                key={c.id}
                onClick={() => setSelectedId(c.id)}
                className="flex items-center gap-3 p-2.5 rounded-xl border cursor-pointer transition-colors"
                style={{
                  backgroundColor: isSelected ? 'var(--bg-active)' : 'transparent',
                  borderColor: isSelected ? 'var(--accent)' : 'var(--border-hairline)'
                }}
              >
                <div
                  className="w-11 h-15 rounded-lg overflow-hidden shrink-0"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                >
                  {c.imageUrl && (
                    <img src={c.imageUrl} alt="" className="w-full h-full object-cover" />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold truncate">
                      {c.nameCn || c.name}
                    </span>
                    <span
                      className="text-[11px] font-mono shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      #{c.id}
                    </span>
                  </div>
                  {c.name && c.nameCn && c.name !== c.nameCn && (
                    <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                      {c.name}
                    </p>
                  )}
                  <div
                    className="flex items-center gap-2 text-[11px] mt-1"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {c.date && <span>{c.date}</span>}
                    {c.totalEpisodes > 0 && <span>· {c.totalEpisodes} 话</span>}
                    {c.score > 0 && (
                      <span className="inline-flex items-center gap-0.5 text-amber-500 font-medium">
                        <Star className="w-2.5 h-2.5 fill-current" />
                        {c.score.toFixed(1)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        void window.anishelf.openExternal(`https://bgm.tv/subject/${c.id}`)
                      }}
                      className="inline-flex items-center gap-0.5 hover:underline ml-1 cursor-pointer"
                      style={{ color: 'var(--accent)' }}
                    >
                      <span>查看页面</span>
                      <ExternalLink className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>

                {isSelected && (
                  <div
                    className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    <Check className="w-3.5 h-3.5" />
                  </div>
                )}
              </div>
            )
          })}

          {!searching && candidates.length === 0 && (
            <div
              className="h-40 flex items-center justify-center text-xs"
              style={{ color: 'var(--text-muted)' }}
            >
              {error || '输入关键词搜索对应的 Bangumi 条目'}
            </div>
          )}
        </div>

        {/* Episode Offset & Season Config */}
        <div
          className="px-5 py-3.5 border-t space-y-3"
          style={{
            borderColor: 'var(--border-hairline)',
            backgroundColor: 'var(--bg-subtle)'
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            {showSeasonNumberInput && (
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium">季度归类：</label>
                <select
                  value={seasonNumber}
                  onChange={(e) => setSeasonNumber(Number(e.target.value))}
                  className="h-8 px-2.5 rounded-lg text-xs border outline-none"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)'
                  }}
                >
                  <option value={1}>Season 1</option>
                  <option value={2}>Season 2</option>
                  <option value={3}>Season 3</option>
                  <option value={4}>Season 4</option>
                  <option value={5}>Season 5</option>
                  <option value={0}>SP / OVA / 剧场版</option>
                </select>
              </div>
            )}

            <div className="flex items-center gap-2">
              <label className="text-xs font-medium">集号偏移量：</label>
              <input
                type="number"
                value={episodeOffset}
                onChange={(e) => setEpisodeOffset(Number(e.target.value) || 0)}
                className="w-20 h-8 px-2.5 rounded-lg text-xs border outline-none font-mono"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)'
                }}
              />
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                （文件第 {sampleRawEp} 集 → 映射为本季 EP {sampleMappedEp}）
              </span>
            </div>
          </div>

          {error && candidates.length > 0 && (
            <p className="text-xs" style={{ color: 'var(--danger)' }}>
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 h-8.5 rounded-lg text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              取消
            </button>
            <button
              type="button"
              disabled={!selectedId || submitting}
              onClick={() => void handleSubmit()}
              className="px-4 h-8.5 rounded-lg text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-1.5"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-fg)'
              }}
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>确认绑定</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
