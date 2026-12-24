import fs from 'node:fs'
import path from 'node:path'
import type {
  AppSettings,
  BangumiSearchCandidate,
  MatchSource,
  ScanProgressEvent,
  SeasonKind
} from '@shared/types'
import { AppDatabase } from '../db/database'
import { loadAniRssSnapshot, type AniRssSubscription } from './anirss'
import {
  getBangumiSubjectDetail,
  getBangumiSubjectEpisodes,
  getBangumiSubjectRelations,
  searchBangumiSubjects
} from './bangumi'
import {
  isMovieLibraryDirName,
  isSubtitleFile,
  isVideoFile,
  matchExternalSubtitles,
  normalizeGroupKey,
  parseFolderContext,
  parseMediaFilename,
  parseMovieFilename
} from './parser'
import {
  buildCloudPath,
  isCloudPath,
  listCloudDirectory,
  normalizeRemotePath
} from './cloudSource'
import { readTvShowNfoForFolder, type ParsedTvShowNfo } from './nfo'
import {
  cacheSeasonArtwork,
  resolveSeriesBackdrop,
  searchAndFetchTmdbMovie
} from './tmdb'

interface DiscoveredSeasonBucket {
  folderPath: string
  seriesTitle: string
  altTitles: string[]
  groupKey: string
  seasonNumber: number
  seasonType: SeasonKind
  year?: string
  isLooseInRoot?: boolean
  inMovieRoot?: boolean
  videoFiles: Array<{
    filePath: string
    fileName: string
    fileSize: number
    mtimeMs: number
    rawEpisodeNumber: number
    isSpecial: boolean
    versionTag: string
    subgroup: string
    subtitlePaths: string[]
  }>
}

function diceSimilarity(a: string, b: string): number {
  const s1 = normalizeGroupKey(a)
  const s2 = normalizeGroupKey(b)
  if (!s1 || !s2) return 0
  if (s1 === s2) return 1
  if (s1.includes(s2) || s2.includes(s1)) {
    const ratio = Math.min(s1.length, s2.length) / Math.max(s1.length, s2.length)
    return 0.72 + 0.25 * ratio
  }
  if (s1.length < 2 || s2.length < 2) return 0
  const bigrams1 = new Set<string>()
  for (let i = 0; i < s1.length - 1; i++) bigrams1.add(s1.slice(i, i + 2))
  let overlap = 0
  let total2 = 0
  for (let i = 0; i < s2.length - 1; i++) {
    total2++
    if (bigrams1.has(s2.slice(i, i + 2))) overlap++
  }
  return (2 * overlap) / (bigrams1.size + total2)
}

function discoverVideoFolders(libraryRoots: string[]): DiscoveredSeasonBucket[] {
  const bucketsByKey = new Map<string, DiscoveredSeasonBucket>()
  const visitedDirs = new Set<string>()

  function walk(dir: string, depth: number, parentInMovieRoot = false): void {
    if (depth > 5) return
    let realDir: string
    try {
      realDir = fs.realpathSync(dir)
    } catch {
      return
    }
    const normKey = realDir.toLowerCase()
    if (visitedDirs.has(normKey)) return
    visitedDirs.add(normKey)

    const inMovieRoot = parentInMovieRoot || isMovieLibraryDirName(dir)

    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }

    const filePaths: string[] = []
    const videoEntries: string[] = []
    const subDirs: string[] = []

    for (const ent of entries) {
      if (ent.name.startsWith('.') || ent.name === '$RECYCLE.BIN' || ent.name === 'System Volume Information') {
        continue
      }
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) {
        subDirs.push(full)
      } else if (ent.isFile()) {
        if (isVideoFile(ent.name)) {
          videoEntries.push(full)
          filePaths.push(full)
        } else if (isSubtitleFile(ent.name)) {
          filePaths.push(full)
        }
      }
    }

    const isRootItself = libraryRoots.some((r) => path.resolve(r).toLowerCase() === path.resolve(dir).toLowerCase())

    // Case 1: Loose video files directly inside a movie root (or any library root) -> treat each file as an independent Movie!
    if (videoEntries.length > 0 && isRootItself) {
      for (const vf of videoEntries) {
        const fileName = path.basename(vf)
        const parsedTv = parseMediaFilename(fileName)
        if (parsedTv.isBonusNoise) continue

        let stat: fs.Stats
        try {
          stat = fs.statSync(vf)
        } catch {
          continue
        }

        const parsedMovie = parseMovieFilename(fileName)
        const movieKey = `movie::${path.resolve(vf).toLowerCase()}`
        bucketsByKey.set(movieKey, {
          folderPath: path.resolve(dir),
          seriesTitle: parsedMovie.title || path.basename(vf, path.extname(vf)),
          altTitles: parsedMovie.altTitles,
          groupKey:
            normalizeGroupKey(parsedMovie.title) ||
            path.basename(vf, path.extname(vf)).toLowerCase(),
          seasonNumber: 1,
          seasonType: 'movie',
          year: parsedMovie.year,
          isLooseInRoot: true,
          inMovieRoot,
          videoFiles: [
            {
              filePath: path.resolve(vf),
              fileName,
              fileSize: stat.size,
              mtimeMs: Math.floor(stat.mtimeMs),
              rawEpisodeNumber: 1,
              isSpecial: false,
              versionTag: parsedMovie.versionTag,
              subgroup: parsedMovie.subgroup,
              subtitlePaths: matchExternalSubtitles(vf, filePaths)
            }
          ]
        })
      }
    } else if (videoEntries.length > 0) {
      const folderCtx = parseFolderContext(dir)
      const treatAsMovieFolder =
        inMovieRoot &&
        folderCtx.seasonNumber === 1 &&
        videoEntries.every((vf) => parseMediaFilename(path.basename(vf)).seasonHint === null) &&
        videoEntries.length <= 2

      if (treatAsMovieFolder) {
        const mainVideo = videoEntries[0]
        const parsedMovie = parseMovieFilename(path.basename(mainVideo))
        const folderYearMatch = /(?:^|[\s.(_\[-])((?:19|20)\d{2})(?=$|[\s.)_\]-])/.exec(
          path.basename(dir)
        )
        const movieYear = folderYearMatch?.[1] || parsedMovie.year
        const bucketKey = `${path.resolve(dir).toLowerCase()}::movie`
        const files: DiscoveredSeasonBucket['videoFiles'] = []

        for (const vf of videoEntries) {
          const fileName = path.basename(vf)
          const parsedTv = parseMediaFilename(fileName)
          if (parsedTv.isBonusNoise) continue
          let stat: fs.Stats
          try {
            stat = fs.statSync(vf)
          } catch {
            continue
          }
          const mInfo = parseMovieFilename(fileName)
          files.push({
            filePath: path.resolve(vf),
            fileName,
            fileSize: stat.size,
            mtimeMs: Math.floor(stat.mtimeMs),
            rawEpisodeNumber: 1,
            isSpecial: false,
            versionTag: mInfo.versionTag,
            subgroup: mInfo.subgroup,
            subtitlePaths: matchExternalSubtitles(vf, filePaths)
          })
        }

        if (files.length > 0) {
          bucketsByKey.set(bucketKey, {
            folderPath: path.resolve(dir),
            seriesTitle: folderCtx.seriesTitle || parsedMovie.title,
            altTitles: Array.from(new Set([...folderCtx.altTitles, ...parsedMovie.altTitles])),
            groupKey:
              folderCtx.groupKey ||
              normalizeGroupKey(parsedMovie.title) ||
              path.basename(dir).toLowerCase(),
            seasonNumber: 1,
            seasonType: 'movie',
            year: movieYear,
            inMovieRoot: true,
            videoFiles: files
          })
        }
      } else {
        for (const vf of videoEntries) {
          const fileName = path.basename(vf)
          const parsed = parseMediaFilename(fileName)
          if (parsed.isBonusNoise) continue
          if (parsed.rawEpisodeNumber === null) continue

          let stat: fs.Stats
          try {
            stat = fs.statSync(vf)
          } catch {
            continue
          }

          const effectiveSeason =
            folderCtx.seasonNumber === 0
              ? 0
              : parsed.seasonHint !== null && folderCtx.seasonNumber === 1
                ? parsed.seasonHint
                : folderCtx.seasonNumber

          const bucketKey = `${path.resolve(dir).toLowerCase()}::s${effectiveSeason}`
          let bucket = bucketsByKey.get(bucketKey)
          if (!bucket) {
            bucket = {
              folderPath: path.resolve(dir),
              seriesTitle: folderCtx.seriesTitle || parsed.titleHint || path.basename(dir),
              altTitles: folderCtx.altTitles,
              groupKey:
                folderCtx.groupKey ||
                normalizeGroupKey(parsed.titleHint) ||
                path.basename(dir).toLowerCase(),
              seasonNumber: effectiveSeason,
              seasonType: effectiveSeason === 0 ? 'sp' : folderCtx.seasonType,
              inMovieRoot,
              videoFiles: []
            }
            bucketsByKey.set(bucketKey, bucket)
          }

          bucket.videoFiles.push({
            filePath: path.resolve(vf),
            fileName,
            fileSize: stat.size,
            mtimeMs: Math.floor(stat.mtimeMs),
            rawEpisodeNumber: parsed.rawEpisodeNumber,
            isSpecial: parsed.isSpecial || effectiveSeason === 0,
            versionTag: parsed.versionTag,
            subgroup: parsed.subgroup,
            subtitlePaths: matchExternalSubtitles(vf, filePaths)
          })
        }
      }
    }

    for (const sub of subDirs) {
      walk(sub, depth + 1, inMovieRoot)
    }
  }

  for (const root of libraryRoots) {
    if (root && fs.existsSync(root)) {
      walk(root, 0)
    }
  }

  return Array.from(bucketsByKey.values()).filter((b) => b.videoFiles.length > 0)
}

