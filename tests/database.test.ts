import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/main/db/database'
import { BangumiSyncEngine } from '../src/main/services/syncEngine'

describe('AppDatabase & BangumiSyncEngine Integration', () => {
  let tmpDir: string
  let db: AppDatabase

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anishelf-test-'))
    process.env.ANISHELF_DATA_DIR = tmpDir
    db = new AppDatabase(path.join(tmpDir, 'test.db'))
  })

  afterEach(() => {
    db.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('merges multiple seasons into one Series card and applies episodeOffset accurately', () => {
    const seriesId = db.findOrCreateSeries({
      groupKey: 'frieren',
      canonicalTitle: '葬送的芙莉莲',
      year: '2023',
      rating: 8.8
    })

    const s1Id = db.upsertSeason({
      seriesId,
      seasonNumber: 1,
      seasonType: 'tv',
      title: 'Season 1',
      bgmSubjectId: 400602,
      totalEpisodes: 2,
      folderPath: path.join(tmpDir, 's1'),
      matchSource: 'bangumi'
    })

    const s2Id = db.upsertSeason({
      seriesId,
      seasonNumber: 2,
      seasonType: 'tv',
      title: 'Season 2',
      bgmSubjectId: 500001,
      episodeOffset: 0,
      totalEpisodes: 2,
      folderPath: path.join(tmpDir, 's2'),
      matchSource: 'bangumi'
    })

    // Create dummy video files on disk so getContinueWatching sees them as playable
    const f1 = path.join(tmpDir, 'ep01.mkv')
    const f2 = path.join(tmpDir, 'ep02.mkv')
    const f13 = path.join(tmpDir, 'ep13.mkv')
    for (const f of [f1, f2, f13]) fs.writeFileSync(f, 'dummy')

    db.upsertMediaFile({
      seasonId: s1Id,
      filePath: f1,
      fileName: 'ep01.mkv',
      fileSize: 100,
      mtimeMs: Date.now(),
      rawEpisodeNumber: 1,
      isSpecial: false,
      versionTag: '',
      subgroup: 'Sub',
      subtitlePaths: []
    })
    db.upsertMediaFile({
      seasonId: s1Id,
      filePath: f2,
      fileName: 'ep02.mkv',
      fileSize: 100,
      mtimeMs: Date.now(),
      rawEpisodeNumber: 2,
      isSpecial: false,
      versionTag: 'v2',
      subgroup: 'Sub',
      subtitlePaths: []
    })

    // Season 2 raw file numbered 13 -> apply offset -12 -> becomes Episode 1!
    db.upsertMediaFile({
      seasonId: s2Id,
      filePath: f13,
      fileName: 'ep13.mkv',
      fileSize: 100,
      mtimeMs: Date.now(),
      rawEpisodeNumber: 13,
      isSpecial: false,
      versionTag: '',
      subgroup: 'Sub',
      subtitlePaths: []
    })
    db.applySeasonOffset(s2Id, -12)

    const detail = db.getSeriesDetail(seriesId)!
    expect(detail.seasons).toHaveLength(2)
    expect(detail.seasons[1].episodeOffset).toBe(-12)
    expect(detail.seasons[1].episodes[0].episodeNumber).toBe(1)

    const summaries = db.getAllSeriesSummaries()
    expect(summaries).toHaveLength(1)
    expect(summaries[0].seasonCount).toBe(2)
  })

  it('tracks continueWatching (1 per series) and enqueues smart Bangumi status transitions', () => {
    const seriesId = db.findOrCreateSeries({
      groupKey: 'hibike',
      canonicalTitle: '吹响！悠风号'
    })
    const s1Id = db.upsertSeason({
      seriesId,
      seasonNumber: 1,
      seasonType: 'tv',
      title: 'Season 1',
      bgmSubjectId: 115908,
      totalEpisodes: 2,
      folderPath: tmpDir,
      matchSource: 'bangumi'
    })

    const f1 = path.join(tmpDir, 'h01.mkv')
    const f2 = path.join(tmpDir, 'h02.mkv')
    fs.writeFileSync(f1, 'video1')
    fs.writeFileSync(f2, 'video2')

    const { episodeId: ep1Id } = db.upsertMediaFile({
      seasonId: s1Id,
      filePath: f1,
      fileName: 'h01.mkv',
      fileSize: 1000,
      mtimeMs: Date.now(),
      rawEpisodeNumber: 1,
      isSpecial: false,
      versionTag: '',
      subgroup: '',
      subtitlePaths: []
    })
    const { episodeId: ep2Id } = db.upsertMediaFile({
      seasonId: s1Id,
      filePath: f2,
      fileName: 'h02.mkv',
      fileSize: 1000,
      mtimeMs: Date.now(),
      rawEpisodeNumber: 2,
      isSpecial: false,
      versionTag: '',
      subgroup: '',
      subtitlePaths: []
    })

    const syncEngine = new BangumiSyncEngine(db)

    // 1. Mid-episode pause at 50% -> Continue Watching points to EP 1 (in_progress), smart status -> 3 (在看)
    const out1 = db.recordPlaybackProgress({
      episodeId: ep1Id,
      filePath: f1,
      positionSeconds: 720,
      durationSeconds: 1440,
      completionThreshold: 85
    })
    syncEngine.handleProgressOutcome(out1)

    let cw = db.getContinueWatching()
    expect(cw).toHaveLength(1)
    expect(cw[0].episodeId).toBe(ep1Id)
    expect(cw[0].isNextUnwatched).toBe(false)

    let detail = db.getSeriesDetail(seriesId)!
    expect(detail.seasons[0].collectionStatus).toBe(3) // Auto switched to "在看"!

    // 2. Finish EP 1 at 90% -> Continue Watching automatically advances to EP 2 (isNextUnwatched: true)!
    const out2 = db.recordPlaybackProgress({
      episodeId: ep1Id,
      filePath: f1,
      positionSeconds: 1300,
      durationSeconds: 1440,
      completionThreshold: 85
    })
    syncEngine.handleProgressOutcome(out2)

    cw = db.getContinueWatching()
    expect(cw).toHaveLength(1)
    expect(cw[0].episodeId).toBe(ep2Id)
    expect(cw[0].isNextUnwatched).toBe(true)

    // 3. Finish final EP 2 at 92% -> Season smart status transitions to 2 ("看过") & Continue Watching clears!
    const out3 = db.recordPlaybackProgress({
      episodeId: ep2Id,
      filePath: f2,
      positionSeconds: 1350,
      durationSeconds: 1440,
      completionThreshold: 85
    })
    syncEngine.handleProgressOutcome(out3)

    cw = db.getContinueWatching()
    expect(cw).toHaveLength(0)

    detail = db.getSeriesDetail(seriesId)!
    expect(detail.seasons[0].collectionStatus).toBe(2) // Auto switched to "看过"!

    // Pending offline sync queue has the collection transition + 2 episode check-ins ready
    const queue = db.getPendingSyncTasks()
    expect(queue.length).toBeGreaterThanOrEqual(3)
  })

  it('prunes stale files, empty seasons and orphan series after moving or deleting a folder while preserving watch progress', () => {
    const oldDir = path.join(tmpDir, 'old-lib', 'Frieren', 'Season 1')
    const newDir = path.join(tmpDir, 'new-lib', 'Frieren', 'Season 1')
    fs.mkdirSync(oldDir, { recursive: true })
    fs.mkdirSync(newDir, { recursive: true })

    const oldFile = path.join(oldDir, 'ep01.mkv')
    const newFile = path.join(newDir, 'ep01.mkv')
    fs.writeFileSync(oldFile, 'video')

    const seriesId = db.findOrCreateSeries({
      groupKey: 'frieren-move',
      canonicalTitle: '葬送的芙莉莲'
    })
    const oldSeasonId = db.upsertSeason({
      seriesId,
      seasonNumber: 1,
      seasonType: 'tv',
      title: 'Season 1',
      bgmSubjectId: 400602,
      folderPath: oldDir,
      matchSource: 'bangumi'
    })
    const { episodeId: oldEpId } = db.upsertMediaFile({
      seasonId: oldSeasonId,
      filePath: oldFile,
      fileName: 'ep01.mkv',
      fileSize: 500,
      mtimeMs: Date.now(),
      rawEpisodeNumber: 1,
      isSpecial: false,
      versionTag: '',
      subgroup: '',
      subtitlePaths: []
    })

    // Record watch progress on the old path
    db.recordPlaybackProgress({
      episodeId: oldEpId,
      filePath: oldFile,
      positionSeconds: 1300,
      durationSeconds: 1440,
      completionThreshold: 85
    })

    // Simulate moving file from oldDir -> newDir
    fs.renameSync(oldFile, newFile)

    // Rescan prunes missing old file, adds new season, then prunes empty old season while migrating progress
    db.pruneDeletedFiles([path.join(tmpDir, 'new-lib')])
    const newSeasonId = db.upsertSeason({
      seriesId,
      seasonNumber: 1,
      seasonType: 'tv',
      title: 'Season 1',
      bgmSubjectId: 400602,
      folderPath: newDir,
      matchSource: 'bangumi'
    })
    db.upsertMediaFile({
      seasonId: newSeasonId,
      filePath: newFile,
      fileName: 'ep01.mkv',
      fileSize: 500,
      mtimeMs: Date.now(),
      rawEpisodeNumber: 1,
      isSpecial: false,
      versionTag: '',
      subgroup: '',
      subtitlePaths: []
    })
    db.pruneEmptySeasonsAndOrphans()

    const detail = db.getSeriesDetail(seriesId)!
    expect(detail.seasons).toHaveLength(1)
    expect(detail.seasons[0].id).toBe(newSeasonId)
    expect(detail.seasons[0].folderPath).toBe(newDir)
    expect(detail.seasons[0].episodes).toHaveLength(1)
    expect(detail.seasons[0].episodes[0].watchState).toBe('watched')
    expect(detail.seasons[0].episodes[0].lastPositionSeconds).toBe(1300)

    // Now delete the moved file completely -> entire empty season and orphan series should be cleaned up
    fs.unlinkSync(newFile)
    db.pruneDeletedFiles([path.join(tmpDir, 'new-lib')])
    db.pruneEmptySeasonsAndOrphans()

    expect(db.getSeriesDetail(seriesId)).toBeNull()
    expect(db.getAllSeriesSummaries()).toHaveLength(0)
  })

  it('propagates manual tmdbId updates across all seasons of a multi-season series', () => {
    const seriesId = db.findOrCreateSeries({
      groupKey: 'frieren-tmdb',
      canonicalTitle: '葬送的芙莉莲'
    })
    db.upsertSeason({
      seriesId,
      seasonNumber: 1,
      seasonType: 'tv',
      title: 'Season 1',
      folderPath: path.join(tmpDir, 's1'),
      matchSource: 'bangumi'
    })
    db.upsertSeason({
      seriesId,
      seasonNumber: 2,
      seasonType: 'tv',
      title: 'Season 2',
      folderPath: path.join(tmpDir, 's2'),
      matchSource: 'bangumi'
    })

    db.updateSeriesMetadataManually(seriesId, {
      canonicalTitle: '葬送的芙莉莲',
      originalTitle: '葬送のフリーレン',
      summary: '测试简介',
      year: '2023',
      rating: 9.2,
      tags: ['奇幻'],
      tmdbId: 209867
    })

    const detail = db.getSeriesDetail(seriesId)!
    expect(detail.seasons).toHaveLength(2)
    expect(detail.seasons[0].tmdbId).toBe(209867)
    expect(detail.seasons[1].tmdbId).toBe(209867)
  })
})
