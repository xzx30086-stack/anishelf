import fs from 'node:fs'
import path from 'node:path'

export interface ParsedTvShowNfo {
  nfoPath: string
  seriesDir: string
  title: string
  originalTitle: string
  summary: string
  year: string
  rating: number
  tags: string[]
  tmdbId: number | null
  bgmSubjectId: number | null
  localCoverPath: string | null
  localBackdropPath: string | null
}

export interface TvShowNfoWriteData {
  title: string
  originalTitle?: string
  summary?: string
  year?: string
  rating?: number
  tags?: string[]
  tmdbId?: number | null
  bgmSubjectId?: number | null
}

const SEASON_FOLDER_RE = /^(?:season\s*\d+|s0?\d+|sp|specials|ova|oad|extra|extras)$/i

export function resolveSeriesRootDir(folderPath: string): string {
  const clean = path.resolve(folderPath)
  const base = path.basename(clean)
  if (SEASON_FOLDER_RE.test(base)) {
    const parent = path.dirname(clean)
    if (parent && parent !== clean) return parent
  }
  return clean
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function extractFirstTag(xml: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i')
  const m = re.exec(xml)
  return m ? decodeXmlEntities(m[1]) : ''
}

function extractAllTags(xml: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'gi')
  const out: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) {
    const val = decodeXmlEntities(m[1])
    if (val) out.push(val)
  }
  return out
}

function extractUniqueId(xml: string, types: string[]): number | null {
  const re = /<uniqueid\b([^>]*)>([\s\S]*?)<\/uniqueid>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1] || ''
    const typeMatch = /\btype\s*=\s*["']([^"']+)["']/i.exec(attrs)
    const typeVal = (typeMatch?.[1] || '').toLowerCase()
    if (types.includes(typeVal)) {
      const num = parseInt(decodeXmlEntities(m[2]), 10)
      if (Number.isFinite(num) && num > 0) return num
    }
  }
  return null
}

function findFirstExistingImage(dirs: string[], baseNames: string[]): string | null {
  const exts = ['.jpg', '.jpeg', '.png', '.webp']
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue
    for (const name of baseNames) {
      for (const ext of exts) {
        const candidate = path.join(dir, `${name}${ext}`)
        try {
          if (fs.existsSync(candidate) && fs.statSync(candidate).size > 512) {
            return candidate
          }
        } catch {
          // ignore
        }
      }
    }
  }
  return null
}

export function parseTvShowNfoXml(
  xml: string,
  nfoPath: string,
  seriesDir: string,
  localCoverPath: string | null = null,
  localBackdropPath: string | null = null
): ParsedTvShowNfo {
  const title = extractFirstTag(xml, 'title')
  const originalTitle = extractFirstTag(xml, 'originaltitle')
  const summary = extractFirstTag(xml, 'plot') || extractFirstTag(xml, 'outline')
  const rawYear =
    extractFirstTag(xml, 'year') ||
    extractFirstTag(xml, 'premiered').slice(0, 4) ||
    extractFirstTag(xml, 'aired').slice(0, 4)
  const yearMatch = /\d{4}/.exec(rawYear)
  const year = yearMatch ? yearMatch[0] : ''

  let rating = 0
  const directRating = parseFloat(extractFirstTag(xml, 'rating'))
  if (Number.isFinite(directRating) && directRating > 0 && directRating <= 10) {
    rating = directRating
  } else {
    const nestedValue = parseFloat(extractFirstTag(xml, 'value'))
    if (Number.isFinite(nestedValue) && nestedValue > 0 && nestedValue <= 10) {
      rating = nestedValue
    }
  }

  const tagSet = new Set<string>()
  for (const t of [...extractAllTags(xml, 'tag'), ...extractAllTags(xml, 'genre')]) {
    if (t) tagSet.add(t)
  }

  const tmdbRaw = parseInt(extractFirstTag(xml, 'tmdbid'), 10)
  const tmdbId =
    Number.isFinite(tmdbRaw) && tmdbRaw > 0
      ? tmdbRaw
      : extractUniqueId(xml, ['tmdb', 'themoviedb'])

  const bgmRaw = parseInt(
    extractFirstTag(xml, 'bgmid') || extractFirstTag(xml, 'bangumiid'),
    10
  )
  const bgmSubjectId =
    Number.isFinite(bgmRaw) && bgmRaw > 0
      ? bgmRaw
      : extractUniqueId(xml, ['bangumi', 'bgm'])

  return {
    nfoPath,
    seriesDir,
    title,
    originalTitle,
    summary,
    year,
    rating,
    tags: Array.from(tagSet),
    tmdbId,
    bgmSubjectId,
    localCoverPath,
    localBackdropPath
  }
}

/**
 * Looks for tvshow.nfo and local poster/fanart in the season folder or its parent series folder.
 */
