import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_ORGANIZE_RULE } from '@shared/constants'
import type {
  AppSettings,
  OrganizeExecuteResult,
  OrganizeJournalSummary,
  OrganizePlanItem,
  OrganizePlanSummary,
  OrganizeRuleConfig,
  OrganizeSeparator,
  OrganizeTokenId
} from '@shared/types'

const ORGANIZE_JOURNAL_KEY = 'last_organize_journal'

interface OrganizeJournalEntry {
  kind: OrganizePlanItem['kind']
  seriesId: number
  seasonId: number
  mediaFileId?: number
  fromPath: string
  toPath: string
}

interface StoredOrganizeJournal {
  timestamp: number
  seasonFolders: Record<string, string>
  entries: OrganizeJournalEntry[]
}

function resolveSeparator(
  separator: OrganizeSeparator | undefined,
  prev: OrganizeTokenId,
  curr: OrganizeTokenId
): string {
  switch (separator) {
    case 'space':
      return ' '
    case 'dash':
      return '-'
    case 'dot':
      return '.'
    case 'underscore':
      return '_'
    case 'auto':
    default:
      return curr === 'episode' && (prev === 'title' || prev === 'year') ? '-' : ' '
  }
}
import type { AppDatabase } from '../db/database'
import { isCloudPath } from './cloudSource'
import { resolveSeriesRootDir } from './nfo'

const RESERVED_WIN_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const METADATA_ARTWORK_NAMES = new Set([
  'tvshow.nfo',
  'poster.jpg',
  'poster.jpeg',
  'poster.png',
  'poster.webp',
  'fanart.jpg',
  'fanart.jpeg',
  'fanart.png',
  'fanart.webp',
  'backdrop.jpg',
  'backdrop.jpeg',
  'backdrop.png',
  'backdrop.webp',
  'banner.jpg',
  'banner.jpeg',
  'banner.png',
  'banner.webp',
  'landscape.jpg',
  'landscape.jpeg',
  'landscape.png',
  'landscape.webp',
  'cover.jpg',
  'cover.jpeg',
  'cover.png',
  'cover.webp'
])

export function sanitizeFileNamePart(raw: string): string {
  let clean = (raw || '')
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
  if (!clean) return 'Untitled'
  if (RESERVED_WIN_NAMES.test(clean)) {
    clean = `${clean}_`
  }
  return clean
}

export function formatTitleWithYear(title: string, year: string): string {
  const safeTitle = sanitizeFileNamePart(title)
  const yearMatch = /(\d{4})/.exec(year || '')
  const safeYear = yearMatch ? yearMatch[1] : ''
  if (!safeYear) return safeTitle
  if (/[（(]\s*\d{4}\s*[)）]\s*$/.test(safeTitle)) {
    return safeTitle
  }
  return `${safeTitle} (${safeYear})`
}

function formatEpisodePart(epNum: number): string {
  if (!Number.isFinite(epNum) || epNum < 0) return '00'
  const intPart = Math.floor(epNum)
  const frac = Math.round((epNum - intPart) * 10)
  const padded = String(intPart).padStart(2, '0')
  return frac > 0 ? `${padded}.${frac}` : padded
}

function normLower(p: string): string {
  return path.resolve(p).toLowerCase().replace(/[\\/]+$/, '')
}

function findMatchingLibraryRoot(targetPath: string, libraryDirs: string[]): string | null {
  const targetNorm = normLower(targetPath)
  const matches = libraryDirs
    .filter(Boolean)
    .map((d) => path.resolve(d))
    .filter((root) => {
      const rNorm = normLower(root)
      return targetNorm === rNorm || targetNorm.startsWith(rNorm + path.sep)
    })
    .sort((a, b) => b.length - a.length)
  return matches[0] ?? null
}

function deriveSubtitleSuffix(videoPath: string, subPath: string): string {
  const videoBase = path.basename(videoPath, path.extname(videoPath))
  const subName = path.basename(subPath)
  if (subName.toLowerCase().startsWith(videoBase.toLowerCase())) {
    const rest = subName.slice(videoBase.length)
    if (rest) return rest
  }
  return path.extname(subPath)
}

function moveFileSafe(src: string, dest: string): void {
  if (normLower(src) === normLower(dest)) {
    // Handle Windows case-only rename safely
    if (path.resolve(src) !== path.resolve(dest)) {
      const tmp = `${src}.anishelf_rename_${Date.now()}`
      fs.renameSync(src, tmp)
      fs.renameSync(tmp, dest)
    }
    return
  }

  fs.mkdirSync(path.dirname(dest), { recursive: true })
  try {
    fs.renameSync(src, dest)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'EXDEV') {
      fs.copyFileSync(src, dest)
      fs.unlinkSync(src)
    } else {
      throw err
    }
  }
}

function removeIfEmpty(dirPath: string, protectedRoots: Set<string>): void {
  const clean = path.resolve(dirPath)
  if (protectedRoots.has(normLower(clean))) return
  if (!fs.existsSync(clean)) return
  try {
    const entries = fs.readdirSync(clean)
    if (entries.length === 0) {
      fs.rmdirSync(clean)
    }
  } catch {
    // Never fail organization due to cleanup errors
  }
}

interface InternalMoveOp {
  item: OrganizePlanItem
  oldSubtitles?: string[]
  newSubtitles?: string[]
}

function normalizeSubgroup(raw: string): string {
  return (raw || '').trim().replace(/^[\[\]【】]+|[\[\]【】]+$/g, '').trim()
}

function stripTrailingYear(title: string): string {
  return title.replace(/\s*[（(]\s*\d{4}\s*[)）]\s*$/, '').trim()
}

