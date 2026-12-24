import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AppSettings } from '@shared/types'
import { getAppPaths } from '../paths'
import { downloadImageToCache, fetchJson } from './network'
import { resolvePlayerExecutable } from './player'

export interface TmdbArtworkUrls {
  tmdbId: number | null
  posterUrl: string
  backdropUrl: string
}

export type BackdropSource = 'tmdb' | 'anilist' | 'local-frame' | 'none'

function getTmdbBase(settings: AppSettings): string {
  return (settings.tmdbApiBase || 'https://api.themoviedb.org/3').replace(/\/+$/, '')
}

function stripSeasonSuffix(raw: string): string {
  return raw
    .replace(/\s*(?:第[一二三四五六七八九十百\d]+[季期部篇]|Season\s*\d+|S0?\d+\b|Part\s*\d+|Cour\s*\d+|\d+(?:st|nd|rd|th)\s*Season)\s*$/gi, '')
    .replace(/\s*[（(][^）)]*(?:季|期|Season|Part|BD|TV|OVA|SP)[^）)]*[）)]\s*$/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

function buildTitleVariants(titles: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const push = (t: string): void => {
    const clean = t.trim()
    if (!clean) return
    const key = clean.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      out.push(clean)
    }
  }

  for (const t of titles) {
    const stripped = stripSeasonSuffix(t)
    if (stripped) push(stripped)
    push(t)
  }
  return out
}

function resolveHeadlessMpvBinary(settings: AppSettings): string | null {
  const paths = getAppPaths()
  if (fs.existsSync(paths.bundledMpvPath) && fs.statSync(paths.bundledMpvPath).isFile()) {
    return paths.bundledMpvPath
  }

  const diag = resolvePlayerExecutable(settings)
  if (!diag.ok || !diag.resolvedPath) return null

  const lowerName = path.basename(diag.resolvedPath).toLowerCase()
  if (lowerName === 'mpvnet.exe') {
    const siblingMpv = path.join(path.dirname(diag.resolvedPath), 'mpv.exe')
    if (fs.existsSync(siblingMpv)) return siblingMpv
    return null
  }
  return diag.resolvedPath
}

export async function captureBackdropFromVideo(
  videoPath: string,
  destPath: string,
  settings: AppSettings,
  seekPercent = 28
): Promise<string | null> {
  if (!videoPath || videoPath.startsWith('cloud://') || !fs.existsSync(videoPath)) return null
  const mpvBin = resolveHeadlessMpvBinary(settings)
  if (!mpvBin) return null

  const clampedSeek = Math.max(8, Math.min(82, Math.round(seekPercent)))
  const tmpDir = path.join(os.tmpdir(), `anishelf-snap-${crypto.randomUUID().slice(0, 8)}`)

  try {
    fs.mkdirSync(tmpDir, { recursive: true })
    fs.mkdirSync(path.dirname(destPath), { recursive: true })

    const args = [
      '--no-terminal',
      '--really-quiet',
      '--no-config',
      '--hwdec=no',
      '--vo=image',
      '--vo-image-format=jpg',
      '--vo-image-jpeg-quality=90',
      `--vo-image-outdir=${tmpDir}`,
      `--start=${clampedSeek}%`,
      '--frames=1',
      '--aid=no',
      '--sid=no',
      videoPath
    ]

    await new Promise<void>((resolve) => {
      let settled = false
      const done = (): void => {
        if (!settled) {
          settled = true
          resolve()
        }
      }
      const child = spawn(mpvBin, args, {
        windowsHide: true,
        stdio: 'ignore'
      })
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          // ignore
        }
        done()
      }, 15_000)

      child.on('error', () => {
        clearTimeout(timer)
        done()
      })
      child.on('exit', () => {
        clearTimeout(timer)
        done()
      })
    })

    const files = fs
      .readdirSync(tmpDir)
      .filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f))
      .sort()
    if (files.length === 0) return null

    const captured = path.join(tmpDir, files[0])
    const stat = fs.statSync(captured)
    if (stat.size < 4096) return null

    const tmpDest = `${destPath}.${process.pid}.${Date.now()}.tmp`
    fs.copyFileSync(captured, tmpDest)
    fs.renameSync(tmpDest, destPath)
    return destPath
  } catch {
    return null
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
}

/**
 * Zero-key official anime ultra-wide banner lookup via AniList public GraphQL API.
 */