async function discoverCloudVideoFolders(
  settings: AppSettings,
  onStatus?: (msg: string) => void
): Promise<{
  buckets: DiscoveredSeasonBucket[]
  enabledSourceIds: Set<string>
  scannedSourceIds: Set<string>
  discoveredCloudFilePaths: Set<string>
}> {
  const bucketsByKey = new Map<string, DiscoveredSeasonBucket>()
  const enabledSources = (settings.cloudSources || []).filter(
    (s) => s.enabled && s.baseUrl.trim()
  )
  const enabledSourceIds = new Set(enabledSources.map((s) => s.id))
  const scannedSourceIds = new Set<string>()
  const discoveredCloudFilePaths = new Set<string>()

  for (const source of enabledSources) {
    const rootRemote = normalizeRemotePath(source.rootPath || '/')
    const visited = new Set<string>()

    const walkCloud = async (
      remoteDir: string,
      depth: number,
      parentInMovieRoot: boolean
    ): Promise<void> => {
      if (depth > 4) return
      const normDir = normalizeRemotePath(remoteDir)
      if (visited.has(normDir)) return
      visited.add(normDir)

      const entries = await listCloudDirectory(source, normDir, settings)
      if (depth === 0) {
        scannedSourceIds.add(source.id)
      }

      const inMovieRoot =
        parentInMovieRoot ||
        isMovieLibraryDirName(normDir) ||
        isMovieLibraryDirName(source.name || '')
      const isRootItself = normDir === rootRemote

      const subDirs = entries.filter(
        (e) => e.isDir && !e.name.startsWith('.') && e.name !== '@eaDir'
      )
      const videoEntries = entries.filter((e) => !e.isDir && isVideoFile(e.name))
      const siblingCloudPaths = entries
        .filter((e) => !e.isDir && (isVideoFile(e.name) || isSubtitleFile(e.name)))
        .map((e) => buildCloudPath(source.id, e.remotePath))

      const folderCloudPath = buildCloudPath(source.id, normDir)

      if (videoEntries.length > 0 && isRootItself) {
        for (const vf of videoEntries) {
          const parsedTv = parseMediaFilename(vf.name)
          if (parsedTv.isBonusNoise) continue
          const fileCloudPath = buildCloudPath(source.id, vf.remotePath)
          discoveredCloudFilePaths.add(fileCloudPath)

          const parsedMovie = parseMovieFilename(vf.name)
          const movieKey = `cloud_movie::${fileCloudPath.toLowerCase()}`
          bucketsByKey.set(movieKey, {
            folderPath: folderCloudPath,
            seriesTitle: parsedMovie.title || path.basename(vf.name, path.extname(vf.name)),
            altTitles: parsedMovie.altTitles,
            groupKey:
              normalizeGroupKey(parsedMovie.title) ||
              path.basename(vf.name, path.extname(vf.name)).toLowerCase(),
            seasonNumber: 1,
            seasonType: 'movie',
            year: parsedMovie.year,
            isLooseInRoot: true,
            inMovieRoot,
            videoFiles: [
              {
                filePath: fileCloudPath,
                fileName: vf.name,
                fileSize: vf.size,
                mtimeMs: vf.mtimeMs,
                rawEpisodeNumber: 1,
                isSpecial: false,
                versionTag: parsedMovie.versionTag,
                subgroup: parsedMovie.subgroup,
                subtitlePaths: matchExternalSubtitles(fileCloudPath, siblingCloudPaths)
              }
            ]
          })
        }
      } else if (videoEntries.length > 0) {
        const folderCtx = parseFolderContext(normDir)
        const treatAsMovieFolder =
          inMovieRoot &&
          folderCtx.seasonNumber === 1 &&
          videoEntries.every((vf) => parseMediaFilename(vf.name).seasonHint === null) &&
          videoEntries.length <= 2

        if (treatAsMovieFolder) {
          const mainVideo = videoEntries[0]
          const parsedMovie = parseMovieFilename(mainVideo.name)
          const dirBase = normDir.split('/').filter(Boolean).pop() || ''
          const folderYearMatch = /(?:^|[\s.(_\[-])((?:19|20)\d{2})(?=$|[\s.)_\]-])/.exec(dirBase)
          const movieYear = folderYearMatch?.[1] || parsedMovie.year
          const files: DiscoveredSeasonBucket['videoFiles'] = []

          for (const vf of videoEntries) {
            if (parseMediaFilename(vf.name).isBonusNoise) continue
            const fileCloudPath = buildCloudPath(source.id, vf.remotePath)
            discoveredCloudFilePaths.add(fileCloudPath)
            const mInfo = parseMovieFilename(vf.name)
            files.push({
              filePath: fileCloudPath,
              fileName: vf.name,
              fileSize: vf.size,
              mtimeMs: vf.mtimeMs,
              rawEpisodeNumber: 1,
              isSpecial: false,
              versionTag: mInfo.versionTag,
              subgroup: mInfo.subgroup,
              subtitlePaths: matchExternalSubtitles(fileCloudPath, siblingCloudPaths)
            })
          }

          if (files.length > 0) {
            bucketsByKey.set(`${folderCloudPath.toLowerCase()}::movie`, {
              folderPath: folderCloudPath,
              seriesTitle: folderCtx.seriesTitle || parsedMovie.title,
              altTitles: Array.from(new Set([...folderCtx.altTitles, ...parsedMovie.altTitles])),
              groupKey:
                folderCtx.groupKey ||
                normalizeGroupKey(parsedMovie.title) ||
                dirBase.toLowerCase(),
              seasonNumber: 1,
              seasonType: 'movie',
              year: movieYear,
              inMovieRoot: true,
              videoFiles: files
            })
          }
        } else {
          for (const vf of videoEntries) {
            const parsed = parseMediaFilename(vf.name)
            if (parsed.isBonusNoise) continue
            if (parsed.rawEpisodeNumber === null) continue
            const fileCloudPath = buildCloudPath(source.id, vf.remotePath)
            discoveredCloudFilePaths.add(fileCloudPath)

            const effectiveSeason =
              folderCtx.seasonNumber === 0
                ? 0
                : parsed.seasonHint !== null && folderCtx.seasonNumber === 1
                  ? parsed.seasonHint
                  : folderCtx.seasonNumber

            const bucketKey = `${folderCloudPath.toLowerCase()}::s${effectiveSeason}`
            let bucket = bucketsByKey.get(bucketKey)
            if (!bucket) {
              const dirBase = normDir.split('/').filter(Boolean).pop() || source.name
              bucket = {
                folderPath: folderCloudPath,
                seriesTitle: folderCtx.seriesTitle || parsed.titleHint || dirBase,
                altTitles: folderCtx.altTitles,
                groupKey:
                  folderCtx.groupKey ||
                  normalizeGroupKey(parsed.titleHint) ||
                  dirBase.toLowerCase(),
                seasonNumber: effectiveSeason,
                seasonType: effectiveSeason === 0 ? 'sp' : folderCtx.seasonType,
                inMovieRoot,
                videoFiles: []
              }
              bucketsByKey.set(bucketKey, bucket)
            }

            bucket.videoFiles.push({
              filePath: fileCloudPath,
              fileName: vf.name,
              fileSize: vf.size,
              mtimeMs: vf.mtimeMs,
              rawEpisodeNumber: parsed.rawEpisodeNumber,
              isSpecial: parsed.isSpecial || effectiveSeason === 0,
              versionTag: parsed.versionTag,
              subgroup: parsed.subgroup,
              subtitlePaths: matchExternalSubtitles(fileCloudPath, siblingCloudPaths)
            })
          }
        }
      }

      for (const sub of subDirs) {
        await walkCloud(sub.remotePath, depth + 1, inMovieRoot)
      }
    }

    try {
      onStatus?.(`正在扫描网盘源：${source.name || source.baseUrl}...`)
      await walkCloud(rootRemote, 0, false)
    } catch {
      // Cloud source temporarily offline -> skip pruning its items to preserve user watch history
    }
  }

  return {
    buckets: Array.from(bucketsByKey.values()).filter((b) => b.videoFiles.length > 0),
    enabledSourceIds,
    scannedSourceIds,
    discoveredCloudFilePaths
  }
}

