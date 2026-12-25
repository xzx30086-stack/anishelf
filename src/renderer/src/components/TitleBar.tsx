import React, { useEffect, useRef, useState } from 'react'
import {
  Check,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Play,
  RefreshCw,
  Search,
  X
} from 'lucide-react'
import type { PlaybackStatusEvent, ScanProgressEvent } from '@shared/types'

interface TitleBarProps {
  searchQuery: string
  onSearchChange: (q: string) => void
  scanStatus: ScanProgressEvent
  playbackStatus: PlaybackStatusEvent
  pendingSyncCount: number
  onTriggerScan: () => void
  onOpenSyncPage: () => void
}

export const TitleBar: React.FC<TitleBarProps> = ({
  searchQuery,
  onSearchChange,
  scanStatus,
  playbackStatus,
  pendingSyncCount,
  onTriggerScan,
  onOpenSyncPage
}) => {
  const [maximized, setMaximized] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void window.anishelf.windowIsMaximized().then(setMaximized)
    const unsubMax = window.anishelf.onWindowMaximizedChange(setMaximized)
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchInputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      unsubMax()
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  const handleToggleMaximize = async (): Promise<void> => {
    const next = await window.anishelf.windowToggleMaximize()
    setMaximized(next)
  }

  return (
    <header
      className="app-drag h-12 shrink-0 flex items-center justify-between px-4 border-b"
      style={{
        backgroundColor: 'var(--titlebar-glass)',
        backdropFilter: 'blur(20px)',
        borderColor: 'var(--border-hairline)'
      }}
    >
      {/* Left: Quick Search */}
      <div className="flex items-center gap-3 flex-1 max-w-md">
        <div
          className="app-no-drag relative flex items-center w-full max-w-xs rounded-lg px-2.5 h-8 transition-colors"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            border: '1px solid var(--border-hairline)'
          }}
        >
          <Search className="w-3.5 h-3.5 shrink-0 mr-2" style={{ color: 'var(--text-muted)' }} />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="搜索番剧、原名或标签... (Ctrl+K)"
            className="w-full bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
            style={{ color: 'var(--text-primary)' }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              className="p-0.5 rounded hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Center / Right status pills & scan button */}
      <div className="flex items-center gap-2">
        {playbackStatus.active && (
          <div
            className="app-no-drag flex items-center gap-1.5 px-2.5 h-7 rounded-full text-xs font-medium"
            style={{
              backgroundColor: 'var(--accent-soft)',
              color: 'var(--accent)'
            }}
          >
            <Play className="w-3 h-3 fill-current" />
            <span className="max-w-[200px] truncate">
              {playbackStatus.seriesTitle} · {playbackStatus.episodeLabel}
            </span>
          </div>
        )}

        {scanStatus.running ? (
          <div
            className="app-no-drag flex items-center gap-1.5 px-2.5 h-7 rounded-full text-xs"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-secondary)'
            }}
            title={scanStatus.message}
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--accent)' }} />
            <span className="max-w-[210px] truncate">
              {scanStatus.total > 0
                ? `扫描中 ${scanStatus.current}/${scanStatus.total}`
                : '正在扫描...'}
            </span>
          </div>
        ) : (
          <button
            type="button"
            onClick={onTriggerScan}
            className="app-no-drag flex items-center gap-1.5 px-2.5 h-7 rounded-lg text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
            title="扫描本地番剧目录"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>扫描库</span>
          </button>
        )}

        {pendingSyncCount > 0 && (
          <button
            type="button"
            onClick={onOpenSyncPage}
            className="app-no-drag flex items-center gap-1 px-2.5 h-7 rounded-full text-xs font-medium cursor-pointer transition-opacity hover:opacity-85"
            style={{
              backgroundColor: 'rgba(217, 119, 6, 0.14)',
              color: 'var(--warning)'
            }}
            title="存在离线待同步的 Bangumi 进度，点击查看"
          >
            <span>{pendingSyncCount} 项待同步</span>
          </button>
        )}

        {scanStatus.phase === 'done' && !scanStatus.running && scanStatus.matchedSeasons !== undefined && (
          <span
            className="hidden xl:inline-flex items-center gap-1 text-[11px] px-1.5"
            style={{ color: 'var(--text-muted)' }}
          >
            <Check className="w-3 h-3" style={{ color: 'var(--success)' }} />
            已就绪
          </span>
        )}

        {/* Window Controls */}
        <div className="app-no-drag flex items-center ml-2 pl-2 border-l" style={{ borderColor: 'var(--border-hairline)' }}>
          <button
            type="button"
            onClick={() => void window.anishelf.windowMinimize()}
            className="w-8 h-8 flex items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
            aria-label="最小化"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleToggleMaximize()}
            className="w-8 h-8 flex items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
            aria-label="最大化"
          >
            {maximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => void window.anishelf.windowClose()}
            className="w-8 h-8 flex items-center justify-center rounded-md transition-colors hover:bg-red-500 hover:text-white"
            style={{ color: 'var(--text-secondary)' }}
            aria-label="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  )
}
