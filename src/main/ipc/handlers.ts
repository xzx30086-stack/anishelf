import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import fs from 'node:fs'
import type {
  AppSettings,
  BangumiCollectionType,
  OrganizeRuleConfig,
  PlaybackStatusEvent,
  ScanProgressEvent
} from '@shared/types'
import { getDatabase } from '../db/database'
import { inspectAniRssPreview } from '../services/anirss'
import { searchBangumiSubjects } from '../services/bangumi'
import { getCloudWebUrl, isCloudPath, testCloudSource } from '../services/cloudSource'
import { exportArtworkToSeriesDir, writeTvShowNfo } from '../services/nfo'
import {
  buildOrganizePlan,
  executeOrganizePlan,
  getLastOrganizeJournal,
  undoLastOrganize
} from '../services/organizer'
import { PlayerService, resolvePlayerExecutable } from '../services/player'
import { bindAndHydrateSeasonFromBangumi, LibraryScanner } from '../services/scanner'
import { BangumiSyncEngine, type SyncToast } from '../services/syncEngine'
import {
  hydrateSeasonEpisodeThumbnails,
  resolveSeriesBackdrop,
  verifyTmdbApiKey
} from '../services/tmdb'
import { checkGitHubAppUpdate } from '../services/updater'

function broadcast(channel: string, payload?: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, payload)
    }
  }
}