function matchAniRssSubscription(
  bucket: DiscoveredSeasonBucket,
  subs: AniRssSubscription[]
): AniRssSubscription | null {
  let best: { sub: AniRssSubscription; score: number } | null = null
  const candidateTitles = [bucket.seriesTitle, ...bucket.altTitles]

  for (const sub of subs) {
    const subTitles = [sub.title, sub.jpTitle, sub.tmdbName].filter(Boolean)
    let titleScore = 0
    for (const t1 of candidateTitles) {
      for (const t2 of subTitles) {
        titleScore = Math.max(titleScore, diceSimilarity(t1, t2))
      }
    }
    if (titleScore < 0.65) continue

    const seasonBonus =
      bucket.seasonNumber === 0
        ? 0
        : sub.season === bucket.seasonNumber
          ? 0.2
          : -0.25

    const totalScore = titleScore + seasonBonus
    if (!best || totalScore > best.score) {
      best = { sub, score: totalScore }
    }
  }

  return best && best.score >= 0.7 ? best.sub : null
}

function pickBestBangumiCandidate(
  bucket: DiscoveredSeasonBucket,
  candidates: BangumiSearchCandidate[]
): { candidate: BangumiSearchCandidate; confidence: number } | null {
  if (candidates.length === 0) return null
  const queryTitles = [bucket.seriesTitle, ...bucket.altTitles].filter(Boolean)
  let best: { candidate: BangumiSearchCandidate; confidence: number } | null = null

  for (let idx = 0; idx < candidates.length; idx++) {
    const c = candidates[idx]
    const cTitles = [c.nameCn, c.name].filter(Boolean)
    let sim = 0
    for (const q of queryTitles) {
      for (const ct of cTitles) {
        sim = Math.max(sim, diceSimilarity(q, ct))
      }
    }

    // Check season consistency
    const combinedBgmName = `${c.nameCn} ${c.name}`
    const bgmHasSeason2Plus =
      /(?:season\s*[2-9]|s[2-9]\b|[2-9](?:nd|rd|th)\s*season|第[二三四五六七八九2-9][季期]|\bII\b|\bIII\b)/i.test(
        combinedBgmName
      )

    if (bucket.seasonNumber > 1) {
      const seasonRegex = new RegExp(
        `(?:season\\s*0?${bucket.seasonNumber}|s0?${bucket.seasonNumber}\\b|${bucket.seasonNumber}(?:nd|rd|th)\\s*season|第\\s*${bucket.seasonNumber}\\s*[季期])`,
        'i'
      )
      if (seasonRegex.test(combinedBgmName)) {
        sim += 0.16
      } else if (!bgmHasSeason2Plus) {
        sim -= 0.12
      }
    } else if (bucket.seasonNumber === 1 && bgmHasSeason2Plus) {
      sim -= 0.18
    }

    // Slight rank bonus for Bangumi's top search hit
    const rankBonus = Math.max(0, 0.06 - idx * 0.012)
    const confidence = Math.min(1, sim + rankBonus)

    if (!best || confidence > best.confidence) {
      best = { candidate: c, confidence }
    }
  }

  return best
}