export async function fetchAniListBannerUrl(
  titles: string[],
  settings: AppSettings
): Promise<string> {
  const variants = buildTitleVariants(titles)
  if (variants.length === 0) return ''

  // Prefer Japanese/Romaji titles first since AniList indexes them with highest accuracy
  const ordered = [...variants].sort((a, b) => {
    const aHasKana = /[\u3040-\u30ff]/.test(a) ? 0 : 1
    const bHasKana = /[\u3040-\u30ff]/.test(b) ? 0 : 1
    return aHasKana - bHasKana
  })

  const query = `
    query ($search: String) {
      Page(page: 1, perPage: 5) {
        media(search: $search, type: ANIME, sort: POPULARITY_DESC) {
          id
          bannerImage
        }
      }
    }
  `

  for (const title of ordered.slice(0, 4)) {
    try {
      const res = await fetchJson<{
        data?: {
          Page?: {
            media?: Array<{
              id: number
              bannerImage?: string | null
            }>
          }
        }
      }>('https://graphql.anilist.co', settings, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables: { search: title } }),
        timeoutMs: 10_000
      })

      const hit = res.data?.Page?.media?.find((m) => m.bannerImage && m.bannerImage.startsWith('http'))
      if (hit?.bannerImage) {
        return hit.bannerImage
      }
    } catch {
      // Try next title variant
    }
  }

  return ''
}

export async function verifyTmdbApiKey(
  explicitKey: string | undefined,
  settings: AppSettings
): Promise<{ ok: boolean; message: string }> {
  const apiKey = (explicitKey !== undefined ? explicitKey : settings.tmdbApiKey || '').trim()
  if (!apiKey) {
    return { ok: false, message: '请先填写 TMDB API Key（v3 Key 或 v4 Read Access Token）' }
  }

  const base = getTmdbBase(settings)
  const isBearer = apiKey.length > 45 && apiKey.includes('.')
  const authHeaders: Record<string, string> = isBearer ? { Authorization: `Bearer ${apiKey}` } : {}
  const url = isBearer
    ? `${base}/configuration`
    : `${base}/configuration?api_key=${encodeURIComponent(apiKey)}`

  try {
    const res = await fetchJson<{
      images?: { secure_base_url?: string }
    }>(url, settings, { headers: authHeaders, timeoutMs: 12_000 })

    if (res.images?.secure_base_url) {
      return {
        ok: true,
        message: `TMDB API 验证成功（${isBearer ? 'v4 Read Access Token' : 'v3 API Key'}，图床已连通）`
      }
    }
    return { ok: true, message: 'TMDB API 验证成功' }
  } catch (err) {
    const msg = (err as Error).message || String(err)
    if (msg.includes('HTTP 401')) {
      return {
        ok: false,
        message: '验证失败 (401)：TMDB API Key 或 Read Access Token 无效，请核对是否复制完整'
      }
    }
    return {
      ok: false,
      message: `无法连接 TMDB（请检查代理设置或反代地址）：${msg.slice(0, 140)}`
    }
  }
}

export interface TmdbMovieResult {
  tmdbId: number
  title: string
  originalTitle: string
  summary: string
  releaseDate: string
  year: string
  rating: number
  tags: string[]
  coverPath: string | null
  backdropPath: string | null
}

/**
 * Searches TMDB specifically for Movies (/search/movie) and caches poster + backdrop locally.
 */
