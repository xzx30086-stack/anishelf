import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  exportArtworkToSeriesDir,
  readTvShowNfoForFolder,
  writeTvShowNfo
} from '../src/main/services/nfo'

describe('tvshow.nfo read & write', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anishelf-nfo-'))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('writes tvshow.nfo to parent series dir for Season folders and parses it back with local artwork', () => {
    const seasonDir = path.join(tmpDir, 'Frieren', 'Season 1')
    const seriesDir = path.join(tmpDir, 'Frieren')
    fs.mkdirSync(seasonDir, { recursive: true })
    fs.writeFileSync(path.join(seriesDir, 'poster.jpg'), Buffer.alloc(1024, 1))
    fs.writeFileSync(path.join(seriesDir, 'fanart.jpg'), Buffer.alloc(1024, 2))

    const nfoPath = writeTvShowNfo(seasonDir, {
      title: '葬送的芙莉莲 & 旅途',
      originalTitle: '葬送のフリーレン',
      summary: '勇者一行打倒魔王之后的故事 <测试>',
      year: '2023',
      rating: 9.1,
      tags: ['奇幻', '治愈'],
      tmdbId: 209867,
      bgmSubjectId: 400602
    })

    expect(nfoPath).toBe(path.join(seriesDir, 'tvshow.nfo'))
    expect(fs.existsSync(nfoPath)).toBe(true)

    const parsed = readTvShowNfoForFolder(seasonDir)
    expect(parsed).not.toBeNull()
    expect(parsed!.title).toBe('葬送的芙莉莲 & 旅途')
    expect(parsed!.originalTitle).toBe('葬送のフリーレン')
    expect(parsed!.summary).toBe('勇者一行打倒魔王之后的故事 <测试>')
    expect(parsed!.year).toBe('2023')
    expect(parsed!.rating).toBe(9.1)
    expect(parsed!.tags).toEqual(['奇幻', '治愈'])
    expect(parsed!.tmdbId).toBe(209867)
    expect(parsed!.bgmSubjectId).toBe(400602)
    expect(parsed!.localCoverPath).toBe(path.join(seriesDir, 'poster.jpg'))
    expect(parsed!.localBackdropPath).toBe(path.join(seriesDir, 'fanart.jpg'))
  })

  it('exports poster and fanart to parent series dir and safely skips identical paths', () => {
    const seasonDir = path.join(tmpDir, 'MyAnime', 'Season 1')
    const seriesDir = path.join(tmpDir, 'MyAnime')
    const cacheDir = path.join(tmpDir, 'cache')
    fs.mkdirSync(seasonDir, { recursive: true })
    fs.mkdirSync(cacheDir, { recursive: true })

    const cachedCover = path.join(cacheDir, 'cover.jpeg')
    const cachedBackdrop = path.join(cacheDir, 'backdrop.png')
    fs.writeFileSync(cachedCover, Buffer.alloc(1024, 3))
    fs.writeFileSync(cachedBackdrop, Buffer.alloc(2048, 4))

    const exported = exportArtworkToSeriesDir(seasonDir, cachedCover, cachedBackdrop)
    expect(exported.posterPath).toBe(path.join(seriesDir, 'poster.jpg'))
    expect(exported.fanartPath).toBe(path.join(seriesDir, 'fanart.png'))
    expect(fs.statSync(exported.posterPath!).size).toBe(1024)
    expect(fs.statSync(exported.fanartPath!).size).toBe(2048)

    // Re-exporting from the exact same destination path should succeed without error or corruption
    const reExported = exportArtworkToSeriesDir(
      seasonDir,
      exported.posterPath,
      exported.fanartPath
    )
    expect(reExported.posterPath).toBe(exported.posterPath)
    expect(reExported.fanartPath).toBe(exported.fanartPath)
    expect(fs.statSync(reExported.posterPath!).size).toBe(1024)
    expect(fs.statSync(reExported.fanartPath!).size).toBe(2048)
  })
})