function compileCustomRegex(pattern: string): { regex: RegExp | null; error?: string } {
  const clean = (pattern || '').trim()
  if (!clean) return { regex: null }
  try {
    return { regex: new RegExp(clean, 'i') }
  } catch (err) {
    return { regex: null, error: `自定义正则语法错误：${(err as Error).message}` }
  }
}

export function renderEpisodeBaseName(options: {
  rule: OrganizeRuleConfig
  title: string
  year: string
  seasonCode: string
  episodeCode: string
  subgroup: string
  version: string
  originalFileName: string
  compiledRegex?: RegExp | null
}): string {
  const tokens =
    options.rule.tokens && options.rule.tokens.length > 0
      ? options.rule.tokens
      : DEFAULT_ORGANIZE_RULE.tokens

  let subgroup = normalizeSubgroup(options.subgroup)
  if (!subgroup) {
    const leadingBracket = /^\[([^\[\]]+)\]/.exec(options.originalFileName || '')
    if (leadingBracket) {
      subgroup = normalizeSubgroup(leadingBracket[1])
    }
  }
  let version = (options.version || '').trim()
  const epPrefix = options.rule.episodeCase === 'upper' ? 'S' : 's'
  const epMid = options.rule.episodeCase === 'upper' ? 'E' : 'e'
  let episodeLabel = `${epPrefix}${options.seasonCode}${epMid}${options.episodeCode}`

  if (options.compiledRegex) {
    const m = options.compiledRegex.exec(options.originalFileName || '')
    if (m) {
      const groups = m.groups || {}
      if (groups.subgroup) subgroup = normalizeSubgroup(groups.subgroup)
      if (groups.version) version = groups.version.trim()
      if (groups.episode) episodeLabel = sanitizeFileNamePart(groups.episode)
      if (!groups.subgroup && !groups.version && !groups.episode) {
        const extracted = (m[1] ?? m[0] ?? '').trim()
        if (extracted) {
          if (options.rule.customRegexTarget === 'subgroup') {
            subgroup = normalizeSubgroup(extracted)
          } else if (options.rule.customRegexTarget === 'version') {
            version = extracted
          } else if (options.rule.customRegexTarget === 'episode') {
            episodeLabel = sanitizeFileNamePart(extracted)
          }
        }
      }
    }
  }

  const yearDigits = /(\d{4})/.exec(options.year || '')?.[1] || ''
  const yearEnabled = tokens.some((t) => t.id === 'year' && t.enabled)
  const cleanTitle = sanitizeFileNamePart(
    yearEnabled ? stripTrailingYear(options.title) : options.title
  )

  const parts: Array<{ id: OrganizeTokenId; text: string }> = []
  for (const tk of tokens) {
    if (!tk.enabled) continue
    if (tk.id === 'subgroup' && subgroup) {
      parts.push({ id: 'subgroup', text: `[${sanitizeFileNamePart(subgroup)}]` })
    } else if (tk.id === 'title' && cleanTitle) {
      parts.push({ id: 'title', text: cleanTitle })
    } else if (tk.id === 'year' && yearDigits) {
      parts.push({ id: 'year', text: `(${yearDigits})` })
    } else if (tk.id === 'episode' && episodeLabel) {
      parts.push({ id: 'episode', text: episodeLabel })
    } else if (tk.id === 'version' && version) {
      parts.push({ id: 'version', text: sanitizeFileNamePart(version) })
    }
  }

  if (parts.length === 0) {
    return `${cleanTitle || 'Episode'}-${episodeLabel}`
  }

  let result = parts[0].text
  for (let i = 1; i < parts.length; i++) {
    const prev = parts[i - 1].id
    const curr = parts[i].id
    const sep = resolveSeparator(options.rule.separator, prev, curr)
    result += sep + parts[i].text
  }
  return result
}