export async function searchAndFetchTmdbMovie(
  options: {
    titles: string[]
    year?: string
  },
  settings: AppSettings
): Promise<TmdbMovieResult | null> {
  const apiKey = (settings.tmdbApiKey || '').trim()
  if (!apiKey) return null

  const base = getTmdbBase(settings)
  const isBearer = apiKey.length > 45 && apiKey.includes('.')
  const authHeaders: Record<string, string> = isBearer ? { Authorization: `Bearer ${apiKey}` } : {}
  const keyParam = isBearer ? '' : `&api_key=${encodeURIComponent(apiKey)}`
  const yearClean = /(\d{4})/.exec(options.year || '')?.[1] || ''

  const variants = buildTitleVariants(options.titles)
  let hitId: number | null = null

  try {
    for (const q of variants.slice(0, 5)) {
      const urls = yearClean
        ? [
            `${base}/search/movie?query=${encodeURIComponent(q)}&language=zh-CN&year=${encodeURIComponent(yearClean)}${keyParam}`,
            `${base}/search/movie?query=${encodeURIComponent(q)}&language=zh-CN${keyParam}`
          ]
        : [`${base}/search/movie?query=${encodeURIComponent(q)}&language=zh-CN${keyParam}`]

      for (const url of urls) {
        const res = await fetchJson<{
          results?: Array<{
            id: number
            title?: string
            original_title?: string
            release_date?: string
            poster_path?: string | null
            backdrop_path?: string | null
          }>
        }>(url, settings, { headers: authHeaders, timeoutMs: 12_000 })

        const results = res.results || []
        if (results.length === 0) continue

        const best =
          (yearClean
            ? results.find((r) => (r.release_date || '').startsWith(yearClean))
            : undefined) ||
          results.find((r) => r.poster_path || r.backdrop_path) ||
          results[0]

        if (best?.id) {
          hitId = best.id
          break
        }
      }
      if (hitId) break
    }

    if (!hitId) return null

    const detail = await fetchJson<{
      id: number
      title?: string
      original_title?: string
      overview?: string
      release_date?: string
      vote_average?: number
      poster_path?: string | null
      backdrop_path?: string | null
      genres?: Array<{ name?: string }>
    }>(`${base}/movie/${hitId}?language=zh-CN${keyParam}`, settings, {
      headers: authHeaders,
      timeoutMs: 12_000
    })

    const paths = getAppPaths()
    const coverDest = path.join(paths.coversDir, `tmdb_movie_${detail.id}.jpg`)
    const backdropDest = path.join(paths.backdropsDir, `tmdb_movie_${detail.id}_backdrop.jpg`)

    const coverPath = detail.poster_path
      ? await downloadImageToCache(
          `https://image.tmdb.org/t/p/w780${detail.poster_path}`,
          coverDest,
          settings
        )
      : null
    const backdropPath = detail.backdrop_path
      ? await downloadImageToCache(
          `https://image.tmdb.org/t/p/w1280${detail.backdrop_path}`,
          backdropDest,
          settings
        )
      : null

    const releaseDate = detail.release_date || ''
    return {
      tmdbId: detail.id,
      title: detail.title || detail.original_title || options.titles[0] || '',
      originalTitle: detail.original_title || '',
      summary: detail.overview || '',
      releaseDate,
      year: releaseDate.slice(0, 4) || yearClean,
      rating: Number(detail.vote_average ? detail.vote_average.toFixed(1) : 0),
      tags: (detail.genres || []).map((g) => String(g.name || '').trim()).filter(Boolean),
      coverPath,
      backdropPath
    }
  } catch {
    return null
  }
}