const DIRECT_FRANCHISE_RELATIONS = new Set([
  '前传',
  '续集',
  '主线故事',
  '番外篇',
  '总集篇',
  '全集'
])

export async function bindAndHydrateSeasonFromBangumi(options: {
  db: AppDatabase
  settings: AppSettings
  bgmSubjectId: number
  folderPath: string
  seasonNumber: number
  seasonType: SeasonKind
  episodeOffset?: number
  matchSource: MatchSource
  anirssSub?: AniRssSubscription | null
  nfo?: ParsedTvShowNfo | null
  existingSeasonId?: number
  forceSeriesId?: number | null
  fallbackSeriesTitle?: string
  fallbackGroupKey?: string
}): Promise<{ seriesId: number; seasonId: number }> {
  const { db, settings, bgmSubjectId } = options
  const detail = await getBangumiSubjectDetail(bgmSubjectId, settings)
  const bgmEpisodes = await getBangumiSubjectEpisodes(bgmSubjectId, settings)
  const relations = await getBangumiSubjectRelations(bgmSubjectId, settings)

  // Check if any related prequel/sequel/parent subject already exists in our DB so they merge into ONE Series card!
  let targetSeriesId: number | null = options.forceSeriesId ?? null
  if (!targetSeriesId && relations.length > 0) {
    const relatedIds = relations
      .filter((r) => DIRECT_FRANCHISE_RELATIONS.has(r.relation))
      .map((r) => r.id)

    for (const relId of relatedIds) {
      const existingRel = db.db
        .prepare('SELECT series_id FROM seasons WHERE bgm_subject_id = ? LIMIT 1')
        .get(relId) as { series_id: number } | undefined
      if (existingRel) {
        targetSeriesId = existingRel.series_id
        break
      }
    }
  }

  const nfo = options.nfo ?? null
  const displayTitle =
    nfo?.title || detail.nameCn || detail.name || options.fallbackSeriesTitle || '未命名番剧'
  const groupKey =
    options.fallbackGroupKey || normalizeGroupKey(displayTitle) || `bgm_${bgmSubjectId}`
  const year = nfo?.year || (detail.date ? detail.date.slice(0, 4) : '')
  const mergedTags =
    nfo && nfo.tags.length > 0 ? Array.from(new Set([...nfo.tags, ...detail.tags])) : detail.tags

  const artwork = await cacheSeasonArtwork({
    cacheKey: `bgm_${bgmSubjectId}`,
    bgmCoverUrl: detail.coverLargeUrl,
    anirssCoverUrl: options.anirssSub?.imageUrl,
    tmdbId: nfo?.tmdbId ?? options.anirssSub?.tmdbId ?? null,
    titles: [nfo?.title || '', nfo?.originalTitle || '', detail.nameCn, detail.name, options.fallbackSeriesTitle || ''].filter(Boolean),
    year,
    settings
  })

  const finalCoverPath = nfo?.localCoverPath || artwork.coverPath
  const finalBackdropPath = nfo?.localBackdropPath || artwork.backdropPath

  if (!targetSeriesId) {
    targetSeriesId = db.findOrCreateSeries({
      groupKey,
      canonicalTitle:
        options.seasonNumber === 1
          ? displayTitle
          : options.fallbackSeriesTitle || displayTitle,
      originalTitle: nfo?.originalTitle || detail.name,
      summary: nfo?.summary || detail.summary,
      coverPath: finalCoverPath,
      backdropPath: finalBackdropPath,
      year,
      rating: nfo && nfo.rating > 0 ? nfo.rating : detail.score,
      tags: mergedTags
    })
  } else {
    db.updateSeriesArtworkAndMeta(targetSeriesId, {
      coverPath: finalCoverPath || undefined,
      backdropPath: finalBackdropPath || undefined,
      tags: mergedTags.length > 0 ? mergedTags : undefined
    })
  }

  const seasonLabel =
    options.seasonNumber === 0
      ? detail.nameCn || detail.name || 'SP / OVA'
      : detail.nameCn || detail.name || `Season ${options.seasonNumber}`

  const seasonId = db.upsertSeason({
    id: options.existingSeasonId,
    seriesId: targetSeriesId,
    seasonNumber: options.seasonNumber,
    seasonType: options.seasonType,
    title: seasonLabel,
    originalTitle: nfo?.originalTitle || detail.name,
    summary: nfo?.summary || detail.summary,
    bgmSubjectId,
    tmdbId: artwork.resolvedTmdbId ?? nfo?.tmdbId ?? options.anirssSub?.tmdbId ?? null,
    episodeOffset: options.episodeOffset,
    totalEpisodes: detail.totalEpisodes || options.anirssSub?.totalEpisodes || 0,
    airDate: detail.date,
    rating: nfo && nfo.rating > 0 ? nfo.rating : detail.score,
    coverPath: finalCoverPath,
    backdropPath: finalBackdropPath,
    folderPath: options.folderPath,
    matchSource: options.matchSource
  })

  // Hydrate Bangumi episode titles & bgm_episode_id
  db.inTransaction(() => {
    for (const ep of bgmEpisodes) {
      if (ep.type !== 0 && ep.type !== 1) continue // 0 = normal, 1 = SP
      const isSp = ep.type === 1 || options.seasonNumber === 0
      const epNum = ep.sort || ep.ep
      if (epNum <= 0 && !isSp) continue
      db.upsertEpisodeMeta({
        seasonId,
        episodeNumber: epNum,
        sortOrder: ep.sort || epNum,
        isSpecial: isSp,
        bgmEpisodeId: ep.id,
        title: ep.name,
        titleCn: ep.nameCn,
        airDate: ep.airdate,
        durationSeconds: ep.durationSeconds
      })
    }
  })

  return { seriesId: targetSeriesId, seasonId }
}

