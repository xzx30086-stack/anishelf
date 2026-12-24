import React, { useMemo, useState } from 'react'
import { FolderPlus, RefreshCw, Sparkles } from 'lucide-react'
import type {
  AppSettings,
  ContinueWatchingItem,
  DashboardPayload
} from '@shared/types'
import { ContinueRow } from '../components/ContinueRow'
import { HeroShowcase } from '../components/HeroShowcase'
import { SeriesCard } from '../components/SeriesCard'

interface HomePageProps {
  dashboard: DashboardPayload
  settings: AppSettings
  searchQuery: string
  onOpenSeries: (seriesId: number) => void
  onDirectPlay: (episodeId: number) => void
  onQuickAddLibraryDir: () => Promise<void>
  onQuickImportAniRss: () => Promise<void>
  onOpenLibraryPage: () => void
}

type HomeFilter = 'all' | 'watching' | 'unstarted' | 'completed'

export const HomePage: React.FC<HomePageProps> = ({
  dashboard,
  settings,
  searchQuery,
  onOpenSeries,
  onDirectPlay,
  onQuickAddLibraryDir,
  onQuickImportAniRss,
  onOpenLibraryPage
}) => {
  const [filter, setFilter] = useState<HomeFilter>('all')

  const continueMap = useMemo(() => {
    const map = new Map<number, ContinueWatchingItem>()
    for (const c of dashboard.continueWatching) {
      map.set(c.seriesId, c)
    }
    return map
  }, [dashboard.continueWatching])

  const filteredSeries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return dashboard.series.filter((s) => {
      if (q) {
        const hit =
          s.canonicalTitle.toLowerCase().includes(q) ||
          s.originalTitle.toLowerCase().includes(q) ||
          s.tags.some((t) => t.toLowerCase().includes(q))
        if (!hit) return false
      }
      if (filter === 'watching') {
        return (
          s.collectionStatus === 3 ||
          s.inProgressEpisodes > 0 ||
          (s.watchedEpisodes > 0 && s.watchedEpisodes < s.totalEpisodes)
        )
      }
      if (filter === 'unstarted') {
        return s.watchedEpisodes === 0 && s.inProgressEpisodes === 0
      }
      if (filter === 'completed') {
        return (
          s.collectionStatus === 2 ||
          (s.totalEpisodes > 0 && s.watchedEpisodes >= s.totalEpisodes)
        )
      }
      return true
    })
  }, [dashboard.series, searchQuery, filter])

  // First-run onboarding when library is completely empty
  if (
    dashboard.series.length === 0 &&
    settings.libraryDirs.length === 0 &&
    (settings.cloudSources || []).length === 0
  ) {
    return (
      <div className="h-full flex items-center justify-center p-8">
        <div className="max-w-md text-center space-y-5">
          <div
            className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center"
            style={{
              backgroundColor: 'var(--accent-soft)',
              color: 'var(--accent)'
            }}
          >
            <Sparkles className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold tracking-tight">欢迎使用 AniShelf</h1>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              添加你的本地番剧目录，自动从 Bangumi 获取海报与分集信息，点击即调起便携 mpv
              全屏播放并双向同步点格子进度。
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => void onQuickAddLibraryDir()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 h-9.5 rounded-xl text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-fg)'
              }}
            >
              <FolderPlus className="w-4 h-4" />
              <span>添加本地番剧目录</span>
            </button>
            <button
              type="button"
              onClick={() => void onQuickImportAniRss()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 h-9.5 rounded-xl text-xs font-medium border cursor-pointer hover:bg-[var(--bg-hover)] transition-colors"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)'
              }}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>从本机 ANI-RSS 一键导入</span>
            </button>
          </div>
        </div>
      </div>
    )
  }

  const filterTabs: Array<{ id: HomeFilter; label: string }> = [
    { id: 'all', label: '全部作品' },
    { id: 'watching', label: '正在追' },
    { id: 'unstarted', label: '未开看' },
    { id: 'completed', label: '已看完' }
  ]

  return (
    <div className="px-7 py-6 space-y-8 max-w-[1600px] mx-auto">
      {/* Tier 1: Compact Featured Visual Showcase (hidden when actively typing a search query) */}
      {!searchQuery.trim() && dashboard.featured.length > 0 && (
        <HeroShowcase
          featured={dashboard.featured}
          continueMap={continueMap}
          onOpenSeries={onOpenSeries}
          onDirectPlay={onDirectPlay}
        />
      )}

      {/* Tier 2: 16:9 Direct-Play Continue Watching Row */}
      {!searchQuery.trim() && dashboard.continueWatching.length > 0 && (
        <ContinueRow
          items={dashboard.continueWatching}
          onDirectPlay={onDirectPlay}
          onOpenSeries={onOpenSeries}
        />
      )}

      {/* Tier 3: Poster Wall */}
      <section className="space-y-4">
        <div
          className="flex flex-wrap items-center justify-between gap-3 pb-2.5 border-b"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div className="flex items-center gap-1">
            {filterTabs.map((tab) => {
              const active = filter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className="px-3 h-7.5 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--bg-active)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-secondary)'
                  }}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            onClick={onOpenLibraryPage}
            className="text-xs hover:underline cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
          >
            共 {filteredSeries.length} 部系列 →
          </button>
        </div>

        {filteredSeries.length > 0 ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(154px,1fr))] gap-x-5 gap-y-6">
            {filteredSeries.map((s) => (
              <SeriesCard key={s.id} series={s} onOpenSeries={onOpenSeries} />
            ))}
          </div>
        ) : (
          <div
            className="py-16 text-center text-xs"
            style={{ color: 'var(--text-muted)' }}
          >
            没有符合当前筛选条件的番剧
          </div>
        )}
      </section>
    </div>
  )
}