export async function fetchTmdbArtwork(
  options: {
    tmdbId?: number | null
    titles: string[]
    year?: string
  },
  settings: AppSettings
): Promise<TmdbArtworkUrls> {
  const apiKey = (settings.tmdbApiKey || '').trim()
  if (!apiKey) {
    return { tmdbId: options.tmdbId ?? null, posterUrl: '', backdropUrl: '' }
  }

  const base = getTmdbBase(settings)
  const isBearer = apiKey.length > 45 && apiKey.includes('.')
  const authHeaders: Record<string, string> = isBearer ? { Authorization: `Bearer ${apiKey}` } : {}
  const keyParam = isBearer ? '' : `&api_key=${encodeURIComponent(apiKey)}`

  const pickBestHit = (
    results: Array<{
      id: number
      poster_path?: string | null
      backdrop_path?: string | null
      genre_ids?: number[]
    }>
  ) => {
    return (
      results.find((r) => (r.genre_ids || []).includes(16) && r.backdrop_path) ||
      results.find((r) => (r.genre_ids || []).includes(16)) ||
      results.find((r) => r.backdrop_path) ||
      results[0]
    )
  }

  const toUrls = (hit: {
    id: number
    poster_path?: string | null
    backdrop_path?: string | null
  }): TmdbArtworkUrls => ({
    tmdbId: hit.id,
    posterUrl: hit.poster_path ? `https://image.tmdb.org/t/p/w780${hit.poster_path}` : '',
    backdropUrl: hit.backdrop_path ? `https://image.tmdb.org/t/p/w1280${hit.backdrop_path}` : ''
  })

  let targetId = options.tmdbId ?? null

  try {
    if (targetId) {
      const url = `${base}/tv/${targetId}?language=zh-CN${keyParam}`
      const detail = await fetchJson<{
        id: number
        poster_path?: string | null
        backdrop_path?: string | null
      }>(url, settings, { headers: authHeaders, timeoutMs: 10_000 })

      if (detail.backdrop_path || detail.poster_path) {
        return toUrls(detail)
      }
    }

    const variants = buildTitleVariants(options.titles)
    for (const q of variants.slice(0, 5)) {
      // 1. Try TV search with year first (if available), then retry without year (fixes Season 2+ mismatch)
      const tvQueries = options.year
        ? [
            `${base}/search/tv?query=${encodeURIComponent(q)}&language=zh-CN&first_air_date_year=${encodeURIComponent(options.year)}${keyParam}`,
            `${base}/search/tv?query=${encodeURIComponent(q)}&language=zh-CN${keyParam}`
          ]
        : [`${base}/search/tv?query=${encodeURIComponent(q)}&language=zh-CN${keyParam}`]

      for (const tvUrl of tvQueries) {
        const res = await fetchJson<{
          results?: Array<{
            id: number
            poster_path?: string | null
            backdrop_path?: string | null
            genre_ids?: number[]
          }>
        }>(tvUrl, settings, { headers: authHeaders, timeoutMs: 10_000 })

        const hit = pickBestHit(res.results || [])
        if (hit && (hit.backdrop_path || hit.poster_path)) {
          return toUrls(hit)
        }
      }

      // 2. Fallback to Movie search for anime films / OVAs
      const movieUrl = `${base}/search/movie?query=${encodeURIComponent(q)}&language=zh-CN${keyParam}`
      const movieRes = await fetchJson<{
        results?: Array<{
          id: number
          poster_path?: string | null
          backdrop_path?: string | null
          genre_ids?: number[]
        }>
      }>(movieUrl, settings, { headers: authHeaders, timeoutMs: 10_000 })

      const movieHit = pickBestHit(movieRes.results || [])
      if (movieHit && (movieHit.backdrop_path || movieHit.poster_path)) {
        return toUrls(movieHit)
      }
    }
  } catch {
    // Ignore TMDB failure; AniList & local frame capture fallbacks will take over
  }

  return { tmdbId: targetId, posterUrl: '', backdropUrl: '' }
}

/**
 * Zero-key direct-connect cover fallback via TVMaze (reachable without proxy in China).
 */