export function readTvShowNfoForFolder(folderPath: string): ParsedTvShowNfo | null {
  if (!folderPath) return null
  const cleanFolder = path.resolve(folderPath)
  const seriesRoot = resolveSeriesRootDir(cleanFolder)
  const searchDirs = seriesRoot !== cleanFolder ? [seriesRoot, cleanFolder] : [cleanFolder]

  const localCoverPath = findFirstExistingImage(searchDirs, ['poster', 'cover', 'folder'])
  const localBackdropPath = findFirstExistingImage(searchDirs, [
    'fanart',
    'backdrop',
    'banner',
    'landscape'
  ])

  for (const dir of searchDirs) {
    const nfoPath = path.join(dir, 'tvshow.nfo')
    try {
      if (fs.existsSync(nfoPath) && fs.statSync(nfoPath).isFile()) {
        const xml = fs.readFileSync(nfoPath, 'utf-8').replace(/^\uFEFF/, '')
        return parseTvShowNfoXml(xml, nfoPath, dir, localCoverPath, localBackdropPath)
      }
    } catch {
      // ignore unreadable nfo
    }
  }

  // Even without tvshow.nfo, surface local poster/fanart if present
  if (localCoverPath || localBackdropPath) {
    return {
      nfoPath: '',
      seriesDir: seriesRoot,
      title: '',
      originalTitle: '',
      summary: '',
      year: '',
      rating: 0,
      tags: [],
      tmdbId: null,
      bgmSubjectId: null,
      localCoverPath,
      localBackdropPath
    }
  }

  return null
}

export function writeTvShowNfo(folderPath: string, data: TvShowNfoWriteData): string {
  const seriesRoot = resolveSeriesRootDir(folderPath)
  fs.mkdirSync(seriesRoot, { recursive: true })
  const nfoPath = path.join(seriesRoot, 'tvshow.nfo')

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<tvshow>',
    `  <title>${escapeXml(data.title || '')}</title>`
  ]

  if (data.originalTitle?.trim()) {
    lines.push(`  <originaltitle>${escapeXml(data.originalTitle.trim())}</originaltitle>`)
  }
  if (data.summary?.trim()) {
    lines.push(`  <plot>${escapeXml(data.summary.trim())}</plot>`)
  }
  if (data.year?.trim()) {
    lines.push(`  <year>${escapeXml(data.year.trim())}</year>`)
  }
  if (data.rating && data.rating > 0) {
    lines.push(`  <rating>${data.rating.toFixed(1)}</rating>`)
  }
  if (data.tmdbId && data.tmdbId > 0) {
    lines.push(`  <tmdbid>${data.tmdbId}</tmdbid>`)
    lines.push(`  <uniqueid type="tmdb" default="true">${data.tmdbId}</uniqueid>`)
  }
  if (data.bgmSubjectId && data.bgmSubjectId > 0) {
    lines.push(`  <uniqueid type="bangumi">${data.bgmSubjectId}</uniqueid>`)
  }
  for (const tag of data.tags || []) {
    const clean = tag.trim()
    if (clean) {
      lines.push(`  <tag>${escapeXml(clean)}</tag>`)
    }
  }
  lines.push('</tvshow>', '')

  const tmpPath = `${nfoPath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmpPath, lines.join('\n'), 'utf-8')
  fs.renameSync(tmpPath, nfoPath)
  return nfoPath
}

function normalizeExportImageExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.png' || ext === '.webp') return ext
  return '.jpg'
}

function copyArtworkAtomically(srcPath: string, seriesRoot: string, baseName: string): string | null {
  if (!srcPath || !fs.existsSync(srcPath)) return null
  try {
    const stat = fs.statSync(srcPath)
    if (!stat.isFile() || stat.size < 512) return null
    const ext = normalizeExportImageExt(srcPath)
    const destPath = path.join(seriesRoot, `${baseName}${ext}`)
    if (path.resolve(srcPath).toLowerCase() === path.resolve(destPath).toLowerCase()) {
      return destPath
    }
    const tmpPath = `${destPath}.${process.pid}.${Date.now()}.tmp`
    fs.copyFileSync(srcPath, tmpPath)
    fs.renameSync(tmpPath, destPath)
    return destPath
  } catch {
    return null
  }
}

export function exportArtworkToSeriesDir(
  folderPath: string,
  coverPath: string | null | undefined,
  backdropPath: string | null | undefined
): { posterPath: string | null; fanartPath: string | null } {
  const seriesRoot = resolveSeriesRootDir(folderPath)
  fs.mkdirSync(seriesRoot, { recursive: true })
  const posterPath = coverPath ? copyArtworkAtomically(coverPath, seriesRoot, 'poster') : null
  const fanartPath = backdropPath ? copyArtworkAtomically(backdropPath, seriesRoot, 'fanart') : null
  return { posterPath, fanartPath }
}
