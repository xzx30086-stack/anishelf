import React, { useMemo, useState } from 'react'
import { ArrowUpDown } from 'lucide-react'
import { BGM_COLLECTION_LABELS } from '@shared/constants'
import type { SeriesSummary } from '@shared/types'
import { EditMetadataModal } from '../components/EditMetadataModal'
import { SeriesCard } from '../components/SeriesCard'

interface LibraryPageProps {
  series: SeriesSummary[]
  searchQuery: string
  onOpenSeries: (seriesId: number) => void
}

type SortKey = 'updated' | 'rating' | 'title' | 'year'

export const LibraryPage: React.FC<LibraryPageProps> = ({
  series,
  searchQuery,
  onOpenSeries
}) => {
  const [statusFilter, setStatusFilter] = useState<number | 'all'>('all')
  const [yearFilter, setYearFilter] = useState<string>('all')
  const [sortBy, setSortBy] = useState<SortKey>('updated')
  const [editingSeriesId, setEditingSeriesId] = useState<number | null>(null)

  const availableYears = useMemo(() => {
    const years = new Set<string>()
    for (const s of series) {
      if (s.year) years.add(s.year)
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a))
  }, [series])

  const displayed = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const filtered = series.filter((s) => {
      if (q) {
        const hit =
          s.canonicalTitle.toLowerCase().includes(q) ||
          s.originalTitle.toLowerCase().includes(q) ||
          s.tags.some((t) => t.toLowerCase().includes(q))
        if (!hit) return false
      }
      if (statusFilter !== 'all' && s.collectionStatus !== statusFilter) {
        return false
      }
      if (yearFilter !== 'all' && s.year !== yearFilter) {
        return false
      }
      return true
    })

    return filtered.sort((a, b) => {
      if (sortBy === 'rating') return b.rating - a.rating
      if (sortBy === 'year') return (b.year || '').localeCompare(a.year || '')
      if (sortBy === 'title') return a.canonicalTitle.localeCompare(b.canonicalTitle, 'zh-CN')
      return b.updatedAt - a.updatedAt
    })
  }, [series, searchQuery, statusFilter, yearFilter, sortBy])

  const statusOptions: Array<{ value: number | 'all'; label: string }> = [
    { value: 'all', label: '全部状态' },
    { value: 3, label: BGM_COLLECTION_LABELS[3] },
    { value: 1, label: BGM_COLLECTION_LABELS[1] },
    { value: 2, label: BGM_COLLECTION_LABELS[2] },
    { value: 4, label: BGM_COLLECTION_LABELS[4] },
    { value: 0, label: BGM_COLLECTION_LABELS[0] }
  ]

  return (
    <div className="px-7 py-6 space-y-6 max-w-[1600px] mx-auto">
      <div
        className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <div className="flex items-baseline gap-2">
          <h1 className="text-lg font-semibold tracking-tight">媒体库</h1>
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {displayed.length} 部
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Status Filter Pills */}
          <div className="flex items-center gap-1">
            {statusOptions.map((opt) => {
              const active = statusFilter === opt.value
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  onClick={() => setStatusFilter(opt.value)}
                  className="px-2.5 h-7.5 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--bg-active)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-secondary)'
                  }}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>

          {/* Year selector */}
          {availableYears.length > 0 && (
            <select
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              className="h-8 px-2.5 rounded-lg text-xs border outline-none cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)'
              }}
            >
              <option value="all">全部年份</option>
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y} 年
                </option>
              ))}
            </select>
          )}

          {/* Sort selector */}
          <div className="flex items-center gap-1">
            <ArrowUpDown className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="h-8 px-2.5 rounded-lg text-xs border outline-none cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)'
              }}
            >
              <option value="updated">最近活跃</option>
              <option value="rating">Bangumi 评分</option>
              <option value="year">放送年份</option>
              <option value="title">标题排序</option>
            </select>
          </div>
        </div>
      </div>

      {displayed.length > 0 ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(154px,1fr))] gap-x-5 gap-y-6">
          {displayed.map((s) => (
            <SeriesCard
              key={s.id}
              series={s}
              onOpenSeries={onOpenSeries}
              onEditMetadata={(id) => setEditingSeriesId(id)}
            />
          ))}
        </div>
      ) : (
        <div className="py-20 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
          当前筛选下暂无作品
        </div>
      )}

      <EditMetadataModal
        open={editingSeriesId !== null}
        seriesId={editingSeriesId}
        onClose={() => setEditingSeriesId(null)}
      />
    </div>
  )
}
