import React, { useEffect, useState } from 'react'
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Info,
  Loader2,
  Play,
  Sparkles,
  Star
} from 'lucide-react'
import { BGM_COLLECTION_LABELS } from '@shared/constants'
import type { ContinueWatchingItem, SeriesSummary } from '@shared/types'
import { formatEpisodeNumber, placeholderGradient } from '../utils/format'

interface HeroShowcaseProps {
  featured: SeriesSummary[]
  continueMap: Map<number, ContinueWatchingItem>
  onOpenSeries: (seriesId: number) => void
  onDirectPlay: (episodeId: number) => void
}

export const HeroShowcase: React.FC<HeroShowcaseProps> = ({
  featured,
  continueMap,
  onOpenSeries,
  onDirectPlay
}) => {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [busyMode, setBusyMode] = useState<'auto' | 'local-frame' | null>(null)

  useEffect(() => {
    if (featured.length <= 1 || paused) return
    const timer = setInterval(() => {
      setIndex((prev) => (prev + 1) % featured.length)
    }, 8000)
    return () => clearInterval(timer)
  }, [featured.length, paused])

  if (featured.length === 0) return null
  const activeIndex = index >= featured.length ? 0 : index
  const current = featured[activeIndex]
  const resumeItem = continueMap.get(current.id)
  const hasBackdrop = Boolean(current.backdropUrl)

  const handleCycleBackdrop = async (mode: 'auto' | 'local-frame'): Promise<void> => {
    if (busyMode) return
    setBusyMode(mode)
    try {
      await window.anishelf.cycleSeriesBackdrop(current.id, mode)
    } finally {
      setBusyMode(null)
    }
  }

  return (
    <section
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="group relative w-full h-[276px] md:h-[308px] rounded-2xl overflow-hidden select-none ring-1 ring-white/10"
      style={{
        boxShadow: 'var(--shadow-soft)',
        background: placeholderGradient(current.canonicalTitle)
      }}
    >
      {/* Background Image Layer */}
      {hasBackdrop ? (
        <img
          key={current.backdropUrl}
          src={current.backdropUrl!}
          alt=""
          className="absolute inset-0 w-full h-full object-cover object-center transition-transform duration-700 ease-out group-hover:scale-[1.02]"
        />
      ) : (
        current.coverUrl && (
          <>
            <img
              key={current.coverUrl}
              src={current.coverUrl}
              alt=""
              className="absolute inset-0 w-full h-full object-cover object-center scale-125 blur-3xl saturate-150 opacity-55"
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  'radial-gradient(circle at 78% 42%, rgba(255,255,255,0.14) 0%, transparent 55%)'
              }}
            />
          </>
        )
      )}

      {/* Cinema-grade Multi-layer Scrim (keeps right artwork vivid while locking bottom-left contrast) */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background: hasBackdrop
            ? 'linear-gradient(90deg, rgba(8, 10, 15, 0.86) 0%, rgba(8, 10, 15, 0.52) 42%, rgba(8, 10, 15, 0.12) 74%, rgba(8, 10, 15, 0.02) 100%)'
            : 'linear-gradient(90deg, rgba(10, 12, 18, 0.84) 0%, rgba(10, 12, 18, 0.56) 55%, rgba(10, 12, 18, 0.28) 100%)'
        }}
      />
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'linear-gradient(0deg, rgba(8, 10, 15, 0.88) 0%, rgba(8, 10, 15, 0.30) 44%, rgba(8, 10, 15, 0.04) 100%)'
        }}
      />

      {/* Subtle Top-Right Backdrop Actions (Hover / Loading) */}
      <div
        className={`absolute top-3.5 right-4 z-20 flex items-center gap-1.5 transition-opacity duration-200 ${
          busyMode ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        }`}
      >
        <button
          type="button"
          disabled={Boolean(busyMode)}
          onClick={() => void handleCycleBackdrop('auto')}
          title="从 TMDB / AniList / 本地视频自动获取横幅"
          className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-lg text-[11px] font-medium bg-black/45 backdrop-blur-md text-white/90 border border-white/15 hover:bg-black/65 transition-colors cursor-pointer disabled:opacity-60"
        >
          {busyMode === 'auto' ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <Sparkles className="w-3 h-3" />
          )}
          <span>匹配横幅</span>
        </button>
        <button
          type="button"
          disabled={Boolean(busyMode)}
          onClick={() => void handleCycleBackdrop('local-frame')}
          title="从本地视频随机截取一帧 16:9 高清剧照作为横幅"
          className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-lg text-[11px] font-medium bg-black/45 backdrop-blur-md text-white/90 border border-white/15 hover:bg-black/65 transition-colors cursor-pointer disabled:opacity-60"
        >
          {busyMode === 'local-frame' ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <Camera className="w-3 h-3" />
          )}
          <span>换一帧</span>
        </button>
      </div>

      {/* Main Content Layout */}
      <div className="relative z-10 h-full flex items-end justify-between px-7 pb-6 pt-5 gap-6">
        <div className="max-w-xl flex flex-col justify-end min-w-0">
          {/* Meta Pills */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-white/80 mb-2.5">
            {current.collectionStatus > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-white/16 backdrop-blur-md border border-white/15 text-white font-medium text-[11px]">
                {BGM_COLLECTION_LABELS[current.collectionStatus]}
              </span>
            )}
            {current.year && <span className="font-medium">{current.year}</span>}
            {current.rating > 0 && (
              <>
                <span className="opacity-50">·</span>
                <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
                  <Star className="w-3.5 h-3.5 fill-current" />
                  {current.rating.toFixed(1)}
                </span>
              </>
            )}
            {current.totalEpisodes > 0 && (
              <>
                <span className="opacity-50">·</span>
                <span>
                  已看 {current.watchedEpisodes} / {current.totalEpisodes} 话
                </span>
              </>
            )}
            {current.seasonCount > 1 && (
              <>
                <span className="opacity-50">·</span>
                <span>共 {current.seasonCount} 季</span>
              </>
            )}
          </div>

          {/* Title */}
          <h2 className="text-2xl md:text-[28px] font-bold text-white tracking-tight truncate drop-shadow-sm">
            {current.canonicalTitle}
          </h2>

          {/* Summary */}
          {current.summary ? (
            <p className="text-xs md:text-[13px] text-white/78 line-clamp-2 mt-2 leading-relaxed max-w-lg">
              {current.summary}
            </p>
          ) : (
            current.originalTitle && (
              <p className="text-xs text-white/65 truncate mt-1.5">{current.originalTitle}</p>
            )
          )}

          {/* Actions */}
          <div className="flex items-center gap-2.5 mt-4.5">
            {resumeItem ? (
              <button
                type="button"
                onClick={() => onDirectPlay(resumeItem.episodeId)}
                className="inline-flex items-center gap-1.5 px-4.5 h-9 rounded-xl text-xs font-semibold bg-white text-slate-950 hover:bg-white/92 shadow-lg transition-all cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>
                  {resumeItem.isNextUnwatched ? '播放下一集' : '继续观看'} ·{' '}
                  {formatEpisodeNumber(resumeItem.episodeNumber)}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onOpenSeries(current.id)}
                className="inline-flex items-center gap-1.5 px-4.5 h-9 rounded-xl text-xs font-semibold bg-white text-slate-950 hover:bg-white/92 shadow-lg transition-all cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>进入选集</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onOpenSeries(current.id)}
              className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-xl text-xs font-medium bg-white/15 backdrop-blur-md border border-white/15 text-white hover:bg-white/24 transition-colors cursor-pointer"
            >
              <Info className="w-3.5 h-3.5" />
              <span>作品详情</span>
            </button>
          </div>
        </div>

        {/* Crisp Floating Poster Card (only shown when falling back to cover-blur, leaving real wide backdrops unobstructed) */}
        {!hasBackdrop && current.coverUrl && (
          <div
            onClick={() => onOpenSeries(current.id)}
            className="hidden sm:block shrink-0 self-center h-[212px] aspect-[2/3] rounded-xl overflow-hidden shadow-[0_20px_50px_rgba(0,0,0,0.55)] ring-1 ring-white/20 cursor-pointer"
          >
            <img
              src={current.coverUrl}
              alt={current.canonicalTitle}
              className="w-full h-full object-cover hover:scale-105 transition-transform duration-500"
            />
          </div>
        )}
      </div>

      {/* Minimalist Switcher Controls */}
      {featured.length > 1 && (
        <div className="absolute bottom-4 right-5 z-20 flex items-center gap-2">
          <div className="flex items-center gap-1.5 mr-1">
            {featured.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setIndex(idx)}
                className={`h-1.5 rounded-full transition-all cursor-pointer ${
                  idx === activeIndex
                    ? 'w-6 bg-white shadow-sm'
                    : 'w-1.5 bg-white/35 hover:bg-white/65'
                }`}
                aria-label={`切换到 ${item.canonicalTitle}`}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={() => setIndex((activeIndex - 1 + featured.length) % featured.length)}
            className="w-7 h-7 rounded-full bg-black/40 backdrop-blur-md border border-white/10 text-white/90 hover:bg-black/65 flex items-center justify-center cursor-pointer transition-colors"
            aria-label="上一部"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setIndex((activeIndex + 1) % featured.length)}
            className="w-7 h-7 rounded-full bg-black/40 backdrop-blur-md border border-white/10 text-white/90 hover:bg-black/65 flex items-center justify-center cursor-pointer transition-colors"
            aria-label="下一部"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </section>
  )
}