export async function searchTvMazeCoverUrl(
  titles: string[],
  settings: AppSettings
): Promise<string> {
  for (const title of buildTitleVariants(titles)) {
    try {
      const results = await fetchJson<
        Array<{
          show?: {
            image?: { original?: string; medium?: string }
          }
        }>
      >(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(title)}`, settings, {
        timeoutMs: 8_000
      })
      const firstImg = results.find((x) => x.show?.image?.original || x.show?.image?.medium)
      if (firstImg?.show?.image) {
        return firstImg.show.image.original || firstImg.show.image.medium || ''
      }
    } catch {
      // Continue trying next title variant
    }
  }
  return ''
}

export async function resolveSeriesBackdrop(options: {
  cacheKey: string
  tmdbId?: number | null
  titles: string[]
  year?: string
  videoPaths?: string[]
  settings: AppSettings
  forceLocalFrame?: boolean
  seekPercent?: number
  overwrite?: boolean
}): Promise<{
  backdropPath: string | null
  source: BackdropSource
  resolvedTmdbId: number | null
}> {
  const paths = getAppPaths()
  const backdropDest = path.join(paths.backdropsDir, `${options.cacheKey}_backdrop.jpg`)

  if (options.forceLocalFrame) {
    const videos = (options.videoPaths || []).filter((p) => p && fs.existsSync(p))
    if (videos.length > 0) {
      const picked = videos[Math.floor(Math.random() * videos.length)]
      const pct = options.seekPercent ?? 16 + Math.floor(Math.random() * 62)
      const captured = await captureBackdropFromVideo(picked, backdropDest, options.settings, pct)
      if (captured) {
        return { backdropPath: captured, source: 'local-frame', resolvedTmdbId: options.tmdbId ?? null }
      }
    }
    return { backdropPath: null, source: 'none', resolvedTmdbId: options.tmdbId ?? null }
  }

  if (!options.overwrite && fs.existsSync(backdropDest)) {
    const stat = fs.statSync(backdropDest)
    if (stat.size > 4096) {
      return { backdropPath: backdropDest, source: 'tmdb', resolvedTmdbId: options.tmdbId ?? null }
    }
  }

  // 1. TMDB 16:9 backdrop (when API key is configured)
  const tmdbArt = await fetchTmdbArtwork(
    {
      tmdbId: options.tmdbId,
      titles: options.titles,
      year: options.year
    },
    options.settings
  )
  if (tmdbArt.backdropUrl) {
    const saved = await downloadImageToCache(
      tmdbArt.backdropUrl,
      backdropDest,
      options.settings,
      Boolean(options.overwrite)
    )
    if (saved) {
      return { backdropPath: saved, source: 'tmdb', resolvedTmdbId: tmdbArt.tmdbId }
    }
  }

  // 2. Zero-key AniList official ultra-wide anime banner
  const anilistUrl = await fetchAniListBannerUrl(options.titles, options.settings)
  if (anilistUrl) {
    const saved = await downloadImageToCache(
      anilistUrl,
      backdropDest,
      options.settings,
      Boolean(options.overwrite)
    )
    if (saved) {
      return { backdropPath: saved, source: 'anilist', resolvedTmdbId: tmdbArt.tmdbId }
    }
  }

  // 3. 100% offline local HD video frame capture via mpv (opt-in setting, default OFF)
  if (options.settings.autoCaptureLocalThumbnails) {
    const videos = (options.videoPaths || []).filter((p) => p && fs.existsSync(p))
    if (videos.length > 0) {
      const captured = await captureBackdropFromVideo(
        videos[0],
        backdropDest,
        options.settings,
        options.seekPercent ?? 28
      )
      if (captured) {
        return { backdropPath: captured, source: 'local-frame', resolvedTmdbId: tmdbArt.tmdbId }
      }
    }
  }

  return { backdropPath: null, source: 'none', resolvedTmdbId: tmdbArt.tmdbId }
}

export async function cacheSeasonArtwork(options: {
  cacheKey: string
  bgmCoverUrl?: string
  anirssCoverUrl?: string
  tmdbId?: number | null
  titles: string[]
  year?: string
  videoPaths?: string[]
  settings: AppSettings
}): Promise<{
  coverPath: string | null
  backdropPath: string | null
  resolvedTmdbId: number | null
}> {
  const paths = getAppPaths()
  const coverDest = path.join(paths.coversDir, `${options.cacheKey}.jpg`)
  const backdropDest = path.join(paths.backdropsDir, `${options.cacheKey}_backdrop.jpg`)

  const tmdbArt = await fetchTmdbArtwork(
    {
      tmdbId: options.tmdbId,
      titles: options.titles,
      year: options.year
    },
    options.settings
  )

  // Cover priority: Bangumi large -> ANI-RSS cover -> TMDB poster -> TVMaze zero-key fallback
  const coverCandidates = [
    options.bgmCoverUrl || '',
    options.anirssCoverUrl || '',
    tmdbArt.posterUrl
  ].filter(Boolean)

  let coverPath: string | null = null
  for (const url of coverCandidates) {
    coverPath = await downloadImageToCache(url, coverDest, options.settings)
    if (coverPath) break
  }

  if (!coverPath) {
    const tvmazeUrl = await searchTvMazeCoverUrl(options.titles, options.settings)
    if (tvmazeUrl) {
      coverPath = await downloadImageToCache(tvmazeUrl, coverDest, options.settings)
    }
  }

  // Backdrop priority: TMDB backdrop -> Zero-key AniList banner -> Local HD video frame
  let backdropPath: string | null = null
  if (tmdbArt.backdropUrl) {
    backdropPath = await downloadImageToCache(tmdbArt.backdropUrl, backdropDest, options.settings)
  }

  if (!backdropPath) {
    const anilistUrl = await fetchAniListBannerUrl(options.titles, options.settings)
    if (anilistUrl) {
      backdropPath = await downloadImageToCache(anilistUrl, backdropDest, options.settings)
    }
  }

  if (
    !backdropPath &&
    options.settings.autoCaptureLocalThumbnails &&
    options.videoPaths &&
    options.videoPaths.length > 0
  ) {
    const firstVideo = options.videoPaths.find((p) => p && fs.existsSync(p))
    if (firstVideo) {
      backdropPath = await captureBackdropFromVideo(firstVideo, backdropDest, options.settings, 28)
    }
  }

  return {
    coverPath,
    backdropPath,
    resolvedTmdbId: tmdbArt.tmdbId
  }
}

/**
 * Fetches official 16:9 episode still URLs for an entire season in 1 TMDB API call.
 */
export async function fetchTmdbSeasonStills(
  tmdbId: number,
  seasonNumber: number,
  settings: AppSettings
): Promise<Map<number, string>> {
  const result = new Map<number, string>()
  const apiKey = (settings.tmdbApiKey || '').trim()
  if (!apiKey || !tmdbId || tmdbId <= 0) return result

  const base = getTmdbBase(settings)
  const isBearer = apiKey.length > 45 && apiKey.includes('.')
  const authHeaders: Record<string, string> = isBearer ? { Authorization: `Bearer ${apiKey}` } : {}
  const keyParam = isBearer ? '' : `&api_key=${encodeURIComponent(apiKey)}`

  try {
    const url = `${base}/tv/${tmdbId}/season/${seasonNumber}?language=zh-CN${keyParam}`
    const data = await fetchJson<{
      episodes?: Array<{
        episode_number?: number
        still_path?: string | null
      }>
    }>(url, settings, { headers: authHeaders, timeoutMs: 12_000 })

    for (const ep of data.episodes || []) {
      if (ep.episode_number && ep.still_path) {
        result.set(ep.episode_number, `https://image.tmdb.org/t/p/w780${ep.still_path}`)
      }
    }
  } catch {
    // Ignore TMDB failure; local frame capture will fill in seamlessly
  }

  return result
}

