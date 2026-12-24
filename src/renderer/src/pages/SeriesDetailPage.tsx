import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Circle,
  ExternalLink,
  FolderOpen,
  Link2,
  Loader2,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Star
} from 'lucide-react'
import { BGM_COLLECTION_LABELS } from '@shared/constants'
import type {
  BangumiCollectionType,
  EpisodeItem,
  SeasonDetail,
  SeriesDetail
} from '@shared/types'
import { EditMetadataModal } from '../components/EditMetadataModal'
import { RebindModal } from '../components/RebindModal'
import {
  formatDuration,
  formatEpisodeNumber,
  placeholderGradient
} from '../utils/format'

interface SeriesDetailPageProps {
  seriesId: number
  refreshVersion: number
  onBack: () => void
  onPlayEpisode: (opts: { episodeId: number; fileId?: number; fromBeginning?: boolean }) => void
}

function seasonTabLabel(sn: SeasonDetail): string {
  if (sn.seasonNumber === 0 || sn.seasonType === 'sp' || sn.seasonType === 'ova') {
    return 'SP / OVA'
  }
  if (sn.seasonType === 'movie') {
    return sn.bgmSubjectId ? '剧场版' : '电影'
  }
  return `Season ${sn.seasonNumber}`
}

export const SeriesDetailPage: React.FC<SeriesDetailPageProps> = ({
  seriesId,
  refreshVersion,
  onBack,
  onPlayEpisode
}) => {
  const [detail, setDetail] = useState<SeriesDetail | null>(null)
  const [selectedSeasonId, setSelectedSeasonId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncingSeason, setSyncingSeason] = useState(false)
  const [rebindOpen, setRebindOpen] = useState(false)
  const [editMetaOpen, setEditMetaOpen] = useState(false)
  const [expandSummary, setExpandSummary] = useState(false)
  const hydratedSeriesRef = useRef<number | null>(null)

  const loadDetail = useCallback(async () => {
    const shouldHydrate = hydratedSeriesRef.current !== seriesId
    if (shouldHydrate) {
      hydratedSeriesRef.current = seriesId
    }
    const data = await window.anishelf.getSeriesDetail(seriesId, {
      hydrateThumbnails: shouldHydrate
    })
    setDetail(data)
    setLoading(false)
    if (data && data.seasons.length > 0) {
      setSelectedSeasonId((prev) =>
        prev && data.seasons.some((s) => s.id === prev) ? prev : data.seasons[0].id
      )
    }
  }, [seriesId])

  useEffect(() => {
    void loadDetail()
  }, [loadDetail, refreshVersion])

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center">
        <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--text-muted)' }} />
      </div>
    )
  }

  if (!detail || detail.seasons.length === 0) {
    return (
      <div className="p-8 space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ArrowLeft className="w-4 h-4" />
          <span>返回</span>
        </button>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          未找到该系列信息
        </p>
      </div>
    )
  }

  const activeSeason =
    detail.seasons.find((s) => s.id === selectedSeasonId) || detail.seasons[0]

  // Determine smart primary resume/play episode in active season
  const playableEpisodes = activeSeason.episodes.filter((e) => e.files.length > 0)
  const resumeTarget: EpisodeItem | undefined =
    playableEpisodes.find((e) => e.watchState === 'in_progress') ||
    playableEpisodes.find((e) => !e.isSpecial && e.watchState === 'unwatched') ||
    playableEpisodes[0]

  const handleSyncSeason = async (): Promise<void> => {
    setSyncingSeason(true)
    try {
      await window.anishelf.syncSeasonBangumi(activeSeason.id)
      await loadDetail()
    } finally {
      setSyncingSeason(false)
    }
  }

  const activeCover = activeSeason.coverUrl || detail.coverUrl
  const activeSummary = activeSeason.summary || detail.summary
  const activeRating = activeSeason.rating || detail.rating

  return (
    <div className="px-7 py-6 space-y-7 max-w-[1440px] mx-auto">
      {/* Top Back Navigation */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-xs font-medium hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ArrowLeft className="w-4 h-4" />
          <span>返回</span>
        </button>
      </div>

      {/* Hero Info Section (De-boxed Typography + Crisp Poster) */}
      <section className="flex flex-col md:flex-row gap-7 items-start">
        <div
          className="w-40 md:w-48 aspect-[2/3] rounded-2xl overflow-hidden shrink-0"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            boxShadow: 'var(--shadow-soft)'
          }}
        >
          {activeCover ? (
            <img
              src={activeCover}
              alt={detail.canonicalTitle}
              className="w-full h-full object-cover"
            />
          ) : (
            <div
              className="w-full h-full flex items-end p-4"
              style={{ background: placeholderGradient(detail.canonicalTitle) }}
            >
              <span className="text-white font-semibold text-sm">{detail.canonicalTitle}</span>
            </div>
          )}
        </div>

        <div className="flex-1 min-w-0 space-y-3.5">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight leading-snug">
              {detail.canonicalTitle}
            </h1>
            {(activeSeason.originalTitle || detail.originalTitle) && (
              <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                {activeSeason.originalTitle || detail.originalTitle}
              </p>
            )}
          </div>

          {/* Dot-separated clean metadata row */}
          <div
            className="flex flex-wrap items-center gap-2 text-xs"
            style={{ color: 'var(--text-secondary)' }}
          >
            {(activeSeason.airDate || detail.year) && (
              <span>{activeSeason.airDate || detail.year}</span>
            )}
            {activeRating > 0 && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-1 font-medium text-amber-500">
                  <Star className="w-3.5 h-3.5 fill-current" />
                  {activeRating.toFixed(1)}
                </span>
              </>
            )}
            <span>·</span>
            <span>
              本季已看 {activeSeason.watchedEpisodes} / {activeSeason.totalEpisodes} 话
            </span>
            {activeSeason.episodeOffset !== 0 && (
              <>
                <span>·</span>
                <span className="font-mono" style={{ color: 'var(--accent)' }}>
                  集号偏移 {activeSeason.episodeOffset > 0 ? `+${activeSeason.episodeOffset}` : activeSeason.episodeOffset}
                </span>
              </>
            )}
            {detail.tags.length > 0 && (
              <>
                <span>·</span>
                <span className="truncate max-w-md" style={{ color: 'var(--text-muted)' }}>
                  {detail.tags.slice(0, 5).join(' / ')}
                </span>
              </>
            )}
          </div>

          {/* Summary */}
          {activeSummary && (
            <div>
              <p
                className={`text-xs leading-relaxed max-w-3xl ${
                  expandSummary ? '' : 'line-clamp-3'
                }`}
                style={{ color: 'var(--text-secondary)' }}
              >
                {activeSummary}
              </p>
              {activeSummary.length > 150 && (
                <button
                  type="button"
                  onClick={() => setExpandSummary((v) => !v)}
                  className="text-[11px] mt-1 hover:underline cursor-pointer"
                  style={{ color: 'var(--accent)' }}
                >
                  {expandSummary ? '收起简介' : '展开全部'}
                </button>
              )}
            </div>
          )}

          {/* Primary Actions Bar */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {resumeTarget && (
              <button
                type="button"
                onClick={() => onPlayEpisode({ episodeId: resumeTarget.id })}
                className="inline-flex items-center gap-2 px-4 h-9 rounded-xl text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)'
                }}
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>
                  {resumeTarget.watchState === 'in_progress' ? '继续播放' : '开始播放'} ·{' '}
                  {formatEpisodeNumber(resumeTarget.episodeNumber, resumeTarget.isSpecial)}
                </span>
              </button>
            )}

            {/* Collection Status Selector */}
            <select
              value={activeSeason.collectionStatus}
              onChange={(e) =>
                void window.anishelf.setSeasonCollectionStatus(
                  activeSeason.id,
                  Number(e.target.value) as BangumiCollectionType
                )
              }
              className="h-9 px-3 rounded-xl text-xs font-medium border outline-none cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)'
              }}
            >
              {([0, 1, 3, 2, 4, 5] as BangumiCollectionType[]).map((st) => (
                <option key={st} value={st}>
                  状态：{BGM_COLLECTION_LABELS[st]}
                </option>
              ))}
            </select>

            {activeSeason.bgmSubjectId && (
              <>
                <button
                  type="button"
                  disabled={syncingSeason}
                  onClick={() => void handleSyncSeason()}
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] transition-colors cursor-pointer disabled:opacity-50"
                  style={{
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-secondary)'
                  }}
                  title="与 Bangumi 双向同步本季观看格子"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingSeason ? 'animate-spin' : ''}`} />
                  <span>同步本季</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    void window.anishelf.openExternal(
                      `https://bgm.tv/subject/${activeSeason.bgmSubjectId}`
                    )
                  }
                  className="inline-flex items-center gap-1 px-3 h-9 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                  style={{
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  <span>Bangumi #{activeSeason.bgmSubjectId}</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setEditMetaOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              style={{
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)'
              }}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>编辑元信息</span>
            </button>

            <button
              type="button"
              onClick={() => setRebindOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              style={{
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)'
              }}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>{activeSeason.bgmSubjectId ? '改绑条目 / 偏移' : '绑定 Bangumi 条目'}</span>
            </button>

            {activeSeason.folderPath && (
              <button
                type="button"
                onClick={() => void window.anishelf.showItemInFolder(activeSeason.folderPath)}
                className="inline-flex items-center gap-1.5 px-2.5 h-9 rounded-xl text-xs hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
                title={activeSeason.folderPath}
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>目录</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Season / SP Segmented Switcher */}
      <section className="space-y-4">
        <div
          className="flex items-center justify-between border-b pb-3"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            {detail.seasons.map((sn) => {
              const isSelected = sn.id === activeSeason.id
              return (
                <button
                  key={sn.id}
                  type="button"
                  onClick={() => setSelectedSeasonId(sn.id)}
                  className="px-3.5 h-8 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5"
                  style={{
                    backgroundColor: isSelected ? 'var(--bg-active)' : 'transparent',
                    color: isSelected ? 'var(--accent)' : 'var(--text-secondary)'
                  }}
                >
                  <span>{seasonTabLabel(sn)}</span>
                  <span
                    className="text-[11px] font-normal"
                    style={{ color: isSelected ? 'var(--accent)' : 'var(--text-muted)' }}
                  >
                    {sn.watchedEpisodes}/{sn.totalEpisodes}
                  </span>
                </button>
              )
            })}
          </div>

          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            共 {activeSeason.episodes.length} 集条目（本地就绪 {playableEpisodes.length} 集）
          </span>
        </div>

        {/* Episode Cards Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {activeSeason.episodes.map((ep) => {
            const hasFile = ep.files.length > 0
            const chosenFile =
              ep.files.find((f) => f.id === ep.preferredFileId) || ep.files[0] || null
            const previewImg = ep.thumbnailUrl || activeSeason.backdropUrl || detail.backdropUrl

            return (
              <div
                key={ep.id}
                onClick={() => {
                  if (hasFile) {
                    onPlayEpisode({ episodeId: ep.id })
                  }
                }}
                className={`group rounded-xl border overflow-hidden flex flex-col transition-colors ${
                  hasFile
                    ? 'cursor-pointer hover:border-[var(--border-strong)]'
                    : 'opacity-55'
                }`}
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-hairline)'
                }}
              >
                {/* 16:9 Thumbnail Area */}
                <div
                  className="relative aspect-video w-full overflow-hidden"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                >
                  {previewImg ? (
                    <img
                      src={previewImg}
                      alt=""
                      loading="lazy"
                      className="poster-zoom w-full h-full object-cover"
                    />
                  ) : (
                    <div
                      className="w-full h-full flex items-center justify-center text-xs font-mono"
                      style={{
                        background: placeholderGradient(`${detail.canonicalTitle}-${ep.episodeNumber}`),
                        color: 'rgba(255,255,255,0.72)'
                      }}
                    >
                      {formatEpisodeNumber(ep.episodeNumber, ep.isSpecial)}
                    </div>
                  )}

                  {/* Top status badges */}
                  <div className="absolute top-2 left-2 right-2 flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-black/65 text-white backdrop-blur-xs">
                      {formatEpisodeNumber(ep.episodeNumber, ep.isSpecial)}
                    </span>

                    <div className="flex items-center gap-1">
                      {!hasFile && (
                        <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-black/65 text-white/75">
                          未下载
                        </span>
                      )}
                      {ep.watchState === 'watched' && (
                        <span
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium text-white"
                          style={{ backgroundColor: 'var(--success)' }}
                          title={ep.bgmSynced ? '已同步至 Bangumi' : '本地已看'}
                        >
                          <Check className="w-2.5 h-2.5" />
                          <span>{ep.bgmSynced ? '已打格子' : '已看'}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Hover Play icon */}
                  {hasFile && (
                    <div className="opacity-0 group-hover:opacity-100 absolute inset-0 bg-black/25 flex items-center justify-center transition-opacity pointer-events-none">
                      <div className="w-9 h-9 rounded-full bg-white/95 text-slate-950 flex items-center justify-center shadow-md">
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </div>
                    </div>
                  )}

                  {/* Progress bar if in progress */}
                  {ep.watchState === 'in_progress' && ep.progressPercent > 0 && (
                    <div className="absolute bottom-0 inset-x-0 h-1 bg-black/45">
                      <div
                        className="h-full"
                        style={{
                          width: `${Math.min(100, Math.max(5, ep.progressPercent))}%`,
                          backgroundColor: 'var(--accent)'
                        }}
                      />
                    </div>
                  )}
                </div>

                {/* Episode Info & Quick Controls */}
                <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-medium line-clamp-1" title={ep.titleCn || ep.title}>
                      {ep.titleCn || ep.title || `第 ${ep.episodeNumber} 话`}
                    </h4>
                    <div
                      className="flex items-center gap-1.5 text-[11px] mt-0.5 truncate"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {ep.watchState === 'in_progress' && ep.lastPositionSeconds > 0 ? (
                        <span style={{ color: 'var(--accent)' }}>
                          观看至 {formatDuration(ep.lastPositionSeconds)} ({Math.round(ep.progressPercent)}%)
                        </span>
                      ) : chosenFile?.subgroup ? (
                        <span>{chosenFile.subgroup}</span>
                      ) : ep.airDate ? (
                        <span>{ep.airDate}</span>
                      ) : (
                        <span>{hasFile ? '本地已就绪' : '尚无本地文件'}</span>
                      )}
                      {chosenFile?.versionTag && (
                        <>
                          <span>·</span>
                          <span className="uppercase font-mono">{chosenFile.versionTag}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Action Footer (stops click propagation so buttons don't launch mpv unintentionally) */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center justify-between pt-1.5 border-t"
                    style={{ borderColor: 'var(--border-hairline)' }}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        void window.anishelf.setEpisodeWatched(
                          ep.id,
                          ep.watchState !== 'watched'
                        )
                      }
                      className="inline-flex items-center gap-1 text-[11px] hover:text-[var(--accent)] transition-colors cursor-pointer"
                      style={{
                        color:
                          ep.watchState === 'watched'
                            ? 'var(--success)'
                            : 'var(--text-secondary)'
                      }}
                      title="手动切换已看 / 未看（自动同步 Bangumi 格子）"
                    >
                      {ep.watchState === 'watched' ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>已看</span>
                        </>
                      ) : (
                        <>
                          <Circle className="w-3.5 h-3.5" />
                          <span>标为已看</span>
                        </>
                      )}
                    </button>

                    <div className="flex items-center gap-1.5">
                      {/* Multi-version file selector if multiple files exist for this episode */}
                      {ep.files.length > 1 && (
                        <select
                          value={chosenFile?.id ?? ''}
                          onChange={(e) =>
                            void window.anishelf.setPreferredFile(ep.id, Number(e.target.value))
                          }
                          className="h-6 max-w-[105px] px-1.5 rounded text-[10px] border outline-none cursor-pointer"
                          style={{
                            backgroundColor: 'var(--bg-subtle)',
                            borderColor: 'var(--border-hairline)',
                            color: 'var(--text-secondary)'
                          }}
                          title="切换同集不同字幕组/版本文件"
                        >
                          {ep.files.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.subgroup || '版本'} {f.versionTag || f.fileName.slice(-12)}
                            </option>
                          ))}
                        </select>
                      )}

                      {hasFile && ep.watchState === 'in_progress' && (
                        <button
                          type="button"
                          onClick={() =>
                            onPlayEpisode({ episodeId: ep.id, fromBeginning: true })
                          }
                          title="从 00:00 重新开始播放"
                          className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      )}

                      {chosenFile && (
                        <button
                          type="button"
                          onClick={() =>
                            void window.anishelf.showItemInFolder(chosenFile.filePath)
                          }
                          title={`在资源管理器中显示：${chosenFile.fileName}`}
                          className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <FolderOpen className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      <EditMetadataModal
        open={editMetaOpen}
        seriesId={detail.id}
        onClose={() => setEditMetaOpen(false)}
        onSaved={() => void loadDetail()}
      />

      {/* Manual Rebind & Episode Offset Modal */}
      <RebindModal
        open={rebindOpen}
        title={`绑定 Bangumi 条目 · ${seasonTabLabel(activeSeason)}`}
        initialKeyword={activeSeason.title || detail.canonicalTitle}
        initialBgmId={activeSeason.bgmSubjectId}
        initialOffset={activeSeason.episodeOffset}
        initialSeasonNumber={activeSeason.seasonNumber}
        onClose={() => setRebindOpen(false)}
        onConfirm={async ({ bgmSubjectId, episodeOffset }) => {
          await window.anishelf.rebindSeasonBangumi({
            seasonId: activeSeason.id,
            bgmSubjectId,
            episodeOffset,
            mergeIntoSeriesId: detail.id
          })
          await loadDetail()
        }}
      />
    </div>
  )
}
