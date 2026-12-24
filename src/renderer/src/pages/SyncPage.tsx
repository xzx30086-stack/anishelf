import React, { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  Trash2
} from 'lucide-react'
import type { AppSettings, SyncQueueRecord } from '@shared/types'
import { formatRelativeTime } from '../utils/format'

interface SyncPageProps {
  settings: AppSettings
  refreshVersion: number
  onSettingsChanged: (next: AppSettings) => void
}

export const SyncPage: React.FC<SyncPageProps> = ({
  settings,
  refreshVersion,
  onSettingsChanged
}) => {
  const [queue, setQueue] = useState<SyncQueueRecord[]>([])
  const [tokenInput, setTokenInput] = useState(settings.bgmAccessToken)
  const [verifying, setVerifying] = useState(false)
  const [syncingAll, setSyncingAll] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [feedback, setFeedback] = useState('')

  const loadQueue = useCallback(async () => {
    const list = await window.anishelf.getSyncQueue()
    setQueue(list)
  }, [])

  useEffect(() => {
    setTokenInput(settings.bgmAccessToken)
  }, [settings.bgmAccessToken])

  useEffect(() => {
    void loadQueue()
  }, [loadQueue, refreshVersion])

  const handleVerifyToken = async (): Promise<void> => {
    setVerifying(true)
    setFeedback('')
    try {
      const res = await window.anishelf.verifyBangumiToken(tokenInput)
      if (res.ok) {
        const next = await window.anishelf.getSettings()
        onSettingsChanged(next)
        setFeedback(`已连接账号：${res.nickname} (@${res.username})`)
      } else {
        setFeedback(res.error || 'Token 验证未通过')
      }
    } finally {
      setVerifying(false)
    }
  }

  const handleSyncAll = async (): Promise<void> => {
    setSyncingAll(true)
    setFeedback('')
    try {
      const res = await window.anishelf.syncAllBangumi()
      setFeedback(res.message)
      await loadQueue()
    } finally {
      setSyncingAll(false)
    }
  }

  const handleRetryQueue = async (): Promise<void> => {
    setRetrying(true)
    try {
      const res = await window.anishelf.retrySyncQueue()
      setFeedback(`队列重试完成：成功推送 ${res.pushed} 项，剩余待重试 ${res.remaining} 项`)
      await loadQueue()
    } finally {
      setRetrying(false)
    }
  }

  const pendingOrFailed = queue.filter((q) => q.status !== 'done').length

  return (
    <div className="px-7 py-6 space-y-7 max-w-5xl mx-auto">
      <div
        className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <h1 className="text-lg font-semibold tracking-tight">Bangumi 同步</h1>

        <div className="flex items-center gap-2">
          {pendingOrFailed > 0 && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void handleRetryQueue()}
              className="inline-flex items-center gap-1.5 px-3.5 h-8.5 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)'
              }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
              <span>重试待同步 ({pendingOrFailed})</span>
            </button>
          )}

          <button
            type="button"
            disabled={syncingAll}
            onClick={() => void handleSyncAll()}
            className="inline-flex items-center gap-1.5 px-4 h-8.5 rounded-xl text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--accent-fg)'
            }}
          >
            {syncingAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>全库双向同步</span>
          </button>
        </div>
      </div>

      {/* Account & Token Card */}
      <section
        className="p-5 rounded-2xl border space-y-4"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-hairline)'
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {settings.bgmAvatarUrl ? (
              <img
                src={settings.bgmAvatarUrl}
                alt=""
                className="w-10 h-10 rounded-full object-cover border"
                style={{ borderColor: 'var(--border-hairline)' }}
              />
            ) : (
              <div
                className="w-10 h-10 rounded-full flex items-center justify-center"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)'
                }}
              >
                <KeyRound className="w-4 h-4" />
              </div>
            )}

            <div>
              {settings.bgmUsername ? (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold">
                      {settings.bgmNickname || settings.bgmUsername}
                    </span>
                    <span className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>
                      @{settings.bgmUsername}
                    </span>
                    <span
                      className="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                      style={{
                        backgroundColor: 'rgba(16, 185, 129, 0.14)',
                        color: 'var(--success)'
                      }}
                    >
                      已授权
                    </span>
                  </div>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    观看进度达 {settings.completionThreshold}% 自动打格子 ·{' '}
                    {settings.bgmSmartCollection ? '已开启收藏状态智能流转' : '仅同步单集格子'}
                  </p>
                </>
              ) : (
                <h3 className="text-sm font-semibold">绑定 Bangumi 令牌</h3>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              void window.anishelf.openExternal('https://next.bgm.tv/demo/access-token')
            }
            className="inline-flex items-center gap-1 text-xs font-medium hover:underline cursor-pointer"
            style={{ color: 'var(--accent)' }}
          >
            <span>前往 Bangumi 生成 Token</span>
            <ExternalLink className="w-3 h-3" />
          </button>
        </div>

        <div className="flex gap-2">
          <input
            type="password"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="粘贴 Bangumi Personal Access Token..."
            className="flex-1 h-9 px-3 rounded-lg text-xs border outline-none font-mono"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)'
            }}
          />
          <button
            type="button"
            disabled={verifying}
            onClick={() => void handleVerifyToken()}
            className="px-4 h-9 rounded-lg text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
            style={{
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)'
            }}
          >
            {verifying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>验证并保存</span>
          </button>
        </div>

        {feedback && (
          <p className="text-xs" style={{ color: 'var(--accent)' }}>
            {feedback}
          </p>
        )}
      </section>

      {/* Sync Queue History & Pending Items */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">同步队列记录</h2>
          {queue.some((q) => q.status === 'failed') && (
            <button
              type="button"
              onClick={async () => {
                await window.anishelf.clearFailedSyncQueue()
                await loadQueue()
              }}
              className="inline-flex items-center gap-1 text-xs hover:underline cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
            >
              <Trash2 className="w-3 h-3" />
              <span>清除失败项</span>
            </button>
          )}
        </div>

        {queue.length === 0 ? (
          <div
            className="py-14 text-center text-xs rounded-xl border"
            style={{
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-muted)'
            }}
          >
            暂无同步队列记录
          </div>
        ) : (
          <div className="divide-y rounded-xl border overflow-hidden" style={{ borderColor: 'var(--border-hairline)' }}>
            {queue.map((item) => (
              <div
                key={item.id}
                className="px-4 py-3 flex items-center justify-between gap-4 text-xs"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-hairline)'
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {item.status === 'done' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--success)' }} />
                  ) : item.status === 'failed' ? (
                    <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: 'var(--warning)' }} />
                  ) : (
                    <Clock className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  )}

                  <div className="min-w-0">
                    <p className="font-medium truncate">{item.label}</p>
                    {item.lastError && item.status === 'failed' && (
                      <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--warning)' }}>
                        待重试 (已尝试 {item.retryCount} 次)：{item.lastError}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0" style={{ color: 'var(--text-muted)' }}>
                  <span className="font-mono text-[11px]">#{item.bgmSubjectId}</span>
                  <span className="text-[11px]">{formatRelativeTime(item.updatedAt)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
