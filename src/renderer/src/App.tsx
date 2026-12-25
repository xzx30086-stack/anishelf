import React, { useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { DEFAULT_SETTINGS } from '@shared/constants'
import type {
  AppSettings,
  AppUpdateInfo,
  DashboardPayload,
  PlaybackStatusEvent,
  ScanProgressEvent
} from '@shared/types'
import { OnboardingModal } from './components/OnboardingModal'
import { Sidebar, type NavRoute } from './components/Sidebar'
import { TitleBar } from './components/TitleBar'
import { ToastHost, type ToastItem } from './components/ToastHost'
import { HistoryPage } from './pages/HistoryPage'
import { HomePage } from './pages/HomePage'
import { LibraryPage } from './pages/LibraryPage'
import { SeriesDetailPage } from './pages/SeriesDetailPage'
import { SettingsPage } from './pages/SettingsPage'
import { SyncPage } from './pages/SyncPage'
import { UnmatchedPage } from './pages/UnmatchedPage'

const EMPTY_DASHBOARD: DashboardPayload = {
  featured: [],
  continueWatching: [],
  series: [],
  unmatchedCount: 0,
  pendingSyncCount: 0
}

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)
  const [dashboard, setDashboard] = useState<DashboardPayload>(EMPTY_DASHBOARD)
  const [route, setRoute] = useState<NavRoute>('home')
  const [activeSeriesId, setActiveSeriesId] = useState<number | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [refreshVersion, setRefreshVersion] = useState(0)

  const [scanStatus, setScanStatus] = useState<ScanProgressEvent>({
    running: false,
    phase: 'idle',
    current: 0,
    total: 0,
    message: ''
  })
  const [playbackStatus, setPlaybackStatus] = useState<PlaybackStatusEvent>({
    active: false,
    episodeId: null,
    seriesTitle: '',
    episodeLabel: '',
    message: ''
  })
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null)

  const pushToast = useCallback(
    (toast: { type: 'info' | 'success' | 'warning' | 'error'; message: string }) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      setToasts((prev) => [...prev.slice(-3), { id, ...toast }])
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id))
      }, 4200)
    },
    []
  )

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const reloadAll = useCallback(async () => {
    const [s, d, sc] = await Promise.all([
      window.anishelf.getSettings(),
      window.anishelf.getDashboard(),
      window.anishelf.getScanStatus()
    ])
    setSettings(s)
    setDashboard(d)
    setScanStatus(sc)
    setRefreshVersion((v) => v + 1)

    // Auto-trigger onboarding wizard ONLY on true first use
    if (
      !s.onboardingCompleted &&
      d.series.length === 0 &&
      s.libraryDirs.length === 0 &&
      (s.cloudSources || []).length === 0
    ) {
      setOnboardingOpen(true)
    }
  }, [])

  useEffect(() => {
    void reloadAll()

    const unsubScan = window.anishelf.onScanProgress((ev) => {
      setScanStatus(ev)
      if (ev.phase === 'done') {
        void window.anishelf.getDashboard().then((d) => {
          setDashboard(d)
          setRefreshVersion((v) => v + 1)
        })
      }
    })

    const unsubLib = window.anishelf.onLibraryUpdated(() => {
      void Promise.all([
        window.anishelf.getDashboard(),
        window.anishelf.getSettings()
      ]).then(([d, s]) => {
        setDashboard(d)
        setSettings(s)
        setRefreshVersion((v) => v + 1)
      })
    })

    const unsubSettings = window.anishelf.onSettingsUpdated((nextSettings) => {
      setSettings(nextSettings)
    })

    const unsubPlay = window.anishelf.onPlaybackStatus((ev) => {
      setPlaybackStatus(ev)
    })

    const unsubToast = window.anishelf.onToast((t) => {
      pushToast(t)
    })

    return () => {
      unsubScan()
      unsubLib()
      unsubSettings()
      unsubPlay()
      unsubToast()
    }
  }, [reloadAll, pushToast])

  // Silent background update check shortly after launch
  useEffect(() => {
    const timer = setTimeout(() => {
      void window.anishelf
        .checkForUpdates()
        .then((info) => {
          setUpdateInfo(info)
          if (info.hasUpdate) {
            pushToast({
              type: 'info',
              message: `发现新版本 v${info.latestVersion}，可在「设置」中查看下载`
            })
          }
        })
        .catch(() => {
          // Ignore silent startup update failure
        })
    }, 3500)
    return () => clearTimeout(timer)
  }, [pushToast])

  // Apply light/dark/system theme to <html data-theme="...">
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')

    const applyTheme = (): void => {
      const resolved =
        settings.theme === 'system' ? (mq.matches ? 'dark' : 'light') : settings.theme
      document.documentElement.setAttribute('data-theme', resolved)
    }

    applyTheme()
    mq.addEventListener('change', applyTheme)
    return () => mq.removeEventListener('change', applyTheme)
  }, [settings.theme])

  const handleUpdateSettings = async (patch: Partial<AppSettings>): Promise<AppSettings> => {
    const updated = await window.anishelf.updateSettings(patch)
    setSettings(updated)
    return updated
  }

  const handleCycleTheme = async (): Promise<void> => {
    const order: Array<AppSettings['theme']> = ['system', 'light', 'dark']
    const next = order[(order.indexOf(settings.theme) + 1) % order.length]
    await handleUpdateSettings({ theme: next })
  }

  const handleTriggerScan = async (): Promise<void> => {
    const res = await window.anishelf.startScan()
    if (!res.started) {
      pushToast({ type: 'info', message: res.message })
    }
  }

  const handleDirectPlay = async (episodeId: number): Promise<void> => {
    await window.anishelf.playEpisode({ episodeId })
  }

  const handleOpenSeries = (seriesId: number): void => {
    setActiveSeriesId(seriesId)
  }

  const handleNavigate = (target: NavRoute): void => {
    setActiveSeriesId(null)
    setRoute(target)
  }

  const handleQuickAddLibraryDir = async (): Promise<void> => {
    const picked = await window.anishelf.pickDirectory('选择你的本地番剧目录')
    if (!picked) return
    await handleUpdateSettings({
      libraryDirs: Array.from(new Set([...settings.libraryDirs, picked]))
    })
    await handleTriggerScan()
  }

  const handleQuickImportAniRss = async (): Promise<void> => {
    const res = await window.anishelf.importFromAniRss()
    if (!res.preview.found) {
      const picked = await window.anishelf.pickDirectory('未自动定位到 ANI-RSS，请手动选择其目录')
      if (!picked) return
      const res2 = await window.anishelf.importFromAniRss(picked)
      if (!res2.preview.found) {
        pushToast({ type: 'warning', message: res2.preview.error || '目录中未找到 ani.v2.json' })
        return
      }
      setSettings(res2.settings)
    } else {
      setSettings(res.settings)
    }
    pushToast({ type: 'success', message: '已导入 ANI-RSS 目录与订阅配置，正在启动扫描...' })
    await handleTriggerScan()
  }

  const pageKey = activeSeriesId !== null ? `series-${activeSeriesId}` : route

  return (
    <div className="h-screen w-screen flex overflow-hidden">
      <Sidebar
        activeRoute={route}
        onNavigate={handleNavigate}
        collapsed={settings.sidebarCollapsed}
        onToggleCollapse={() =>
          void handleUpdateSettings({ sidebarCollapsed: !settings.sidebarCollapsed })
        }
        themeMode={settings.theme}
        onCycleTheme={() => void handleCycleTheme()}
        seriesCount={dashboard.series.length}
        unmatchedCount={dashboard.unmatchedCount}
        pendingSyncCount={dashboard.pendingSyncCount}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full">
        <TitleBar
          searchQuery={searchQuery}
          onSearchChange={(q) => {
            setSearchQuery(q)
            if (activeSeriesId !== null && q.trim()) {
              setActiveSeriesId(null)
            }
          }}
          scanStatus={scanStatus}
          playbackStatus={playbackStatus}
          pendingSyncCount={dashboard.pendingSyncCount}
          onTriggerScan={() => void handleTriggerScan()}
          onOpenSyncPage={() => handleNavigate('sync')}
        />

        <main className="flex-1 overflow-y-auto overflow-x-hidden">
          <AnimatePresence mode="wait">
            <motion.div
              key={pageKey}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="min-h-full"
            >
              {activeSeriesId !== null ? (
                <SeriesDetailPage
                  seriesId={activeSeriesId}
                  refreshVersion={refreshVersion}
                  onBack={() => setActiveSeriesId(null)}
                  onPlayEpisode={(opts) => void window.anishelf.playEpisode(opts)}
                />
              ) : route === 'home' ? (
                <HomePage
                  dashboard={dashboard}
                  settings={settings}
                  searchQuery={searchQuery}
                  onOpenSeries={handleOpenSeries}
                  onDirectPlay={(epId) => void handleDirectPlay(epId)}
                  onQuickAddLibraryDir={handleQuickAddLibraryDir}
                  onQuickImportAniRss={handleQuickImportAniRss}
                  onOpenLibraryPage={() => handleNavigate('library')}
                />
              ) : route === 'library' ? (
                <LibraryPage
                  series={dashboard.series}
                  searchQuery={searchQuery}
                  onOpenSeries={handleOpenSeries}
                />
              ) : route === 'history' ? (
                <HistoryPage
                  refreshVersion={refreshVersion}
                  onPlayEpisode={(epId) => void handleDirectPlay(epId)}
                  onOpenSeries={handleOpenSeries}
                />
              ) : route === 'unmatched' ? (
                <UnmatchedPage
                  refreshVersion={refreshVersion}
                  onResolvedOpenSeries={handleOpenSeries}
                />
              ) : route === 'sync' ? (
                <SyncPage
                  settings={settings}
                  refreshVersion={refreshVersion}
                  onSettingsChanged={setSettings}
                />
              ) : (
                <SettingsPage
                  settings={settings}
                  scanStatus={scanStatus}
                  updateInfo={updateInfo}
                  onUpdateInfoChanged={setUpdateInfo}
                  onUpdateSettings={handleUpdateSettings}
                  onTriggerScan={() => void handleTriggerScan()}
                  onOpenOnboarding={() => setOnboardingOpen(true)}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <OnboardingModal
        open={onboardingOpen}
        onFinish={() => {
          setOnboardingOpen(false)
          if (!settings.onboardingCompleted) {
            void handleUpdateSettings({ onboardingCompleted: true })
          }
        }}
        onQuickAddLibraryDir={handleQuickAddLibraryDir}
        onQuickImportAniRss={handleQuickImportAniRss}
        onOpenSettings={() => handleNavigate('settings')}
      />

      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </div>
  )
}
