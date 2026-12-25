import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/main/db/database'
import { writeTvShowNfo } from '../src/main/services/nfo'
import { LibraryScanner } from '../src/main/services/scanner'

describe('LibraryScanner end-to-end offline scanning', () => {
  let tmpDir: string
  let db: AppDatabase

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anishelf-scan-'))
    process.env.ANISHELF_DATA_DIR = path.join(tmpDir, 'data')
    db = new AppDatabase(path.join(tmpDir, 'test.db'))
    // Point external APIs to closed localhost port so tests run 100% offline & fast
    db.updateSettings({
      proxyMode: 'direct',
      bgmApiBase: 'http://127.0.0.1:1',
      tmdbApiBase: 'http://127.0.0.1:1',
      tmdbApiKey: '',
      autoCaptureLocalThumbnails: false
    })
  })

  afterEach(() => {
    db.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('merges multi-season anime folders with tvshow.nfo, local poster, and external subtitles into one Series', async () => {
    const animeRoot = path.join(tmpDir, 'Anime')
    const seriesDir = path.join(animeRoot, '葬送的芙莉莲')
    const s1Dir = path.join(seriesDir, 'Season 1')
    const s2Dir = path.join(seriesDir, 'Season 2')
    const spDir = path.join(seriesDir, 'Specials')
    for (const d of [s1Dir, s2Dir, spDir]) {
      fs.mkdirSync(d, { recursive: true })
    }

    writeTvShowNfo(seriesDir, {
      title: '葬送的芙莉莲',
      originalTitle: '葬送のフリーレン',
      summary: '打倒魔王后的漫长旅途',
      year: '2023',
      rating: 9.1,
      tags: ['奇幻', '治愈']
    })
    const posterPath = path.join(seriesDir, 'poster.jpg')
    fs.writeFileSync(posterPath, Buffer.alloc(1024, 7))

    const ep1 = path.join(s1Dir, '[LoliHouse] Frieren - 01 [1080p].mkv')
    const ep1Sub = path.join(s1Dir, '[LoliHouse] Frieren - 01 [1080p].sc.ass')
    const ncop = path.join(s1Dir, '[LoliHouse] Frieren - NCOP01 [1080p].mkv')
    const s2ep1 = path.join(s2Dir, '[LoliHouse] Frieren - S02E01 [1080p].mkv')
    const sp1 = path.join(spDir, '[LoliHouse] Frieren - SP01 [1080p].mkv')
    for (const f of [ep1, ep1Sub, ncop, s2ep1, sp1]) {
      fs.writeFileSync(f, 'dummy')
    }

    db.updateSettings({ libraryDirs: [animeRoot] })
    const scanner = new LibraryScanner(db)
    const status = await scanner.runScan()

    expect(status.phase).toBe('done')
    expect(status.running).toBe(false)

    const summaries = db.getAllSeriesSummaries()
    expect(summaries).toHaveLength(1)
    expect(summaries[0].canonicalTitle).toBe('葬送的芙莉莲')
    expect(summaries[0].seasonCount).toBe(3)
    expect(summaries[0].coverUrl).toContain(encodeURIComponent(path.resolve(posterPath)))

    const detail = db.getSeriesDetail(summaries[0].id)!
    const season1 = detail.seasons.find((s) => s.seasonNumber === 1)!
    const season2 = detail.seasons.find((s) => s.seasonNumber === 2)!
    const specials = detail.seasons.find((s) => s.seasonNumber === 0)!

    // NCOP bonus clip must be filtered out; external subtitle must be attached to EP 1
    expect(season1.episodes).toHaveLength(1)
    expect(season1.episodes[0].files[0].subtitlePaths).toEqual([path.resolve(ep1Sub)])
    expect(season2.episodes).toHaveLength(1)
    expect(specials.episodes).toHaveLength(1)
    expect(specials.episodes[0].isSpecial).toBe(true)

    // Since tvshow.nfo provided full metadata, nothing should enter unmatched queue
    expect(db.getUnmatchedList()).toHaveLength(0)
  })

  it('separates loose root movies and NFO movie subfolders cleanly without colliding unmatched records', async () => {
    const moviesRoot = path.join(tmpDir, 'Movies')
    const nfoMovieDir = path.join(moviesRoot, '千与千寻 (2001)')
    fs.mkdirSync(nfoMovieDir, { recursive: true })

    // 1. Subfolder movie with tvshow.nfo -> matched offline cleanly
    writeTvShowNfo(nfoMovieDir, {
      title: '千与千寻',
      originalTitle: '千と千尋の神隠し',
      year: '2001',
      rating: 9.4
    })
    fs.writeFileSync(path.join(nfoMovieDir, 'Spirited.Away.2001.1080p.mkv'), 'movie-a')

    // 2. Two loose movies directly in Movies root -> each becomes its own movie season & distinct unmatched record
    const loose1 = path.join(moviesRoot, '长江七号.CJ7.2008.BD1080P.mkv')
    const loose2 = path.join(moviesRoot, 'Armour.Of.God.1986.2160p.mkv')
    fs.writeFileSync(loose1, 'movie-b')
    fs.writeFileSync(loose2, 'movie-c')

    db.updateSettings({ libraryDirs: [moviesRoot] })
    const scanner = new LibraryScanner(db)
    const status = await scanner.runScan()

    expect(status.phase).toBe('done')

    const summaries = db.getAllSeriesSummaries()
    expect(summaries).toHaveLength(3)
    const titles = summaries.map((s) => s.canonicalTitle)
    expect(titles).toContain('千与千寻')
    expect(titles).toContain('长江七号')
    expect(titles).toContain('Armour Of God')

    // Loose movies without NFO/TMDB enter unmatched queue with distinct file paths (never overwriting each other)
    const unmatched = db.getUnmatchedList()
    expect(unmatched).toHaveLength(2)
    const unmatchedPaths = unmatched.map((u) => u.folderPath)
    expect(unmatchedPaths).toContain(path.resolve(loose1))
    expect(unmatchedPaths).toContain(path.resolve(loose2))
  })
})