export class LibraryScanner {
  private status: ScanProgressEvent = {
    running: false,
    phase: 'idle',
    current: 0,
    total: 0,
    message: '就绪'
  }

  constructor(
    private readonly db: AppDatabase,
    private readonly onProgress?: (ev: ScanProgressEvent) => void,
    private readonly onCompleted?: () => Promise<void> | void
  ) {}

  getStatus(): ScanProgressEvent {
    return { ...this.status }
  }

  private emit(patch: Partial<ScanProgressEvent>): void {
    this.status = { ...this.status, ...patch }
    this.onProgress?.(this.getStatus())
  }

  async runScan(): Promise<ScanProgressEvent> {
    if (this.status.running) {
      return this.getStatus()
    }

    const settings = this.db.getSettings()
    const anirssSnap = settings.anirssEnabled ? loadAniRssSnapshot(settings.anirssDir) : null

    const roots = new Set<string>(settings.libraryDirs.filter((d) => fs.existsSync(d)))
    if (anirssSnap?.found) {
      for (const tpl of [
        anirssSnap.config.downloadPathTemplate,
        anirssSnap.config.ovaDownloadPathTemplate,
        anirssSnap.config.completedPathTemplate
      ]) {
        const idx = tpl.indexOf('${')
        const prefix = (idx >= 0 ? tpl.slice(0, idx) : tpl).replace(/[\\/]+$/, '')
        if (prefix && path.isAbsolute(prefix) && fs.existsSync(prefix)) {
          roots.add(path.normalize(prefix))
        }
      }
    }

    const enabledCloudSources = (settings.cloudSources || []).filter(
      (s) => s.enabled && s.baseUrl.trim()
    )

    if (roots.size === 0 && enabledCloudSources.length === 0) {
      this.emit({
        running: false,
        phase: 'error',
        current: 0,
        total: 0,
        message: '尚未配置有效的媒体库目录或网盘源，请先在设置中添加'
      })
      return this.getStatus()
    }

    this.emit({
      running: true,
      phase: 'discovering',
      current: 0,
      total: 0,
      message: '正在扫描本地与网盘媒体库视频文件...'
    })

    try {
      const rootList = Array.from(roots)
      const localBuckets = discoverVideoFolders(rootList)
      const cloudScan = await discoverCloudVideoFolders(settings, (msg) => {
        this.emit({
          running: true,
          phase: 'discovering',
          current: 0,
          total: 0,
          message: msg
        })
      })

      this.db.pruneDeletedFiles(rootList, {
        enabledSourceIds: cloudScan.enabledSourceIds,
        scannedSourceIds: cloudScan.scannedSourceIds,
        discoveredCloudFilePaths: cloudScan.discoveredCloudFilePaths
      })

      const buckets = [...localBuckets, ...cloudScan.buckets]
      const total = buckets.length

      if (total === 0) {
        this.db.pruneEmptySeasonsAndOrphans()
        this.emit({
          running: false,
          phase: 'done',
          current: 0,
          total: 0,
          matchedSeasons: 0,
          unmatchedFolders: 0,
          message: '扫描完成：所选目录中未发现视频文件'
        })
        await this.onCompleted?.()
        return this.getStatus()
      }

      let matchedSeasons = 0
      let unmatchedFolders = 0

      for (let i = 0; i < buckets.length; i++) {
        const bucket = buckets[i]
        this.emit({
          running: true,
          phase: 'matching',
          current: i + 1,
          total,
          message: `正在匹配 (${i + 1}/${total})：${bucket.seriesTitle}`
        })

        // Check if this movie file or folder + season already exists in DB
        let existingSeason:
          | {
              id: number
              series_id: number
              bgm_subject_id: number | null
              tmdb_id: number | null
              match_source: MatchSource
              episode_offset: number
            }
          | undefined

        if (bucket.seasonType === 'movie' && bucket.videoFiles.length > 0) {
          existingSeason = this.db.db
            .prepare(
              `SELECT sn.id, sn.series_id, sn.bgm_subject_id, sn.tmdb_id, sn.match_source, sn.episode_offset
               FROM seasons sn
               JOIN media_files mf ON mf.season_id = sn.id
               WHERE mf.file_path = ?
               LIMIT 1`
            )
            .get(bucket.videoFiles[0].filePath) as typeof existingSeason
        }
        if (!existingSeason && !bucket.isLooseInRoot) {
          existingSeason = this.db.db
            .prepare(
              'SELECT id, series_id, bgm_subject_id, tmdb_id, match_source, episode_offset FROM seasons WHERE folder_path = ? AND season_number = ? LIMIT 1'
            )
            .get(bucket.folderPath, bucket.seasonNumber) as typeof existingSeason
        }

        let seasonId: number | null = existingSeason?.id ?? null

        if (
          existingSeason &&
          (existingSeason.match_source === 'manual' ||
            existingSeason.bgm_subject_id ||
            (bucket.seasonType === 'movie' && existingSeason.tmdb_id))
        ) {
          // Already bound! Refresh Bangumi metadata if applicable, never clobber manual/TMDB movie binding
          if (existingSeason.bgm_subject_id) {
            try {
              const hydrated = await bindAndHydrateSeasonFromBangumi({
                db: this.db,
                settings,
                bgmSubjectId: existingSeason.bgm_subject_id,
                folderPath: bucket.folderPath,
                seasonNumber: bucket.seasonNumber,
                seasonType: bucket.seasonType,
                episodeOffset: existingSeason.episode_offset,
                matchSource: existingSeason.match_source,
                existingSeasonId: existingSeason.id,
                forceSeriesId: existingSeason.series_id,
                fallbackSeriesTitle: bucket.seriesTitle,
                fallbackGroupKey: bucket.groupKey
              })
              seasonId = hydrated.seasonId
            } catch {
              seasonId = existingSeason.id
            }
          }
          matchedSeasons++
        } else if (bucket.seasonType === 'movie') {
          // Dedicated Movie scraping pipeline: NFO (if subfolder) -> TMDB /search/movie -> high-confidence Bangumi fallback
          const nfo =
            bucket.isLooseInRoot || isCloudPath(bucket.folderPath)
              ? null
              : readTvShowNfoForFolder(bucket.folderPath)
          const movieTitles = [
            nfo?.title || '',
            nfo?.originalTitle || '',
            bucket.seriesTitle,
            ...bucket.altTitles
          ].filter(Boolean)
          const movieYear = nfo?.year || bucket.year || ''
          const unmatchedKey = bucket.isLooseInRoot
            ? bucket.videoFiles[0]?.filePath || bucket.folderPath
            : bucket.folderPath

          const tmdbMovie = await searchAndFetchTmdbMovie(
            { titles: movieTitles, year: movieYear },
            settings
          )

          if (tmdbMovie) {
            const displayTitle = nfo?.title || tmdbMovie.title || bucket.seriesTitle
            const groupKey = normalizeGroupKey(displayTitle) || `tmdb_movie_${tmdbMovie.tmdbId}`
            const coverPath = nfo?.localCoverPath || tmdbMovie.coverPath
            const backdropPath = nfo?.localBackdropPath || tmdbMovie.backdropPath
            const seriesId = this.db.findOrCreateSeries({
              groupKey,
              canonicalTitle: displayTitle,
              originalTitle: nfo?.originalTitle || tmdbMovie.originalTitle,
              summary: nfo?.summary || tmdbMovie.summary,
              coverPath,
              backdropPath,
              year: movieYear || tmdbMovie.year,
              rating: nfo && nfo.rating > 0 ? nfo.rating : tmdbMovie.rating,
              tags: nfo && nfo.tags.length > 0 ? nfo.tags : tmdbMovie.tags
            })
            seasonId = this.db.upsertSeason({
              id: existingSeason?.id,
              seriesId,
              seasonNumber: 1,
              seasonType: 'movie',
              title: displayTitle,
              originalTitle: nfo?.originalTitle || tmdbMovie.originalTitle,
              summary: nfo?.summary || tmdbMovie.summary,
              tmdbId: tmdbMovie.tmdbId,
              totalEpisodes: 1,
              airDate: tmdbMovie.releaseDate || movieYear,
              rating: nfo && nfo.rating > 0 ? nfo.rating : tmdbMovie.rating,
              coverPath,
              backdropPath,
              folderPath: bucket.folderPath,
              matchSource: 'local'
            })
            this.db.deleteUnmatchedByFolder(unmatchedKey)
            matchedSeasons++
          } else {
            // Try Bangumi anime movie fallback only with strict confidence (never match generic "电影"!)
            let candidates: BangumiSearchCandidate[] = []
            if (!isMovieLibraryDirName(bucket.seriesTitle)) {
              try {
                candidates = await searchBangumiSubjects(bucket.seriesTitle, settings, 8)
                if (candidates.length === 0 && bucket.altTitles.length > 0) {
                  candidates = await searchBangumiSubjects(bucket.altTitles[0], settings, 8)
                }
              } catch {
                candidates = []
              }
            }
            const picked = pickBestBangumiCandidate(bucket, candidates)
            if (picked && picked.confidence >= 0.78) {
              try {
                const hydrated = await bindAndHydrateSeasonFromBangumi({
                  db: this.db,
                  settings,
                  bgmSubjectId: picked.candidate.id,
                  folderPath: bucket.folderPath,
                  seasonNumber: 1,
                  seasonType: 'movie',
                  matchSource: 'bangumi',
                  nfo,
                  existingSeasonId: existingSeason?.id,
                  fallbackSeriesTitle: bucket.seriesTitle,
                  fallbackGroupKey: bucket.groupKey
                })
                seasonId = hydrated.seasonId
                this.db.deleteUnmatchedByFolder(unmatchedKey)
                matchedSeasons++
              } catch {
                seasonId = null
              }
            }

            if (!seasonId) {
              const displayTitle = nfo?.title || bucket.seriesTitle
              const seriesId = this.db.findOrCreateSeries({
                groupKey: bucket.groupKey,
                canonicalTitle: displayTitle,
                originalTitle: nfo?.originalTitle || '',
                summary: nfo?.summary || '',
                coverPath: nfo?.localCoverPath || null,
                backdropPath: nfo?.localBackdropPath || null,
                year: movieYear,
                rating: nfo?.rating || 0,
                tags: nfo?.tags || []
              })
              seasonId = this.db.upsertSeason({
                id: existingSeason?.id,
                seriesId,
                seasonNumber: 1,
                seasonType: 'movie',
                title: displayTitle,
                originalTitle: nfo?.originalTitle || '',
                summary: nfo?.summary || '',
                tmdbId: nfo?.tmdbId ?? null,
                totalEpisodes: 1,
                airDate: movieYear,
                rating: nfo?.rating || 0,
                coverPath: nfo?.localCoverPath || null,
                backdropPath: nfo?.localBackdropPath || null,
                folderPath: bucket.folderPath,
                matchSource: 'local'
              })
              if (!nfo?.title) {
                this.db.upsertUnmatchedFolder({
                  folderPath: unmatchedKey,
                  guessedTitle: bucket.seriesTitle,
                  guessedSeason: 1,
                  sampleFiles: bucket.videoFiles.map((v) => v.fileName),
                  fileCount: bucket.videoFiles.length,
                  reason: settings.tmdbApiKey.trim()
                    ? 'TMDB 电影库未匹配到该片，可手动编辑元信息或填入 TMDB ID'
                    : '电影需配置 TMDB API Key 自动刮削，或手动编辑元信息',
                  candidates
                })
                unmatchedFolders++
              } else {
                matchedSeasons++
              }
            }
          }
        } else {
          // 0. Always read existing tvshow.nfo (and local poster/fanart) first for new folders
          const nfo = isCloudPath(bucket.folderPath)
            ? null
            : readTvShowNfoForFolder(bucket.folderPath)
          if (nfo?.title) {
            if (!bucket.altTitles.includes(bucket.seriesTitle)) {
              bucket.altTitles.unshift(bucket.seriesTitle)
            }
            bucket.seriesTitle = nfo.title
            if (nfo.originalTitle && !bucket.altTitles.includes(nfo.originalTitle)) {
              bucket.altTitles.push(nfo.originalTitle)
            }
            bucket.groupKey = normalizeGroupKey(nfo.title) || bucket.groupKey
          }

          // 0.1 If tvshow.nfo directly carries a Bangumi subject ID, bind it immediately
          if (nfo?.bgmSubjectId) {
            try {
              const hydrated = await bindAndHydrateSeasonFromBangumi({
                db: this.db,
                settings,
                bgmSubjectId: nfo.bgmSubjectId,
                folderPath: bucket.folderPath,
                seasonNumber: bucket.seasonNumber,
                seasonType: bucket.seasonType,
                matchSource: 'local',
                nfo,
                existingSeasonId: existingSeason?.id,
                fallbackSeriesTitle: nfo.title || bucket.seriesTitle,
                fallbackGroupKey: bucket.groupKey
              })
              seasonId = hydrated.seasonId
              this.db.deleteUnmatchedByFolder(bucket.folderPath)
              matchedSeasons++
            } catch {
              // Offline fallback handled below
            }
          }

          // 1. Try ANI-RSS subscription match if enabled
          const aniMatch =
            !seasonId && anirssSnap?.found
              ? matchAniRssSubscription(bucket, anirssSnap.subscriptions)
              : null

          if (!seasonId && aniMatch?.bgmSubjectId) {
            try {
              const hydrated = await bindAndHydrateSeasonFromBangumi({
                db: this.db,
                settings,
                bgmSubjectId: aniMatch.bgmSubjectId,
                folderPath: bucket.folderPath,
                seasonNumber: bucket.seasonNumber,
                seasonType: bucket.seasonType,
                matchSource: 'anirss',
                anirssSub: aniMatch,
                nfo,
                existingSeasonId: existingSeason?.id,
                fallbackSeriesTitle: nfo?.title || aniMatch.title || bucket.seriesTitle,
                fallbackGroupKey: bucket.groupKey
              })
              seasonId = hydrated.seasonId
              this.db.deleteUnmatchedByFolder(bucket.folderPath)
              matchedSeasons++
            } catch {
              // Network offline even with ANI-RSS bgmId -> create offline entry with known bgmSubjectId!
              const artwork = await cacheSeasonArtwork({
                cacheKey: `bgm_${aniMatch.bgmSubjectId}`,
                anirssCoverUrl: aniMatch.imageUrl,
                tmdbId: nfo?.tmdbId ?? aniMatch.tmdbId,
                titles: [nfo?.title || '', aniMatch.title, aniMatch.jpTitle, bucket.seriesTitle].filter(Boolean),
                settings
              })
              const seriesId = this.db.findOrCreateSeries({
                groupKey: bucket.groupKey,
                canonicalTitle: nfo?.title || aniMatch.title || bucket.seriesTitle,
                originalTitle: nfo?.originalTitle || aniMatch.jpTitle,
                summary: nfo?.summary || '',
                coverPath: nfo?.localCoverPath || artwork.coverPath,
                backdropPath: nfo?.localBackdropPath || artwork.backdropPath,
                year: nfo?.year || aniMatch.releaseDate.slice(0, 4),
                rating: nfo && nfo.rating > 0 ? nfo.rating : aniMatch.score,
                tags: nfo?.tags || []
              })
              seasonId = this.db.upsertSeason({
                id: existingSeason?.id,
                seriesId,
                seasonNumber: bucket.seasonNumber,
                seasonType: bucket.seasonType,
                title: nfo?.title || aniMatch.title || `Season ${bucket.seasonNumber}`,
                originalTitle: nfo?.originalTitle || aniMatch.jpTitle,
                summary: nfo?.summary || '',
                bgmSubjectId: aniMatch.bgmSubjectId,
                tmdbId: nfo?.tmdbId ?? aniMatch.tmdbId,
                totalEpisodes: aniMatch.totalEpisodes,
                airDate: aniMatch.releaseDate,
                rating: nfo && nfo.rating > 0 ? nfo.rating : aniMatch.score,
                coverPath: nfo?.localCoverPath || artwork.coverPath,
                backdropPath: nfo?.localBackdropPath || artwork.backdropPath,
                folderPath: bucket.folderPath,
                matchSource: 'anirss'
              })
              matchedSeasons++
            }
          } else if (!seasonId) {
            // 2. Direct Bangumi Public API Search
            const searchQuery =
              bucket.seasonNumber > 1
                ? `${bucket.seriesTitle} 第${bucket.seasonNumber}季`
                : bucket.seriesTitle

            let candidates: BangumiSearchCandidate[] = []
            let searchError = ''
            try {
              candidates = await searchBangumiSubjects(searchQuery, settings, 8)
              if (candidates.length === 0 && bucket.seasonNumber > 1) {
                candidates = await searchBangumiSubjects(bucket.seriesTitle, settings, 8)
              }
              if (candidates.length === 0 && bucket.altTitles.length > 0) {
                candidates = await searchBangumiSubjects(bucket.altTitles[0], settings, 8)
              }
            } catch (err) {
              searchError = (err as Error).message
            }

            const picked = pickBestBangumiCandidate(bucket, candidates)
            if (picked && picked.confidence >= 0.58) {
              try {
                const hydrated = await bindAndHydrateSeasonFromBangumi({
                  db: this.db,
                  settings,
                  bgmSubjectId: picked.candidate.id,
                  folderPath: bucket.folderPath,
                  seasonNumber: bucket.seasonNumber,
                  seasonType: bucket.seasonType,
                  matchSource: 'bangumi',
                  nfo,
                  existingSeasonId: existingSeason?.id,
                  fallbackSeriesTitle: nfo?.title || bucket.seriesTitle,
                  fallbackGroupKey: bucket.groupKey
                })
                seasonId = hydrated.seasonId
                this.db.deleteUnmatchedByFolder(bucket.folderPath)
                matchedSeasons++
              } catch (err) {
                searchError = (err as Error).message
              }
            }

            // 2.5 If tvshow.nfo exists in folder, ingest directly from NFO even if Bangumi didn't match / offline
            if (!seasonId && nfo && (nfo.title || nfo.tmdbId)) {
              const artwork = await cacheSeasonArtwork({
                cacheKey: `nfo_${nfo.tmdbId || bucket.groupKey}`,
                tmdbId: nfo.tmdbId,
                titles: [nfo.title, nfo.originalTitle, bucket.seriesTitle].filter(Boolean),
                year: nfo.year,
                videoPaths: bucket.videoFiles.map((v) => v.filePath),
                settings
              })
              const seriesId = this.db.findOrCreateSeries({
                groupKey: bucket.groupKey,
                canonicalTitle: nfo.title || bucket.seriesTitle,
                originalTitle: nfo.originalTitle,
                summary: nfo.summary,
                coverPath: nfo.localCoverPath || artwork.coverPath,
                backdropPath: nfo.localBackdropPath || artwork.backdropPath,
                year: nfo.year,
                rating: nfo.rating,
                tags: nfo.tags
              })
              seasonId = this.db.upsertSeason({
                id: existingSeason?.id,
                seriesId,
                seasonNumber: bucket.seasonNumber,
                seasonType: bucket.seasonType,
                title: nfo.title || `Season ${bucket.seasonNumber}`,
                originalTitle: nfo.originalTitle,
                summary: nfo.summary,
                bgmSubjectId: nfo.bgmSubjectId,
                tmdbId: artwork.resolvedTmdbId ?? nfo.tmdbId,
                airDate: nfo.year,
                rating: nfo.rating,
                coverPath: nfo.localCoverPath || artwork.coverPath,
                backdropPath: nfo.localBackdropPath || artwork.backdropPath,
                folderPath: bucket.folderPath,
                matchSource: 'local'
              })
              this.db.deleteUnmatchedByFolder(bucket.folderPath)
              matchedSeasons++
            }

            if (!seasonId) {
              // Create playable local fallback entry + enqueue into Unmatched Review Queue
              const artwork = await cacheSeasonArtwork({
                cacheKey: `local_${Buffer.from(bucket.groupKey).toString('hex').slice(0, 16)}`,
                titles: [bucket.seriesTitle, ...bucket.altTitles],
                settings
              })
              const seriesId = this.db.findOrCreateSeries({
                groupKey: bucket.groupKey,
                canonicalTitle: bucket.seriesTitle,
                coverPath: artwork.coverPath,
                backdropPath: artwork.backdropPath
              })
              seasonId = this.db.upsertSeason({
                id: existingSeason?.id,
                seriesId,
                seasonNumber: bucket.seasonNumber,
                seasonType: bucket.seasonType,
                title:
                  bucket.seasonNumber === 0
                    ? 'SP / OVA'
                    : `Season ${bucket.seasonNumber}`,
                coverPath: artwork.coverPath,
                backdropPath: artwork.backdropPath,
                folderPath: bucket.folderPath,
                matchSource: 'local'
              })
              this.db.upsertUnmatchedFolder({
                folderPath: bucket.folderPath,
                guessedTitle: bucket.seriesTitle,
                guessedSeason: bucket.seasonNumber,
                sampleFiles: bucket.videoFiles.map((v) => v.fileName),
                fileCount: bucket.videoFiles.length,
                reason: searchError
                  ? `网络或代理不可达 (${searchError.slice(0, 90)})`
                  : candidates.length === 0
                    ? 'Bangumi 未搜索到同名条目，请手动检索绑定'
                    : '自动匹配置信度不足，请从候选中确认条目',
                candidates
              })
              unmatchedFolders++
            }
          }
        }

        // Upsert all video files in this bucket
        if (seasonId) {
          this.db.inTransaction(() => {
            for (const vf of bucket.videoFiles) {
              const { episodeId } = this.db.upsertMediaFile({
                seasonId: seasonId!,
                filePath: vf.filePath,
                fileName: vf.fileName,
                fileSize: vf.fileSize,
                mtimeMs: vf.mtimeMs,
                rawEpisodeNumber: vf.rawEpisodeNumber,
                isSpecial: vf.isSpecial,
                versionTag: vf.versionTag,
                subgroup: vf.subgroup,
                subtitlePaths: vf.subtitlePaths
              })
              if (bucket.seasonType === 'movie') {
                const snRow = this.db.db
                  .prepare('SELECT title FROM seasons WHERE id = ?')
                  .get(seasonId!) as { title: string } | undefined
                if (snRow?.title) {
                  this.db.db
                    .prepare("UPDATE episodes SET title_cn = CASE WHEN title_cn = '' THEN ? ELSE title_cn END WHERE id = ?")
                    .run(snRow.title, episodeId)
                }
              }
            }
          })
        }
      }

      this.db.pruneEmptySeasonsAndOrphans()

      // Ensure every TV/anime series without a wide backdrop gets one via TMDB / AniList / local HD video frame
      const missingBackdrops = this.db.getSeriesBackdropCandidates(true)
      for (const item of missingBackdrops) {
        if (item.videoPaths.length === 0) continue
        const isLiveMovie = Boolean(
          this.db.db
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
          this.db.setSeriesBackdropPath(item.seriesId, resolved.backdropPath, resolved.resolvedTmdbId)
        }
      }

      this.emit({
        running: false,
        phase: 'done',
        current: total,
        total,
        matchedSeasons,
        unmatchedFolders,
        message:
          unmatchedFolders > 0
            ? `扫描完成：已匹配 ${matchedSeasons} 季，另有 ${unmatchedFolders} 个目录待手动确认`
            : `扫描完成：共匹配 ${matchedSeasons} 个番剧季度`
      })

      await this.onCompleted?.()
      return this.getStatus()
    } catch (err) {
      this.emit({
        running: false,
        phase: 'error',
        message: `扫描异常: ${(err as Error).message}`
      })
      return this.getStatus()
    }
  }
}
