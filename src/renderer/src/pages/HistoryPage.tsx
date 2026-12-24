import React, { useEffect, useState } from 'react'
import { CheckCircle2, Clock, Play } from 'lucide-react'
import type { WatchHistoryRecord } from '@shared/types'
import {
  formatDuration,
  formatEpisodeNumber,
  formatRelativeTime,
  placeholderGradient
} from '../utils/format'

interface HistoryPageProps {
  refreshVersion: number
  onPlayEpisode: (episodeId: number) => void
  onOpenSeries: (seriesId: number) => void
}

export const HistoryPage: React.FC<HistoryPageProps> = ({
  refreshVersion,
  onPlayEpisode,
  onOpenSeries
}) => {
  const [records, setRecords] = useState<WatchHistoryRecord[]>([])

  useEffect(() => {
    void window.anishelf.getWatchHistory(120).then(setRecords)
  }, [refreshVersion])

  return (
    <div className="px-7 py-6 space-y-6 max-w-5xl mx-auto">
      <div
        className="pb-4 border-b"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <h1 className="text-lg font-semibold tracking-tight">观看记录</h1>
      </div>

      {records.length === 0 ? (
        <div className="py-20 text-center space-y-2">
          <Clock className="w-7 h-7 mx-auto" style={{ color: 'var(--text-muted)' }} />
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            暂无播放记录
          </p>
        </div>
      ) : (
        <div className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
          {records.map((item) => {
            const thumb = item.thumbnailUrl || item.coverUrl
            return (
              <div
                key={item.id}
                className="py-3.5 flex items-center gap-4 group"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                {/* 16:9 Thumbnail */}
                <div
                  onClick={() => onPlayEpisode(item.episodeId)}
                  className="relative w-36 aspect-video rounded-lg overflow-hidden shrink-0 cursor-pointer"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                >
                  {thumb ? (
                    <img
                      src={thumb}
                      alt=""
                      className="poster-zoom w-full h-full object-cover"
                    />
                  ) : (
                    <div
                      className="w-full h-full"
                      style={{ background: placeholderGradient(item.seriesTitle) }}
                    />
                  )}
                  <div className="opacity-0 group-hover:opacity-100 absolute inset-0 bg-black/35 flex items-center justify-center transition-opacity">
                    <Play className="w-4 h-4 text-white fill-current" />
                  </div>
                  {item.progressPercent > 0 && (
                    <div className="absolute bottom-0 inset-x-0 h-1 bg-black/45">
                      <div
                        className="h-full"
                        style={{
                          width: `${Math.min(100, item.progressPercent)}%`,
                          backgroundColor: item.completed ? 'var(--success)' : 'var(--accent)'
                        }}
                      />
                    </div>
                  )}
                </div>

                {/* Details */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenSeries(item.seriesId)}
                      className="text-sm font-medium truncate hover:text-[var(--accent)] transition-colors cursor-pointer text-left"
                    >
                      {item.seriesTitle}
                    </button>
                    {item.seasonNumber > 1 && (
                      <span
                        className="text-[11px] px-1.5 py-0.2 rounded"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          color: 'var(--text-secondary)'
                        }}
                      >
                        S{item.seasonNumber}
                      </span>
                    )}
                  </div>

                  <p className="text-xs mt-0.5 truncate" style={{ color: 'var(--text-secondary)' }}>
                    {formatEpisodeNumber(item.episodeNumber)} · {item.episodeTitle}
                  </p>

                  <div
                    className="flex items-center gap-2 text-[11px] mt-1"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {item.completed ? (
                      <span
                        className="inline-flex items-center gap-1 font-medium"
                        style={{ color: 'var(--success)' }}
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        已看完 ({Math.round(item.progressPercent)}%)
                      </span>
                    ) : (
                      <span>
                        观看至 {formatDuration(item.positionSeconds)}
                        {item.durationSeconds > 0
                          ? ` / ${formatDuration(item.durationSeconds)} (${Math.round(item.progressPercent)}%)`
                          : ''}
                      </span>
                    )}
                    <span>·</span>
                    <span>{formatRelativeTime(item.playedAt)}</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onPlayEpisode(item.episodeId)}
                  className="px-3 h-8 rounded-lg text-xs font-medium border hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
                  style={{
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  {item.completed ? '重播' : '续播'}
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
