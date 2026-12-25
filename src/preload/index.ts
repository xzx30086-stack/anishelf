import { contextBridge, ipcRenderer } from 'electron'
import type {
  AniShelfApi,
  AppSettings,
  BangumiCollectionType,
  PlaybackStatusEvent,
  ScanProgressEvent
} from '@shared/types'

function subscribeEvent<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_ev: Electron.IpcRendererEvent, payload: T): void => {
    cb(payload)
  }
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: AniShelfApi = {
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
  windowIsMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  windowClose: () => ipcRenderer.invoke('window:close'),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch: Partial<AppSettings>) => ipcRenderer.invoke('settings:update', patch),
  pickDirectory: (title?: string) => ipcRenderer.invoke('dialog:pick-directory', title),
  pickFile: (title?: string, extensions?: string[]) =>
    ipcRenderer.invoke('dialog:pick-file', title, extensions),
  openExternal: (url: string) => ipcRenderer.invoke('system:open-external', url),
  showItemInFolder: (filePath: string) => ipcRenderer.invoke('system:show-in-folder', filePath),

  getPlayerDiagnostic: () => ipcRenderer.invoke('player:diagnose'),
  inspectAniRss: (dirPath?: string) => ipcRenderer.invoke('anirss:inspect', dirPath),
  importFromAniRss: (dirPath?: string) => ipcRenderer.invoke('anirss:import', dirPath),
  testCloudSource: (source) => ipcRenderer.invoke('cloud:test-source', source),

  getDashboard: () => ipcRenderer.invoke('library:dashboard'),
  getSeriesDetail: (seriesId: number, options?: { hydrateThumbnails?: boolean }) =>
    ipcRenderer.invoke('library:series-detail', seriesId, options),
  getWatchHistory: (limit?: number) => ipcRenderer.invoke('library:history', limit),
  getUnmatched: () => ipcRenderer.invoke('library:unmatched'),
  getSyncQueue: () => ipcRenderer.invoke('library:sync-queue'),

  startScan: () => ipcRenderer.invoke('scan:start'),
  getScanStatus: () => ipcRenderer.invoke('scan:status'),

  playEpisode: (options) => ipcRenderer.invoke('player:play-episode', options),

  setEpisodeWatched: (episodeId: number, watched: boolean) =>
    ipcRenderer.invoke('episode:set-watched', episodeId, watched),
  setPreferredFile: (episodeId: number, fileId: number) =>
    ipcRenderer.invoke('episode:set-preferred-file', episodeId, fileId),
  setSeasonCollectionStatus: (seasonId: number, status: BangumiCollectionType) =>
    ipcRenderer.invoke('season:set-collection-status', seasonId, status),

  searchBangumiSubjects: (keyword: string) => ipcRenderer.invoke('bangumi:search', keyword),
  rebindSeasonBangumi: (options) => ipcRenderer.invoke('season:rebind-bangumi', options),
  updateSeasonOffset: (seasonId: number, episodeOffset: number) =>
    ipcRenderer.invoke('season:update-offset', seasonId, episodeOffset),
  resolveUnmatchedFolder: (options) => ipcRenderer.invoke('unmatched:resolve', options),
  ignoreUnmatchedFolder: (unmatchedId: number) => ipcRenderer.invoke('unmatched:ignore', unmatchedId),

  verifyBangumiToken: (token?: string) => ipcRenderer.invoke('bangumi:verify-token', token),
  verifyTmdbApiKey: (apiKey?: string, tmdbApiBase?: string) =>
    ipcRenderer.invoke('tmdb:verify-key', apiKey, tmdbApiBase),
  refreshAllBackdrops: (force?: boolean) =>
    ipcRenderer.invoke('library:refresh-backdrops', force),
  cycleSeriesBackdrop: (seriesId: number, mode?: 'auto' | 'local-frame') =>
    ipcRenderer.invoke('series:cycle-backdrop', seriesId, mode),
  updateSeriesMetadata: (options) =>
    ipcRenderer.invoke('series:update-metadata', options),
  previewOrganizeLibrary: (rule) => ipcRenderer.invoke('library:organize-preview', rule),
  executeOrganizeLibrary: (selectedIds?: string[], rule?) =>
    ipcRenderer.invoke('library:organize-execute', selectedIds, rule),
  getLastOrganizeJournal: () => ipcRenderer.invoke('library:organize-journal'),
  undoLastOrganize: () => ipcRenderer.invoke('library:organize-undo'),
  checkForUpdates: () => ipcRenderer.invoke('app:check-update'),
  syncAllBangumi: () => ipcRenderer.invoke('bangumi:sync-all'),
  syncSeasonBangumi: (seasonId: number) => ipcRenderer.invoke('bangumi:sync-season', seasonId),
  retrySyncQueue: () => ipcRenderer.invoke('bangumi:retry-queue'),
  clearFailedSyncQueue: () => ipcRenderer.invoke('bangumi:clear-failed-queue'),

  onScanProgress: (cb: (event: ScanProgressEvent) => void) =>
    subscribeEvent('anishelf:scan-progress', cb),
  onLibraryUpdated: (cb: () => void) => subscribeEvent('anishelf:library-updated', cb),
  onSettingsUpdated: (cb: (settings: AppSettings) => void) =>
    subscribeEvent('anishelf:settings-updated', cb),
  onWindowMaximizedChange: (cb: (maximized: boolean) => void) =>
    subscribeEvent('anishelf:window-maximized', cb),
  onPlaybackStatus: (cb: (event: PlaybackStatusEvent) => void) =>
    subscribeEvent('anishelf:playback-status', cb),
  onToast: (cb) => subscribeEvent('anishelf:toast', cb)
}

contextBridge.exposeInMainWorld('anishelf', api)
