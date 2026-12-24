import React from 'react'
import { Pencil, Star } from 'lucide-react'
import { BGM_COLLECTION_LABELS } from '@shared/constants'
import type { SeriesSummary } from '@shared/types'
import { placeholderGradient } from '../utils/format'

interface SeriesCardProps {
  series: SeriesSummary
  onOpenSeries: (seriesId: number) => void
  onEditMetadata?: (seriesId: number) => void
}

export const SeriesCard: React.FC<SeriesCardProps> = ({
  series,
  onOpenSeries,
  onEditMetadata
}) => {
  const pct =
    series.totalEpisodes > 0
      ? Math.min(100, Math.round((series.watchedEpisodes / series.totalEpisodes) * 100))
      : 0

  return (
    <div
      onClick={() => onOpenSeries(series.id)}
      className="group cursor-pointer flex flex-col"
    >
      {/* 2:3 Poster Frame */}
      <div
        className="relative aspect-[2/3] w-full rounded-xl overflow-hidden mb-2.5"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          boxShadow: 'var(--shadow-soft)'
        }}
      >
        {series.coverUrl ? (
          <img
            src={series.coverUrl}
            alt={series.canonicalTitle}
            loading="lazy"
            className="poster-zoom w-full h-full object-cover"
          />
        ) : (
          <div
            className="poster-zoom w-full h-full flex items-end p-3.5"
            style={{ background: placeholderGradient(series.canonicalTitle) }}
          >
            <span className="text-white/90 font-semibold text-sm line-clamp-3 leading-snug">
              {series.canonicalTitle}
            </span>
          </div>
        )}

        {/* Top subtle badges */}
        <div className="absolute top-2 left-2 right-2 flex items-center justify-between pointer-events-none">
          {series.seasonCount > 1 ? (
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-black/65 text-white/95 backdrop-blur-xs">
              {series.seasonCount} 季
            </span>
          ) : (
            <span />
          )}

          {series.rating > 0 && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-black/65 text-amber-300 backdrop-blur-xs">
              <Star className="w-2.5 h-2.5 fill-current" />
              {series.rating.toFixed(1)}
            </span>
          )}
        </div>

        {/* Hover Edit Metadata Quick Action */}
        {onEditMetadata && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onEditMetadata(series.id)
            }}
            title="编辑元信息"
            className="opacity-0 group-hover:opacity-100 absolute bottom-2 right-2 w-7 h-7 rounded-lg bg-black/65 hover:bg-black/85 text-white flex items-center justify-center backdrop-blur-xs transition-opacity cursor-pointer z-10"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Bottom Hairline Progress Bar */}
        {pct > 0 && (
          <div className="absolute bottom-0 inset-x-0 h-1 bg-black/45">
            <div
              className="h-full transition-all duration-300"
              style={{
                width: `${pct}%`,
                backgroundColor: pct >= 100 ? 'var(--success)' : 'var(--accent)'
              }}
            />
          </div>
        )}
      </div>

      {/* De-boxed Typography Below Poster */}
      <h3
        className="text-[13px] font-medium truncate leading-snug group-hover:text-[var(--accent)] transition-colors"
        style={{ color: 'var(--text-primary)' }}
        title={series.canonicalTitle}
      >
        {series.canonicalTitle}
      </h3>

      <div
        className="flex items-center gap-1.5 text-[11px] mt-0.5 truncate"
        style={{ color: 'var(--text-muted)' }}
      >
        <span>
          {series.totalEpisodes > 0
            ? `${series.watchedEpisodes} / ${series.totalEpisodes} 话`
            : `${series.watchedEpisodes} 话已看`}
        </span>
        {series.collectionStatus > 0 && (
          <>
            <span>·</span>
            <span
              style={{
                color:
                  series.collectionStatus === 3
                    ? 'var(--accent)'
                    : series.collectionStatus === 2
                      ? 'var(--success)'
                      : 'var(--text-muted)'
              }}
            >
              {BGM_COLLECTION_LABELS[series.collectionStatus]}
            </span>
          </>
        )}
        {series.year && series.collectionStatus === 0 && (
          <>
            <span>·</span>
            <span>{series.year}</span>
          </>
        )}
      </div>
    </div>
  )
}
