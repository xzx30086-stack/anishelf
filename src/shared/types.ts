export type BangumiCollectionType = 0 | 1 | 2 | 3 | 4 | 5

export type WatchState = 'unwatched' | 'in_progress' | 'watched'

export type SeasonKind = 'tv' | 'sp' | 'ova' | 'movie'

export type MatchSource = 'anirss' | 'bangumi' | 'manual' | 'local'

export type OrganizeTokenId = 'subgroup' | 'title' | 'year' | 'episode' | 'version'

export interface OrganizeTokenConfig {
  id: OrganizeTokenId
  enabled: boolean
}

export type OrganizeSeparator = 'auto' | 'space' | 'dash' | 'dot' | 'underscore'

export interface OrganizeRuleConfig {
  tokens: OrganizeTokenConfig[]
  episodeCase: 'lower' | 'upper'
  separator: OrganizeSeparator
  customRegex: string
  customRegexTarget: 'subgroup' | 'episode' | 'version'
}

export interface CloudSourceConfig {
  id: string
  name: string
  type: 'openlist' | 'webdav'
  baseUrl: string
  rootPath: string
  username: string
  password: string
  token: string
  enabled: boolean
}

export interface CloudSourceTestResult {
  ok: boolean
  message: string
  sampleEntries?: string[]
}

export interface AppSettings {
  libraryDirs: string[]
  cloudSources: CloudSourceConfig[]
  playerMode: 'bundled' | 'custom'
  customMpvPath: string
  mpvExtraArgs: string
  autoPlayNext: boolean
  completionThreshold: number
  bgmAccessToken: string
  bgmUsername: string
  bgmNickname: string
  bgmUserId: number | null
  bgmAvatarUrl: string
  bgmSmartCollection: boolean
  anirssEnabled: boolean
  anirssDir: string
  tmdbApiKey: string
  autoCaptureLocalThumbnails: boolean
  proxyMode: 'system' | 'custom' | 'anirss' | 'direct'
  customProxyUrl: string
  bgmApiBase: string
  tmdbApiBase: string
  theme: 'system' | 'light' | 'dark'
  sidebarCollapsed: boolean
  onboardingCompleted: boolean
  organizeRule: OrganizeRuleConfig
}

export interface SeriesSummary {
  id: number
  canonicalTitle: string
  originalTitle: string
  summary: string
  coverUrl: string | null
  backdropUrl: string | null
  year: string
  rating: number
  tags: string[]
  seasonCount: number
  totalEpisodes: number
  watchedEpisodes: number
  inProgressEpisodes: number
  collectionStatus: BangumiCollectionType
  primarySeasonId: number | null
  updatedAt: number
}

export interface MediaFileItem {
  id: number
  episodeId: number
  filePath: string
  fileName: string
  fileSize: number
  mtimeMs: number
  rawEpisodeNumber: number
  versionTag: string
  subgroup: string
  subtitlePaths: string[]
}

export interface EpisodeItem {
  id: number
  seasonId: number
  episodeNumber: number
  sortOrder: number
  isSpecial: boolean
  bgmEpisodeId: number | null
  title: string
  titleCn: string
  airDate: string
  durationSeconds: number
  watchState: WatchState
  lastPositionSeconds: number
  progressPercent: number
  watchedAt: number | null
  bgmSynced: boolean
  thumbnailUrl: string | null
  preferredFileId: number | null
  files: MediaFileItem[]
}

export interface SeasonDetail {
  id: number
  seriesId: number
  seasonNumber: number
  seasonType: SeasonKind
  title: string
  originalTitle: string
  summary: string
  bgmSubjectId: number | null
  tmdbId: number | null
  episodeOffset: number
  totalEpisodes: number
  watchedEpisodes: number
  airDate: string
  rating: number
  coverUrl: string | null
  backdropUrl: string | null
  collectionStatus: BangumiCollectionType
  folderPath: string
  matchSource: MatchSource
  lastSyncedAt: number | null
  episodes: EpisodeItem[]
}

export interface SeriesDetail {
  id: number
  canonicalTitle: string
  originalTitle: string
  summary: string
  coverUrl: string | null
  backdropUrl: string | null
  year: string
  rating: number
  tags: string[]
  seasons: SeasonDetail[]
}