export function registerIpcHandlers(): {
  syncEngine: BangumiSyncEngine
  scanner: LibraryScanner
  player: PlayerService
} {
  const db = getDatabase()

  const emitLibraryUpdated = (): void => {
    broadcast('anishelf:library-updated')
  }
  const emitToast = (toast: SyncToast): void => {
    broadcast('anishelf:toast', toast)
  }

  const syncEngine = new BangumiSyncEngine(db, emitLibraryUpdated, emitToast)

  const hydrateSeriesThumbnailsSilent = async (seriesId: number): Promise<void> => {
    const detail = db.getSeriesDetail(seriesId)
    if (!detail) return
    const settings = db.getSettings()
    let totalUpdated = 0
    for (const sn of detail.seasons) {
      const job = db.getSeasonThumbnailJobs(sn.id)
      if (!job || job.episodes.length === 0) continue
      const count = await hydrateSeasonEpisodeThumbnails({
        seasonId: job.seasonId,
        tmdbId: job.tmdbId,
        seasonNumber: job.seasonNumber,
        titles: job.titles,
        year: job.year,
        episodes: job.episodes,
        settings,
        onEpisodeReady: (epId, thumbPath) => {
          db.setEpisodeThumbnailPath(epId, thumbPath)
        },
        onResolvedTmdbId: (tmdbId) => {
          db.db
            .prepare('UPDATE seasons SET tmdb_id = COALESCE(tmdb_id, ?) WHERE id = ?')
            .run(tmdbId, job.seasonId)
        }
      })
      totalUpdated += count
      if (count > 0) {
        emitLibraryUpdated()
      }
    }
    if (totalUpdated > 0) {
      emitLibraryUpdated()
    }
  }

  const scanner = new LibraryScanner(
    db,
    (ev: ScanProgressEvent) => {
      broadcast('anishelf:scan-progress', ev)
    },
    async () => {
      emitLibraryUpdated()
      const settings = db.getSettings()
      if (settings.bgmAccessToken.trim()) {
        await syncEngine.syncAll()
        emitLibraryUpdated()
      }
      // Silently hydrate missing episode thumbnails in background after scan
      const allSeries = db.getAllSeriesSummaries()
      void (async () => {
        for (const s of allSeries) {
          await hydrateSeriesThumbnailsSilent(s.id)
        }
      })()
    }
  )

  const player = new PlayerService(
    db,
    syncEngine,
    (ev: PlaybackStatusEvent) => {
      broadcast('anishelf:playback-status', ev)
    },
    emitLibraryUpdated
  )

  // ---- Window Controls ----
  ipcMain.handle('window:minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })

  ipcMain.handle('window:toggle-maximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return false
    if (win.isMaximized()) {
      win.unmaximize()
      return false
    }
    win.maximize()
    return true
  })

  ipcMain.handle('window:is-maximized', (event) => {
    return BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false
  })

  ipcMain.handle('window:close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })

  // ---- Settings & System Dialogs ----
  ipcMain.handle('settings:get', () => db.getSettings())

  ipcMain.handle('settings:update', (_ev, patch: Partial<AppSettings>) => {
    const updated = db.updateSettings(patch)
    broadcast('anishelf:settings-updated', updated)
    return updated
  })

  ipcMain.handle('dialog:pick-directory', async (event, title?: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const res = await dialog.showOpenDialog(win ?? undefined!, {
      title: title || '选择文件夹',
      properties: ['openDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return res.filePaths[0]
  })

  ipcMain.handle('dialog:pick-file', async (event, title?: string, extensions?: string[]) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const res = await dialog.showOpenDialog(win ?? undefined!, {
      title: title || '选择可执行文件',
      properties: ['openFile'],
      filters:
        extensions && extensions.length > 0
          ? [{ name: '可执行文件', extensions }]
          : undefined
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return res.filePaths[0]
  })

  ipcMain.handle('system:open-external', async (_ev, url: string) => {
    if (/^https?:\/\//i.test(url)) {
      await shell.openExternal(url)
    }
  })

  ipcMain.handle('system:show-in-folder', (_ev, filePath: string) => {
    if (!filePath) return
    if (isCloudPath(filePath)) {
      const webUrl = getCloudWebUrl(filePath, db.getSettings())
      if (webUrl) {
        void shell.openExternal(webUrl)
      }
      return
    }
    if (fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath)
    }
  })

  ipcMain.handle('cloud:test-source', (_ev, source) => {
    return testCloudSource(source, db.getSettings())
  })

  // ---- Diagnostics & ANI-RSS ----
  ipcMain.handle('player:diagnose', () => {
    return resolvePlayerExecutable(db.getSettings())
  })

  ipcMain.handle('anirss:inspect', (_ev, dirPath?: string) => {
    return inspectAniRssPreview(dirPath ?? db.getSettings().anirssDir)
  })

  ipcMain.handle('anirss:import', async (_ev, dirPath?: string) => {
    const current = db.getSettings()
    const preview = inspectAniRssPreview(dirPath ?? current.anirssDir)
    if (!preview.found) {
      return { settings: current, preview }
    }

    const mergedDirs = Array.from(new Set([...current.libraryDirs, ...preview.libraryRoots]))
    const patch: Partial<AppSettings> = {
      anirssEnabled: true,
      anirssDir: preview.dirPath,
      libraryDirs: mergedDirs
    }
    if (!current.bgmAccessToken && preview.bgmToken) {
      patch.bgmAccessToken = preview.bgmToken
    }
    if (preview.proxyUrl && current.proxyMode === 'system') {
      patch.proxyMode = 'anirss'
    }

    const updated = db.updateSettings(patch)
    if (patch.bgmAccessToken) {
      await syncEngine.verifyToken(patch.bgmAccessToken)
    }
    emitLibraryUpdated()
    return { settings: db.getSettings(), preview }
  })

  // ---- Library & Dashboard ----
  ipcMain.handle('library:dashboard', () => db.getDashboard())
  ipcMain.handle(
    'library:series-detail',
    (_ev, seriesId: number, options?: { hydrateThumbnails?: boolean }) => {
      const detail = db.getSeriesDetail(seriesId)
      if (detail && options?.hydrateThumbnails) {
        // Non-blocking background pass to fill any missing episode thumbnails silently
        void hydrateSeriesThumbnailsSilent(seriesId)
      }
      return detail
    }
  )
  ipcMain.handle('library:history', (_ev, limit?: number) => db.getWatchHistory(limit ?? 100))
  ipcMain.handle('library:unmatched', () => db.getUnmatchedList())
  ipcMain.handle('library:sync-queue', () => db.getSyncQueueList(120))

  // ---- Scanning ----
  ipcMain.handle('scan:start', () => {
    if (scanner.getStatus().running) {
      return { started: false, message: '媒体库扫描正在进行中' }
    }
    void scanner.runScan()
    return { started: true, message: '已启动后台扫描' }
  })

  ipcMain.handle('scan:status', () => scanner.getStatus())

  // ---- Playback & Watch States ----
  ipcMain.handle(
    'player:play-episode',
    async (_ev, opts: { episodeId: number; fileId?: number; fromBeginning?: boolean }) => {
      const res = await player.playEpisode(opts)
      if (!res.ok) {
        emitToast({ type: 'error', message: res.message })
      }
      return res
    }
  )

  ipcMain.handle('episode:set-watched', (_ev, episodeId: number, watched: boolean) => {
    const outcome = db.setEpisodeWatchedManual(episodeId, watched)
    syncEngine.handleProgressOutcome(outcome, watched)
    emitLibraryUpdated()
  })

  ipcMain.handle('episode:set-preferred-file', (_ev, episodeId: number, fileId: number) => {
    db.db
      .prepare('UPDATE episodes SET preferred_file_id = ?, updated_at = ? WHERE id = ?')
      .run(fileId, Date.now(), episodeId)
    emitLibraryUpdated()
  })

  ipcMain.handle(
    'season:set-collection-status',
    async (_ev, seasonId: number, status: BangumiCollectionType) => {
      await syncEngine.setSeasonCollectionManual(seasonId, status)
    }
  )

  // ---- Manual Bangumi Search, Rebind, Offset, Unmatched ----
  ipcMain.handle('bangumi:search', async (_ev, keyword: string) => {
    return searchBangumiSubjects(keyword, db.getSettings(), 12)
  })

  ipcMain.handle(
    'season:rebind-bangumi',
    async (
      _ev,
      opts: {
        seasonId: number
        bgmSubjectId: number
        episodeOffset: number
        mergeIntoSeriesId?: number | null
      }
    ) => {
      const sn = db.db
        .prepare('SELECT * FROM seasons WHERE id = ?')
        .get(opts.seasonId) as Record<string, unknown> | undefined
      if (!sn) throw new Error('未找到对应的季度记录')

      const settings = db.getSettings()
      const hydrated = await bindAndHydrateSeasonFromBangumi({
        db,
        settings,
        bgmSubjectId: opts.bgmSubjectId,
        folderPath: sn.folder_path as string,
        seasonNumber: Number(sn.season_number),
        seasonType: (sn.season_type as 'tv' | 'sp' | 'ova' | 'movie') || 'tv',
        episodeOffset: opts.episodeOffset,
        matchSource: 'manual',
        existingSeasonId: opts.seasonId,
        forceSeriesId: opts.mergeIntoSeriesId ?? (sn.series_id as number)
      })

      db.applySeasonOffset(hydrated.seasonId, opts.episodeOffset)
      db.cleanupOrphanSeries()

      if (settings.bgmAccessToken.trim()) {
        await syncEngine.pullSeasonFromBangumi(hydrated.seasonId)
      }
      emitLibraryUpdated()
      emitToast({ type: 'success', message: '已成功绑定 Bangumi 条目并更新分集映射' })
      return { seriesId: hydrated.seriesId }
    }
  )

  ipcMain.handle('season:update-offset', (_ev, seasonId: number, episodeOffset: number) => {
    db.applySeasonOffset(seasonId, episodeOffset)
    emitLibraryUpdated()
    emitToast({
      type: 'success',
      message: `集号偏移已更新为 ${episodeOffset >= 0 ? `+${episodeOffset}` : episodeOffset}`
    })
  })

  ipcMain.handle(
    'unmatched:resolve',
    async (
      _ev,
      opts: {
        unmatchedId: number
        bgmSubjectId: number
        seasonNumber: number
        episodeOffset: number
      }
    ) => {
      const record = db.getUnmatchedById(opts.unmatchedId)
      if (!record) throw new Error('待确认记录不存在')

      // Prefer matching by media_files.file_path first (handles loose movie files whose unmatched key is the file path),
      // then fall back to matching by season folder_path.
      const existingByFile = db.db
        .prepare(
          `SELECT sn.id, sn.folder_path, sn.season_type
           FROM seasons sn
           JOIN media_files mf ON mf.season_id = sn.id
           WHERE mf.file_path = ?
           LIMIT 1`
        )
        .get(record.folderPath) as
        | { id: number; folder_path: string; season_type: 'tv' | 'sp' | 'ova' | 'movie' }
        | undefined

      const existingByFolder = existingByFile
        ? undefined
        : (db.db
            .prepare('SELECT id, folder_path, season_type FROM seasons WHERE folder_path = ? LIMIT 1')
            .get(record.folderPath) as
            | { id: number; folder_path: string; season_type: 'tv' | 'sp' | 'ova' | 'movie' }
            | undefined)

      const existingSeason = existingByFile ?? existingByFolder
      const effectiveFolderPath = existingSeason?.folder_path || record.folderPath
      const effectiveSeasonType =
        existingSeason?.season_type === 'movie'
          ? 'movie'
          : opts.seasonNumber === 0
            ? 'sp'
            : 'tv'

      const settings = db.getSettings()
      const hydrated = await bindAndHydrateSeasonFromBangumi({
        db,
        settings,
        bgmSubjectId: opts.bgmSubjectId,
        folderPath: effectiveFolderPath,
        seasonNumber: opts.seasonNumber,
        seasonType: effectiveSeasonType,
        episodeOffset: opts.episodeOffset,
        matchSource: 'manual',
        existingSeasonId: existingSeason?.id,
        fallbackSeriesTitle: record.guessedTitle
      })

      db.applySeasonOffset(hydrated.seasonId, opts.episodeOffset)
      db.deleteUnmatchedByFolder(record.folderPath)
      db.cleanupOrphanSeries()

      if (settings.bgmAccessToken.trim()) {
        await syncEngine.pullSeasonFromBangumi(hydrated.seasonId)
      }
      emitLibraryUpdated()
      emitToast({ type: 'success', message: '已确认并归入媒体库' })
      return { seriesId: hydrated.seriesId }
    }
  )

  ipcMain.handle('unmatched:ignore', (_ev, unmatchedId: number) => {
    db.ignoreUnmatched(unmatchedId)
    emitLibraryUpdated()
  })

  // ---- Bangumi & TMDB Auth / Sync Actions ----
  ipcMain.handle('bangumi:verify-token', (_ev, token?: string) => syncEngine.verifyToken(token))
  ipcMain.handle('tmdb:verify-key', async (_ev, apiKey?: string, tmdbApiBase?: string) => {
    const current = db.getSettings()
    const effectiveSettings: AppSettings = {
      ...current,
      tmdbApiKey: apiKey !== undefined ? apiKey.trim() : current.tmdbApiKey,
      tmdbApiBase: tmdbApiBase !== undefined && tmdbApiBase.trim() ? tmdbApiBase.trim() : current.tmdbApiBase
    }
    const result = await verifyTmdbApiKey(effectiveSettings.tmdbApiKey, effectiveSettings)
    if (result.ok) {
      db.updateSettings({
        tmdbApiKey: effectiveSettings.tmdbApiKey,
        tmdbApiBase: effectiveSettings.tmdbApiBase
      })
      emitLibraryUpdated()
    }
    return result
  })
  ipcMain.handle('bangumi:sync-all', async () => {
    const res = await syncEngine.syncAll()
    // Silently backfill any missing backdrops and episode thumbnails in the background on library sync
    const settings = db.getSettings()
    void (async () => {
      const missingBackdrops = db.getSeriesBackdropCandidates(true)
      let updatedAny = false
      for (const item of missingBackdrops) {
        const isLiveMovie = Boolean(
          db.db
            .prepare(
              "SELECT 1 FROM seasons WHERE series_id = ? AND season_type = 'movie' AND bgm_subject_id IS NULL LIMIT 1"
            )
            .get(item.seriesId)
        )
        if (isLiveMovie) continue
        const resolved = await resolveSeriesBackdrop({
          cacheKey: `series_${item.seriesId}`,
          tmdbId: item.tmdbId,
          titles: [item.canonicalTitle, item.originalTitle].filter(Boolean),
          year: item.year,
          videoPaths: item.videoPaths,
          settings
        })
        if (resolved.backdropPath) {
          db.setSeriesBackdropPath(item.seriesId, resolved.backdropPath, resolved.resolvedTmdbId)
          updatedAny = true
        }
      }
      if (updatedAny) {
        emitLibraryUpdated()
      }
      const allSeries = db.getAllSeriesSummaries()
      for (const s of allSeries) {
        await hydrateSeriesThumbnailsSilent(s.id)
      }
    })()
    return res
  })
  ipcMain.handle('bangumi:sync-season', (_ev, seasonId: number) =>
    syncEngine.pullSeasonFromBangumi(seasonId)
  )
  ipcMain.handle('bangumi:retry-queue', () => syncEngine.flushQueue())
  ipcMain.handle('bangumi:clear-failed-queue', () => {
    db.clearFailedSyncQueue()
    emitLibraryUpdated()
  })

  // ---- Multi-source Backdrop Refresh & Local Frame Capture ----
  ipcMain.handle('library:refresh-backdrops', async (_ev, force = false) => {
    const settings = db.getSettings()
    const candidates = db.getSeriesBackdropCandidates(!force)
    const bySource = { tmdb: 0, anilist: 0, localFrame: 0 }
    let updated = 0

    for (const item of candidates) {
      const resolved = await resolveSeriesBackdrop({
        cacheKey: `series_${item.seriesId}`,
        tmdbId: item.tmdbId,
        titles: [item.canonicalTitle, item.originalTitle].filter(Boolean),
        year: item.year,
        videoPaths: item.videoPaths,
        settings,
        overwrite: Boolean(force)
      })
      if (resolved.backdropPath) {
        db.setSeriesBackdropPath(item.seriesId, resolved.backdropPath, resolved.resolvedTmdbId)
        updated++
        if (resolved.source === 'tmdb') bySource.tmdb++
        else if (resolved.source === 'anilist') bySource.anilist++
        else if (resolved.source === 'local-frame') bySource.localFrame++
      }
    }

    if (updated > 0) {
      emitLibraryUpdated()
    }
    const parts: string[] = []
    if (bySource.tmdb > 0) parts.push(`TMDB ${bySource.tmdb}`)
    if (bySource.anilist > 0) parts.push(`AniList ${bySource.anilist}`)
    if (bySource.localFrame > 0) parts.push(`本地截帧 ${bySource.localFrame}`)
    emitToast({
      type: updated > 0 ? 'success' : 'info',
      message:
        updated > 0
          ? `已更新 ${updated} 部作品横幅（${parts.join(' / ')}）`
          : candidates.length === 0
            ? '所有作品均已有横幅图'
            : '未能获取到新的横幅图，请检查网络代理或播放器配置'
    })
    return { updated, total: candidates.length, bySource }
  })

  ipcMain.handle(
    'series:cycle-backdrop',
    async (_ev, seriesId: number, mode: 'auto' | 'local-frame' = 'local-frame') => {
      const settings = db.getSettings()
      const row = db.db
        .prepare('SELECT id, canonical_title, original_title, year FROM series WHERE id = ?')
        .get(seriesId) as
        | { id: number; canonical_title: string; original_title: string; year: string }
        | undefined
      if (!row) {
        return { ok: false, source: 'none', message: '作品不存在' }
      }
      const seasonRow = db.db
        .prepare(
          'SELECT tmdb_id FROM seasons WHERE series_id = ? AND tmdb_id IS NOT NULL ORDER BY season_number ASC LIMIT 1'
        )
        .get(seriesId) as { tmdb_id: number | null } | undefined
      const videoPaths = db.getSeriesVideoPaths(seriesId)

      const resolved = await resolveSeriesBackdrop({
        cacheKey: `series_${seriesId}`,
        tmdbId: seasonRow?.tmdb_id ?? null,
        titles: [row.canonical_title, row.original_title].filter(Boolean),
        year: row.year,
        videoPaths,
        settings,
        forceLocalFrame: mode === 'local-frame',
        overwrite: true
      })

      if (resolved.backdropPath) {
        db.setSeriesBackdropPath(seriesId, resolved.backdropPath, resolved.resolvedTmdbId)
        emitLibraryUpdated()
        const labelMap: Record<string, string> = {
          tmdb: 'TMDB 横幅',
          anilist: 'AniList 官方横幅',
          'local-frame': '本地视频截帧'
        }
        const label = labelMap[resolved.source] || '横幅'
        emitToast({ type: 'success', message: `已切换为新的${label}` })
        return { ok: true, source: resolved.source, message: `已切换为${label}` }
      }

      const errMsg =
        mode === 'local-frame'
          ? '本地截帧失败（请确认内置或自定义 mpv.exe 可用且视频文件存在）'
          : '未找到可用的在线横幅或本地视频'
      emitToast({ type: 'warning', message: errMsg })
      return { ok: false, source: 'none', message: errMsg }
    }
  )

  ipcMain.handle(
    'series:update-metadata',
    async (
      _ev,
      opts: {
        seriesId: number
        canonicalTitle: string
        originalTitle: string
        summary: string
        year: string
        rating: number
        tags: string[]
        coverSourcePath?: string | null
        backdropSourcePath?: string | null
        tmdbId?: number | null
        exportNfo?: boolean
        exportArtwork?: boolean
      }
    ) => {
      const meta = db.updateSeriesMetadataManually(opts.seriesId, {
        canonicalTitle: opts.canonicalTitle,
        originalTitle: opts.originalTitle,
        summary: opts.summary,
        year: opts.year,
        rating: opts.rating,
        tags: opts.tags,
        coverSourcePath: opts.coverSourcePath,
        backdropSourcePath: opts.backdropSourcePath,
        tmdbId: opts.tmdbId
      })

      let nfoPath: string | undefined
      let posterPath: string | null = null
      let fanartPath: string | null = null
      if (opts.exportNfo && meta.folderPath) {
        try {
          nfoPath = writeTvShowNfo(meta.folderPath, {
            title: opts.canonicalTitle.trim(),
            originalTitle: opts.originalTitle.trim(),
            summary: opts.summary.trim(),
            year: opts.year.trim(),
            rating: opts.rating,
            tags: opts.tags,
            tmdbId: meta.tmdbId,
            bgmSubjectId: meta.bgmSubjectId
          })

          if (opts.exportArtwork) {
            const exportedArt = exportArtworkToSeriesDir(
              meta.folderPath,
              meta.coverPath,
              meta.backdropPath
            )
            posterPath = exportedArt.posterPath
            fanartPath = exportedArt.fanartPath
          }
        } catch (err) {
          emitLibraryUpdated()
          emitToast({
            type: 'warning',
            message: `元信息已保存，但导出 tvshow.nfo 失败：${(err as Error).message}`
          })
          return { ok: true }
        }
      }

      emitLibraryUpdated()
      const exportedParts: string[] = []
      if (nfoPath) exportedParts.push('tvshow.nfo')
      if (posterPath) exportedParts.push('poster')
      if (fanartPath) exportedParts.push('fanart')
      emitToast({
        type: 'success',
        message:
          exportedParts.length > 0
            ? `作品元信息已保存，并已导出 ${exportedParts.join(' / ')}`
            : '作品元信息已保存'
      })
      return { ok: true, nfoPath, posterPath, fanartPath }
    }
  )

  // ---- Optional Library Organization (Preview -> Confirm) ----
  ipcMain.handle('library:organize-preview', (_ev, rule?: OrganizeRuleConfig) => {
    const settings = db.getSettings()
    return buildOrganizePlan(db, settings, rule)
  })

  ipcMain.handle(
    'library:organize-execute',
    (_ev, selectedIds?: string[], rule?: OrganizeRuleConfig) => {
      const settings = db.getSettings()
      if (rule) {
        db.updateSettings({ organizeRule: rule })
      }
      const result = executeOrganizePlan(db, settings, selectedIds, rule)
      emitLibraryUpdated()
      if (result.failed > 0) {
        emitToast({
          type: 'warning',
          message: `整理完成：成功 ${result.succeeded} 项，失败 ${result.failed} 项`
        })
      } else {
        emitToast({
          type: 'success',
          message: `整理完成：已规范 ${result.succeeded} 项文件/目录`
        })
      }
      return result
    }
  )

  ipcMain.handle('library:organize-journal', () => {
    return getLastOrganizeJournal(db)
  })

  ipcMain.handle('library:organize-undo', () => {
    const result = undoLastOrganize(db, db.getSettings())
    emitLibraryUpdated()
    if (result.failed > 0) {
      emitToast({
        type: 'warning',
        message: `撤销整理：已恢复 ${result.succeeded} 项，失败 ${result.failed} 项`
      })
    } else if (result.succeeded > 0) {
      emitToast({
        type: 'success',
        message: `已撤销上次整理，恢复 ${result.succeeded} 项原路径`
      })
    }
    return result
  })

  ipcMain.handle('app:check-update', () => {
    return checkGitHubAppUpdate(app.getVersion(), db.getSettings())
  })

  return { syncEngine, scanner, player }
}
