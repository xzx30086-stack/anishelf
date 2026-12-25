import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import type {
  AppSettings,
  BangumiCollectionType,
  BangumiSearchCandidate,
  ContinueWatchingItem,
  DashboardPayload,
  EpisodeItem,
  MatchSource,
  MediaFileItem,
  SeasonDetail,
  SeasonKind,
  SeriesDetail,
  SeriesSummary,
  SyncQueueRecord,
  UnmatchedRecord,
  WatchHistoryRecord,
  WatchState
} from '@shared/types'
import { DEFAULT_ORGANIZE_RULE, DEFAULT_SETTINGS } from '@shared/constants'
import { getAppPaths, toMediaUrl } from '../paths'
import { isCloudPath, parseCloudPath } from '../services/cloudSource'
import { SCHEMA_SQL } from './schema'
import {
  decryptSettingsSecrets,
  encryptSettingsSecrets,
  isSecretEncryptionReady
} from './secrets'

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function parseVersionScore(versionTag: string): number {
  const m = /v(\d+)/i.exec(versionTag)
  return m ? Number(m[1]) : 1
}

export interface ProgressUpdateResult {
  newlyWatched: boolean
  firstWatchInSeason: boolean
  allNormalEpisodesWatched: boolean
  seasonId: number
  seriesId: number
  bgmSubjectId: number | null
  bgmEpisodeId: number | null
  episodeNumber: number
  isSpecial: boolean
  seasonCollectionStatus: BangumiCollectionType
  seriesTitle: string
}

export class AppDatabase {
  public readonly db: DatabaseSync

  constructor(dbPath?: string) {
    const resolvedPath = dbPath ?? getAppPaths().dbPath
    this.db = new DatabaseSync(resolvedPath)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.db.exec('PRAGMA synchronous = NORMAL;')
    this.db.exec(SCHEMA_SQL)
    this.ensureMigrations()
  }

  private ensureMigrations(): void {
    const cols = this.db.prepare('PRAGMA table_info(series)').all() as Array<{ name: string }>
    if (!cols.some((c) => c.name === 'metadata_locked')) {
      this.db.exec('ALTER TABLE series ADD COLUMN metadata_locked INTEGER NOT NULL DEFAULT 0')
    }
  }

  close(): void {
    this.db.close()
  }

  inTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  // ---- Settings ----
  private persistEncryptedSettings(settings: AppSettings): void {
    const stored = encryptSettingsSecrets(settings)
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
      )
      .run('app_settings', JSON.stringify(stored))
  }

  getSettings(): AppSettings {
    const row = this.db
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get('app_settings') as { value_json: string } | undefined
    if (!row) {
      return { ...DEFAULT_SETTINGS }
    }
    const parsed = safeJsonParse<Partial<AppSettings>>(row.value_json, {})
    const merged: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...parsed,
      libraryDirs: Array.isArray(parsed.libraryDirs)
        ? parsed.libraryDirs.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        : DEFAULT_SETTINGS.libraryDirs,
      cloudSources: Array.isArray(parsed.cloudSources)
        ? parsed.cloudSources.filter(
            (x) => x && typeof x === 'object' && typeof x.id === 'string' && typeof x.baseUrl === 'string'
          )
        : DEFAULT_SETTINGS.cloudSources,
      organizeRule:
        parsed.organizeRule && Array.isArray(parsed.organizeRule.tokens) && parsed.organizeRule.tokens.length > 0
          ? {
              ...DEFAULT_ORGANIZE_RULE,
              ...parsed.organizeRule
            }
          : {
              ...DEFAULT_ORGANIZE_RULE,
              tokens: DEFAULT_ORGANIZE_RULE.tokens.map((t) => ({ ...t }))
            }
    }

    const { decrypted, hadPlaintextSecrets } = decryptSettingsSecrets(merged)
    if (hadPlaintextSecrets && isSecretEncryptionReady()) {
      try {
        this.persistEncryptedSettings(decrypted)
      } catch {
        // Non-fatal: continue returning decrypted settings
      }
    }
    return decrypted
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const next: AppSettings = {
      ...this.getSettings(),
      ...patch
    }
    if (patch.libraryDirs) {
      next.libraryDirs = Array.from(
        new Set(patch.libraryDirs.map((d) => d.trim()).filter(Boolean))
      )
    }
    this.persistEncryptedSettings(next)
    return next
  }

  // ---- Series & Seasons ----
  findOrCreateSeries(input: {
    groupKey: string
    canonicalTitle: string
    originalTitle?: string
    summary?: string
    coverPath?: string | null
    backdropPath?: string | null
    year?: string
    rating?: number
    tags?: string[]
  }): number {
    const now = Date.now()
    const existing = input.groupKey
      ? (this.db
          .prepare('SELECT id, cover_path, backdrop_path, summary, rating, year FROM series WHERE group_key = ? LIMIT 1')
          .get(input.groupKey) as
          | {
              id: number
              cover_path: string | null
              backdrop_path: string | null
              summary: string
              rating: number
              year: string
            }
          | undefined)
      : undefined

    if (existing) {
      this.db
        .prepare(
          `UPDATE series SET
             canonical_title = CASE WHEN canonical_title = '' THEN ? ELSE canonical_title END,
             original_title = CASE WHEN original_title = '' AND ? != '' THEN ? ELSE original_title END,
             summary = CASE WHEN summary = '' AND ? != '' THEN ? ELSE summary END,
             cover_path = COALESCE(cover_path, ?),
             backdrop_path = COALESCE(backdrop_path, ?),
             year = CASE WHEN year = '' AND ? != '' THEN ? ELSE year END,
             rating = CASE WHEN ? > 0 AND rating = 0 THEN ? ELSE rating END,
             updated_at = ?
           WHERE id = ?`
        )
        .run(
          input.canonicalTitle,
          input.originalTitle ?? '',
          input.originalTitle ?? '',
          input.summary ?? '',
          input.summary ?? '',
          input.coverPath ?? null,
          input.backdropPath ?? null,
          input.year ?? '',
          input.year ?? '',
          input.rating ?? 0,
          input.rating ?? 0,
          now,
          existing.id
        )
      return existing.id
    }

    const res = this.db
      .prepare(
        `INSERT INTO series (
           canonical_title, original_title, summary, cover_path, backdrop_path,
           year, rating, tags_json, group_key, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.canonicalTitle,
        input.originalTitle ?? '',
        input.summary ?? '',
        input.coverPath ?? null,
        input.backdropPath ?? null,
        input.year ?? '',
        input.rating ?? 0,
        JSON.stringify(input.tags ?? []),
        input.groupKey,
        now,
        now
      )
    return Number(res.lastInsertRowid)
  }

  updateSeriesArtworkAndMeta(
    seriesId: number,
    patch: {
      canonicalTitle?: string
      originalTitle?: string
      summary?: string
      coverPath?: string | null
      backdropPath?: string | null
      year?: string
      rating?: number
      tags?: string[]
      groupKey?: string
      forceOverride?: boolean
    }
  ): void {
    const row = this.db.prepare('SELECT * FROM series WHERE id = ?').get(seriesId) as Record<string, unknown> | undefined
    if (!row) return

    const locked = Boolean(row.metadata_locked) && !patch.forceOverride
    if (locked) {
      // Respect user-edited metadata during rescans; only backfill missing cover/backdrop
      this.db
        .prepare(
          `UPDATE series SET
             cover_path = COALESCE(cover_path, ?),
             backdrop_path = COALESCE(backdrop_path, ?),
             updated_at = ?
           WHERE id = ?`
        )
        .run(
          patch.coverPath ?? null,
          patch.backdropPath ?? null,
          Date.now(),
          seriesId
        )
      return
    }

    this.db
      .prepare(
        `UPDATE series SET
           canonical_title = ?,
           original_title = ?,
           summary = ?,
           cover_path = ?,
           backdrop_path = ?,
           year = ?,
           rating = ?,
           tags_json = ?,
           group_key = ?,
           updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.canonicalTitle ?? (row.canonical_title as string),
        patch.originalTitle ?? (row.original_title as string),
        patch.summary || (row.summary as string),
        patch.coverPath !== undefined ? patch.coverPath : (row.cover_path as string | null),
        patch.backdropPath !== undefined ? patch.backdropPath : (row.backdrop_path as string | null),
        patch.year || (row.year as string),
        patch.rating !== undefined && patch.rating > 0 ? patch.rating : (row.rating as number),
        patch.tags ? JSON.stringify(patch.tags) : (row.tags_json as string),
        patch.groupKey ?? (row.group_key as string),
        Date.now(),
        seriesId
      )
  }

  updateSeriesMetadataManually(
    seriesId: number,
    input: {
      canonicalTitle: string
      originalTitle: string
      summary: string
      year: string
      rating: number
      tags: string[]
      coverSourcePath?: string | null
      backdropSourcePath?: string | null
      tmdbId?: number | null
    }
  ): {
    folderPath: string
    bgmSubjectId: number | null
    tmdbId: number | null
    coverPath: string | null
    backdropPath: string | null
  } {
    const row = this.db.prepare('SELECT * FROM series WHERE id = ?').get(seriesId) as Record<string, unknown> | undefined
    if (!row) throw new Error('作品不存在')

    const paths = getAppPaths()
    let coverPath = row.cover_path as string | null
    let backdropPath = row.backdrop_path as string | null

    if (input.coverSourcePath && fs.existsSync(input.coverSourcePath)) {
      const ext = path.extname(input.coverSourcePath).toLowerCase() || '.jpg'
      const dest = path.join(paths.coversDir, `series_${seriesId}_custom${ext}`)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.copyFileSync(input.coverSourcePath, dest)
      coverPath = dest
    }

    if (input.backdropSourcePath && fs.existsSync(input.backdropSourcePath)) {
      const ext = path.extname(input.backdropSourcePath).toLowerCase() || '.jpg'
      const dest = path.join(paths.backdropsDir, `series_${seriesId}_custom_backdrop${ext}`)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.copyFileSync(input.backdropSourcePath, dest)
      backdropPath = dest
    }

    const now = Date.now()
    this.db
      .prepare(
        `UPDATE series SET
           canonical_title = ?,
           original_title = ?,
           summary = ?,
           year = ?,
           rating = ?,
           tags_json = ?,
           cover_path = ?,
           backdrop_path = ?,
           metadata_locked = 1,
           updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.canonicalTitle.trim() || (row.canonical_title as string),
        input.originalTitle.trim(),
        input.summary.trim(),
        input.year.trim(),
        Number.isFinite(input.rating) ? Math.max(0, Math.min(10, input.rating)) : 0,
        JSON.stringify(input.tags.map((t) => t.trim()).filter(Boolean)),
        coverPath,
        backdropPath,
        now,
        seriesId
      )

    const primarySeason = this.db
      .prepare(
        'SELECT id, folder_path, bgm_subject_id, tmdb_id, cover_path, backdrop_path FROM seasons WHERE series_id = ? ORDER BY CASE WHEN season_number = 0 THEN 999 ELSE season_number END ASC, id ASC LIMIT 1'
      )
      .get(seriesId) as
      | {
          id: number
          folder_path: string
          bgm_subject_id: number | null
          tmdb_id: number | null
          cover_path: string | null
          backdrop_path: string | null
        }
      | undefined

    let effectiveTmdbId = primarySeason?.tmdb_id ?? null
    if (input.tmdbId !== undefined) {
      effectiveTmdbId = input.tmdbId && input.tmdbId > 0 ? input.tmdbId : null
      this.db
        .prepare('UPDATE seasons SET tmdb_id = ?, updated_at = ? WHERE series_id = ?')
        .run(effectiveTmdbId, now, seriesId)
    }

    return {
      folderPath: primarySeason?.folder_path || '',
      bgmSubjectId: primarySeason?.bgm_subject_id ?? null,
      tmdbId: effectiveTmdbId,
      coverPath: coverPath || primarySeason?.cover_path || null,
      backdropPath: backdropPath || primarySeason?.backdrop_path || null
    }
  }

  findSeasonByFolderOrBgm(folderPath: string, bgmSubjectId?: number | null): { id: number; series_id: number; episode_offset: number; match_source: string; bgm_subject_id: number | null } | undefined {
    if (folderPath) {
      const byFolder = this.db
        .prepare('SELECT id, series_id, episode_offset, match_source, bgm_subject_id FROM seasons WHERE folder_path = ? LIMIT 1')
        .get(folderPath) as { id: number; series_id: number; episode_offset: number; match_source: string; bgm_subject_id: number | null } | undefined
      if (byFolder) return byFolder
    }
    if (bgmSubjectId) {
      const byBgm = this.db
        .prepare('SELECT id, series_id, episode_offset, match_source, bgm_subject_id FROM seasons WHERE bgm_subject_id = ? LIMIT 1')
        .get(bgmSubjectId) as { id: number; series_id: number; episode_offset: number; match_source: string; bgm_subject_id: number | null } | undefined
      if (byBgm) return byBgm
    }
    return undefined
  }

  upsertSeason(input: {
    id?: number
    seriesId: number
    seasonNumber: number
    seasonType: SeasonKind
    title: string
    originalTitle?: string
    summary?: string
    bgmSubjectId?: number | null
    tmdbId?: number | null
    episodeOffset?: number
    totalEpisodes?: number
    airDate?: string
    rating?: number
    coverPath?: string | null
    backdropPath?: string | null
    collectionStatus?: BangumiCollectionType
    folderPath: string
    matchSource: MatchSource
  }): number {
    const now = Date.now()
    if (input.id) {
      const prev = this.db.prepare('SELECT * FROM seasons WHERE id = ?').get(input.id) as Record<string, unknown> | undefined
      if (prev) {
        this.db
          .prepare(
            `UPDATE seasons SET
               series_id = ?,
               season_number = ?,
               season_type = ?,
               title = ?,
               original_title = ?,
               summary = ?,
               bgm_subject_id = ?,
               tmdb_id = ?,
               episode_offset = ?,
               total_episodes = ?,
               air_date = ?,
               rating = ?,
               cover_path = COALESCE(?, cover_path),
               backdrop_path = COALESCE(?, backdrop_path),
               collection_status = ?,
               folder_path = CASE WHEN ? != '' THEN ? ELSE folder_path END,
               match_source = ?,
               updated_at = ?
             WHERE id = ?`
          )
          .run(
            input.seriesId,
            input.seasonNumber,
            input.seasonType,
            input.title || (prev.title as string),
            input.originalTitle ?? (prev.original_title as string),
            input.summary || (prev.summary as string),
            input.bgmSubjectId !== undefined ? input.bgmSubjectId : (prev.bgm_subject_id as number | null),
            input.tmdbId !== undefined ? input.tmdbId : (prev.tmdb_id as number | null),
            input.episodeOffset !== undefined ? input.episodeOffset : (prev.episode_offset as number),
            input.totalEpisodes && input.totalEpisodes > 0 ? input.totalEpisodes : (prev.total_episodes as number),
            input.airDate || (prev.air_date as string),
            input.rating && input.rating > 0 ? input.rating : (prev.rating as number),
            input.coverPath ?? null,
            input.backdropPath ?? null,
            input.collectionStatus !== undefined ? input.collectionStatus : (prev.collection_status as number),
            input.folderPath,
            input.folderPath,
            input.matchSource,
            now,
            input.id
          )
        this.cleanupOrphanSeries()
        return input.id
      }
    }

    const res = this.db
      .prepare(
        `INSERT INTO seasons (
           series_id, season_number, season_type, title, original_title, summary,
           bgm_subject_id, tmdb_id, episode_offset, total_episodes, air_date, rating,
           cover_path, backdrop_path, collection_status, folder_path, match_source,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.seriesId,
        input.seasonNumber,
        input.seasonType,
        input.title,
        input.originalTitle ?? '',
        input.summary ?? '',
        input.bgmSubjectId ?? null,
        input.tmdbId ?? null,
        input.episodeOffset ?? 0,
        input.totalEpisodes ?? 0,
        input.airDate ?? '',
        input.rating ?? 0,
        input.coverPath ?? null,
        input.backdropPath ?? null,
        input.collectionStatus ?? 0,
        input.folderPath,
        input.matchSource,
        now,
        now
      )
    return Number(res.lastInsertRowid)
  }

  cleanupOrphanSeries(): void {
    this.db.exec('DELETE FROM series WHERE id NOT IN (SELECT DISTINCT series_id FROM seasons)')
  }

  getSeriesVideoPaths(seriesId: number): string[] {
    const rows = this.db
      .prepare(
        `SELECT mf.file_path
         FROM media_files mf
         JOIN seasons sn ON sn.id = mf.season_id
         WHERE sn.series_id = ?
         ORDER BY sn.season_number ASC, mf.id ASC`
      )
      .all(seriesId) as Array<{ file_path: string }>
    return rows.map((r) => r.file_path).filter((p) => p && fs.existsSync(p))
  }

  getSeriesBackdropCandidates(onlyMissing = true): Array<{
    seriesId: number
    canonicalTitle: string
    originalTitle: string
    year: string
    tmdbId: number | null
    backdropPath: string | null
    videoPaths: string[]
  }> {
    const seriesRows = this.db
      .prepare('SELECT id, canonical_title, original_title, year, backdrop_path FROM series ORDER BY updated_at DESC, id DESC')
      .all() as Array<{
      id: number
      canonical_title: string
      original_title: string
      year: string
      backdrop_path: string | null
    }>

    const results: Array<{
      seriesId: number
      canonicalTitle: string
      originalTitle: string
      year: string
      tmdbId: number | null
      backdropPath: string | null
      videoPaths: string[]
    }> = []

    for (const s of seriesRows) {
      const hasValidBackdrop = Boolean(s.backdrop_path && fs.existsSync(s.backdrop_path))
      if (onlyMissing && hasValidBackdrop) continue

      const seasonRow = this.db
        .prepare('SELECT tmdb_id FROM seasons WHERE series_id = ? AND tmdb_id IS NOT NULL ORDER BY season_number ASC LIMIT 1')
        .get(s.id) as { tmdb_id: number | null } | undefined

      results.push({
        seriesId: s.id,
        canonicalTitle: s.canonical_title,
        originalTitle: s.original_title,
        year: s.year,
        tmdbId: seasonRow?.tmdb_id ?? null,
        backdropPath: s.backdrop_path,
        videoPaths: this.getSeriesVideoPaths(s.id)
      })
    }

    return results
  }

  setSeriesBackdropPath(seriesId: number, backdropPath: string, tmdbId?: number | null): void {
    const now = Date.now()
    this.db
      .prepare('UPDATE series SET backdrop_path = ?, updated_at = ? WHERE id = ?')
      .run(backdropPath, now, seriesId)
    this.db
      .prepare('UPDATE seasons SET backdrop_path = COALESCE(backdrop_path, ?), tmdb_id = COALESCE(?, tmdb_id), updated_at = ? WHERE series_id = ?')
      .run(backdropPath, tmdbId ?? null, now, seriesId)
  }

  getSeasonThumbnailJobs(seasonId: number): {
    seasonId: number
    seriesId: number
    seasonNumber: number
    tmdbId: number | null
    titles: string[]
    year: string
    episodes: Array<{
      episodeId: number
      episodeNumber: number
      isSpecial: boolean
      filePath: string | null
    }>
  } | null {
    const sn = this.db
      .prepare(
        `SELECT sn.id, sn.series_id, sn.season_number, sn.tmdb_id, sn.title, sn.original_title, sn.air_date,
                s.canonical_title, s.original_title AS series_orig, s.year
         FROM seasons sn
         JOIN series s ON s.id = sn.series_id
         WHERE sn.id = ?`
      )
      .get(seasonId) as
      | {
          id: number
          series_id: number
          season_number: number
          tmdb_id: number | null
          title: string
          original_title: string
          air_date: string
          canonical_title: string
          series_orig: string
          year: string
        }
      | undefined
    if (!sn) return null

    const epRows = this.db
      .prepare(
        `SELECT e.id, e.episode_number, e.is_special, e.thumbnail_path, e.preferred_file_id
         FROM episodes e
         WHERE e.season_id = ?
         ORDER BY e.is_special ASC, e.sort_order ASC, e.episode_number ASC`
      )
      .all(seasonId) as Array<{
      id: number
      episode_number: number
      is_special: number
      thumbnail_path: string | null
      preferred_file_id: number | null
    }>

    const episodes: Array<{
      episodeId: number
      episodeNumber: number
      isSpecial: boolean
      filePath: string | null
    }> = []

    for (const ep of epRows) {
      if (ep.thumbnail_path && fs.existsSync(ep.thumbnail_path)) continue
      let filePath: string | null = null
      if (ep.preferred_file_id) {
        const f = this.db
          .prepare('SELECT file_path FROM media_files WHERE id = ?')
          .get(ep.preferred_file_id) as { file_path: string } | undefined
        if (f?.file_path && fs.existsSync(f.file_path)) filePath = f.file_path
      }
      if (!filePath) {
        const f = this.db
          .prepare('SELECT file_path FROM media_files WHERE episode_id = ? LIMIT 1')
          .get(ep.id) as { file_path: string } | undefined
        if (f?.file_path && fs.existsSync(f.file_path)) filePath = f.file_path
      }

      episodes.push({
        episodeId: ep.id,
        episodeNumber: ep.episode_number,
        isSpecial: Boolean(ep.is_special),
        filePath
      })
    }

    return {
      seasonId: sn.id,
      seriesId: sn.series_id,
      seasonNumber: sn.season_number,
      tmdbId: sn.tmdb_id,
      titles: [sn.canonical_title, sn.series_orig, sn.title, sn.original_title].filter(Boolean),
      year: sn.year || sn.air_date.slice(0, 4),
      episodes
    }
  }

  setEpisodeThumbnailPath(episodeId: number, thumbnailPath: string): void {
    this.db
      .prepare('UPDATE episodes SET thumbnail_path = ?, updated_at = ? WHERE id = ?')
      .run(thumbnailPath, Date.now(), episodeId)
  }

  // ---- Episodes & Media Files ----
  upsertEpisodeMeta(input: {
    seasonId: number
    episodeNumber: number
    sortOrder?: number
    isSpecial: boolean
    bgmEpisodeId?: number | null
    title?: string
    titleCn?: string
    airDate?: string
    durationSeconds?: number
  }): number {
    const now = Date.now()
    const isSpInt = input.isSpecial ? 1 : 0
    const existing = this.db
      .prepare(
        'SELECT id, bgm_episode_id, title, title_cn, air_date, duration_seconds FROM episodes WHERE season_id = ? AND is_special = ? AND episode_number = ?'
      )
      .get(input.seasonId, isSpInt, input.episodeNumber) as
      | {
          id: number
          bgm_episode_id: number | null
          title: string
          title_cn: string
          air_date: string
          duration_seconds: number
        }
      | undefined

    if (existing) {
      this.db
        .prepare(
          `UPDATE episodes SET
             sort_order = ?,
             bgm_episode_id = COALESCE(?, bgm_episode_id),
             title = CASE WHEN ? != '' THEN ? ELSE title END,
             title_cn = CASE WHEN ? != '' THEN ? ELSE title_cn END,
             air_date = CASE WHEN ? != '' THEN ? ELSE air_date END,
             duration_seconds = CASE WHEN ? > 0 THEN ? ELSE duration_seconds END,
             updated_at = ?
           WHERE id = ?`
        )
        .run(
          input.sortOrder ?? input.episodeNumber,
          input.bgmEpisodeId ?? null,
          input.title ?? '',
          input.title ?? '',
          input.titleCn ?? '',
          input.titleCn ?? '',
          input.airDate ?? '',
          input.airDate ?? '',
          input.durationSeconds ?? 0,
          input.durationSeconds ?? 0,
          now,
          existing.id
        )
      return existing.id
    }

    const res = this.db
      .prepare(
        `INSERT INTO episodes (
           season_id, episode_number, sort_order, is_special, bgm_episode_id,
           title, title_cn, air_date, duration_seconds, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.seasonId,
        input.episodeNumber,
        input.sortOrder ?? input.episodeNumber,
        isSpInt,
        input.bgmEpisodeId ?? null,
        input.title ?? '',
        input.titleCn ?? '',
        input.airDate ?? '',
        input.durationSeconds ?? 0,
        now
      )
    return Number(res.lastInsertRowid)
  }

  upsertMediaFile(input: {
    seasonId: number
    filePath: string
    fileName: string
    fileSize: number
    mtimeMs: number
    rawEpisodeNumber: number
    isSpecial: boolean
    versionTag: string
    subgroup: string
    subtitlePaths: string[]
  }): { episodeId: number; fileId: number } {
    const season = this.db
      .prepare('SELECT episode_offset FROM seasons WHERE id = ?')
      .get(input.seasonId) as { episode_offset: number } | undefined
    const offset = season?.episode_offset ?? 0
    const effectiveEp = input.isSpecial
      ? input.rawEpisodeNumber
      : Math.max(0, Number((input.rawEpisodeNumber + offset).toFixed(2)))

    const episodeId = this.upsertEpisodeMeta({
      seasonId: input.seasonId,
      episodeNumber: effectiveEp,
      sortOrder: effectiveEp,
      isSpecial: input.isSpecial
    })

    const existingFile = this.db
      .prepare('SELECT id FROM media_files WHERE file_path = ?')
      .get(input.filePath) as { id: number } | undefined

    let fileId: number
    if (existingFile) {
      this.db
        .prepare(
          `UPDATE media_files SET
             season_id = ?,
             episode_id = ?,
             file_name = ?,
             file_size = ?,
             mtime_ms = ?,
             raw_episode_number = ?,
             is_special = ?,
             version_tag = ?,
             subgroup = ?,
             subtitle_paths_json = ?
           WHERE id = ?`
        )
        .run(
          input.seasonId,
          episodeId,
          input.fileName,
          input.fileSize,
          input.mtimeMs,
          input.rawEpisodeNumber,
          input.isSpecial ? 1 : 0,
          input.versionTag,
          input.subgroup,
          JSON.stringify(input.subtitlePaths),
          existingFile.id
        )
      fileId = existingFile.id
    } else {
      const res = this.db
        .prepare(
          `INSERT INTO media_files (
             season_id, episode_id, file_path, file_name, file_size, mtime_ms,
             raw_episode_number, is_special, version_tag, subgroup, subtitle_paths_json
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.seasonId,
          episodeId,
          input.filePath,
          input.fileName,
          input.fileSize,
          input.mtimeMs,
          input.rawEpisodeNumber,
          input.isSpecial ? 1 : 0,
          input.versionTag,
          input.subgroup,
          JSON.stringify(input.subtitlePaths)
        )
      fileId = Number(res.lastInsertRowid)
    }

    this.refreshPreferredFileForEpisode(episodeId)
    return { episodeId, fileId }
  }

  refreshPreferredFileForEpisode(episodeId: number): void {
    const ep = this.db
      .prepare('SELECT preferred_file_id FROM episodes WHERE id = ?')
      .get(episodeId) as { preferred_file_id: number | null } | undefined
    if (!ep) return

    const files = this.db
      .prepare('SELECT id, version_tag, file_size FROM media_files WHERE episode_id = ?')
      .all(episodeId) as Array<{ id: number; version_tag: string; file_size: number }>

    if (files.length === 0) {
      if (ep.preferred_file_id !== null) {
        this.db.prepare('UPDATE episodes SET preferred_file_id = NULL WHERE id = ?').run(episodeId)
      }
      return
    }
    if (ep.preferred_file_id && files.some((f) => f.id === ep.preferred_file_id)) {
      return
    }

    files.sort((a, b) => {
      const vDiff = parseVersionScore(b.version_tag) - parseVersionScore(a.version_tag)
      if (vDiff !== 0) return vDiff
      return b.file_size - a.file_size
    })

    this.db
      .prepare('UPDATE episodes SET preferred_file_id = ? WHERE id = ?')
      .run(files[0].id, episodeId)
  }

  applySeasonOffset(seasonId: number, newOffset: number): void {
    this.inTransaction(() => {
      this.db
        .prepare('UPDATE seasons SET episode_offset = ?, updated_at = ? WHERE id = ?')
        .run(newOffset, Date.now(), seasonId)

      const files = this.db
        .prepare('SELECT * FROM media_files WHERE season_id = ?')
        .all(seasonId) as Array<{
        id: number
        episode_id: number
        raw_episode_number: number
        is_special: number
      }>

      for (const f of files) {
        const isSp = f.is_special === 1
        const nextEpNum = isSp
          ? f.raw_episode_number
          : Math.max(0, Number((f.raw_episode_number + newOffset).toFixed(2)))
        const targetEpId = this.upsertEpisodeMeta({
          seasonId,
          episodeNumber: nextEpNum,
          sortOrder: nextEpNum,
          isSpecial: isSp
        })
        if (targetEpId !== f.episode_id) {
          this.db
            .prepare('UPDATE media_files SET episode_id = ? WHERE id = ?')
            .run(targetEpId, f.id)
        }
        this.refreshPreferredFileForEpisode(targetEpId)
      }

      // Clean up orphan episodes without files and without bgm_episode_id and unwatched
      this.db
        .prepare(
          `DELETE FROM episodes
           WHERE season_id = ?
             AND bgm_episode_id IS NULL
             AND watch_state = 'unwatched'
             AND id NOT IN (SELECT DISTINCT episode_id FROM media_files WHERE season_id = ?)`
        )
        .run(seasonId, seasonId)
    })
  }

  private isUnderActiveRoots(targetPath: string, normalizedRoots: string[]): boolean {
    if (normalizedRoots.length === 0) return true
    const targetLower = path.resolve(targetPath).toLowerCase()
    return normalizedRoots.some(
      (root) => targetLower === root || targetLower.startsWith(root + path.sep)
    )
  }

  pruneDeletedFiles(
    activeRoots?: string[],
    cloudInfo?: {
      enabledSourceIds: Set<string>
      scannedSourceIds: Set<string>
      discoveredCloudFilePaths: Set<string>
    }
  ): void {
    const normalizedRoots = (activeRoots || [])
      .filter(Boolean)
      .map((r) => path.resolve(r).toLowerCase().replace(/[\\/]+$/, ''))
    const hasLocalRoots = normalizedRoots.length > 0
    const hasCloudInfo = Boolean(cloudInfo)

    const rows = this.db
      .prepare('SELECT id, file_path, episode_id FROM media_files')
      .all() as Array<{ id: number; file_path: string; episode_id: number }>

    const touchedEpisodes = new Set<number>()
    for (const r of rows) {
      if (isCloudPath(r.file_path)) {
        if (!hasCloudInfo || !cloudInfo) continue
        const parsed = parseCloudPath(r.file_path)
        if (!parsed) {
          this.db.prepare('DELETE FROM media_files WHERE id = ?').run(r.id)
          touchedEpisodes.add(r.episode_id)
          continue
        }
        // Only remove cloud files if source was disabled/removed OR source was successfully reached and file disappeared
        const sourceDisabled = !cloudInfo.enabledSourceIds.has(parsed.sourceId)
        const missingFromReachedSource =
          cloudInfo.scannedSourceIds.has(parsed.sourceId) &&
          !cloudInfo.discoveredCloudFilePaths.has(r.file_path)
        if (sourceDisabled || missingFromReachedSource) {
          this.db.prepare('DELETE FROM media_files WHERE id = ?').run(r.id)
          touchedEpisodes.add(r.episode_id)
        }
        continue
      }

      // Local file
      if (
        !fs.existsSync(r.file_path) ||
        (hasLocalRoots && !this.isUnderActiveRoots(r.file_path, normalizedRoots)) ||
        (!hasLocalRoots && hasCloudInfo)
      ) {
        this.db.prepare('DELETE FROM media_files WHERE id = ?').run(r.id)
        touchedEpisodes.add(r.episode_id)
      }
    }

    for (const epId of touchedEpisodes) {
      this.refreshPreferredFileForEpisode(epId)
    }

    // Remove unmatched folder records whose directories no longer exist or moved out of active roots
    const unmatchedRows = this.db
      .prepare('SELECT id, folder_path FROM unmatched_items')
      .all() as Array<{ id: number; folder_path: string }>
    for (const u of unmatchedRows) {
      if (isCloudPath(u.folder_path)) {
        if (!hasCloudInfo || !cloudInfo) continue
        const parsed = parseCloudPath(u.folder_path)
        if (!parsed || !cloudInfo.enabledSourceIds.has(parsed.sourceId)) {
          this.db.prepare('DELETE FROM unmatched_items WHERE id = ?').run(u.id)
        }
        continue
      }
      if (
        !fs.existsSync(u.folder_path) ||
        (hasLocalRoots && !this.isUnderActiveRoots(u.folder_path, normalizedRoots)) ||
        (!hasLocalRoots && hasCloudInfo)
      ) {
        this.db.prepare('DELETE FROM unmatched_items WHERE id = ?').run(u.id)
      }
    }

    // Remove unwatched local-only episodes that no longer have any backing media files.
    // Watched local-only episodes are kept until pruneEmptySeasonsAndOrphans() so progress can migrate on folder moves.
    this.db.exec(`
      DELETE FROM episodes
      WHERE bgm_episode_id IS NULL
        AND watch_state = 'unwatched'
        AND id NOT IN (SELECT DISTINCT episode_id FROM media_files)
    `)
  }

  /**
   * Cleans up seasons that no longer have any local media files (e.g. after moving or deleting a folder).
   * Preserves local watch progress by migrating it to a matching active season if the folder was relocated.
   */
  pruneEmptySeasonsAndOrphans(): void {
    this.inTransaction(() => {
      const emptySeasons = this.db
        .prepare(
          `SELECT id, series_id, season_number, bgm_subject_id, collection_status
           FROM seasons
           WHERE id NOT IN (SELECT DISTINCT season_id FROM media_files)`
        )
        .all() as Array<{
        id: number
        series_id: number
        season_number: number
        bgm_subject_id: number | null
        collection_status: number
      }>

      for (const oldSn of emptySeasons) {
        // Find a relocated active replacement season if one exists
        const replacement = (oldSn.bgm_subject_id
          ? this.db
              .prepare(
                `SELECT id FROM seasons
                 WHERE id != ? AND bgm_subject_id = ?
                   AND id IN (SELECT DISTINCT season_id FROM media_files)
                 LIMIT 1`
              )
              .get(oldSn.id, oldSn.bgm_subject_id)
          : this.db
              .prepare(
                `SELECT id FROM seasons
                 WHERE id != ? AND series_id = ? AND season_number = ?
                   AND id IN (SELECT DISTINCT season_id FROM media_files)
                 LIMIT 1`
              )
              .get(oldSn.id, oldSn.series_id, oldSn.season_number)) as { id: number } | undefined

        if (replacement) {
          if (oldSn.collection_status > 0) {
            this.db
              .prepare(
                'UPDATE seasons SET collection_status = CASE WHEN collection_status = 0 THEN ? ELSE collection_status END WHERE id = ?'
              )
              .run(oldSn.collection_status, replacement.id)
          }

          const oldEps = this.db
            .prepare(
              `SELECT episode_number, is_special, watch_state, last_position_seconds,
                      progress_percent, watched_at, bgm_synced, thumbnail_path
               FROM episodes
               WHERE season_id = ? AND watch_state != 'unwatched'`
            )
            .all(oldSn.id) as Array<{
            episode_number: number
            is_special: number
            watch_state: string
            last_position_seconds: number
            progress_percent: number
            watched_at: number | null
            bgm_synced: number
            thumbnail_path: string | null
          }>

          for (const oe of oldEps) {
            this.db
              .prepare(
                `UPDATE episodes SET
                   watch_state = CASE WHEN watch_state = 'unwatched' THEN ? ELSE watch_state END,
                   last_position_seconds = CASE WHEN last_position_seconds = 0 THEN ? ELSE last_position_seconds END,
                   progress_percent = CASE WHEN progress_percent = 0 THEN ? ELSE progress_percent END,
                   watched_at = COALESCE(watched_at, ?),
                   bgm_synced = CASE WHEN bgm_synced = 0 THEN ? ELSE bgm_synced END,
                   thumbnail_path = COALESCE(thumbnail_path, ?)
                 WHERE season_id = ? AND is_special = ? AND episode_number = ?`
              )
              .run(
                oe.watch_state,
                oe.last_position_seconds,
                oe.progress_percent,
                oe.watched_at,
                oe.bgm_synced,
                oe.thumbnail_path,
                replacement.id,
                oe.is_special,
                oe.episode_number
              )
          }
        }

        // Delete the empty ghost season (cascades its invalid episodes & history)
        this.db.prepare('DELETE FROM seasons WHERE id = ?').run(oldSn.id)
      }

      // Clean up any leftover local-only episodes with zero files
      this.db.exec(`
        DELETE FROM episodes
        WHERE bgm_episode_id IS NULL
          AND id NOT IN (SELECT DISTINCT episode_id FROM media_files)
      `)

      this.cleanupOrphanSeries()
    })
  }

  // ---- Dashboard & Queries ----
  getAllSeriesSummaries(): SeriesSummary[] {
    const seriesRows = this.db
      .prepare('SELECT * FROM series ORDER BY updated_at DESC, id DESC')
      .all() as Array<Record<string, unknown>>

    if (seriesRows.length === 0) return []

    const allSeasons = this.db
      .prepare(
        `SELECT id, series_id, total_episodes, collection_status, cover_path, backdrop_path, season_number
         FROM seasons
         ORDER BY CASE WHEN season_number = 0 THEN 999 ELSE season_number END ASC, id ASC`
      )
      .all() as Array<{
      id: number
      series_id: number
      total_episodes: number
      collection_status: number
      cover_path: string | null
      backdrop_path: string | null
      season_number: number
    }>

    const seasonsBySeries = new Map<number, typeof allSeasons>()
    for (const sn of allSeasons) {
      const list = seasonsBySeries.get(sn.series_id)
      if (list) list.push(sn)
      else seasonsBySeries.set(sn.series_id, [sn])
    }

    const epStatRows = this.db
      .prepare(
        `SELECT
           sn.series_id,
           COUNT(*) AS ep_count,
           SUM(CASE WHEN e.watch_state = 'watched' THEN 1 ELSE 0 END) AS watched_count,
           SUM(CASE WHEN e.watch_state = 'in_progress' THEN 1 ELSE 0 END) AS progress_count
         FROM episodes e
         JOIN seasons sn ON sn.id = e.season_id
         WHERE e.is_special = 0
           AND (EXISTS(SELECT 1 FROM media_files mf WHERE mf.episode_id = e.id) OR e.watch_state != 'unwatched' OR e.bgm_episode_id IS NOT NULL)
         GROUP BY sn.series_id`
      )
      .all() as Array<{
      series_id: number
      ep_count: number
      watched_count: number | null
      progress_count: number | null
    }>

    const epStatsBySeries = new Map(epStatRows.map((r) => [r.series_id, r]))

    const summaries: SeriesSummary[] = []

    for (const s of seriesRows) {
      const seriesId = s.id as number
      const seasons = seasonsBySeries.get(seriesId)
      if (!seasons || seasons.length === 0) continue

      const epStats = epStatsBySeries.get(seriesId)
      const seasonTotalSum = seasons.reduce((acc, sn) => acc + (sn.total_episodes || 0), 0)
      const totalEpisodes = Math.max(epStats?.ep_count || 0, seasonTotalSum)
      const watchedEpisodes = epStats?.watched_count || 0
      const inProgressEpisodes = epStats?.progress_count || 0

      // Determine representative collection status: prefer 'doing'(3), then 'collect'(2), then 'wish'(1)
      let repStatus: BangumiCollectionType = 0
      if (seasons.some((x) => x.collection_status === 3)) repStatus = 3
      else if (seasons.every((x) => x.collection_status === 2)) repStatus = 2
      else if (seasons.some((x) => x.collection_status === 1)) repStatus = 1
      else repStatus = (seasons[0].collection_status as BangumiCollectionType) || 0

      const coverPath =
        (s.cover_path as string | null) || seasons.find((x) => x.cover_path)?.cover_path || null
      const backdropPath =
        (s.backdrop_path as string | null) ||
        seasons.find((x) => x.backdrop_path)?.backdrop_path ||
        null

      summaries.push({
        id: seriesId,
        canonicalTitle: s.canonical_title as string,
        originalTitle: s.original_title as string,
        summary: s.summary as string,
        coverUrl: toMediaUrl(coverPath),
        backdropUrl: toMediaUrl(backdropPath),
        year: s.year as string,
        rating: Number(s.rating || 0),
        tags: safeJsonParse<string[]>(s.tags_json, []),
        seasonCount: seasons.length,
        totalEpisodes,
        watchedEpisodes,
        inProgressEpisodes,
        collectionStatus: repStatus,
        primarySeasonId: seasons[0].id,
        updatedAt: Number(s.updated_at)
      })
    }

    return summaries
  }

  getContinueWatching(): ContinueWatchingItem[] {
    // Strictly at most 1 item per series, ordered by latest playback activity
    const seriesIdsRows = this.db
      .prepare(
        `SELECT s.id AS series_id, s.canonical_title, s.cover_path, s.backdrop_path,
                MAX(COALESCE(wh.max_played, e_max.max_updated)) AS last_active
         FROM series s
         JOIN seasons sn ON sn.series_id = s.id
         LEFT JOIN (
           SELECT series_id, MAX(played_at) AS max_played FROM watch_history GROUP BY series_id
         ) wh ON wh.series_id = s.id
         LEFT JOIN (
           SELECT sn2.series_id, MAX(e2.updated_at) AS max_updated
           FROM episodes e2
           JOIN seasons sn2 ON sn2.id = e2.season_id
           WHERE e2.watch_state IN ('in_progress', 'watched')
           GROUP BY sn2.series_id
         ) e_max ON e_max.series_id = s.id
         WHERE wh.max_played IS NOT NULL OR e_max.max_updated IS NOT NULL
         GROUP BY s.id
         ORDER BY last_active DESC`
      )
      .all() as Array<{
      series_id: number
      canonical_title: string
      cover_path: string | null
      backdrop_path: string | null
      last_active: number
    }>

    const items: ContinueWatchingItem[] = []

    for (const sr of seriesIdsRows) {
      // 1. Check if there is an in_progress episode with at least one local file
      const inProg = this.db
        .prepare(
          `SELECT e.*, sn.title AS season_title, sn.season_number, sn.cover_path AS sn_cover, sn.backdrop_path AS sn_backdrop
           FROM episodes e
           JOIN seasons sn ON sn.id = e.season_id
           WHERE sn.series_id = ?
             AND e.watch_state = 'in_progress'
             AND EXISTS(SELECT 1 FROM media_files mf WHERE mf.episode_id = e.id)
           ORDER BY e.updated_at DESC
           LIMIT 1`
        )
        .get(sr.series_id) as Record<string, unknown> | undefined

      if (inProg) {
        items.push({
          seriesId: sr.series_id,
          seasonId: inProg.season_id as number,
          episodeId: inProg.id as number,
          seriesTitle: sr.canonical_title,
          seasonTitle: inProg.season_title as string,
          seasonNumber: inProg.season_number as number,
          episodeNumber: Number(inProg.episode_number),
          episodeTitle: (inProg.title_cn as string) || (inProg.title as string) || `第 ${inProg.episode_number} 话`,
          thumbnailUrl: toMediaUrl(inProg.thumbnail_path as string | null),
          coverUrl: toMediaUrl((inProg.sn_cover as string | null) || sr.cover_path),
          backdropUrl: toMediaUrl((inProg.sn_backdrop as string | null) || sr.backdrop_path),
          lastPositionSeconds: Number(inProg.last_position_seconds || 0),
          durationSeconds: Number(inProg.duration_seconds || 0),
          progressPercent: Number(inProg.progress_percent || 0),
          isNextUnwatched: false,
          updatedAt: Number(sr.last_active || inProg.updated_at)
        })
        continue
      }

      // 2. Otherwise find the highest watched non-special episode, and pick the next unwatched playable episode
      const lastWatched = this.db
        .prepare(
          `SELECT e.episode_number, e.thumbnail_path, sn.season_number, sn.id AS season_id
           FROM episodes e
           JOIN seasons sn ON sn.id = e.season_id
           WHERE sn.series_id = ?
             AND e.watch_state = 'watched'
             AND e.is_special = 0
           ORDER BY CASE WHEN sn.season_number = 0 THEN 999 ELSE sn.season_number END DESC, e.episode_number DESC
           LIMIT 1`
        )
        .get(sr.series_id) as
        | { episode_number: number; thumbnail_path: string | null; season_number: number; season_id: number }
        | undefined

      if (!lastWatched) continue

      const nextEp = this.db
        .prepare(
          `SELECT e.*, sn.title AS season_title, sn.season_number, sn.cover_path AS sn_cover, sn.backdrop_path AS sn_backdrop
           FROM episodes e
           JOIN seasons sn ON sn.id = e.season_id
           WHERE sn.series_id = ?
             AND e.watch_state = 'unwatched'
             AND e.is_special = 0
             AND EXISTS(SELECT 1 FROM media_files mf WHERE mf.episode_id = e.id)
             AND (
               sn.season_number > ?
               OR (sn.season_number = ? AND e.episode_number > ?)
             )
           ORDER BY CASE WHEN sn.season_number = 0 THEN 999 ELSE sn.season_number END ASC, e.episode_number ASC
           LIMIT 1`
        )
        .get(
          sr.series_id,
          lastWatched.season_number,
          lastWatched.season_number,
          lastWatched.episode_number
        ) as Record<string, unknown> | undefined

      if (nextEp) {
        items.push({
          seriesId: sr.series_id,
          seasonId: nextEp.season_id as number,
          episodeId: nextEp.id as number,
          seriesTitle: sr.canonical_title,
          seasonTitle: nextEp.season_title as string,
          seasonNumber: nextEp.season_number as number,
          episodeNumber: Number(nextEp.episode_number),
          episodeTitle: (nextEp.title_cn as string) || (nextEp.title as string) || `第 ${nextEp.episode_number} 话`,
          thumbnailUrl:
            toMediaUrl(nextEp.thumbnail_path as string | null) ||
            toMediaUrl((nextEp.sn_backdrop as string | null) || sr.backdrop_path) ||
            toMediaUrl(lastWatched.thumbnail_path),
          coverUrl: toMediaUrl((nextEp.sn_cover as string | null) || sr.cover_path),
          backdropUrl: toMediaUrl((nextEp.sn_backdrop as string | null) || sr.backdrop_path),
          lastPositionSeconds: 0,
          durationSeconds: Number(nextEp.duration_seconds || 0),
          progressPercent: 0,
          isNextUnwatched: true,
          updatedAt: Number(sr.last_active)
        })
      }
    }

    return items
  }

  getDashboard(): DashboardPayload {
    const series = this.getAllSeriesSummaries()
    const continueWatching = this.getContinueWatching()

    // Featured: prioritize watching/recent series with artwork
    const featured = [...series]
      .sort((a, b) => {
        const aWatching = a.collectionStatus === 3 || a.inProgressEpisodes > 0 ? 1 : 0
        const bWatching = b.collectionStatus === 3 || b.inProgressEpisodes > 0 ? 1 : 0
        if (aWatching !== bWatching) return bWatching - aWatching
        const aBackdrop = a.backdropUrl ? 1 : 0
        const bBackdrop = b.backdropUrl ? 1 : 0
        if (aBackdrop !== bBackdrop) return bBackdrop - aBackdrop
        return b.updatedAt - a.updatedAt
      })
      .slice(0, 5)

    const unmatchedRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM unmatched_items WHERE ignored = 0')
      .get() as { cnt: number }

    const syncRow = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM sync_queue WHERE status IN ('pending', 'failed')")
      .get() as { cnt: number }

    return {
      featured,
      continueWatching,
      series,
      unmatchedCount: unmatchedRow.cnt || 0,
      pendingSyncCount: syncRow.cnt || 0
    }
  }

  getSeriesDetail(seriesId: number): SeriesDetail | null {
    const s = this.db.prepare('SELECT * FROM series WHERE id = ?').get(seriesId) as Record<string, unknown> | undefined
    if (!s) return null

    const seasonRows = this.db
      .prepare(
        `SELECT * FROM seasons
         WHERE series_id = ?
         ORDER BY CASE WHEN season_number = 0 THEN 999 ELSE season_number END ASC, id ASC`
      )
      .all(seriesId) as Array<Record<string, unknown>>

    const seasons: SeasonDetail[] = seasonRows.map((sn) => {
      const seasonId = sn.id as number
      const epRows = this.db
        .prepare(
          `SELECT * FROM episodes
           WHERE season_id = ?
           ORDER BY is_special ASC, sort_order ASC, episode_number ASC`
        )
        .all(seasonId) as Array<Record<string, unknown>>

      const fileRows = this.db
        .prepare('SELECT * FROM media_files WHERE season_id = ? ORDER BY id ASC')
        .all(seasonId) as Array<Record<string, unknown>>

      const filesByEpisode = new Map<number, MediaFileItem[]>()
      for (const f of fileRows) {
        const epId = f.episode_id as number
        const list = filesByEpisode.get(epId) ?? []
        list.push({
          id: f.id as number,
          episodeId: epId,
          filePath: f.file_path as string,
          fileName: f.file_name as string,
          fileSize: Number(f.file_size || 0),
          mtimeMs: Number(f.mtime_ms || 0),
          rawEpisodeNumber: Number(f.raw_episode_number),
          versionTag: f.version_tag as string,
          subgroup: f.subgroup as string,
          subtitlePaths: safeJsonParse<string[]>(f.subtitle_paths_json, [])
        })
        filesByEpisode.set(epId, list)
      }

      const episodes: EpisodeItem[] = epRows
        .map((e) => {
          const epId = e.id as number
          const files = filesByEpisode.get(epId) ?? []
          return {
            id: epId,
            seasonId,
            episodeNumber: Number(e.episode_number),
            sortOrder: Number(e.sort_order),
            isSpecial: (e.is_special as number) === 1,
            bgmEpisodeId: (e.bgm_episode_id as number | null) ?? null,
            title: e.title as string,
            titleCn: e.title_cn as string,
            airDate: e.air_date as string,
            durationSeconds: Number(e.duration_seconds || 0),
            watchState: (e.watch_state as WatchState) || 'unwatched',
            lastPositionSeconds: Number(e.last_position_seconds || 0),
            progressPercent: Number(e.progress_percent || 0),
            watchedAt: (e.watched_at as number | null) ?? null,
            bgmSynced: (e.bgm_synced as number) === 1,
            thumbnailUrl: toMediaUrl(e.thumbnail_path as string | null),
            preferredFileId: (e.preferred_file_id as number | null) ?? (files[0]?.id ?? null),
            files
          }
        })
        .filter((e) => e.files.length > 0 || e.bgmEpisodeId !== null || e.watchState !== 'unwatched')

      const watchedCount = episodes.filter((e) => !e.isSpecial && e.watchState === 'watched').length
      const normalEpCount = episodes.filter((e) => !e.isSpecial).length

      return {
        id: seasonId,
        seriesId,
        seasonNumber: Number(sn.season_number),
        seasonType: (sn.season_type as SeasonKind) || 'tv',
        title: sn.title as string,
        originalTitle: sn.original_title as string,
        summary: sn.summary as string,
        bgmSubjectId: (sn.bgm_subject_id as number | null) ?? null,
        tmdbId: (sn.tmdb_id as number | null) ?? null,
        episodeOffset: Number(sn.episode_offset || 0),
        totalEpisodes: Math.max(Number(sn.total_episodes || 0), normalEpCount),
        watchedEpisodes: watchedCount,
        airDate: sn.air_date as string,
        rating: Number(sn.rating || 0),
        coverUrl: toMediaUrl((sn.cover_path as string | null) || (s.cover_path as string | null)),
        backdropUrl: toMediaUrl((sn.backdrop_path as string | null) || (s.backdrop_path as string | null)),
        collectionStatus: (sn.collection_status as BangumiCollectionType) || 0,
        folderPath: sn.folder_path as string,
        matchSource: (sn.match_source as MatchSource) || 'local',
        lastSyncedAt: (sn.last_synced_at as number | null) ?? null,
        episodes
      }
    })

    const coverPath =
      (s.cover_path as string | null) ||
      (seasonRows.find((x) => x.cover_path)?.cover_path as string | null) ||
      null
    const backdropPath =
      (s.backdrop_path as string | null) ||
      (seasonRows.find((x) => x.backdrop_path)?.backdrop_path as string | null) ||
      null

    return {
      id: seriesId,
      canonicalTitle: s.canonical_title as string,
      originalTitle: s.original_title as string,
      summary: (s.summary as string) || seasons.find((x) => x.summary)?.summary || '',
      coverUrl: toMediaUrl(coverPath),
      backdropUrl: toMediaUrl(backdropPath),
      year: s.year as string,
      rating: Number(s.rating || 0) || seasons[0]?.rating || 0,
      tags: safeJsonParse<string[]>(s.tags_json, []),
      seasons
    }
  }

  // ---- Playback & Watch Progress ----
  getPlayableQueue(episodeId: number, explicitFileId?: number, includeSubsequent = true): Array<{
    episodeId: number
    seasonId: number
    seriesId: number
    seriesTitle: string
    seasonTitle: string
    seasonNumber: number
    episodeNumber: number
    episodeTitle: string
    lastPositionSeconds: number
    watchState: WatchState
    file: MediaFileItem
  }> {
    const targetEp = this.db
      .prepare(
        `SELECT e.*, sn.series_id, sn.title AS season_title, sn.season_number, s.canonical_title AS series_title
         FROM episodes e
         JOIN seasons sn ON sn.id = e.season_id
         JOIN series s ON s.id = sn.series_id
         WHERE e.id = ?`
      )
      .get(episodeId) as Record<string, unknown> | undefined
    if (!targetEp) return []

    const seasonId = targetEp.season_id as number
    const candidateEpisodes = includeSubsequent
      ? (this.db
          .prepare(
            `SELECT e.*
             FROM episodes e
             WHERE e.season_id = ?
               AND e.is_special = ?
               AND e.sort_order >= ?
             ORDER BY e.sort_order ASC, e.episode_number ASC`
          )
          .all(seasonId, targetEp.is_special as number, targetEp.sort_order as number) as Array<Record<string, unknown>>)
      : [targetEp]

    const result: Array<{
      episodeId: number
      seasonId: number
      seriesId: number
      seriesTitle: string
      seasonTitle: string
      seasonNumber: number
      episodeNumber: number
      episodeTitle: string
      lastPositionSeconds: number
      watchState: WatchState
      file: MediaFileItem
    }> = []

    for (const ep of candidateEpisodes) {
      const epId = ep.id as number
      const files = this.db
        .prepare('SELECT * FROM media_files WHERE episode_id = ? ORDER BY id ASC')
        .all(epId) as Array<Record<string, unknown>>

      const existingFiles = files.filter((f) => {
        const fp = f.file_path as string
        return isCloudPath(fp) || fs.existsSync(fp)
      })
      if (existingFiles.length === 0) continue

      let chosenRaw = existingFiles[0]
      if (epId === episodeId && explicitFileId) {
        chosenRaw = existingFiles.find((f) => f.id === explicitFileId) ?? chosenRaw
      } else if (ep.preferred_file_id) {
        chosenRaw = existingFiles.find((f) => f.id === ep.preferred_file_id) ?? chosenRaw
      }

      result.push({
        episodeId: epId,
        seasonId,
        seriesId: targetEp.series_id as number,
        seriesTitle: targetEp.series_title as string,
        seasonTitle: targetEp.season_title as string,
        seasonNumber: Number(targetEp.season_number),
        episodeNumber: Number(ep.episode_number),
        episodeTitle: (ep.title_cn as string) || (ep.title as string) || `第 ${ep.episode_number} 话`,
        lastPositionSeconds: Number(ep.last_position_seconds || 0),
        watchState: (ep.watch_state as WatchState) || 'unwatched',
        file: {
          id: chosenRaw.id as number,
          episodeId: epId,
          filePath: chosenRaw.file_path as string,
          fileName: chosenRaw.file_name as string,
          fileSize: Number(chosenRaw.file_size || 0),
          mtimeMs: Number(chosenRaw.mtime_ms || 0),
          rawEpisodeNumber: Number(chosenRaw.raw_episode_number),
          versionTag: chosenRaw.version_tag as string,
          subgroup: chosenRaw.subgroup as string,
          subtitlePaths: safeJsonParse<string[]>(chosenRaw.subtitle_paths_json, [])
        }
      })
    }

    return result
  }

  recordPlaybackProgress(input: {
    episodeId: number
    filePath: string
    positionSeconds: number
    durationSeconds: number
    thumbnailPath?: string | null
    completionThreshold: number
    updateHistory?: boolean
  }): ProgressUpdateResult | null {
    const row = this.db
      .prepare(
        `SELECT e.*, sn.series_id, sn.bgm_subject_id, sn.collection_status, sn.total_episodes, s.canonical_title
         FROM episodes e
         JOIN seasons sn ON sn.id = e.season_id
         JOIN series s ON s.id = sn.series_id
         WHERE e.id = ?`
      )
      .get(input.episodeId) as Record<string, unknown> | undefined
    if (!row) return null

    const now = Date.now()
    const seasonId = row.season_id as number
    const seriesId = row.series_id as number
    const prevWatchState = (row.watch_state as WatchState) || 'unwatched'

    const priorWatchedOrInProgressRow = this.db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM episodes WHERE season_id = ? AND watch_state IN ('in_progress', 'watched')"
      )
      .get(seasonId) as { cnt: number }
    const hadPriorActivityInSeason = (priorWatchedOrInProgressRow.cnt || 0) > 0

    const dur = input.durationSeconds > 0 ? input.durationSeconds : Number(row.duration_seconds || 0)
    const pos = Math.max(0, input.positionSeconds)
    const pct = dur > 0 ? Math.min(100, Math.max(0, (pos / dur) * 100)) : Number(row.progress_percent || 0)

    let nextState: WatchState = prevWatchState
    let watchedAt = (row.watched_at as number | null) ?? null

    if (pct >= input.completionThreshold) {
      nextState = 'watched'
      if (!watchedAt) watchedAt = now
    } else if (prevWatchState === 'unwatched' && pos >= 5) {
      nextState = 'in_progress'
    }

    const newlyWatched = prevWatchState !== 'watched' && nextState === 'watched'
    const firstWatchInSeason = !hadPriorActivityInSeason && nextState !== 'unwatched'

    const thumbToStore =
      input.thumbnailPath && fs.existsSync(input.thumbnailPath)
        ? input.thumbnailPath
        : (row.thumbnail_path as string | null)

    this.db
      .prepare(
        `UPDATE episodes SET
           duration_seconds = CASE WHEN ? > 0 THEN ? ELSE duration_seconds END,
           last_position_seconds = ?,
           progress_percent = ?,
           watch_state = ?,
           watched_at = ?,
           thumbnail_path = ?,
           updated_at = ?
         WHERE id = ?`
      )
      .run(dur, dur, pos, Number(pct.toFixed(1)), nextState, watchedAt, thumbToStore, now, input.episodeId)

    this.db.prepare('UPDATE series SET updated_at = ? WHERE id = ?').run(now, seriesId)

    if (input.updateHistory !== false && (pos >= 3 || newlyWatched)) {
      const recent = this.db
        .prepare(
          'SELECT id FROM watch_history WHERE episode_id = ? AND played_at > ? ORDER BY played_at DESC LIMIT 1'
        )
        .get(input.episodeId, now - 2 * 3600 * 1000) as { id: number } | undefined

      if (recent) {
        this.db
          .prepare(
            `UPDATE watch_history SET
               file_path = ?,
               position_seconds = ?,
               duration_seconds = ?,
               progress_percent = ?,
               completed = CASE WHEN completed = 1 OR ? = 1 THEN 1 ELSE 0 END,
               played_at = ?
             WHERE id = ?`
          )
          .run(
            input.filePath,
            pos,
            dur,
            Number(pct.toFixed(1)),
            nextState === 'watched' ? 1 : 0,
            now,
            recent.id
          )
      } else {
        this.db
          .prepare(
            `INSERT INTO watch_history (
               series_id, season_id, episode_id, file_path, position_seconds,
               duration_seconds, progress_percent, completed, played_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            seriesId,
            seasonId,
            input.episodeId,
            input.filePath,
            pos,
            dur,
            Number(pct.toFixed(1)),
            nextState === 'watched' ? 1 : 0,
            now
          )
      }
    }

    // Check if all normal episodes in this season are now watched
    const epCompletion = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_normal,
           SUM(CASE WHEN watch_state = 'watched' THEN 1 ELSE 0 END) AS watched_normal
         FROM episodes
         WHERE season_id = ? AND is_special = 0`
      )
      .get(seasonId) as { total_normal: number; watched_normal: number | null }

    const seasonExpectedTotal = Math.max(
      Number(row.total_episodes || 0),
      epCompletion.total_normal || 0
    )
    const allNormalEpisodesWatched =
      newlyWatched &&
      seasonExpectedTotal > 0 &&
      (epCompletion.watched_normal || 0) >= seasonExpectedTotal

    return {
      newlyWatched,
      firstWatchInSeason,
      allNormalEpisodesWatched,
      seasonId,
      seriesId,
      bgmSubjectId: (row.bgm_subject_id as number | null) ?? null,
      bgmEpisodeId: (row.bgm_episode_id as number | null) ?? null,
      episodeNumber: Number(row.episode_number),
      isSpecial: (row.is_special as number) === 1,
      seasonCollectionStatus: (row.collection_status as BangumiCollectionType) || 0,
      seriesTitle: row.canonical_title as string
    }
  }

  setEpisodeWatchedManual(episodeId: number, watched: boolean): ProgressUpdateResult | null {
    const row = this.db
      .prepare(
        `SELECT e.*, sn.series_id, sn.bgm_subject_id, sn.collection_status, sn.total_episodes, s.canonical_title
         FROM episodes e
         JOIN seasons sn ON sn.id = e.season_id
         JOIN series s ON s.id = sn.series_id
         WHERE e.id = ?`
      )
      .get(episodeId) as Record<string, unknown> | undefined
    if (!row) return null

    const now = Date.now()
    const seasonId = row.season_id as number
    const seriesId = row.series_id as number

    this.db
      .prepare(
        `UPDATE episodes SET
           watch_state = ?,
           progress_percent = ?,
           last_position_seconds = CASE WHEN ? = 1 THEN last_position_seconds ELSE 0 END,
           watched_at = ?,
           bgm_synced = 0,
           updated_at = ?
         WHERE id = ?`
      )
      .run(
        watched ? 'watched' : 'unwatched',
        watched ? 100 : 0,
        watched ? 1 : 0,
        watched ? now : null,
        now,
        episodeId
      )

    this.db.prepare('UPDATE series SET updated_at = ? WHERE id = ?').run(now, seriesId)

    const epCompletion = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_normal,
           SUM(CASE WHEN watch_state = 'watched' THEN 1 ELSE 0 END) AS watched_normal
         FROM episodes
         WHERE season_id = ? AND is_special = 0`
      )
      .get(seasonId) as { total_normal: number; watched_normal: number | null }

    const seasonExpectedTotal = Math.max(
      Number(row.total_episodes || 0),
      epCompletion.total_normal || 0
    )

    return {
      newlyWatched: watched,
      firstWatchInSeason: watched && (epCompletion.watched_normal || 0) === 1,
      allNormalEpisodesWatched:
        watched && seasonExpectedTotal > 0 && (epCompletion.watched_normal || 0) >= seasonExpectedTotal,
      seasonId,
      seriesId,
      bgmSubjectId: (row.bgm_subject_id as number | null) ?? null,
      bgmEpisodeId: (row.bgm_episode_id as number | null) ?? null,
      episodeNumber: Number(row.episode_number),
      isSpecial: (row.is_special as number) === 1,
      seasonCollectionStatus: (row.collection_status as BangumiCollectionType) || 0,
      seriesTitle: row.canonical_title as string
    }
  }

  getWatchHistory(limit = 100): WatchHistoryRecord[] {
    const rows = this.db
      .prepare(
        `SELECT wh.*, s.canonical_title AS series_title, s.cover_path AS series_cover,
                sn.title AS season_title, sn.season_number, sn.cover_path AS season_cover,
                e.episode_number, e.title AS ep_title, e.title_cn AS ep_title_cn, e.thumbnail_path
         FROM watch_history wh
         JOIN series s ON s.id = wh.series_id
         JOIN seasons sn ON sn.id = wh.season_id
         JOIN episodes e ON e.id = wh.episode_id
         ORDER BY wh.played_at DESC
         LIMIT ?`
      )
      .all(limit) as Array<Record<string, unknown>>

    return rows.map((r) => ({
      id: r.id as number,
      seriesId: r.series_id as number,
      seasonId: r.season_id as number,
      episodeId: r.episode_id as number,
      seriesTitle: r.series_title as string,
      seasonTitle: r.season_title as string,
      seasonNumber: Number(r.season_number),
      episodeNumber: Number(r.episode_number),
      episodeTitle:
        (r.ep_title_cn as string) || (r.ep_title as string) || `第 ${r.episode_number} 话`,
      coverUrl: toMediaUrl((r.season_cover as string | null) || (r.series_cover as string | null)),
      thumbnailUrl: toMediaUrl(r.thumbnail_path as string | null),
      filePath: r.file_path as string,
      positionSeconds: Number(r.position_seconds || 0),
      durationSeconds: Number(r.duration_seconds || 0),
      progressPercent: Number(r.progress_percent || 0),
      completed: (r.completed as number) === 1,
      playedAt: Number(r.played_at)
    }))
  }

  // ---- Sync Queue ----
  enqueueSyncTask(input: {
    actionType: 'episode_status' | 'subject_collection'
    bgmSubjectId: number
    bgmEpisodeId?: number | null
    episodeSort?: number | null
    targetStatus: number
    seasonId?: number | null
    episodeId?: number | null
    label: string
  }): number {
    const now = Date.now()
    const existing = this.db
      .prepare(
        `SELECT id FROM sync_queue
         WHERE action_type = ?
           AND bgm_subject_id = ?
           AND COALESCE(bgm_episode_id, -1) = COALESCE(?, -1)
           AND COALESCE(episode_sort, -1) = COALESCE(?, -1)
           AND status IN ('pending', 'failed')
         LIMIT 1`
      )
      .get(
        input.actionType,
        input.bgmSubjectId,
        input.bgmEpisodeId ?? null,
        input.episodeSort ?? null
      ) as { id: number } | undefined

    if (existing) {
      this.db
        .prepare(
          `UPDATE sync_queue SET
             target_status = ?,
             label = ?,
             status = 'pending',
             updated_at = ?
           WHERE id = ?`
        )
        .run(input.targetStatus, input.label, now, existing.id)
      return existing.id
    }

    const res = this.db
      .prepare(
        `INSERT INTO sync_queue (
           action_type, bgm_subject_id, bgm_episode_id, episode_sort, target_status,
           season_id, episode_id, label, status, retry_count, last_error, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, '', ?, ?)`
      )
      .run(
        input.actionType,
        input.bgmSubjectId,
        input.bgmEpisodeId ?? null,
        input.episodeSort ?? null,
        input.targetStatus,
        input.seasonId ?? null,
        input.episodeId ?? null,
        input.label,
        now,
        now
      )
    return Number(res.lastInsertRowid)
  }

  getPendingSyncTasks(): SyncQueueRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM sync_queue
         WHERE status IN ('pending', 'failed')
         ORDER BY created_at ASC`
      )
      .all() as Array<Record<string, unknown>>
    return rows.map((r) => this.mapSyncRow(r))
  }

  getSyncQueueList(limit = 100): SyncQueueRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM sync_queue
         ORDER BY CASE WHEN status != 'done' THEN 0 ELSE 1 END ASC, updated_at DESC
         LIMIT ?`
      )
      .all(limit) as Array<Record<string, unknown>>
    return rows.map((r) => this.mapSyncRow(r))
  }

  markSyncTaskDone(id: number, episodeId?: number | null): void {
    const now = Date.now()
    this.db
      .prepare("UPDATE sync_queue SET status = 'done', last_error = '', updated_at = ? WHERE id = ?")
      .run(now, id)
    if (episodeId) {
      this.db.prepare('UPDATE episodes SET bgm_synced = 1 WHERE id = ?').run(episodeId)
    }
  }

  markSyncTaskFailed(id: number, errorMessage: string): void {
    this.db
      .prepare(
        "UPDATE sync_queue SET status = 'failed', retry_count = retry_count + 1, last_error = ?, updated_at = ? WHERE id = ?"
      )
      .run(errorMessage.slice(0, 500), Date.now(), id)
  }

  clearFailedSyncQueue(): void {
    this.db.prepare("DELETE FROM sync_queue WHERE status = 'failed'").run()
  }

  private mapSyncRow(r: Record<string, unknown>): SyncQueueRecord {
    return {
      id: r.id as number,
      actionType: r.action_type as 'episode_status' | 'subject_collection',
      bgmSubjectId: Number(r.bgm_subject_id),
      bgmEpisodeId: (r.bgm_episode_id as number | null) ?? null,
      episodeSort: (r.episode_sort as number | null) ?? null,
      targetStatus: Number(r.target_status),
      seasonId: (r.season_id as number | null) ?? null,
      episodeId: (r.episode_id as number | null) ?? null,
      label: r.label as string,
      status: r.status as 'pending' | 'failed' | 'done',
      retryCount: Number(r.retry_count || 0),
      lastError: r.last_error as string,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    }
  }

  // ---- Unmatched Queue ----
  upsertUnmatchedFolder(input: {
    folderPath: string
    guessedTitle: string
    guessedSeason: number
    sampleFiles: string[]
    fileCount: number
    reason: string
    candidates: BangumiSearchCandidate[]
  }): void {
    const existing = this.db
      .prepare('SELECT id, ignored FROM unmatched_items WHERE folder_path = ?')
      .get(input.folderPath) as { id: number; ignored: number } | undefined

    if (existing) {
      if (existing.ignored === 1) return
      this.db
        .prepare(
          `UPDATE unmatched_items SET
             guessed_title = ?,
             guessed_season = ?,
             sample_files_json = ?,
             file_count = ?,
             reason = ?,
             candidates_json = ?
           WHERE id = ?`
        )
        .run(
          input.guessedTitle,
          input.guessedSeason,
          JSON.stringify(input.sampleFiles.slice(0, 6)),
          input.fileCount,
          input.reason,
          JSON.stringify(input.candidates.slice(0, 8)),
          existing.id
        )
      return
    }

    this.db
      .prepare(
        `INSERT INTO unmatched_items (
           folder_path, guessed_title, guessed_season, sample_files_json,
           file_count, reason, candidates_json, ignored, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(
        input.folderPath,
        input.guessedTitle,
        input.guessedSeason,
        JSON.stringify(input.sampleFiles.slice(0, 6)),
        input.fileCount,
        input.reason,
        JSON.stringify(input.candidates.slice(0, 8)),
        Date.now()
      )
  }

  getUnmatchedList(): UnmatchedRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM unmatched_items WHERE ignored = 0 ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>

    return rows.map((r) => ({
      id: r.id as number,
      folderPath: r.folder_path as string,
      guessedTitle: r.guessed_title as string,
      guessedSeason: Number(r.guessed_season || 1),
      sampleFiles: safeJsonParse<string[]>(r.sample_files_json, []),
      fileCount: Number(r.file_count || 0),
      reason: r.reason as string,
      candidates: safeJsonParse<BangumiSearchCandidate[]>(r.candidates_json, []),
      createdAt: Number(r.created_at)
    }))
  }

  getUnmatchedById(id: number): UnmatchedRecord | null {
    const r = this.db
      .prepare('SELECT * FROM unmatched_items WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined
    if (!r) return null
    return {
      id: r.id as number,
      folderPath: r.folder_path as string,
      guessedTitle: r.guessed_title as string,
      guessedSeason: Number(r.guessed_season || 1),
      sampleFiles: safeJsonParse<string[]>(r.sample_files_json, []),
      fileCount: Number(r.file_count || 0),
      reason: r.reason as string,
      candidates: safeJsonParse<BangumiSearchCandidate[]>(r.candidates_json, []),
      createdAt: Number(r.created_at)
    }
  }

  deleteUnmatchedByFolder(folderPath: string): void {
    this.db.prepare('DELETE FROM unmatched_items WHERE folder_path = ?').run(folderPath)
  }

  ignoreUnmatched(id: number): void {
    this.db.prepare('UPDATE unmatched_items SET ignored = 1 WHERE id = ?').run(id)
  }
}

let singletonDb: AppDatabase | null = null

export function getDatabase(): AppDatabase {
  if (!singletonDb) {
    singletonDb = new AppDatabase()
  }
  return singletonDb
}
