import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/main/db/database'
import {
  buildOrganizePlan,
  executeOrganizePlan,
  getLastOrganizeJournal,
  renderEpisodeBaseName,
  undoLastOrganize
} from '../src/main/services/organizer'

describe('Library organizer', () => {
  let tmpDir: string
  let libRoot: string
  let db: AppDatabase

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anishelf-org-'))
    libRoot = path.join(tmpDir, 'AnimeLib')
    fs.mkdirSync(libRoot, { recursive: true })
    db = new AppDatabase(path.join(tmpDir, 'test.db'))
    db.updateSettings({ libraryDirs: [libRoot] })
  })

  afterEach(() => {
    db.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('organizes TV series into Title (Year)/Season N/Title (Year)-sxxexx with subtitles and metadata, and only renames movie folders', () => {
    // 1. TV series setup with messy folder, external subtitle, tvshow.nfo and poster.jpg
    const oldSeriesDir = path.join(libRoot, '[LoliHouse] Frieren Raw')
    fs.mkdirSync(oldSeriesDir, { recursive: true })
    const oldEpFile = path.join(oldSeriesDir, '[LoliHouse] Frieren - 01 [1080p].mkv')
    const oldSubFile = path.join(oldSeriesDir, '[LoliHouse] Frieren - 01 [1080p].sc.ass')
    const oldNfoFile = path.join(oldSeriesDir, 'tvshow.nfo')
    const oldPosterFile = path.join(oldSeriesDir, 'poster.jpg')
    fs.writeFileSync(oldEpFile, 'video-data')
    fs.writeFileSync(oldSubFile, 'sub-data')
    fs.writeFileSync(oldNfoFile, '<tvshow><title>葬送的芙莉莲</title></tvshow>')
    fs.writeFileSync(oldPosterFile, Buffer.alloc(1024, 1))

    const tvSeriesId = db.findOrCreateSeries({
      groupKey: 'frieren',
      canonicalTitle: '葬送的芙莉莲',
      year: '2023',
      coverPath: oldPosterFile
    })
    const tvSeasonId = db.upsertSeason({
      seriesId: tvSeriesId,
      seasonNumber: 1,
      seasonType: 'tv',
      title: 'Season 1',
      folderPath: oldSeriesDir,
      matchSource: 'bangumi'
    })
    const { episodeId: tvEpId, fileId: tvFileId } = db.upsertMediaFile({
      seasonId: tvSeasonId,
      filePath: oldEpFile,
      fileName: path.basename(oldEpFile),
      fileSize: 10,
      mtimeMs: Date.now(),
      rawEpisodeNumber: 1,
      isSpecial: false,
      versionTag: '',
      subgroup: 'LoliHouse',
      subtitlePaths: [oldSubFile]
    })
    db.recordPlaybackProgress({
      episodeId: tvEpId,
      filePath: oldEpFile,
      positionSeconds: 500,
      durationSeconds: 1440,
      completionThreshold: 85
    })

    // 2. Movie setup: only folder name should change, video filename stays untouched
    const oldMovieDir = path.join(libRoot, 'Your.Name.1080p.BDRip')
    fs.mkdirSync(oldMovieDir, { recursive: true })
    const oldMovieFile = path.join(oldMovieDir, 'Kimi.no.Na.wa.2016.Remux.mkv')
    fs.writeFileSync(oldMovieFile, 'movie-data')

    const movieSeriesId = db.findOrCreateSeries({
      groupKey: 'yourname',
      canonicalTitle: '你的名字。',
      year: '2016'
    })
    const movieSeasonId = db.upsertSeason({
      seriesId: movieSeriesId,
      seasonNumber: 1,
      seasonType: 'movie',
      title: '你的名字。',
      folderPath: oldMovieDir,
      matchSource: 'bangumi'
    })
    const { fileId: movieFileId } = db.upsertMediaFile({
      seasonId: movieSeasonId,
      filePath: oldMovieFile,
      fileName: path.basename(oldMovieFile),
      fileSize: 10,
      mtimeMs: Date.now(),
      rawEpisodeNumber: 1,
      isSpecial: false,
      versionTag: '',
      subgroup: '',
      subtitlePaths: []
    })

    // Preview
    const settings = db.getSettings()
    const plan = buildOrganizePlan(db, settings)
    expect(plan.conflictCount).toBe(0)
    expect(plan.readyCount).toBe(5) // 1 episode + 1 sub + 2 meta (nfo+poster) + 1 movie folder

    const expectedTvRoot = path.join(libRoot, '葬送的芙莉莲 (2023)')
    const expectedTvEp = path.join(expectedTvRoot, 'Season 1', '[LoliHouse] 葬送的芙莉莲 (2023)-s01e01.mkv')
    const expectedTvSub = path.join(expectedTvRoot, 'Season 1', '[LoliHouse] 葬送的芙莉莲 (2023)-s01e01.sc.ass')
    const expectedMovieDir = path.join(libRoot, '你的名字。 (2016)')
    const expectedMovieFile = path.join(expectedMovieDir, 'Kimi.no.Na.wa.2016.Remux.mkv')

    // Execute
    const execRes = executeOrganizePlan(db, settings)
    expect(execRes.failed).toBe(0)
    expect(execRes.succeeded).toBe(5)

    // Verify filesystem state
    expect(fs.existsSync(expectedTvEp)).toBe(true)
    expect(fs.existsSync(expectedTvSub)).toBe(true)
    expect(fs.existsSync(path.join(expectedTvRoot, 'tvshow.nfo'))).toBe(true)
    expect(fs.existsSync(path.join(expectedTvRoot, 'poster.jpg'))).toBe(true)
    expect(fs.existsSync(oldSeriesDir)).toBe(false)
    expect(fs.existsSync(expectedMovieFile)).toBe(true)
    expect(fs.existsSync(oldMovieDir)).toBe(false)

    // Verify DB consistency
    const tvFileRow = db.db
      .prepare('SELECT file_path, subtitle_paths_json FROM media_files WHERE id = ?')
      .get(tvFileId) as { file_path: string; subtitle_paths_json: string }
    expect(tvFileRow.file_path).toBe(expectedTvEp)
    expect(JSON.parse(tvFileRow.subtitle_paths_json)).toEqual([expectedTvSub])

    const tvSeriesRow = db.db
      .prepare('SELECT cover_path FROM series WHERE id = ?')
      .get(tvSeriesId) as { cover_path: string }
    expect(tvSeriesRow.cover_path).toBe(path.join(expectedTvRoot, 'poster.jpg'))

    const historyRow = db.db
      .prepare('SELECT file_path FROM watch_history WHERE episode_id = ? LIMIT 1')
      .get(tvEpId) as { file_path: string }
    expect(historyRow.file_path).toBe(expectedTvEp)

    const movieFileRow = db.db
      .prepare('SELECT file_path, file_name FROM media_files WHERE id = ?')
      .get(movieFileId) as { file_path: string; file_name: string }
    expect(movieFileRow.file_path).toBe(expectedMovieFile)
    expect(movieFileRow.file_name).toBe('Kimi.no.Na.wa.2016.Remux.mkv')

    // Re-running preview reports everything already compliant
    const afterPlan = buildOrganizePlan(db, settings)
    expect(afterPlan.readyCount).toBe(0)
    expect(afterPlan.conflictCount).toBe(0)

    // Rollback journal is saved and one-click undo restores original filesystem & DB state
    const journal = getLastOrganizeJournal(db)
    expect(journal.hasJournal).toBe(true)
    expect(journal.count).toBe(5)

    const undoRes = undoLastOrganize(db, settings)
    expect(undoRes.failed).toBe(0)
    expect(undoRes.succeeded).toBe(5)
    expect(fs.existsSync(oldEpFile)).toBe(true)
    expect(fs.existsSync(oldSubFile)).toBe(true)
    expect(fs.existsSync(oldNfoFile)).toBe(true)
    expect(fs.existsSync(oldPosterFile)).toBe(true)
    expect(fs.existsSync(oldMovieFile)).toBe(true)
    expect(fs.existsSync(expectedTvRoot)).toBe(false)
    expect(getLastOrganizeJournal(db).hasJournal).toBe(false)

    const revertedTvRow = db.db
      .prepare('SELECT file_path, subtitle_paths_json FROM media_files WHERE id = ?')
      .get(tvFileId) as { file_path: string; subtitle_paths_json: string }
    expect(revertedTvRow.file_path).toBe(oldEpFile)
    expect(JSON.parse(revertedTvRow.subtitle_paths_json)).toEqual([oldSubFile])
  })

  it('supports reordered tokens, custom separators, toggling subgroup, uppercase SxxExx and custom regex extraction', () => {
    const baseNameTrailingGroup = renderEpisodeBaseName({
      rule: {
        tokens: [
          { id: 'title', enabled: true },
          { id: 'year', enabled: true },
          { id: 'episode', enabled: true },
          { id: 'subgroup', enabled: true },
          { id: 'version', enabled: false }
        ],
        episodeCase: 'upper',
        separator: 'auto',
        customRegex: '',
        customRegexTarget: 'subgroup'
      },
      title: '向日葵马戏团 (2026)',
      year: '2026',
      seasonCode: '01',
      episodeCode: '03',
      subgroup: 'LoliHouse',
      version: 'v2',
      originalFileName: '[LoliHouse] Show - 03 v2.mkv'
    })
    expect(baseNameTrailingGroup).toBe('向日葵马戏团 (2026)-S01E03 [LoliHouse]')

    const baseNameDotSep = renderEpisodeBaseName({
      rule: {
        tokens: [
          { id: 'subgroup', enabled: true },
          { id: 'title', enabled: true },
          { id: 'year', enabled: true },
          { id: 'episode', enabled: true },
          { id: 'version', enabled: false }
        ],
        episodeCase: 'lower',
        separator: 'dot',
        customRegex: '',
        customRegexTarget: 'subgroup'
      },
      title: '向日葵马戏团',
      year: '2026',
      seasonCode: '01',
      episodeCode: '03',
      subgroup: 'LoliHouse',
      version: '',
      originalFileName: '[LoliHouse] Show - 03.mkv'
    })
    expect(baseNameDotSep).toBe('[LoliHouse].向日葵马戏团.(2026).s01e03')

    const baseNameNoSubgroup = renderEpisodeBaseName({
      rule: {
        tokens: [
          { id: 'subgroup', enabled: false },
          { id: 'title', enabled: true },
          { id: 'year', enabled: true },
          { id: 'episode', enabled: true },
          { id: 'version', enabled: false }
        ],
        episodeCase: 'lower',
        separator: 'auto',
        customRegex: '',
        customRegexTarget: 'subgroup'
      },
      title: '向日葵马戏团',
      year: '2026',
      seasonCode: '01',
      episodeCode: '03',
      subgroup: 'LoliHouse',
      version: '',
      originalFileName: '[LoliHouse] Show - 03.mkv'
    })
    expect(baseNameNoSubgroup).toBe('向日葵马戏团 (2026)-s01e03')

    const baseNameCustomRegex = renderEpisodeBaseName({
      rule: {
        tokens: [
          { id: 'subgroup', enabled: true },
          { id: 'title', enabled: true },
          { id: 'year', enabled: true },
          { id: 'episode', enabled: true },
          { id: 'version', enabled: true }
        ],
        episodeCase: 'lower',
        separator: 'auto',
        customRegex: '\\{(?<subgroup>[^}]+)\\}',
        customRegexTarget: 'subgroup'
      },
      title: '向日葵马戏团',
      year: '2026',
      seasonCode: '01',
      episodeCode: '05',
      subgroup: '',
      version: '',
      originalFileName: '{CustomSub} Show - 05.mkv',
      compiledRegex: /\{(?<subgroup>[^}]+)\}/i
    })
    expect(baseNameCustomRegex).toBe('[CustomSub] 向日葵马戏团 (2026)-s01e05')
  })

  it('archives loose movie files in a library root into Title (Year)/ subfolders without renaming video files and supports undo', () => {
    const m1Src = path.join(libRoot, 'Armour.Of.God.1986.2160p.mkv')
    const m1Sub = path.join(libRoot, 'Armour.Of.God.1986.2160p.chs.srt')
    const m2Src = path.join(libRoot, '长江七号.CJ7.2008.BD1080P.mkv')
    fs.writeFileSync(m1Src, 'movie-1')
    fs.writeFileSync(m1Sub, 'sub-1')
    fs.writeFileSync(m2Src, 'movie-2')

    const s1 = db.findOrCreateSeries({ groupKey: 'armourofgod', canonicalTitle: '龙兄虎弟', year: '1986' })
    const sn1 = db.upsertSeason({
      seriesId: s1,
      seasonNumber: 1,
      seasonType: 'movie',
      title: '龙兄虎弟',
      folderPath: libRoot,
      matchSource: 'local'
    })
    const { fileId: f1 } = db.upsertMediaFile({
      seasonId: sn1,
      filePath: m1Src,
      fileName: path.basename(m1Src),
      fileSize: 7,
      mtimeMs: Date.now(),
      rawEpisodeNumber: 1,
      isSpecial: false,
      versionTag: '4K',
      subgroup: '',
      subtitlePaths: [m1Sub]
    })

    const s2 = db.findOrCreateSeries({ groupKey: 'cj7', canonicalTitle: '长江七号', year: '2008' })
    const sn2 = db.upsertSeason({
      seriesId: s2,
      seasonNumber: 1,
      seasonType: 'movie',
      title: '长江七号',
      folderPath: libRoot,
      matchSource: 'local'
    })
    db.upsertMediaFile({
      seasonId: sn2,
      filePath: m2Src,
      fileName: path.basename(m2Src),
      fileSize: 7,
      mtimeMs: Date.now(),
      rawEpisodeNumber: 1,
      isSpecial: false,
      versionTag: 'BD',
      subgroup: '',
      subtitlePaths: []
    })

    const settings = db.getSettings()
    const plan = buildOrganizePlan(db, settings)
    expect(plan.conflictCount).toBe(0)
    expect(plan.readyCount).toBe(3) // 2 loose movie files + 1 subtitle

    const execRes = executeOrganizePlan(db, settings)
    expect(execRes.failed).toBe(0)
    expect(execRes.succeeded).toBe(3)

    const m1Dest = path.join(libRoot, '龙兄虎弟 (1986)', 'Armour.Of.God.1986.2160p.mkv')
    const m1SubDest = path.join(libRoot, '龙兄虎弟 (1986)', 'Armour.Of.God.1986.2160p.chs.srt')
    const m2Dest = path.join(libRoot, '长江七号 (2008)', '长江七号.CJ7.2008.BD1080P.mkv')
    expect(fs.existsSync(m1Dest)).toBe(true)
    expect(fs.existsSync(m1SubDest)).toBe(true)
    expect(fs.existsSync(m2Dest)).toBe(true)
    expect(fs.existsSync(m1Src)).toBe(false)

    // DB paths updated cleanly
    const mf1 = db.db
      .prepare('SELECT file_path, subtitle_paths_json FROM media_files WHERE id = ?')
      .get(f1) as { file_path: string; subtitle_paths_json: string }
    expect(mf1.file_path).toBe(m1Dest)
    expect(JSON.parse(mf1.subtitle_paths_json)).toEqual([m1SubDest])

    // Re-preview is fully compliant
    expect(buildOrganizePlan(db, settings).readyCount).toBe(0)

    // Undo restores both loose movie files & subtitle back to root and removes empty subfolders
    const undoRes = undoLastOrganize(db, settings)
    expect(undoRes.failed).toBe(0)
    expect(undoRes.succeeded).toBe(3)
    expect(fs.existsSync(m1Src)).toBe(true)
    expect(fs.existsSync(m1Sub)).toBe(true)
    expect(fs.existsSync(m2Src)).toBe(true)
    expect(fs.existsSync(path.join(libRoot, '龙兄虎弟 (1986)'))).toBe(false)
    expect(fs.existsSync(path.join(libRoot, '长江七号 (2008)'))).toBe(false)
  })
})
