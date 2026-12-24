import React, { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, EyeOff, FolderOpen, Link2 } from 'lucide-react'
import type { UnmatchedRecord } from '@shared/types'
import { RebindModal } from '../components/RebindModal'

interface UnmatchedPageProps {
  refreshVersion: number
  onResolvedOpenSeries: (seriesId: number) => void
}

export const UnmatchedPage: React.FC<UnmatchedPageProps> = ({
  refreshVersion,
  onResolvedOpenSeries
}) => {
  const [items, setItems] = useState<UnmatchedRecord[]>([])
  const [activeItem, setActiveItem] = useState<UnmatchedRecord | null>(null)

  const loadList = useCallback(async () => {
    const list = await window.anishelf.getUnmatched()
    setItems(list)
  }, [])

  useEffect(() => {
    void loadList()
  }, [loadList, refreshVersion])

  return (
    <div className="px-7 py-6 space-y-6 max-w-5xl mx-auto">
      <div
        className="pb-4 border-b"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <h1 className="text-lg font-semibold tracking-tight">待确认匹配</h1>
      </div>

      {items.length === 0 ? (
        <div className="py-20 text-center space-y-2">
          <CheckCircle2 className="w-7 h-7 mx-auto" style={{ color: 'var(--success)' }} />
          <p className="text-xs font-medium">所有本地番剧目录均已完成匹配</p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="p-4 rounded-xl border flex flex-col md:flex-row md:items-center justify-between gap-4"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-hairline)'
              }}
            >
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold truncate">{item.guessedTitle}</h3>
                  <span
                    className="px-2 py-0.5 rounded text-[11px] font-medium shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      color: 'var(--text-secondary)'
                    }}
                  >
                    {item.guessedSeason === 0 ? 'SP / OVA' : `Season ${item.guessedSeason}`} ·{' '}
                    {item.fileCount} 个视频
                  </span>
                </div>

                <p
                  className="text-xs font-mono truncate"
                  style={{ color: 'var(--text-muted)' }}
                  title={item.folderPath}
                >
                  {item.folderPath}
                </p>

                <p className="text-xs" style={{ color: 'var(--warning)' }}>
                  原因：{item.reason}
                </p>

                {item.sampleFiles.length > 0 && (
                  <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                    示例文件：{item.sampleFiles[0]}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void window.anishelf.showItemInFolder(item.folderPath)}
                  className="p-2 rounded-lg border hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-muted)'
                  }}
                  title="打开目录"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    await window.anishelf.ignoreUnmatchedFolder(item.id)
                    await loadList()
                  }}
                  className="inline-flex items-center gap-1 px-3 h-8.5 rounded-lg text-xs border hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>忽略</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveItem(item)}
                  className="inline-flex items-center gap-1.5 px-3.5 h-8.5 rounded-lg text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--accent-fg)'
                  }}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>检索并绑定</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {activeItem && (
        <RebindModal
          open={Boolean(activeItem)}
          title={`手动确认匹配 · ${activeItem.guessedTitle}`}
          initialKeyword={activeItem.guessedTitle}
          initialSeasonNumber={activeItem.guessedSeason}
          showSeasonNumberInput
          presetCandidates={activeItem.candidates}
          onClose={() => setActiveItem(null)}
          onConfirm={async ({ bgmSubjectId, episodeOffset, seasonNumber }) => {
            const res = await window.anishelf.resolveUnmatchedFolder({
              unmatchedId: activeItem.id,
              bgmSubjectId,
              seasonNumber,
              episodeOffset
            })
            await loadList()
            onResolvedOpenSeries(res.seriesId)
          }}
        />
      )}
    </div>
  )
}
