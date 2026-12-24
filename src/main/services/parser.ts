import path from 'node:path'
import { SUBTITLE_EXTENSIONS, VIDEO_EXTENSIONS } from '@shared/constants'
import type { SeasonKind } from '@shared/types'

export interface ParsedMediaFilename {
  rawEpisodeNumber: number | null
  seasonHint: number | null
  isSpecial: boolean
  isBonusNoise: boolean
  subgroup: string
  versionTag: string
  titleHint: string
}

export interface ParsedFolderContext {
  seriesTitle: string
  altTitles: string[]
  groupKey: string
  seasonNumber: number
  seasonType: SeasonKind
}

const NOISE_BRACKET_PATTERNS = [
  /^(?:1920x1080|1280x720|3840x2160|1080p|720p|2160p|4k)$/i,
  /^(?:hevc|avc|h\.?264|h\.?265|x264|x265|av1|10bit|8bit|ma10p|hi10p|yuv420p10)$/i,
  /^(?:aac|flac|ac3|eac3|opus|dts|truehd|mp3|2audio|dual[\s-]?audio)$/i,
  /^(?:web-?dl|webrip|bdrip|bdremux|bluray|blu-ray|tvrip|dvdrip|remux)$/i,
  /^(?:chs|cht|gb|big5|jpsc|jptc|sc|tc|jpn|jap|chs&jpn|cht&jpn|简日|繁日|简繁|简体|繁体|内封|内嵌|外挂|双语|简日双语|繁日双语)$/i,
  /^[0-9a-f]{8}$/i // CRC32
]

const BONUS_NOISE_RE =
  /(?:^|[\s[\]()\-_.])(ncop|nced|creditless\s*(?:op|ed)|menu|cm\d*|pv\d*|trailer|preview|teaser)(?:[\s[\]()\-_.\d]|$)/i

const SPECIAL_EP_RE =
  /(?:^|[\s[\]()\-_.])(?:sp|ova|oad|special|番外|特典)[\s._-]*(\d{1,3}(?:\.\d)?)/i

const SEASON_FOLDER_RE =
  /^(?:season[\s._-]*(\d{1,2})|s(\d{1,2})|第\s*([一二三四五六七八九十\d]+)\s*[季期]|specials?|sp|ova|oad)$/i

const CN_NUM_MAP: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10
}

function parseChineseOrArabicInt(raw: string): number {
  if (/^\d+$/.test(raw)) return Number(raw)
  if (raw.length === 1 && CN_NUM_MAP[raw]) return CN_NUM_MAP[raw]
  if (raw.startsWith('十')) {
    const tail = raw.slice(1)
    return 10 + (CN_NUM_MAP[tail] || 0)
  }
  return 1
}

export interface ParsedMovieFilename {
  title: string
  altTitles: string[]
  year: string
  subgroup: string
  versionTag: string
}

const MOVIE_ROOT_DIR_RE = /^(?:电影|movies?|films?|cinema|剧场版)$/i

export function isMovieLibraryDirName(dirPath: string): boolean {
  const base = path.basename(path.resolve(dirPath)).trim()
  return MOVIE_ROOT_DIR_RE.test(base)
}