export interface ContinueWatchingItem {
  seriesId: number
  seasonId: number
  episodeId: number
  seriesTitle: string
  seasonTitle: string
  seasonNumber: number
  episodeNumber: number
  episodeTitle: string
  thumbnailUrl: string | null
  coverUrl: string | null
  backdropUrl: string | null
  lastPositionSeconds: number
  durationSeconds: number
  progressPercent: number
  isNextUnwatched: boolean
  updatedAt: number
}

export interface WatchHistoryRecord {
  id: number
  seriesId: number
  seasonId: number
  episodeId: number
  seriesTitle: string
  seasonTitle: string
  seasonNumber: number
  episodeNumber: number
  episodeTitle: string
  coverUrl: string | null
  thumbnailUrl: string | null
  filePath: string
  positionSeconds: number
  durationSeconds: number
  progressPercent: number
  completed: boolean
  playedAt: number
}

export interface SyncQueueRecord {
  id: number
  actionType: 'episode_status' | 'subject_collection'
  bgmSubjectId: number
  bgmEpisodeId: number | null
  episodeSort: number | null
  targetStatus: number
  seasonId: number | null
  episodeId: number | null
  label: string
  status: 'pending' | 'failed' | 'done'
  retryCount: number
  lastError: string
  createdAt: number
  updatedAt: number
}

export interface BangumiSearchCandidate {
  id: number
  name: string
  nameCn: string
  summary: string
  date: string
  score: number
  totalEpisodes: number
  imageUrl: string
}

export interface UnmatchedRecord {
  id: number
  folderPath: string
  guessedTitle: string
  guessedSeason: number
  sampleFiles: string[]
  fileCount: number
  reason: string
  candidates: BangumiSearchCandidate[]
  createdAt: number
}

export interface ScanProgressEvent {
  running: boolean
  phase: 'idle' | 'discovering' | 'matching' | 'artwork' | 'syncing' | 'done' | 'error'
  current: number
  total: number
  message: string
  matchedSeasons?: number
  unmatchedFolders?: number
}

export interface PlaybackStatusEvent {
  active: boolean
  episodeId: number | null
  seriesTitle: string
  episodeLabel: string
  message: string
}

export interface PlayerDiagnostic {
  ok: boolean
  resolvedPath: string | null
  source: 'bundled' | 'custom' | 'path' | 'missing'
  message: string
  bundledPath: string
}

export interface AniRssImportPreview {
  found: boolean
  dirPath: string
  subscriptionCount: number
  hasBgmToken: boolean
  bgmToken: string
  proxyUrl: string
  libraryRoots: string[]
  error?: string
}

export interface DashboardPayload {
  featured: SeriesSummary[]
  continueWatching: ContinueWatchingItem[]
  series: SeriesSummary[]
  unmatchedCount: number
  pendingSyncCount: number
}

export interface OrganizePlanItem {
  id: string
  kind: 'movie-folder' | 'movie-file' | 'episode-file' | 'subtitle-file' | 'metadata-file'
  seriesId: number
  seasonId: number
  mediaFileId?: number
  seriesTitle: string
  sourcePath: string
  targetPath: string
  status: 'ready' | 'noop' | 'conflict' | 'skipped'
  reason: string
}

export interface OrganizePlanSummary {
  items: OrganizePlanItem[]
  readyCount: number
  noopCount: number
  conflictCount: number
  skippedCount: number
  regexError?: string
}

export interface OrganizeExecuteResult {
  succeeded: number
  failed: number
  errors: string[]
}

export interface OrganizeJournalSummary {
  hasJournal: boolean
  timestamp: number
  count: number
}

export interface AppUpdateInfo {
  currentVersion: string
  latestVersion: string
  hasUpdate: boolean
  releaseUrl: string
  releaseNotes: string
  publishedAt: string
  error?: string
}

export interface AniShelfApi {
  windowMinimize: () => Promise<void>
  windowToggleMaximize: () => Promise<boolean>
  windowIsMaximized: () => Promise<boolean>
  windowClose: () => Promise<void>

  getSettings: () => Promise<AppSettings>
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>
  pickDirectory: (title?: string) => Promise<string | null>
  pickFile: (title?: string, extensions?: string[]) => Promise<string | null>
  openExternal: (url: string) => Promise<void>
  showItemInFolder: (filePath: string) => Promise<void>