export function buildOrganizePlan(
  db: AppDatabase,
  settings: AppSettings,
  explicitRule?: OrganizeRuleConfig
): OrganizePlanSummary {
  const effectiveRule: OrganizeRuleConfig = explicitRule ?? settings.organizeRule ?? DEFAULT_ORGANIZE_RULE
  const { regex: compiledRegex, error: regexError } = compileCustomRegex(effectiveRule.customRegex)
  const libraryDirs = (settings.libraryDirs || []).filter(Boolean)
  const items: OrganizePlanItem[] = []
  const destCount = new Map<string, number>()

  const seasons = db.db
    .prepare(
      `SELECT sn.id, sn.series_id, sn.season_number, sn.season_type, sn.folder_path, sn.air_date,
              s.canonical_title, s.year
       FROM seasons sn
       JOIN series s ON s.id = sn.series_id
       ORDER BY s.id ASC, sn.season_number ASC, sn.id ASC`
    )
    .all() as Array<{
    id: number
    series_id: number
    season_number: number
    season_type: string
    folder_path: string
    air_date: string
    canonical_title: string
    year: string
  }>

  const recordDest = (p: string): void => {
    const key = normLower(p)
    destCount.set(key, (destCount.get(key) || 0) + 1)
  }

  for (const sn of seasons) {
    if (!sn.folder_path || isCloudPath(sn.folder_path) || !fs.existsSync(sn.folder_path)) continue
    const oldFolder = path.resolve(sn.folder_path)
    const year = sn.year || (sn.air_date || '').slice(0, 4)
    const titleWithYear = formatTitleWithYear(sn.canonical_title, year)
    const matchedRoot = findMatchingLibraryRoot(oldFolder, libraryDirs)

    const files = db.db
      .prepare(
        `SELECT mf.id, mf.episode_id, mf.file_path, mf.file_name, mf.raw_episode_number,
                mf.is_special, mf.version_tag, mf.subgroup, mf.subtitle_paths_json,
                e.episode_number, e.is_special AS ep_is_special, e.preferred_file_id
         FROM media_files mf
         JOIN episodes e ON e.id = mf.episode_id
         WHERE mf.season_id = ?
         ORDER BY e.is_special ASC, e.episode_number ASC, mf.id ASC`
      )
      .all(sn.id) as Array<{
      id: number
      episode_id: number
      file_path: string
      file_name: string
      raw_episode_number: number
      is_special: number
      version_tag: string
      subgroup: string
      subtitle_paths_json: string
      episode_number: number
      ep_is_special: number
      preferred_file_id: number | null
    }>

    if (files.length === 0) continue

    if (sn.season_type === 'movie') {
      // Movie rule:
      // 1) If loose directly inside a library root -> create "电影名 (年份)/" subfolder and move video + subtitles inside (keeping original filenames!)
      // 2) If already in its own subfolder -> only rename the movie folder to "电影名 (年份)", keep video filenames untouched
      if (matchedRoot && normLower(oldFolder) === normLower(matchedRoot)) {
        const targetMovieDir = path.join(oldFolder, titleWithYear)

        for (const f of files) {
          if (!fs.existsSync(f.file_path)) continue
          const srcFile = path.resolve(f.file_path)
          const targetFile = path.join(targetMovieDir, path.basename(srcFile))
          const isSameExact = path.resolve(srcFile) === path.resolve(targetFile)
          const isSameCi = normLower(srcFile) === normLower(targetFile)

          let status: OrganizePlanItem['status'] = 'ready'
          let reason = '创建电影同名目录并移入（保留原文件名）'
          if (isSameExact) {
            status = 'noop'
            reason = '已符合规范'
          } else if (!isSameCi && fs.existsSync(targetFile)) {
            status = 'conflict'
            reason = '目标电影目录中已存在同名文件'
          }

          items.push({
            id: `movie-file-${f.id}`,
            kind: 'movie-file',
            seriesId: sn.series_id,
            seasonId: sn.id,
            mediaFileId: f.id,
            seriesTitle: sn.canonical_title,
            sourcePath: srcFile,
            targetPath: targetFile,
            status,
            reason
          })
          if (status === 'ready') recordDest(targetFile)

          // Move matching external subtitles into the same movie folder (keeping original subtitle filenames)
          let subs: string[] = []
          try {
            const parsed = JSON.parse(f.subtitle_paths_json || '[]')
            if (Array.isArray(parsed)) subs = parsed.filter((x): x is string => typeof x === 'string')
          } catch {
            subs = []
          }
          for (let si = 0; si < subs.length; si++) {
            const subSrc = subs[si]
            if (!subSrc || !fs.existsSync(subSrc)) continue
            const subTarget = path.join(targetMovieDir, path.basename(subSrc))
            const subSame = path.resolve(subSrc) === path.resolve(subTarget)
            const subSameCi = normLower(subSrc) === normLower(subTarget)
            let subStatus: OrganizePlanItem['status'] = 'ready'
            let subReason = '跟随电影移入子目录'
            if (subSame) {
              subStatus = 'noop'
              subReason = '已符合规范'
            } else if (!subSameCi && fs.existsSync(subTarget)) {
              subStatus = 'conflict'
              subReason = '目标字幕文件已存在'
            }
            items.push({
              id: `sub-${f.id}-${si}`,
              kind: 'subtitle-file',
              seriesId: sn.series_id,
              seasonId: sn.id,
              mediaFileId: f.id,
              seriesTitle: sn.canonical_title,
              sourcePath: path.resolve(subSrc),
              targetPath: subTarget,
              status: subStatus,
              reason: subReason
            })
            if (subStatus === 'ready') recordDest(subTarget)
          }
        }
        continue
      }

      const targetFolder = path.join(path.dirname(oldFolder), titleWithYear)
      const isSame = path.resolve(oldFolder) === path.resolve(targetFolder)
      const isSameInsensitive = normLower(oldFolder) === normLower(targetFolder)

      let status: OrganizePlanItem['status'] = 'ready'
      let reason = '仅重命名电影文件夹'
      if (isSame) {
        status = 'noop'
        reason = '已符合规范'
      } else if (!isSameInsensitive && fs.existsSync(targetFolder)) {
        status = 'conflict'
        reason = '目标电影文件夹已存在'
      }

      items.push({
        id: `movie-folder-${sn.id}`,
        kind: 'movie-folder',
        seriesId: sn.series_id,
        seasonId: sn.id,
        seriesTitle: sn.canonical_title,
        sourcePath: oldFolder,
        targetPath: targetFolder,
        status,
        reason
      })
      if (status === 'ready') recordDest(targetFolder)
      continue
    }

    // TV / SP / OVA rule: 剧集名 (年份)/Season N/剧集名 (年份)-sxxexx.ext
    const oldSeriesRoot = resolveSeriesRootDir(oldFolder)
    const baseRoot =
      matchedRoot ??
      (oldSeriesRoot !== oldFolder ? path.dirname(oldSeriesRoot) : path.dirname(oldFolder))
    const newSeriesRoot = path.join(baseRoot, titleWithYear)
    const newSeasonDir = path.join(newSeriesRoot, `Season ${Math.max(0, sn.season_number)}`)

    // Group by episode so multi-version files never collide
    const filesByEp = new Map<number, typeof files>()
    for (const f of files) {
      const list = filesByEp.get(f.episode_id) || []
      list.push(f)
      filesByEp.set(f.episode_id, list)
    }

    for (const f of files) {
      if (!fs.existsSync(f.file_path)) continue
      const srcFile = path.resolve(f.file_path)
      const ext = path.extname(srcFile)
      const sNum = f.ep_is_special ? '00' : String(Math.max(0, sn.season_number)).padStart(2, '0')
      const eNum = formatEpisodePart(f.episode_number || f.raw_episode_number)
      const epGroup = filesByEp.get(f.episode_id) || [f]

      let versionSuffix = ''
      const versionEnabled = effectiveRule.tokens.some((t) => t.id === 'version' && t.enabled)
      const subgroupEnabled = effectiveRule.tokens.some((t) => t.id === 'subgroup' && t.enabled)
      if (epGroup.length > 1) {
        const idx = epGroup.findIndex((x) => x.id === f.id)
        const tag = sanitizeFileNamePart(f.subgroup || f.version_tag || `${idx + 1}`)
        const alreadyDifferentiated =
          (subgroupEnabled && normalizeSubgroup(f.subgroup).length > 0) ||
          (versionEnabled && (f.version_tag || '').trim().length > 0)
        if (!alreadyDifferentiated) {
          versionSuffix = `-${tag}`
        } else {
          const dupCount = epGroup.filter(
            (x) =>
              normalizeSubgroup(x.subgroup) === normalizeSubgroup(f.subgroup) &&
              (x.version_tag || '') === (f.version_tag || '')
          ).length
          if (dupCount > 1) {
            versionSuffix = `-${idx + 1}`
          }
        }
      }

      const baseName = renderEpisodeBaseName({
        rule: effectiveRule,
        title: sn.canonical_title,
        year,
        seasonCode: sNum,
        episodeCode: eNum,
        subgroup: f.subgroup,
        version: f.version_tag,
        originalFileName: f.file_name,
        compiledRegex
      })
      const targetName = `${baseName}${versionSuffix}${ext}`
      const targetFile = path.join(newSeasonDir, targetName)
      const isSameExact = path.resolve(srcFile) === path.resolve(targetFile)
      const isSameInsensitive = normLower(srcFile) === normLower(targetFile)

      let status: OrganizePlanItem['status'] = 'ready'
      let reason = ''
      if (isSameExact) {
        status = 'noop'
        reason = '已符合规范'
      } else if (!isSameInsensitive && fs.existsSync(targetFile)) {
        status = 'conflict'
        reason = '目标文件已存在'
      }

      items.push({
        id: `media-${f.id}`,
        kind: 'episode-file',
        seriesId: sn.series_id,
        seasonId: sn.id,
        mediaFileId: f.id,
        seriesTitle: sn.canonical_title,
        sourcePath: srcFile,
        targetPath: targetFile,
        status,
        reason
      })
      if (status === 'ready') recordDest(targetFile)

      // Plan external subtitles alongside the video file
      let subs: string[] = []
      try {
        const parsed = JSON.parse(f.subtitle_paths_json || '[]')
        if (Array.isArray(parsed)) subs = parsed.filter((x): x is string => typeof x === 'string')
      } catch {
        subs = []
      }
      const targetBase = path.basename(targetFile, ext)
      for (let si = 0; si < subs.length; si++) {
        const subSrc = subs[si]
        if (!subSrc || !fs.existsSync(subSrc)) continue
        const subSuffix = deriveSubtitleSuffix(srcFile, subSrc)
        const subTarget = path.join(newSeasonDir, `${targetBase}${subSuffix}`)
        const subSame = path.resolve(subSrc) === path.resolve(subTarget)
        const subSameCi = normLower(subSrc) === normLower(subTarget)
        let subStatus: OrganizePlanItem['status'] = 'ready'
        let subReason = '跟随视频移动外挂字幕'
        if (subSame) {
          subStatus = 'noop'
          subReason = '已符合规范'
        } else if (!subSameCi && fs.existsSync(subTarget)) {
          subStatus = 'conflict'
          subReason = '目标字幕文件已存在'
        }
        items.push({
          id: `sub-${f.id}-${si}`,
          kind: 'subtitle-file',
          seriesId: sn.series_id,
          seasonId: sn.id,
          mediaFileId: f.id,
          seriesTitle: sn.canonical_title,
          sourcePath: path.resolve(subSrc),
          targetPath: subTarget,
          status: subStatus,
          reason: subReason
        })
        if (subStatus === 'ready') recordDest(subTarget)
      }
    }

    // Plan moving series-level tvshow.nfo & local artwork when series root directory changes
    if (
      normLower(oldSeriesRoot) !== normLower(newSeriesRoot) &&
      (!matchedRoot || normLower(oldSeriesRoot) !== normLower(matchedRoot)) &&
      fs.existsSync(oldSeriesRoot)
    ) {
      try {
        const entries = fs.readdirSync(oldSeriesRoot, { withFileTypes: true })
        for (const ent of entries) {
          if (!ent.isFile()) continue
          if (!METADATA_ARTWORK_NAMES.has(ent.name.toLowerCase())) continue
          const metaSrc = path.join(oldSeriesRoot, ent.name)
          const metaDest = path.join(newSeriesRoot, ent.name)
          const alreadyPlanned = items.some(
            (x) => x.kind === 'metadata-file' && normLower(x.sourcePath) === normLower(metaSrc)
          )
          if (alreadyPlanned) continue
          const metaStatus: OrganizePlanItem['status'] = fs.existsSync(metaDest)
            ? 'conflict'
            : 'ready'
          items.push({
            id: `meta-${sn.series_id}-${ent.name}`,
            kind: 'metadata-file',
            seriesId: sn.series_id,
            seasonId: sn.id,
            seriesTitle: sn.canonical_title,
            sourcePath: metaSrc,
            targetPath: metaDest,
            status: metaStatus,
            reason: metaStatus === 'conflict' ? '目标目录已存在同名元数据文件' : '跟随目录移动元数据/海报'
          })
          if (metaStatus === 'ready') recordDest(metaDest)
        }
      } catch {
        // ignore unreadable dir
      }
    }
  }

  // Flag cross-item duplicate targets as conflicts
  for (const item of items) {
    if (item.status === 'ready' && (destCount.get(normLower(item.targetPath)) || 0) > 1) {
      item.status = 'conflict'
      item.reason = '与其他整理项目标路径冲突'
    }
  }

  const readyCount = items.filter((i) => i.status === 'ready').length
  const noopCount = items.filter((i) => i.status === 'noop').length
  const conflictCount = items.filter((i) => i.status === 'conflict').length
  const skippedCount = items.filter((i) => i.status === 'skipped').length

  return {
    items,
    readyCount,
    noopCount,
    conflictCount,
    skippedCount,
    regexError
  }
}