export function parseMovieFilename(fileName: string): ParsedMovieFilename {
  const ext = path.extname(fileName)
  let stem = fileName.slice(0, fileName.length - ext.length).trim()

  let subgroup = ''
  const firstBracket = /^\[([^\]]+)\]/.exec(stem)
  if (
    firstBracket &&
    !isTechnicalBracket(firstBracket[1]) &&
    !/^\d{1,3}(?:v\d)?$/i.test(firstBracket[1].trim())
  ) {
    subgroup = firstBracket[1].trim()
    stem = stem.slice(firstBracket[0].length).trim()
  }

  let versionTag = ''
  const verMatch = /(?:\b|\d)(v[2-9])(?:\b|[\]\s._-])/i.exec(stem)
  if (verMatch) {
    versionTag = verMatch[1].toLowerCase()
  } else if (/2160p|4k|uhd/i.test(stem)) {
    versionTag = '4K'
  } else if (/bdrip|bluray|blu-ray|bd1080p/i.test(stem)) {
    versionTag = 'BD'
  }

  // Extract release year (19xx/20xx) and prefer the segment preceding it as the clean movie title
  let year = ''
  let titlePart = stem
  const yearMatches = Array.from(
    stem.matchAll(/(?:^|[\s.(_\[-])((?:19|20)\d{2})(?=$|[\s.)_\]-])/g)
  )
  if (yearMatches.length > 0) {
    const picked = yearMatches[yearMatches.length - 1]
    year = picked[1]
    const cutIdx = picked.index ?? 0
    const before = stem.slice(0, cutIdx).trim()
    if (before.length >= 1) {
      titlePart = before
    }
  }

  // Also strip trailing codec/release tokens if no year preceded them
  titlePart = titlePart
    .replace(
      /(?:^|[\s._\[(-])(?:uhd|bluray|blu-ray|bdrip|bdremux|bd\d{3,4}p|web-?dl|webrip|remux|2160p|1080p|720p|4k|x264|x265|h\.?264|h\.?265|hevc|avc|hdr\d*|aac|flac|dts[\d.]*|ac3|eac3|10bit|8bit).*$/i,
      ''
    )
    .replace(/[._]+/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const altTitles: string[] = []
  let primaryTitle = titlePart || stem.replace(/[._]+/g, ' ').trim()

  // Split bilingual movie names like "长江七号 CJ7" -> title: "长江七号", altTitles: ["CJ7"]
  const cjkLatinMatch = /^([\u4e00-\u9fff\u3040-\u30ff][\u4e00-\u9fff\u3040-\u30ff\s\d：:·！!？?～~]*?)\s+([A-Za-z][A-Za-z0-9\s:'&!.,-]*)$/.exec(
    primaryTitle
  )
  if (cjkLatinMatch) {
    primaryTitle = cjkLatinMatch[1].trim()
    const latinAlt = cjkLatinMatch[2].trim()
    if (latinAlt.length >= 2) {
      altTitles.push(latinAlt)
    }
  }

  return {
    title: primaryTitle,
    altTitles,
    year,
    subgroup,
    versionTag
  }
}

export function isVideoFile(fileName: string): boolean {
  return VIDEO_EXTENSIONS.has(path.extname(fileName).toLowerCase())
}

export function isSubtitleFile(fileName: string): boolean {
  return SUBTITLE_EXTENSIONS.has(path.extname(fileName).toLowerCase())
}

function isTechnicalBracket(content: string): boolean {
  const tokens = content
    .split(/[\s+/,&_|-]+/)
    .map((t) => t.trim())
    .filter(Boolean)
  if (tokens.length === 0) return true
  return tokens.every((tok) => NOISE_BRACKET_PATTERNS.some((re) => re.test(tok)))
}

export function normalizeGroupKey(title: string): string {
  return title
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, '')
    .replace(/(?:season\s*\d+|s\d{1,2}|\d+(?:st|nd|rd|th)\s*season|part\s*\d+|cour\s*\d+)/gi, '')
    .replace(/第\s*[一二三四五六七八九十\d]+\s*[季期部]/g, '')
    .replace(/(?:ova|oad|剧场版|总集篇|特别篇)$/gi, '')
    .replace(/[\s\-_~～:：!！?？.。·/\\'"“”‘’[\]()【】]+/g, '')
    .toLowerCase()
    .trim()
}

export function cleanAnimeTitle(rawName: string): {
  baseTitle: string
  altTitles: string[]
  seasonHint: number | null
  seasonType: SeasonKind
} {
  let text = rawName.trim()

  // Strip leading subgroup [SubGroup] if followed by title
  const leadingBrackets = /^\[([^\]]+)\]\s*(.+)$/.exec(text)
  if (leadingBrackets && !isTechnicalBracket(leadingBrackets[1])) {
    const rest = leadingBrackets[2].trim()
    if (rest.length >= 2) {
      text = rest
    }
  }

  // Remove technical bracket blocks anywhere
  text = text.replace(/\[([^\]]+)\]/g, (_m, inner: string) => {
    if (isTechnicalBracket(inner)) return ' '
    if (/^(?:fin|end|全集|合集|完结|\d+-\d+)$/i.test(inner.trim())) return ' '
    return ` ${inner} `
  })

  // Strip trailing year like (2024)
  text = text.replace(/\(\s*(?:19|20)\d{2}\s*\)/g, ' ')

  let seasonHint: number | null = null
  let seasonType: SeasonKind = 'tv'

  const sMatch =
    /(?:[\s._-]season[\s._-]*(\d{1,2})|[\s._-]s(\d{1,2})(?:\b|$)|(\d{1,2})(?:st|nd|rd|th)\s+season|第\s*([一二三四五六七八九十\d]+)\s*[季期])/i.exec(
      text
    )
  if (sMatch) {
    const numStr = sMatch[1] || sMatch[2] || sMatch[3] || sMatch[4]
    seasonHint = parseChineseOrArabicInt(numStr)
  }

  if (/(?:\bova\b|\boad\b|特别篇)/i.test(text)) {
    seasonType = 'ova'
  } else if (/(?:剧场版|\bmovie\b)/i.test(text)) {
    seasonType = 'movie'
  }

  // Split multilingual titles like "葬送的芙莉莲 / Sousou no Frieren"
  const segments = text
    .split(/\s*[/|]\s*/)
    .map((s) =>
      s
        .replace(/(?:[\s._-]season[\s._-]*\d{1,2}|[\s._-]s\d{1,2}\b|\d{1,2}(?:st|nd|rd|th)\s+season|第\s*[一二三四五六七八九十\d]+\s*[季期])/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((s) => s.length > 0)

  const baseTitle = segments[0] || rawName.trim()
  const altTitles = segments.slice(1)

  return {
    baseTitle,
    altTitles,
    seasonHint,
    seasonType
  }
}

export function parseFolderContext(folderPath: string): ParsedFolderContext {
  const baseName = path.basename(folderPath)
  const parentName = path.basename(path.dirname(folderPath))

  const seasonFolderMatch = SEASON_FOLDER_RE.exec(baseName.trim())
  if (seasonFolderMatch && parentName && !/^[a-zA-Z]:\\?$/.test(parentName)) {
    const isSpecialFolder = /^(?:specials?|sp|ova|oad)$/i.test(baseName.trim())
    const seasonNumber = isSpecialFolder
      ? 0
      : parseChineseOrArabicInt(
          seasonFolderMatch[1] || seasonFolderMatch[2] || seasonFolderMatch[3] || '1'
        )
    const cleanedParent = cleanAnimeTitle(parentName)
    return {
      seriesTitle: cleanedParent.baseTitle,
      altTitles: cleanedParent.altTitles,
      groupKey: normalizeGroupKey(cleanedParent.baseTitle) || cleanedParent.baseTitle.toLowerCase(),
      seasonNumber,
      seasonType: isSpecialFolder ? 'sp' : cleanedParent.seasonType
    }
  }

  const cleaned = cleanAnimeTitle(baseName)
  return {
    seriesTitle: cleaned.baseTitle,
    altTitles: cleaned.altTitles,
    groupKey: normalizeGroupKey(cleaned.baseTitle) || cleaned.baseTitle.toLowerCase(),
    seasonNumber: cleaned.seasonHint ?? 1,
    seasonType: cleaned.seasonType
  }
}

export function parseMediaFilename(fileName: string): ParsedMediaFilename {
  const ext = path.extname(fileName)
  const stem = fileName.slice(0, fileName.length - ext.length).trim()

  // Extract subgroup from first [...] if non-technical and non-numeric
  let subgroup = ''
  const firstBracket = /^\[([^\]]+)\]/.exec(stem)
  if (
    firstBracket &&
    !isTechnicalBracket(firstBracket[1]) &&
    !/^\d{1,3}(?:v\d)?$/i.test(firstBracket[1].trim())
  ) {
    subgroup = firstBracket[1].trim()
  }

  // Extract version tag (v2, v3, BDRip)
  let versionTag = ''
  const verMatch = /(?:\b|\d)(v[2-9])(?:\b|[\]\s._-])/i.exec(stem)
  if (verMatch) {
    versionTag = verMatch[1].toLowerCase()
  } else if (/bdrip|bluray|blu-ray/i.test(stem)) {
    versionTag = 'BD'
  }

  const isBonusNoise = BONUS_NOISE_RE.test(stem)

  // Remove technical brackets & resolutions so numbers like 1080, 265, 10bit, CRC32 never masquerade as episode numbers
  let working = stem
    .replace(/\[[0-9a-fA-F]{8}\]/g, ' ')
    .replace(
      /\b(?:1920x1080|1280x720|3840x2160|1080p|720p|2160p|4k|x264|x265|h\.?264|h\.?265|hevc|av1|10bit|8bit|ma10p|hi10p|aac|flac|eac3|mp4|mkv)\b/gi,
      ' '
    )
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, ' ')

  let seasonHint: number | null = null
  let rawEpisodeNumber: number | null = null
  let isSpecial = false

  // 1. Standard S01E05 / S2E12.5
  const sxeMatch = /(?:^|[\s[\]._-])S(\d{1,2})\s*E(\d{1,4}(?:\.\d)?)(?:v\d)?(?=$|[\s[\]._-])/i.exec(
    working
  )
  if (sxeMatch) {
    seasonHint = Number(sxeMatch[1])
    rawEpisodeNumber = Number(sxeMatch[2])
    if (seasonHint === 0) {
      isSpecial = true
    }
  }

  // 2. Special episode SP01 / OVA 02 / OAD 1
  if (rawEpisodeNumber === null) {
    const spMatch = SPECIAL_EP_RE.exec(working)
    if (spMatch) {
      isSpecial = true
      rawEpisodeNumber = Number(spMatch[1])
    } else if (/(?:^|[\s[\]()\-_.])(?:ova|oad|特别篇|剧场版)(?:[\s[\]()\-_.]|$)/i.test(working) && !isBonusNoise) {
      isSpecial = true
    }
  }

  // 3. Explicit Chinese/EP markers: 第05话 / 第05集 / EP05 / Episode 05
  if (rawEpisodeNumber === null) {
    const epMarkerMatch =
      /(?:第\s*(\d{1,4}(?:\.\d)?)\s*[话話集回]|(?:^|[\s[\]._-])(?:ep|episode|e)[\s._-]*(\d{1,4}(?:\.\d)?)(?:v\d)?(?=$|[\s[\]._-]))/i.exec(
        working
      )
    if (epMarkerMatch) {
      rawEpisodeNumber = Number(epMarkerMatch[1] || epMarkerMatch[2])
    }
  }

  // 4. Bracketed episode number: [05] or [05v2] or [12.5]
  if (rawEpisodeNumber === null) {
    const bracketMatches = Array.from(working.matchAll(/\[(\d{1,3}(?:\.\d)?)(?:v\d)?(?:\s*(?:fin|end))?\]/gi))
    if (bracketMatches.length > 0) {
      // Pick the last numeric bracket (in case title starts with [86])
      const last = bracketMatches[bracketMatches.length - 1]
      rawEpisodeNumber = Number(last[1])
    }
  }

  // 5. Hyphen separator: "Title - 05 (1080p)" or "Title - 05v2 [WebRip]"
  if (rawEpisodeNumber === null) {
    const dashMatch = /\s-\s*(\d{1,4}(?:\.\d)?)(?:v\d)?(?=$|[\s[\](._-])/i.exec(working)
    if (dashMatch) {
      rawEpisodeNumber = Number(dashMatch[1])
    }
  }

  // 6. Fallback standalone 2-3 digit number near end of title (excluding years 19xx/20xx)
  if (rawEpisodeNumber === null && !isBonusNoise) {
    const strippedBrackets = working.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    const tokens = Array.from(strippedBrackets.matchAll(/(?:^|[\s._-])(\d{1,3}(?:\.\d)?)(?:v\d)?(?=$|[\s._-])/gi))
    if (tokens.length > 0) {
      const candidate = Number(tokens[tokens.length - 1][1])
      if (candidate >= 0 && candidate < 1900) {
        rawEpisodeNumber = candidate
      }
    }
  }

  if (rawEpisodeNumber === null && isSpecial && !isBonusNoise) {
    rawEpisodeNumber = 1
  }

  // Extract a title hint by stripping subgroup, brackets, and episode suffix
  let titleHint = stem
  if (subgroup) {
    titleHint = titleHint.replace(/^\[[^\]]+\]\s*/, '')
  }
  titleHint = titleHint
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/S\d{1,2}E\d{1,4}(?:\.\d)?.*/i, '')
    .replace(/\s-\s*\d{1,4}(?:\.\d)?.*/, '')
    .replace(/第\s*\d{1,4}\s*[话話集回].*/, '')
    .replace(/\s+/g, ' ')
    .trim()

  return {
    rawEpisodeNumber,
    seasonHint,
    isSpecial,
    isBonusNoise,
    subgroup,
    versionTag,
    titleHint
  }
}

export function matchExternalSubtitles(videoFilePath: string, siblingFilePaths: string[]): string[] {
  const videoExt = path.extname(videoFilePath)
  const videoBase = path.basename(videoFilePath, videoExt).toLowerCase()
  const matched: string[] = []

  for (const sib of siblingFilePaths) {
    if (!isSubtitleFile(sib)) continue
    const subNameLower = path.basename(sib).toLowerCase()
    if (
      subNameLower.startsWith(videoBase + '.') ||
      subNameLower === videoBase + path.extname(sib).toLowerCase()
    ) {
      matched.push(sib)
    }
  }
  return matched
}