const activeThumbnailHydrations = new Set<number>()

/**
 * Silently fills missing episode thumbnails for a season:
 * 1) Official 16:9 stills from TMDB season endpoint (1 API call for the whole season)
 * 2) Local HD frame capture via headless mpv for any remaining episodes with local files
 */
export async function hydrateSeasonEpisodeThumbnails(options: {
  seasonId: number
  tmdbId: number | null
  seasonNumber: number
  titles: string[]
  year: string
  episodes: Array<{
    episodeId: number
    episodeNumber: number
    isSpecial: boolean
    filePath: string | null
  }>
  settings: AppSettings
  onEpisodeReady: (episodeId: number, thumbPath: string) => void
  onResolvedTmdbId?: (tmdbId: number) => void
}): Promise<number> {
  if (options.episodes.length === 0) return 0
  if (activeThumbnailHydrations.has(options.seasonId)) return 0
  activeThumbnailHydrations.add(options.seasonId)

  const paths = getAppPaths()
  let updated = 0

  try {
    let resolvedTmdbId = options.tmdbId
    if (!resolvedTmdbId && (options.settings.tmdbApiKey || '').trim()) {
      const art = await fetchTmdbArtwork(
        { titles: options.titles, year: options.year },
        options.settings
      )
      if (art.tmdbId) {
        resolvedTmdbId = art.tmdbId
        options.onResolvedTmdbId?.(art.tmdbId)
      }
    }

    const normalStills =
      resolvedTmdbId && options.seasonNumber > 0
        ? await fetchTmdbSeasonStills(resolvedTmdbId, options.seasonNumber, options.settings)
        : new Map<number, string>()

    const spStills =
      resolvedTmdbId && options.episodes.some((e) => e.isSpecial)
        ? await fetchTmdbSeasonStills(resolvedTmdbId, 0, options.settings)
        : new Map<number, string>()

    for (const ep of options.episodes) {
      const destPath = path.join(paths.thumbsDir, `ep_${ep.episodeId}.jpg`)
      let thumbPath: string | null = null

      // 1. Try TMDB official episode still first
      const stillUrl = ep.isSpecial
        ? spStills.get(Math.round(ep.episodeNumber))
        : normalStills.get(Math.round(ep.episodeNumber))
      if (stillUrl) {
        thumbPath = await downloadImageToCache(stillUrl, destPath, options.settings)
      }

      // 2. Fallback to silent local HD video frame capture via mpv (only when enabled in Settings)
      if (!thumbPath && options.settings.autoCaptureLocalThumbnails && ep.filePath) {
        thumbPath = await captureBackdropFromVideo(ep.filePath, destPath, options.settings, 24)
      }

      if (thumbPath) {
        options.onEpisodeReady(ep.episodeId, thumbPath)
        updated++
      }
    }
  } finally {
    activeThumbnailHydrations.delete(options.seasonId)
  }

  return updated
}
