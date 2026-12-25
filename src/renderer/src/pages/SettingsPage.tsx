import React, { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  Cloud,
  Compass,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  FolderSync,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  AlertCircle
} from 'lucide-react'
import type {
  AniRssImportPreview,
  AppSettings,
  AppUpdateInfo,
  CloudSourceConfig,
  CloudSourceTestResult,
  PlayerDiagnostic,
  ScanProgressEvent
} from '@shared/types'
import { OrganizeLibraryModal } from '../components/OrganizeLibraryModal'

interface SettingsPageProps {
  settings: AppSettings
  scanStatus: ScanProgressEvent
  updateInfo: AppUpdateInfo | null
  onUpdateInfoChanged: (info: AppUpdateInfo) => void
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>
  onTriggerScan: () => void
  onOpenOnboarding: () => void
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  scanStatus,
  updateInfo,
  onUpdateInfoChanged,
  onUpdateSettings,
  onTriggerScan,
  onOpenOnboarding
}) => {
  const [playerDiag, setPlayerDiag] = useState<PlayerDiagnostic | null>(null)
  const [aniPreview, setAniPreview] = useState<AniRssImportPreview | null>(null)
  const [importingAni, setImportingAni] = useState(false)
  const [tmdbKeyInput, setTmdbKeyInput] = useState(settings.tmdbApiKey)
  const [customMpvInput, setCustomMpvInput] = useState(settings.customMpvPath)
  const [mpvExtraArgsInput, setMpvExtraArgsInput] = useState(settings.mpvExtraArgs)
  const [thresholdInput, setThresholdInput] = useState(settings.completionThreshold)
  const [anirssDirInput, setAnirssDirInput] = useState(settings.anirssDir)
  const [customProxyInput, setCustomProxyInput] = useState(settings.customProxyUrl)
  const [bgmApiBaseInput, setBgmApiBaseInput] = useState(settings.bgmApiBase)
  const [tmdbApiBaseInput, setTmdbApiBaseInput] = useState(settings.tmdbApiBase)

  const pendingPatchRef = useRef<Partial<AppSettings>>({})
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onUpdateSettingsRef = useRef(onUpdateSettings)
  onUpdateSettingsRef.current = onUpdateSettings

  const scheduleSettingsPatch = (patch: Partial<AppSettings>, delayMs = 350): void => {
    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch }
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
    debounceTimerRef.current = setTimeout(() => {
      const toFlush = pendingPatchRef.current
      pendingPatchRef.current = {}
      debounceTimerRef.current = null
      if (Object.keys(toFlush).length > 0) {
        void onUpdateSettingsRef.current(toFlush)
      }
    }, delayMs)
  }

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
        const toFlush = pendingPatchRef.current
        pendingPatchRef.current = {}
        if (Object.keys(toFlush).length > 0) {
          void onUpdateSettingsRef.current(toFlush)
        }
      }
    }
  }, [])

  useEffect(() => {
    setCustomMpvInput(settings.customMpvPath)
  }, [settings.customMpvPath])
  useEffect(() => {
    setMpvExtraArgsInput(settings.mpvExtraArgs)
  }, [settings.mpvExtraArgs])
  useEffect(() => {
    setThresholdInput(settings.completionThreshold)
  }, [settings.completionThreshold])
  useEffect(() => {
    setAnirssDirInput(settings.anirssDir)
  }, [settings.anirssDir])
  useEffect(() => {
    setCustomProxyInput(settings.customProxyUrl)
  }, [settings.customProxyUrl])
  useEffect(() => {
    setBgmApiBaseInput(settings.bgmApiBase)
  }, [settings.bgmApiBase])
  useEffect(() => {
    setTmdbApiBaseInput(settings.tmdbApiBase)
  }, [settings.tmdbApiBase])
  const [verifyingTmdb, setVerifyingTmdb] = useState(false)
  const [tmdbFeedback, setTmdbFeedback] = useState<{ ok: boolean; message: string } | null>(null)
  const [organizeOpen, setOrganizeOpen] = useState(false)
  const [checkingUpdate, setCheckingUpdate] = useState(false)

  const handleCheckUpdate = async (): Promise<void> => {
    setCheckingUpdate(true)
    try {
      const info = await window.anishelf.checkForUpdates()
      onUpdateInfoChanged(info)
    } finally {
      setCheckingUpdate(false)
    }
  }

  // Cloud source form state
  const [cloudFormOpen, setCloudFormOpen] = useState(false)
  const [editingCloudId, setEditingCloudId] = useState<string | null>(null)
  const [cloudDraft, setCloudDraft] = useState<CloudSourceConfig>({
    id: '',
    name: '',
    type: 'openlist',
    baseUrl: '',
    rootPath: '/',
    username: '',
    password: '',
    token: '',
    enabled: true
  })
  const [testingCloud, setTestingCloud] = useState(false)
  const [cloudTestResult, setCloudTestResult] = useState<CloudSourceTestResult | null>(null)

  const openNewCloudForm = (): void => {
    setEditingCloudId(null)
    setCloudDraft({
      id: `cloud_${Date.now().toString(36)}`,
      name: '',
      type: 'openlist',
      baseUrl: 'http://192.168.1.10:5244',
      rootPath: '/',
      username: '',
      password: '',
      token: '',
      enabled: true
    })
    setCloudTestResult(null)
    setCloudFormOpen(true)
  }

  const openEditCloudForm = (src: CloudSourceConfig): void => {
    setEditingCloudId(src.id)
    setCloudDraft({ ...src })
    setCloudTestResult(null)
    setCloudFormOpen(true)
  }

  const handleTestCloudDraft = async (): Promise<void> => {
    setTestingCloud(true)
    setCloudTestResult(null)
    try {
      const res = await window.anishelf.testCloudSource(cloudDraft)
      setCloudTestResult(res)
    } finally {
      setTestingCloud(false)
    }
  }

  const handleSaveCloudDraft = async (): Promise<void> => {
    if (!cloudDraft.baseUrl.trim()) return
    const cleaned: CloudSourceConfig = {
      ...cloudDraft,
      name: cloudDraft.name.trim() || `${cloudDraft.type === 'openlist' ? 'OpenList' : 'WebDAV'} (${cloudDraft.rootPath || '/'})`,
      baseUrl: cloudDraft.baseUrl.trim(),
      rootPath: cloudDraft.rootPath.trim() || '/'
    }
    const existing = settings.cloudSources || []
    const nextList = editingCloudId
      ? existing.map((s) => (s.id === editingCloudId ? cleaned : s))
      : [...existing, cleaned]
    await onUpdateSettings({ cloudSources: nextList })
    setCloudFormOpen(false)
    setEditingCloudId(null)
    setCloudTestResult(null)
  }

  const handleToggleCloudSource = async (id: string, enabled: boolean): Promise<void> => {
    const nextList = (settings.cloudSources || []).map((s) =>
      s.id === id ? { ...s, enabled } : s
    )
    await onUpdateSettings({ cloudSources: nextList })
  }

  const handleRemoveCloudSource = async (id: string): Promise<void> => {
    const nextList = (settings.cloudSources || []).filter((s) => s.id !== id)
    await onUpdateSettings({ cloudSources: nextList })
  }

  useEffect(() => {
    setTmdbKeyInput(settings.tmdbApiKey)
  }, [settings.tmdbApiKey])

  const handleVerifyTmdb = async (): Promise<void> => {
    setVerifyingTmdb(true)
    setTmdbFeedback(null)
    try {
      const res = await window.anishelf.verifyTmdbApiKey(tmdbKeyInput, settings.tmdbApiBase)
      setTmdbFeedback(res)
      if (res.ok) {
        await onUpdateSettings({ tmdbApiKey: tmdbKeyInput.trim() })
      }
    } finally {
      setVerifyingTmdb(false)
    }
  }

  useEffect(() => {
    void window.anishelf.getPlayerDiagnostic().then(setPlayerDiag)
  }, [settings.playerMode, settings.customMpvPath])

  useEffect(() => {
    if (settings.anirssEnabled || settings.anirssDir) {
      void window.anishelf.inspectAniRss(settings.anirssDir).then(setAniPreview)
    }
  }, [settings.anirssEnabled, settings.anirssDir])

  const handleAddLibraryDir = async (): Promise<void> => {
    const picked = await window.anishelf.pickDirectory('选择本地番剧目录')
    if (!picked) return
    if (!settings.libraryDirs.includes(picked)) {
      await onUpdateSettings({
        libraryDirs: [...settings.libraryDirs, picked]
      })
    }
  }

  const handleRemoveLibraryDir = async (dir: string): Promise<void> => {
    await onUpdateSettings({
      libraryDirs: settings.libraryDirs.filter((d) => d !== dir)
    })
  }

  const handlePickPlayerExe = async (): Promise<void> => {
    const picked = await window.anishelf.pickFile('选择 mpv / mpv.net 可执行文件', ['exe'])
    if (!picked) return
    await onUpdateSettings({
      playerMode: 'custom',
      customMpvPath: picked
    })
  }

  const handlePickAniRssDir = async (): Promise<void> => {
    const picked = await window.anishelf.pickDirectory('选择 ANI-RSS 数据目录（含 ani.v2.json）')
    if (!picked) return
    await onUpdateSettings({
      anirssDir: picked,
      anirssEnabled: true
    })
  }

  const handleOneClickImportAniRss = async (): Promise<void> => {
    setImportingAni(true)
    try {
      const res = await window.anishelf.importFromAniRss(settings.anirssDir || undefined)
      setAniPreview(res.preview)
      await onUpdateSettings(res.settings)
    } finally {
      setImportingAni(false)
    }
  }

  return (
    <div className="px-7 py-6 space-y-8 max-w-4xl mx-auto pb-16">
      <div
        className="pb-4 border-b flex flex-wrap items-center justify-between gap-3"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <div className="flex items-center gap-2.5">
          <h1 className="text-lg font-semibold tracking-tight">设置</h1>
          <span
            className="text-[11px] font-mono px-2 py-0.5 rounded-full"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-muted)'
            }}
          >
            v{updateInfo?.currentVersion || '1.0.1'}
          </span>
          {updateInfo?.hasUpdate && (
            <button
              type="button"
              onClick={() => void window.anishelf.openExternal(updateInfo.releaseUrl)}
              className="inline-flex items-center gap-1 px-2.5 h-6 rounded-full text-[11px] font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent)'
              }}
            >
              <span>新版本 v{updateInfo.latestVersion}</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={checkingUpdate}
            onClick={() => void handleCheckUpdate()}
            className="inline-flex items-center gap-1.5 px-3 h-8 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50"
            style={{
              borderColor: 'var(--border-strong)',
              color: 'var(--text-secondary)'
            }}
            title={
              updateInfo
                ? updateInfo.error
                  ? `上次检查失败：${updateInfo.error}`
                  : updateInfo.hasUpdate
                    ? `发现新版本 v${updateInfo.latestVersion}`
                    : `当前已是最新版本 (v${updateInfo.currentVersion})`
                : '检查 GitHub Releases 最新版本'
            }
          >
            {checkingUpdate ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>
              {updateInfo && !updateInfo.hasUpdate && !updateInfo.error ? '已是最新' : '检查更新'}
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenOnboarding}
            className="inline-flex items-center gap-1.5 px-3 h-8 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{
              borderColor: 'var(--border-strong)',
              color: 'var(--text-secondary)'
            }}
          >
            <Compass className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
            <span>新手引导</span>
          </button>
        </div>
      </div>

      {/* 1. Media Library Folders */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">媒体库目录</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOrganizeOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 h-8.5 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)'
              }}
              title="按规范预览并整理电影文件夹与剧集命名"
            >
              <FolderSync className="w-3.5 h-3.5" />
              <span>整理媒体库…</span>
            </button>
            <button
              type="button"
              onClick={() => void handleAddLibraryDir()}
              className="inline-flex items-center gap-1.5 px-3 h-8.5 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)'
              }}
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>添加目录</span>
            </button>
            <button
              type="button"
              disabled={scanStatus.running}
              onClick={onTriggerScan}
              className="inline-flex items-center gap-1.5 px-3.5 h-8.5 rounded-xl text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-fg)'
              }}
            >
              {scanStatus.running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{scanStatus.running ? '正在扫描...' : '立即扫描库'}</span>
            </button>
          </div>
        </div>

        {scanStatus.message && scanStatus.phase !== 'idle' && (
          <div
            className="px-3.5 py-2 rounded-xl text-xs flex items-center justify-between"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-secondary)'
            }}
          >
            <span>{scanStatus.message}</span>
            {scanStatus.running && scanStatus.total > 0 && (
              <span className="font-mono">
                {scanStatus.current} / {scanStatus.total}
              </span>
            )}
          </div>
        )}

        <div
          className="rounded-xl border divide-y overflow-hidden"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-hairline)'
          }}
        >
          {settings.libraryDirs.length === 0 ? (
            <div className="p-5 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              尚未添加本地目录
            </div>
          ) : (
            settings.libraryDirs.map((dir) => (
              <div
                key={dir}
                className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <span className="font-mono truncate">{dir}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void window.anishelf.showItemInFolder(dir)}
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer"
                    style={{ color: 'var(--text-muted)' }}
                    title="在资源管理器中打开"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRemoveLibraryDir(dir)}
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer"
                    style={{ color: 'var(--danger)' }}
                    title="移除该目录"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Cloud Media Sources (OpenList / AList / WebDAV) */}
        <div className="pt-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <Cloud className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              <span>网盘媒体源（OpenList / AList / WebDAV）</span>
            </div>
            <button
              type="button"
              onClick={openNewCloudForm}
              className="inline-flex items-center gap-1 px-3 h-8 rounded-xl text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)'
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>添加网盘源</span>
            </button>
          </div>

          {(settings.cloudSources || []).length > 0 && (
            <div
              className="rounded-xl border divide-y overflow-hidden"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-hairline)'
              }}
            >
              {(settings.cloudSources || []).map((src) => (
                <div
                  key={src.id}
                  className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  style={{ borderColor: 'var(--border-hairline)' }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          color: 'var(--accent)'
                        }}
                      >
                        {src.type === 'openlist' ? 'OpenList' : 'WebDAV'}
                      </span>
                      <span className="font-medium truncate">{src.name}</span>
                      {!src.enabled && (
                        <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          已停用
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {src.baseUrl} · 路径 {src.rootPath}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <input
                      type="checkbox"
                      checked={src.enabled}
                      onChange={(e) => void handleToggleCloudSource(src.id, e.target.checked)}
                      title="启用或停用该网盘源"
                      className="w-3.5 h-3.5 accent-[var(--accent)] cursor-pointer mr-1"
                    />
                    <button
                      type="button"
                      onClick={() => openEditCloudForm(src)}
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer"
                      style={{ color: 'var(--text-muted)' }}
                      title="编辑网盘源"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRemoveCloudSource(src.id)}
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer"
                      style={{ color: 'var(--danger)' }}
                      title="移除网盘源"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {cloudFormOpen && (
            <div
              className="p-4 rounded-xl border space-y-3"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--accent)'
              }}
            >
              <div className="text-xs font-semibold">
                {editingCloudId ? '编辑网盘媒体源' : '添加网盘媒体源'}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium">协议类型</label>
                  <select
                    value={cloudDraft.type}
                    onChange={(e) =>
                      setCloudDraft((d) => ({
                        ...d,
                        type: e.target.value as CloudSourceConfig['type']
                      }))
                    }
                    className="w-full h-8.5 px-2.5 rounded-lg text-xs border outline-none cursor-pointer"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-primary)'
                    }}
                  >
                    <option value="openlist">OpenList / AList（推荐夸克/115）</option>
                    <option value="webdav">标准 WebDAV</option>
                  </select>
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <label className="text-[11px] font-medium">名称（可含「电影」便于自动按电影刮削）</label>
                  <input
                    type="text"
                    value={cloudDraft.name}
                    onChange={(e) => setCloudDraft((d) => ({ ...d, name: e.target.value }))}
                    placeholder="如：飞牛 OpenList - 夸克番剧 / 115电影"
                    className="w-full h-8.5 px-3 rounded-lg text-xs border outline-none"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-primary)'
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium">服务器地址</label>
                  <input
                    type="text"
                    value={cloudDraft.baseUrl}
                    onChange={(e) => setCloudDraft((d) => ({ ...d, baseUrl: e.target.value }))}
                    placeholder="http://192.168.1.10:5244"
                    className="w-full h-8.5 px-3 rounded-lg text-xs border outline-none font-mono"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-primary)'
                    }}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium">远程目录路径</label>
                  <input
                    type="text"
                    value={cloudDraft.rootPath}
                    onChange={(e) => setCloudDraft((d) => ({ ...d, rootPath: e.target.value }))}
                    placeholder="/夸克/番剧 或 /115/电影"
                    className="w-full h-8.5 px-3 rounded-lg text-xs border outline-none font-mono"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-primary)'
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium">用户名（访客可留空）</label>
                  <input
                    type="text"
                    value={cloudDraft.username}
                    onChange={(e) => setCloudDraft((d) => ({ ...d, username: e.target.value }))}
                    placeholder="admin"
                    className="w-full h-8.5 px-3 rounded-lg text-xs border outline-none font-mono"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-primary)'
                    }}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium">密码</label>
                  <input
                    type="password"
                    value={cloudDraft.password}
                    onChange={(e) => setCloudDraft((d) => ({ ...d, password: e.target.value }))}
                    placeholder="留空则免密或使用 Token"
                    className="w-full h-8.5 px-3 rounded-lg text-xs border outline-none font-mono"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-primary)'
                    }}
                  />
                </div>

                {cloudDraft.type === 'openlist' && (
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium">静态 Token（可选，优先于账密）</label>
                    <input
                      type="password"
                      value={cloudDraft.token}
                      onChange={(e) => setCloudDraft((d) => ({ ...d, token: e.target.value }))}
                      placeholder="OpenList 后台令牌"
                      className="w-full h-8.5 px-3 rounded-lg text-xs border outline-none font-mono"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                        color: 'var(--text-primary)'
                      }}
                    />
                  </div>
                )}
              </div>

              {cloudTestResult && (
                <div
                  className="px-3 py-2 rounded-lg text-xs space-y-1"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    color: cloudTestResult.ok ? 'var(--success)' : 'var(--danger)'
                  }}
                >
                  <div className="flex items-center gap-1.5">
                    {cloudTestResult.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{cloudTestResult.message}</span>
                  </div>
                  {cloudTestResult.sampleEntries && cloudTestResult.sampleEntries.length > 0 && (
                    <div className="font-mono text-[11px] opacity-80 pl-5 truncate">
                      示例：{cloudTestResult.sampleEntries.join(' · ')}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  disabled={testingCloud || !cloudDraft.baseUrl.trim()}
                  onClick={() => void handleTestCloudDraft()}
                  className="px-3 h-8 rounded-lg text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                  style={{
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)'
                  }}
                >
                  {testingCloud && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>测试连接</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCloudFormOpen(false)
                      setCloudTestResult(null)
                    }}
                    className="px-3 h-8 rounded-lg text-xs border hover:bg-[var(--bg-hover)] cursor-pointer"
                    style={{
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-secondary)'
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={!cloudDraft.baseUrl.trim()}
                    onClick={() => void handleSaveCloudDraft()}
                    className="px-4 h-8 rounded-lg text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--accent)',
                      color: 'var(--accent-fg)'
                    }}
                  >
                    保存网盘源
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      <hr style={{ borderColor: 'var(--border-hairline)' }} />

      {/* 2. Player & Continuous Playback */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold">播放器与播放行为</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => void onUpdateSettings({ playerMode: 'bundled' })}
            className="p-3 rounded-xl border text-left transition-colors cursor-pointer"
            style={{
              backgroundColor:
                settings.playerMode === 'bundled' ? 'var(--bg-active)' : 'var(--bg-elevated)',
              borderColor:
                settings.playerMode === 'bundled' ? 'var(--accent)' : 'var(--border-hairline)'
            }}
          >
            <div className="text-xs font-semibold">内置便携版 mpv</div>
          </button>

          <button
            type="button"
            onClick={() => void onUpdateSettings({ playerMode: 'custom' })}
            className="p-3 rounded-xl border text-left transition-colors cursor-pointer"
            style={{
              backgroundColor:
                settings.playerMode === 'custom' ? 'var(--bg-active)' : 'var(--bg-elevated)',
              borderColor:
                settings.playerMode === 'custom' ? 'var(--accent)' : 'var(--border-hairline)'
            }}
          >
            <div className="text-xs font-semibold">自定义 mpv / mpv.net</div>
          </button>
        </div>

        {settings.playerMode === 'custom' && (
          <div className="flex gap-2">
            <input
              type="text"
              value={customMpvInput}
              onChange={(e) => {
                setCustomMpvInput(e.target.value)
                scheduleSettingsPatch({ customMpvPath: e.target.value })
              }}
              placeholder="选择 mpv.exe 或 mpvnet.exe 路径..."
              className="flex-1 h-9 px-3 rounded-lg text-xs border outline-none font-mono"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)'
              }}
            />
            <button
              type="button"
              onClick={() => void handlePickPlayerExe()}
              className="px-3.5 h-9 rounded-lg text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)'
              }}
            >
              浏览选择...
            </button>
          </div>
        )}

        {playerDiag && (
          <div
            className="flex items-center gap-2 text-xs px-3 py-2 rounded-lg"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: playerDiag.ok ? 'var(--success)' : 'var(--warning)'
            }}
          >
            {playerDiag.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate">{playerDiag.message}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
          <div className="space-y-1.5">
            <label className="text-xs font-medium">附加启动参数</label>
            <input
              type="text"
              value={mpvExtraArgsInput}
              onChange={(e) => {
                setMpvExtraArgsInput(e.target.value)
                scheduleSettingsPatch({ mpvExtraArgs: e.target.value })
              }}
              placeholder="--hwdec=auto"
              className="w-full h-9 px-3 rounded-lg text-xs border outline-none font-mono"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium">
              完播判定与自动打格子阈值：{thresholdInput}%
            </label>
            <input
              type="range"
              min={65}
              max={96}
              step={1}
              value={thresholdInput}
              onChange={(e) => {
                const val = Number(e.target.value)
                setThresholdInput(val)
                scheduleSettingsPatch({ completionThreshold: val }, 250)
              }}
              className="w-full accent-[var(--accent)] cursor-pointer mt-2"
            />
          </div>
        </div>

        <label className="flex items-center justify-between py-1.5 cursor-pointer">
          <span className="text-xs font-medium">同季自动连播</span>
          <input
            type="checkbox"
            checked={settings.autoPlayNext}
            onChange={(e) => void onUpdateSettings({ autoPlayNext: e.target.checked })}
            className="w-4 h-4 accent-[var(--accent)] cursor-pointer"
          />
        </label>

        <label className="flex items-center justify-between py-1 cursor-pointer">
          <span className="text-xs font-medium">Bangumi 收藏状态自动流转（在看 → 看过）</span>
          <input
            type="checkbox"
            checked={settings.bgmSmartCollection}
            onChange={(e) =>
              void onUpdateSettings({ bgmSmartCollection: e.target.checked })
            }
            className="w-4 h-4 accent-[var(--accent)] cursor-pointer"
          />
        </label>
      </section>

      <hr style={{ borderColor: 'var(--border-hairline)' }} />

      {/* 3. Optional ANI-RSS Linkage */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">ANI-RSS 联动</h2>
          <input
            type="checkbox"
            checked={settings.anirssEnabled}
            onChange={(e) => void onUpdateSettings({ anirssEnabled: e.target.checked })}
            className="w-4 h-4 accent-[var(--accent)] cursor-pointer"
          />
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            value={anirssDirInput}
            onChange={(e) => {
              setAnirssDirInput(e.target.value)
              scheduleSettingsPatch({ anirssDir: e.target.value })
            }}
            placeholder="ANI-RSS 目录路径（留空则自动探测 C:\Users\...\ani-rss）"
            className="flex-1 h-9 px-3 rounded-lg text-xs border outline-none font-mono"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)'
            }}
          />
          <button
            type="button"
            onClick={() => void handlePickAniRssDir()}
            className="px-3 h-9 rounded-lg text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)'
            }}
          >
            选择目录
          </button>
          <button
            type="button"
            disabled={importingAni}
            onClick={() => void handleOneClickImportAniRss()}
            className="px-3.5 h-9 rounded-lg text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-1.5"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--accent-fg)'
            }}
          >
            {importingAni && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>一键导入配置</span>
          </button>
        </div>

        {aniPreview && (
          <div
            className="px-3.5 py-2.5 rounded-xl text-xs space-y-1"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-secondary)'
            }}
          >
            {aniPreview.found ? (
              <>
                <p>
                  已识别 ANI-RSS 目录：<span className="font-mono">{aniPreview.dirPath}</span>
                </p>
                <p>
                  订阅番剧 {aniPreview.subscriptionCount} 部 · Bangumi Token：
                  {aniPreview.hasBgmToken ? '已检测到' : '未配置'} · 代理：
                  {aniPreview.proxyUrl || '未开启'}
                </p>
              </>
            ) : (
              <p style={{ color: 'var(--warning)' }}>
                {aniPreview.error || '未找到 ANI-RSS 配置文件'}
              </p>
            )}
          </div>
        )}
      </section>

      <hr style={{ borderColor: 'var(--border-hairline)' }} />

      {/* 4. Network Proxy & Optional TMDB */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold">网络代理与图源</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium">代理模式</label>
            <select
              value={settings.proxyMode}
              onChange={(e) =>
                void onUpdateSettings({
                  proxyMode: e.target.value as AppSettings['proxyMode']
                })
              }
              className="w-full h-9 px-3 rounded-lg text-xs border outline-none cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)'
              }}
            >
              <option value="system">跟随系统代理</option>
              <option value="custom">自定义代理</option>
              <option value="anirss">复用 ANI-RSS 代理</option>
              <option value="direct">直连</option>
            </select>
          </div>

          {settings.proxyMode === 'custom' && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium">代理地址</label>
              <input
                type="text"
                value={customProxyInput}
                onChange={(e) => {
                  setCustomProxyInput(e.target.value)
                  scheduleSettingsPatch({ customProxyUrl: e.target.value })
                }}
                placeholder="http://127.0.0.1:7897"
                className="w-full h-9 px-3 rounded-lg text-xs border outline-none font-mono"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
          )}
        </div>

        <div className="space-y-2">
          <label className="text-xs font-medium">TMDB API Key（可选）</label>
          <div className="flex gap-2">
            <input
              type="password"
              value={tmdbKeyInput}
              onChange={(e) => {
                setTmdbKeyInput(e.target.value)
                scheduleSettingsPatch({ tmdbApiKey: e.target.value })
              }}
              placeholder="v3 API Key 或 v4 Read Access Token"
              className="flex-1 h-9 px-3 rounded-lg text-xs border outline-none font-mono"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)'
              }}
            />
            <button
              type="button"
              disabled={verifyingTmdb}
              onClick={() => void handleVerifyTmdb()}
              className="px-4 h-9 rounded-lg text-xs font-medium border hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)'
              }}
            >
              {verifyingTmdb && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>验证并保存</span>
            </button>
          </div>
          {tmdbFeedback && (
            <div
              className="flex items-center gap-1.5 text-xs pt-0.5"
              style={{ color: tmdbFeedback.ok ? 'var(--success)' : 'var(--danger)' }}
            >
              {tmdbFeedback.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{tmdbFeedback.message}</span>
            </div>
          )}

          <label className="flex items-center justify-between pt-2 cursor-pointer">
            <span className="text-xs font-medium">自动从本地视频截取缩略图与横幅（默认关闭）</span>
            <input
              type="checkbox"
              checked={settings.autoCaptureLocalThumbnails}
              onChange={(e) =>
                void onUpdateSettings({ autoCaptureLocalThumbnails: e.target.checked })
              }
              className="w-4 h-4 accent-[var(--accent)] cursor-pointer shrink-0 ml-4"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Bangumi API 基址</label>
            <input
              type="text"
              value={bgmApiBaseInput}
              onChange={(e) => {
                setBgmApiBaseInput(e.target.value)
                scheduleSettingsPatch({ bgmApiBase: e.target.value })
              }}
              placeholder="https://api.bgm.tv"
              className="w-full h-9 px-3 rounded-lg text-xs border outline-none font-mono"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium">TMDB API 基址</label>
            <input
              type="text"
              value={tmdbApiBaseInput}
              onChange={(e) => {
                setTmdbApiBaseInput(e.target.value)
                scheduleSettingsPatch({ tmdbApiBase: e.target.value })
              }}
              placeholder="https://api.themoviedb.org/3"
              className="w-full h-9 px-3 rounded-lg text-xs border outline-none font-mono"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)'
              }}
            />
          </div>
        </div>
      </section>

      <OrganizeLibraryModal
        open={organizeOpen}
        initialRule={settings.organizeRule}
        onSaveRule={(nextRule) => {
          void onUpdateSettings({ organizeRule: nextRule })
        }}
        onClose={() => setOrganizeOpen(false)}
      />
    </div>
  )
}