export function executeOrganizePlan(
  db: AppDatabase,
  settings: AppSettings,
  selectedIds?: string[],
  explicitRule?: OrganizeRuleConfig
): OrganizeExecuteResult {
  const plan = buildOrganizePlan(db, settings, explicitRule)
  const allowSet = selectedIds ? new Set(selectedIds) : null
  const toRun = plan.items.filter(
    (item) => item.status === 'ready' && (!allowSet || allowSet.has(item.id))
  )

  const protectedRoots = new Set(
    (settings.libraryDirs || []).filter(Boolean).map((d) => normLower(d))
  )
  const touchedOldDirs = new Set<string>()
  const movedSubMap = new Map<number, Map<string, string>>()
  const movedMetaMap = new Map<string, string>()
  const journalEntries: OrganizeJournalEntry[] = []
  const seasonFolders: Record<string, string> = {}

  const recordSeasonFolderOnce = (seasonId: number): void => {
    const key = String(seasonId)
    if (seasonFolders[key]) return
    const row = db.db
      .prepare('SELECT folder_path FROM seasons WHERE id = ?')
      .get(seasonId) as { folder_path: string } | undefined
    if (row?.folder_path) {
      seasonFolders[key] = row.folder_path
    }
  }

  let succeeded = 0
  let failed = 0
  const errors: string[] = []

  // Collect subtitle moves first (or execute after videos—order doesn't matter since paths are absolute)
  const ops: InternalMoveOp[] = toRun.map((item) => ({ item }))

  // 1. Move movie folders first
  for (const op of ops) {
    const { item } = op
    if (item.kind !== 'movie-folder') continue
    try {
      recordSeasonFolderOnce(item.seasonId)
      moveFileSafe(item.sourcePath, item.targetPath)
      const oldPrefix = path.resolve(item.sourcePath)
      const newPrefix = path.resolve(item.targetPath)

      db.inTransaction(() => {
        db.db
          .prepare('UPDATE seasons SET folder_path = ?, updated_at = ? WHERE id = ?')
          .run(newPrefix, Date.now(), item.seasonId)

        const mfs = db.db
          .prepare('SELECT id, file_path, subtitle_paths_json FROM media_files WHERE season_id = ?')
          .all(item.seasonId) as Array<{
          id: number
          file_path: string
          subtitle_paths_json: string
        }>

        for (const mf of mfs) {
          const rel = path.relative(oldPrefix, mf.file_path)
          const updatedPath = path.join(newPrefix, rel)
          const updatedName = path.basename(updatedPath)

          let updatedSubs: string[] = []
          try {
            const rawSubs = JSON.parse(mf.subtitle_paths_json || '[]')
            if (Array.isArray(rawSubs)) {
              updatedSubs = rawSubs.map((s: string) => {
                if (normLower(s).startsWith(normLower(oldPrefix) + path.sep)) {
                  return path.join(newPrefix, path.relative(oldPrefix, s))
                }
                return s
              })
            }
          } catch {
            updatedSubs = []
          }

          db.db
            .prepare(
              'UPDATE media_files SET file_path = ?, file_name = ?, subtitle_paths_json = ? WHERE id = ?'
            )
            .run(updatedPath, updatedName, JSON.stringify(updatedSubs), mf.id)

          db.db
            .prepare('UPDATE watch_history SET file_path = ? WHERE file_path = ?')
            .run(updatedPath, mf.file_path)
        }

        // Update cover/backdrop paths if they lived inside the renamed movie folder
        const sRow = db.db
          .prepare('SELECT cover_path, backdrop_path FROM series WHERE id = ?')
          .get(item.seriesId) as { cover_path: string | null; backdrop_path: string | null } | undefined
        if (sRow) {
          const nextCover =
            sRow.cover_path && normLower(sRow.cover_path).startsWith(normLower(oldPrefix) + path.sep)
              ? path.join(newPrefix, path.relative(oldPrefix, sRow.cover_path))
              : sRow.cover_path
          const nextBackdrop =
            sRow.backdrop_path &&
            normLower(sRow.backdrop_path).startsWith(normLower(oldPrefix) + path.sep)
              ? path.join(newPrefix, path.relative(oldPrefix, sRow.backdrop_path))
              : sRow.backdrop_path
          db.db
            .prepare('UPDATE series SET cover_path = ?, backdrop_path = ? WHERE id = ?')
            .run(nextCover, nextBackdrop, item.seriesId)
        }
      })

      journalEntries.push({
        kind: item.kind,
        seriesId: item.seriesId,
        seasonId: item.seasonId,
        fromPath: item.sourcePath,
        toPath: item.targetPath
      })
      succeeded++
    } catch (err) {
      failed++
      errors.push(`${path.basename(item.sourcePath)}: ${(err as Error).message}`)
    }
  }

  // 2. Move episode video files and loose root movie files
  for (const op of ops) {
    const { item } = op
    if ((item.kind !== 'episode-file' && item.kind !== 'movie-file') || !item.mediaFileId) continue
    try {
      recordSeasonFolderOnce(item.seasonId)
      const oldDir = path.dirname(item.sourcePath)
      const parentOfOld = path.dirname(oldDir)
      moveFileSafe(item.sourcePath, item.targetPath)
      touchedOldDirs.add(oldDir)
      touchedOldDirs.add(parentOfOld)

      const newSeasonDir = path.dirname(item.targetPath)
      db.inTransaction(() => {
        db.db
          .prepare('UPDATE media_files SET file_path = ?, file_name = ? WHERE id = ?')
          .run(item.targetPath, path.basename(item.targetPath), item.mediaFileId!)
        db.db
          .prepare('UPDATE watch_history SET file_path = ? WHERE file_path = ?')
          .run(item.targetPath, item.sourcePath)
        db.db
          .prepare('UPDATE seasons SET folder_path = ?, updated_at = ? WHERE id = ?')
          .run(newSeasonDir, Date.now(), item.seasonId)
      })
      journalEntries.push({
        kind: item.kind,
        seriesId: item.seriesId,
        seasonId: item.seasonId,
        mediaFileId: item.mediaFileId,
        fromPath: item.sourcePath,
        toPath: item.targetPath
      })
      succeeded++
    } catch (err) {
      failed++
      errors.push(`${path.basename(item.sourcePath)}: ${(err as Error).message}`)
    }
  }

  // 3. Move external subtitle files & update subtitle_paths_json
  for (const op of ops) {
    const { item } = op
    if (item.kind !== 'subtitle-file' || !item.mediaFileId) continue
    try {
      touchedOldDirs.add(path.dirname(item.sourcePath))
      moveFileSafe(item.sourcePath, item.targetPath)
      let map = movedSubMap.get(item.mediaFileId)
      if (!map) {
        map = new Map<string, string>()
        movedSubMap.set(item.mediaFileId, map)
      }
      map.set(normLower(item.sourcePath), item.targetPath)
      journalEntries.push({
        kind: item.kind,
        seriesId: item.seriesId,
        seasonId: item.seasonId,
        mediaFileId: item.mediaFileId,
        fromPath: item.sourcePath,
        toPath: item.targetPath
      })
      succeeded++
    } catch (err) {
      failed++
      errors.push(`${path.basename(item.sourcePath)}: ${(err as Error).message}`)
    }
  }

  for (const [mediaFileId, replacements] of movedSubMap.entries()) {
    const row = db.db
      .prepare('SELECT subtitle_paths_json FROM media_files WHERE id = ?')
      .get(mediaFileId) as { subtitle_paths_json: string } | undefined
    if (!row) continue
    try {
      const subs = JSON.parse(row.subtitle_paths_json || '[]')
      if (Array.isArray(subs)) {
        const nextSubs = subs.map((s: string) => replacements.get(normLower(s)) ?? s)
        db.db
          .prepare('UPDATE media_files SET subtitle_paths_json = ? WHERE id = ?')
          .run(JSON.stringify(nextSubs), mediaFileId)
      }
    } catch {
      // ignore
    }
  }

  // 4. Move metadata / artwork files (tvshow.nfo, poster.*, fanart.*)
  for (const op of ops) {
    const { item } = op
    if (item.kind !== 'metadata-file') continue
    try {
      touchedOldDirs.add(path.dirname(item.sourcePath))
      moveFileSafe(item.sourcePath, item.targetPath)
      movedMetaMap.set(normLower(item.sourcePath), item.targetPath)
      journalEntries.push({
        kind: item.kind,
        seriesId: item.seriesId,
        seasonId: item.seasonId,
        fromPath: item.sourcePath,
        toPath: item.targetPath
      })
      succeeded++
    } catch (err) {
      failed++
      errors.push(`${path.basename(item.sourcePath)}: ${(err as Error).message}`)
    }
  }

  if (movedMetaMap.size > 0) {
    db.inTransaction(() => {
      for (const [oldNorm, newPath] of movedMetaMap.entries()) {
        const seriesRows = db.db
          .prepare('SELECT id, cover_path, backdrop_path FROM series')
          .all() as Array<{ id: number; cover_path: string | null; backdrop_path: string | null }>
        for (const s of seriesRows) {
          const nextCover = s.cover_path && normLower(s.cover_path) === oldNorm ? newPath : s.cover_path
          const nextBackdrop =
            s.backdrop_path && normLower(s.backdrop_path) === oldNorm ? newPath : s.backdrop_path
          if (nextCover !== s.cover_path || nextBackdrop !== s.backdrop_path) {
            db.db
              .prepare('UPDATE series SET cover_path = ?, backdrop_path = ? WHERE id = ?')
              .run(nextCover, nextBackdrop, s.id)
          }
        }
        const seasonRows = db.db
          .prepare('SELECT id, cover_path, backdrop_path FROM seasons')
          .all() as Array<{ id: number; cover_path: string | null; backdrop_path: string | null }>
        for (const sn of seasonRows) {
          const nextCover =
            sn.cover_path && normLower(sn.cover_path) === oldNorm ? newPath : sn.cover_path
          const nextBackdrop =
            sn.backdrop_path && normLower(sn.backdrop_path) === oldNorm ? newPath : sn.backdrop_path
          if (nextCover !== sn.cover_path || nextBackdrop !== sn.backdrop_path) {
            db.db
              .prepare('UPDATE seasons SET cover_path = ?, backdrop_path = ? WHERE id = ?')
              .run(nextCover, nextBackdrop, sn.id)
          }
        }
      }
    })
  }

  // 5. Clean up now-empty old folders (deepest path first)
  const sortedOldDirs = Array.from(touchedOldDirs).sort((a, b) => b.length - a.length)
  for (const dir of sortedOldDirs) {
    removeIfEmpty(dir, protectedRoots)
  }

  // 6. Save rollback journal for one-click undo
  if (journalEntries.length > 0) {
    const payload: StoredOrganizeJournal = {
      timestamp: Date.now(),
      seasonFolders,
      entries: journalEntries
    }
    db.db
      .prepare(
        `INSERT INTO settings (key, value_json) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
      )
      .run(ORGANIZE_JOURNAL_KEY, JSON.stringify(payload))
  }

  return {
    succeeded,
    failed,
    errors
  }
}

function readStoredJournal(db: AppDatabase): StoredOrganizeJournal | null {
  const row = db.db
    .prepare('SELECT value_json FROM settings WHERE key = ?')
    .get(ORGANIZE_JOURNAL_KEY) as { value_json: string } | undefined
  if (!row?.value_json) return null
  try {
    const parsed = JSON.parse(row.value_json) as StoredOrganizeJournal
    if (!parsed || !Array.isArray(parsed.entries) || parsed.entries.length === 0) return null
    return parsed
  } catch {
    return null
  }
}

export function getLastOrganizeJournal(db: AppDatabase): OrganizeJournalSummary {
  const journal = readStoredJournal(db)
  if (!journal) {
    return { hasJournal: false, timestamp: 0, count: 0 }
  }
  return {
    hasJournal: true,
    timestamp: journal.timestamp || 0,
    count: journal.entries.length
  }
}

export function undoLastOrganize(
  db: AppDatabase,
  settings: AppSettings
): OrganizeExecuteResult {
  const journal = readStoredJournal(db)
  if (!journal) {
    return { succeeded: 0, failed: 0, errors: [] }
  }

  const protectedRoots = new Set(
    (settings.libraryDirs || []).filter(Boolean).map((d) => normLower(d))
  )
  const touchedNewDirs = new Set<string>()
  const revertedSubMap = new Map<number, Map<string, string>>()
  const revertedMetaMap = new Map<string, string>()
  const failedEntries: OrganizeJournalEntry[] = []

  let succeeded = 0
  let failed = 0
  const errors: string[] = []

  // Reverse order so metadata/subtitles/episodes move back cleanly before folders
  const reversed = [...journal.entries].reverse()

  for (const entry of reversed) {
    const currentPath = entry.toPath
    const originalPath = entry.fromPath

    try {
      if (!fs.existsSync(currentPath)) {
        failed++
        errors.push(`找不到待恢复文件/目录：${currentPath}`)
        continue
      }
      if (
        normLower(currentPath) !== normLower(originalPath) &&
        fs.existsSync(originalPath)
      ) {
        failed++
        errors.push(`原路径已存在同名文件/目录，已跳过：${originalPath}`)
        failedEntries.push(entry)
        continue
      }

      if (entry.kind === 'movie-folder') {
        moveFileSafe(currentPath, originalPath)
        const newPrefix = path.resolve(currentPath)
        const oldPrefix = path.resolve(originalPath)
        db.inTransaction(() => {
          db.db
            .prepare('UPDATE seasons SET folder_path = ?, updated_at = ? WHERE id = ?')
            .run(oldPrefix, Date.now(), entry.seasonId)

          const mfs = db.db
            .prepare('SELECT id, file_path, subtitle_paths_json FROM media_files WHERE season_id = ?')
            .all(entry.seasonId) as Array<{
            id: number
            file_path: string
            subtitle_paths_json: string
          }>
          for (const mf of mfs) {
            if (!normLower(mf.file_path).startsWith(normLower(newPrefix) + path.sep)) continue
            const restoredPath = path.join(oldPrefix, path.relative(newPrefix, mf.file_path))
            const restoredName = path.basename(restoredPath)
            let restoredSubs: string[] = []
            try {
              const rawSubs = JSON.parse(mf.subtitle_paths_json || '[]')
              if (Array.isArray(rawSubs)) {
                restoredSubs = rawSubs.map((s: string) =>
                  normLower(s).startsWith(normLower(newPrefix) + path.sep)
                    ? path.join(oldPrefix, path.relative(newPrefix, s))
                    : s
                )
              }
            } catch {
              restoredSubs = []
            }
            db.db
              .prepare(
                'UPDATE media_files SET file_path = ?, file_name = ?, subtitle_paths_json = ? WHERE id = ?'
              )
              .run(restoredPath, restoredName, JSON.stringify(restoredSubs), mf.id)
            db.db
              .prepare('UPDATE watch_history SET file_path = ? WHERE file_path = ?')
              .run(restoredPath, mf.file_path)
          }

          const sRow = db.db
            .prepare('SELECT cover_path, backdrop_path FROM series WHERE id = ?')
            .get(entry.seriesId) as { cover_path: string | null; backdrop_path: string | null } | undefined
          if (sRow) {
            const nextCover =
              sRow.cover_path && normLower(sRow.cover_path).startsWith(normLower(newPrefix) + path.sep)
                ? path.join(oldPrefix, path.relative(newPrefix, sRow.cover_path))
                : sRow.cover_path
            const nextBackdrop =
              sRow.backdrop_path &&
              normLower(sRow.backdrop_path).startsWith(normLower(newPrefix) + path.sep)
                ? path.join(oldPrefix, path.relative(newPrefix, sRow.backdrop_path))
                : sRow.backdrop_path
            db.db
              .prepare('UPDATE series SET cover_path = ?, backdrop_path = ? WHERE id = ?')
              .run(nextCover, nextBackdrop, entry.seriesId)
          }
        })
      } else if ((entry.kind === 'episode-file' || entry.kind === 'movie-file') && entry.mediaFileId) {
        const curDir = path.dirname(currentPath)
        touchedNewDirs.add(curDir)
        touchedNewDirs.add(path.dirname(curDir))
        moveFileSafe(currentPath, originalPath)

        db.inTransaction(() => {
          db.db
            .prepare('UPDATE media_files SET file_path = ?, file_name = ? WHERE id = ?')
            .run(originalPath, path.basename(originalPath), entry.mediaFileId!)
          db.db
            .prepare('UPDATE watch_history SET file_path = ? WHERE file_path = ?')
            .run(originalPath, currentPath)
          const origFolder = journal.seasonFolders?.[String(entry.seasonId)] || path.dirname(originalPath)
          db.db
            .prepare('UPDATE seasons SET folder_path = ?, updated_at = ? WHERE id = ?')
            .run(origFolder, Date.now(), entry.seasonId)
        })
      } else if (entry.kind === 'subtitle-file' && entry.mediaFileId) {
        touchedNewDirs.add(path.dirname(currentPath))
        moveFileSafe(currentPath, originalPath)
        let map = revertedSubMap.get(entry.mediaFileId)
        if (!map) {
          map = new Map<string, string>()
          revertedSubMap.set(entry.mediaFileId, map)
        }
        map.set(normLower(currentPath), originalPath)
      } else if (entry.kind === 'metadata-file') {
        touchedNewDirs.add(path.dirname(currentPath))
        moveFileSafe(currentPath, originalPath)
        revertedMetaMap.set(normLower(currentPath), originalPath)
      }

      succeeded++
    } catch (err) {
      failed++
      errors.push(`${path.basename(currentPath)}: ${(err as Error).message}`)
      failedEntries.push(entry)
    }
  }

  for (const [mediaFileId, replacements] of revertedSubMap.entries()) {
    const row = db.db
      .prepare('SELECT subtitle_paths_json FROM media_files WHERE id = ?')
      .get(mediaFileId) as { subtitle_paths_json: string } | undefined
    if (!row) continue
    try {
      const subs = JSON.parse(row.subtitle_paths_json || '[]')
      if (Array.isArray(subs)) {
        const nextSubs = subs.map((s: string) => replacements.get(normLower(s)) ?? s)
        db.db
          .prepare('UPDATE media_files SET subtitle_paths_json = ? WHERE id = ?')
          .run(JSON.stringify(nextSubs), mediaFileId)
      }
    } catch {
      // ignore
    }
  }

  if (revertedMetaMap.size > 0) {
    db.inTransaction(() => {
      for (const [newNorm, oldPath] of revertedMetaMap.entries()) {
        const seriesRows = db.db
          .prepare('SELECT id, cover_path, backdrop_path FROM series')
          .all() as Array<{ id: number; cover_path: string | null; backdrop_path: string | null }>
        for (const s of seriesRows) {
          const nextCover = s.cover_path && normLower(s.cover_path) === newNorm ? oldPath : s.cover_path
          const nextBackdrop =
            s.backdrop_path && normLower(s.backdrop_path) === newNorm ? oldPath : s.backdrop_path
          if (nextCover !== s.cover_path || nextBackdrop !== s.backdrop_path) {
            db.db
              .prepare('UPDATE series SET cover_path = ?, backdrop_path = ? WHERE id = ?')
              .run(nextCover, nextBackdrop, s.id)
          }
        }
        const seasonRows = db.db
          .prepare('SELECT id, cover_path, backdrop_path FROM seasons')
          .all() as Array<{ id: number; cover_path: string | null; backdrop_path: string | null }>
        for (const sn of seasonRows) {
          const nextCover =
            sn.cover_path && normLower(sn.cover_path) === newNorm ? oldPath : sn.cover_path
          const nextBackdrop =
            sn.backdrop_path && normLower(sn.backdrop_path) === newNorm ? oldPath : sn.backdrop_path
          if (nextCover !== sn.cover_path || nextBackdrop !== sn.backdrop_path) {
            db.db
              .prepare('UPDATE seasons SET cover_path = ?, backdrop_path = ? WHERE id = ?')
              .run(nextCover, nextBackdrop, sn.id)
          }
        }
      }
    })
  }

  const sortedNewDirs = Array.from(touchedNewDirs).sort((a, b) => b.length - a.length)
  for (const dir of sortedNewDirs) {
    removeIfEmpty(dir, protectedRoots)
  }

  if (failedEntries.length === 0) {
    db.db.prepare('DELETE FROM settings WHERE key = ?').run(ORGANIZE_JOURNAL_KEY)
  } else {
    const nextJournal: StoredOrganizeJournal = {
      timestamp: journal.timestamp,
      seasonFolders: journal.seasonFolders,
      entries: failedEntries.reverse()
    }
    db.db
      .prepare('UPDATE settings SET value_json = ? WHERE key = ?')
      .run(JSON.stringify(nextJournal), ORGANIZE_JOURNAL_KEY)
  }

  return { succeeded, failed, errors }
}
