import { describe, expect, it } from 'vitest'
import {
  isMovieLibraryDirName,
  matchExternalSubtitles,
  normalizeGroupKey,
  parseFolderContext,
  parseMediaFilename,
  parseMovieFilename
} from '../src/main/services/parser'

describe('Anime Filename & Folder Parser', () => {
  it('parses standard fansub bracketed filenames with subgroup and version tag', () => {
    const res = parseMediaFilename(
      '[LoliHouse] Sousou no Frieren - 05v2 [WebRip 1080p HEVC-10bit AAC][A1B2C3D4].mkv'
    )
    expect(res.subgroup).toBe('LoliHouse')
    expect(res.rawEpisodeNumber).toBe(5)
    expect(res.versionTag).toBe('v2')
    expect(res.isSpecial).toBe(false)
    expect(res.isBonusNoise).toBe(false)
  })

  it('parses S02E12 format and Chinese episode markers without confusing 1080p or x265', () => {
    const sxe = parseMediaFilename('[ANi] 葬送的芙莉莲 - S02E12 [1080P][Baha][WEB-DL][AAC AVC][CHT].mp4')
    expect(sxe.seasonHint).toBe(2)
    expect(sxe.rawEpisodeNumber).toBe(12)

    const cn = parseMediaFilename('[桜都字幕组] 学生会也有洞！ 第03话 [1080p][简繁内封].mkv')
    expect(cn.subgroup).toBe('桜都字幕组')
    expect(cn.rawEpisodeNumber).toBe(3)
  })

  it('identifies SP/OVA episodes and filters NCOP/NCED bonus clips', () => {
    const sp = parseMediaFilename('[VCB-Studio] Violet Evergarden [SP01][Ma10p_1080p][x265_flac].mkv')
    expect(sp.isSpecial).toBe(true)
    expect(sp.rawEpisodeNumber).toBe(1)
    expect(sp.isBonusNoise).toBe(false)

    const ncop = parseMediaFilename('[VCB-Studio] Violet Evergarden [NCOP01][Ma10p_1080p][x265_flac].mkv')
    expect(ncop.isBonusNoise).toBe(true)
  })

  it('parses multi-season directory hierarchy and normalizes identical groupKey', () => {
    const s1 = parseFolderContext('D:\\Anime\\葬送的芙莉莲\\Season 1')
    const s2 = parseFolderContext('D:\\Anime\\葬送的芙莉莲\\Season 2')
    const sp = parseFolderContext('D:\\Anime\\葬送的芙莉莲\\Specials')

    expect(s1.seriesTitle).toBe('葬送的芙莉莲')
    expect(s1.seasonNumber).toBe(1)
    expect(s2.seasonNumber).toBe(2)
    expect(sp.seasonNumber).toBe(0)
    expect(sp.seasonType).toBe('sp')
    expect(s1.groupKey).toBe(s2.groupKey)
    expect(normalizeGroupKey('葬送的芙莉莲 第二季')).toBe(s1.groupKey)
  })

  it('pairs external ASS/SRT subtitles in the same folder', () => {
    const video = 'D:\\Anime\\Show\\Season 1\\[Sub] Show - 01 [1080p].mkv'
    const siblings = [
      video,
      'D:\\Anime\\Show\\Season 1\\[Sub] Show - 01 [1080p].sc.ass',
      'D:\\Anime\\Show\\Season 1\\[Sub] Show - 01 [1080p].tc.ass',
      'D:\\Anime\\Show\\Season 1\\[Sub] Show - 02 [1080p].sc.ass'
    ]
    const matched = matchExternalSubtitles(video, siblings)
    expect(matched).toHaveLength(2)
    expect(matched[0]).toContain('01 [1080p].sc.ass')
  })

  it('detects movie library directories and parses movie filenames with year and bilingual titles', () => {
    expect(isMovieLibraryDirName('E:\\Media\\Videos\\电影')).toBe(true)
    expect(isMovieLibraryDirName('D:\\Movies')).toBe(true)
    expect(isMovieLibraryDirName('E:\\Media\\Videos\\番剧')).toBe(false)

    const m1 = parseMovieFilename(
      'Armour.Of.God.1986.UHD.BluRay.2160p.x265.10bit.HDR.DTS5.1.mUHD-FRDS.mkv'
    )
    expect(m1.title).toBe('Armour Of God')
    expect(m1.year).toBe('1986')
    expect(m1.versionTag).toBe('4K')

    const m2 = parseMovieFilename(
      '长江七号.CJ7.2008.BD1080P.X264.AAC.国粤双语中字.mkv'
    )
    expect(m2.title).toBe('长江七号')
    expect(m2.altTitles).toEqual(['CJ7'])
    expect(m2.year).toBe('2008')
    expect(m2.versionTag).toBe('BD')
  })
})
