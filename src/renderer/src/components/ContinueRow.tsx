import React from 'react'
import { ArrowUpRight, Play } from 'lucide-react'
import type { ContinueWatchingItem } from '@shared/types'
import {
  formatDuration,
  formatEpisodeNumber,
  placeholderGradient
} from '../utils/format'

interface ContinueRowProps {
  items: ContinueWatchingItem[]
  onDirectPlay: (episodeId: number) => void
  onOpenSeries: (seriesId: number) => void
}

export const ContinueRow: React.FC<ContinueRowProps> = ({
  items,
  onDirectPlay,
  onOpenSeries
}) => {
  if (items.length === 0) return null

  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h2 className="text-sm font-semibold tracking-tight">继续观看</h2>
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            点击直接全屏续播
          </span>
        </div>
      </div>

      <div className="flex gap-4 overflow-x-auto pb-2">
        {items.map((item) => {
          const previewImage = item.thumbnailUrl || item.backdropUrl || item.coverUrl
          return (
            <div
              key={item.seriesId}
              onClick={() => onDirectPlay(item.episodeId)}
              className="group shrink-0 w-[264px] cursor-pointer"
            >
              {/* Strictly 16:9 video-frame card */}
              <div
                className="relative aspect-video w-full rounded-xl overflow-hidden mb-2"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  boxShadow: 'var(--shadow-soft)'
                }}
              >
                {previewImage ? (
                  <img
                    src={previewImage}
                    alt={item.seriesTitle}
                    className="poster-zoom w-full h-full object-cover"
                  />
                ) : (
                  <div
                    className="poster-zoom w-full h-full"
                    style={{ background: placeholderGradient(item.seriesTitle) }}
                  />
                )}

                {/* Subtle dark vignette */}
                <div
                  className="absolute inset-0 transition-opacity"
                  style={{
                    background:
                      'linear-gradient(180deg, rgba(0,0,0,0.18) 0%, rgba(0,0,0,0.08) 45%, rgba(0,0,0,0.72) 100%)'
                  }}
                />

                {/* Top-left episode pill */}
                <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-black/65 text-white backdrop-blur-xs">
                    {item.seasonNumber > 1 ? `S${item.seasonNumber} · ` : ''}
                    {formatEpisodeNumber(item.episodeNumber)}
                  </span>
                  {item.isNextUnwatched && (
                    <span
                      className="px-1.5 py-0.5 rounded-md text-[10px] font-medium text-white"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      下一集
                    </span>
                  )}
                </div>

                {/* Top-right detail jump button (stops direct-play propagation) */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onOpenSeries(item.seriesId)
                  }}
                  title="进入作品详情页"
                  className="opacity-0 group-hover:opacity-100 absolute top-2 right-2 w-7 h-7 rounded-lg bg-black/60 hover:bg-black/80 text-white flex items-center justify-center transition-opacity cursor-pointer"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>

                {/* Center hover play icon */}
                <div className="opacity-0 group-hover:opacity-100 absolute inset-0 flex items-center justify-center pointer-events-none transition-opacity">
                  <div className="w-10 h-10 rounded-full bg-white/92 text-slate-950 flex items-center justify-center shadow-lg">
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  </div>
                </div>

                {/* Bottom timestamp & progress bar */}
                <div className="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between text-[11px] text-white/90 font-medium">
                  <span className="truncate max-w-[175px]">{item.episodeTitle}</span>
                  {!item.isNextUnwatched && item.lastPositionSeconds > 0 && (
                    <span className="text-[10px] text-white/75 shrink-0">
                      {formatDuration(item.lastPositionSeconds)}
                    </span>
                  )}
                </div>

                {!item.isNextUnwatched && item.progressPercent > 0 && (
                  <div className="absolute bottom-0 inset-x-0 h-1 bg-white/25">
                    <div
                      className="h-full"
                      style={{
                        width: `${Math.min(100, Math.max(4, item.progressPercent))}%`,
                        backgroundColor: 'var(--accent)'
                      }}
                    />
                  </div>
                )}
              </div>

              <h3
                className="text-[13px] font-medium truncate group-hover:text-[var(--accent)] transition-colors"
                style={{ color: 'var(--text-primary)' }}
              >
                {item.seriesTitle}
              </h3>
            </div>
          )
        })}
      </div>
    </section>
  )
}