  getPlayerDiagnostic: () => Promise<PlayerDiagnostic>
  inspectAniRss: (dirPath?: string) => Promise<AniRssImportPreview>
  importFromAniRss: (dirPath?: string) => Promise<{ settings: AppSettings; preview: AniRssImportPreview }>
  testCloudSource: (source: CloudSourceConfig) => Promise<CloudSourceTestResult>

  getDashboard: () => Promise<DashboardPayload>
  getSeriesDetail: (
    seriesId: number,
    options?: { hydrateThumbnails?: boolean }
  ) => Promise<SeriesDetail | null>
  getWatchHistory: (limit?: number) => Promise<WatchHistoryRecord[]>
  getUnmatched: () => Promise<UnmatchedRecord[]>
  getSyncQueue: () => Promise<SyncQueueRecord[]>

  startScan: () => Promise<{ started: boolean; message: string }>
  getScanStatus: () => Promise<ScanProgressEvent>

  playEpisode: (options: {
    episodeId: number
    fileId?: number
    fromBeginning?: boolean
  }) => Promise<{ ok: boolean; message: string }>

  setEpisodeWatched: (episodeId: number, watched: boolean) => Promise<void>
  setPreferredFile: (episodeId: number, fileId: number) => Promise<void>
  setSeasonCollectionStatus: (seasonId: number, status: BangumiCollectionType) => Promise<void>

  searchBangumiSubjects: (keyword: string) => Promise<BangumiSearchCandidate[]>
  rebindSeasonBangumi: (options: {
    seasonId: number
    bgmSubjectId: number
    episodeOffset: number
    mergeIntoSeriesId?: number | null
  }) => Promise<{ seriesId: number }>
  updateSeasonOffset: (seasonId: number, episodeOffset: number) => Promise<void>
  resolveUnmatchedFolder: (options: {
    unmatchedId: number
    bgmSubjectId: number
    seasonNumber: number
    episodeOffset: number
  }) => Promise<{ seriesId: number }>
  ignoreUnmatchedFolder: (unmatchedId: number) => Promise<void>

  verifyBangumiToken: (token?: string) => Promise<{
    ok: boolean
    username: string
    nickname: string
    userId: number | null
    avatarUrl: string
    error?: string
  }>
  verifyTmdbApiKey: (
    apiKey?: string,
    tmdbApiBase?: string
  ) => Promise<{
    ok: boolean
    message: string
  }>
  refreshAllBackdrops: (force?: boolean) => Promise<{
    updated: number
    total: number
    bySource: { tmdb: number; anilist: number; localFrame: number }
  }>
  cycleSeriesBackdrop: (
    seriesId: number,
    mode?: 'auto' | 'local-frame'
  ) => Promise<{
    ok: boolean
    source: string
    message: string
  }>
  updateSeriesMetadata: (options: {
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
  }) => Promise<{ ok: boolean; nfoPath?: string; posterPath?: string | null; fanartPath?: string | null }>
  previewOrganizeLibrary: (rule?: OrganizeRuleConfig) => Promise<OrganizePlanSummary>
  executeOrganizeLibrary: (
    selectedIds?: string[],
    rule?: OrganizeRuleConfig
  ) => Promise<OrganizeExecuteResult>
  getLastOrganizeJournal: () => Promise<OrganizeJournalSummary>
  undoLastOrganize: () => Promise<OrganizeExecuteResult>
  checkForUpdates: () => Promise<AppUpdateInfo>
  syncAllBangumi: () => Promise<{
    ok: boolean
    pulledSeasons: number
    pushedQueue: number
    failedQueue: number
    message: string
  }>
  syncSeasonBangumi: (seasonId: number) => Promise<{ ok: boolean; message: string }>
  retrySyncQueue: () => Promise<{ pushed: number; failed: number; remaining: number }>
  clearFailedSyncQueue: () => Promise<void>

  onScanProgress: (cb: (event: ScanProgressEvent) => void) => () => void
  onLibraryUpdated: (cb: () => void) => () => void
  onSettingsUpdated: (cb: (settings: AppSettings) => void) => () => void
  onWindowMaximizedChange: (cb: (maximized: boolean) => void) => () => void
  onPlaybackStatus: (cb: (event: PlaybackStatusEvent) => void) => () => void
  onToast: (cb: (toast: { type: 'info' | 'success' | 'warning' | 'error'; message: string }) => void) => () => void
}
