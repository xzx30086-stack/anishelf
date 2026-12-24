import fs from 'node:fs'
import path from 'node:path'
import type { AniRssImportPreview } from '@shared/types'

export interface AniRssSubscription {
  id: string
  title: string
  jpTitle: string
  season: number
  bgmSubjectId: number | null
  tmdbId: number | null
  tmdbName: string
  totalEpisodes: number
  currentEpisodes: number
  score: number
  releaseDate: string
  imageUrl: string
  subgroup: string
  customDownloadPath: boolean
  customDownloadPathTemplate: string
}

export interface AniRssConfig {
  downloadPathTemplate: string
  ovaDownloadPathTemplate: string
  completedPathTemplate: string
  proxyEnabled: boolean
  proxyHost: string
  proxyPort: number
  tmdbApi: string
  bgmApi: string
  bgmToken: string
}

export interface AniRssSnapshot {
  found: boolean
  dirPath: string
  subscriptions: AniRssSubscription[]
  config: AniRssConfig
  error?: string
}

const SUBJECT_RE = /subject\/(\d+)/

function defaultCandidateDirs(): string[] {
  const userProfile = process.env.USERPROFILE || ''
  const appData = process.env.APPDATA || ''
  const localAppData = process.env.LOCALAPPDATA || ''
  const candidates = [
    process.env.BGM_ANIRSS_DIR || '',
    userProfile ? path.join(userProfile, 'ani-rss') : '',
    appData ? path.join(appData, 'ani-rss') : '',
    localAppData ? path.join(localAppData, 'ani-rss') : '',
    'C:\\ani-rss',
    'D:\\ani-rss'
  ]
  return candidates.filter(Boolean)
}

export function locateAniRssDir(explicitDir?: string): string {
  if (explicitDir && explicitDir.trim()) {
    return path.resolve(explicitDir.trim())
  }
  for (const dir of defaultCandidateDirs()) {
    if (
      fs.existsSync(path.join(dir, 'ani.v2.json')) ||
      fs.existsSync(path.join(dir, 'config.v2.json')) ||
      fs.existsSync(path.join(dir, 'ani.json'))
    ) {
      return dir
    }
  }
  return explicitDir?.trim() || (process.env.USERPROFILE ? path.join(process.env.USERPROFILE, 'ani-rss') : '')
}

function extractTemplateRoot(template: string): string | null {
  const trimmed = (template || '').trim()
  if (!trimmed) return null
  const varIdx = trimmed.indexOf('${')
  const prefix = varIdx >= 0 ? trimmed.slice(0, varIdx) : trimmed
  const normalized = prefix.replace(/[\\/]+$/, '')
  if (!normalized || !path.isAbsolute(normalized)) return null
  return path.normalize(normalized)
}

export function loadAniRssSnapshot(explicitDir?: string): AniRssSnapshot {
  const dirPath = locateAniRssDir(explicitDir)
  const emptyConfig: AniRssConfig = {
    downloadPathTemplate: '',
    ovaDownloadPathTemplate: '',
    completedPathTemplate: '',
    proxyEnabled: false,
    proxyHost: '',
    proxyPort: 0,
    tmdbApi: '',
    bgmApi: '',
    bgmToken: ''
  }

  if (!dirPath || !fs.existsSync(dirPath)) {
    return {
      found: false,
      dirPath,
      subscriptions: [],
      config: emptyConfig,
      error: dirPath ? `目录不存在: ${dirPath}` : '未指定 ANI-RSS 目录'
    }
  }

  const aniFile = ['ani.v2.json', 'ani.json']
    .map((n) => path.join(dirPath, n))
    .find((p) => fs.existsSync(p))
  const cfgFile = ['config.v2.json', 'config.json']
    .map((n) => path.join(dirPath, n))
    .find((p) => fs.existsSync(p))

  if (!aniFile && !cfgFile) {
    return {
      found: false,
      dirPath,
      subscriptions: [],
      config: emptyConfig,
      error: `在 ${dirPath} 中未找到 ani.v2.json 或 config.v2.json`
    }
  }

  const subscriptions: AniRssSubscription[] = []
  let errorMsg: string | undefined

  if (aniFile) {
    try {
      const rawText = fs.readFileSync(aniFile, 'utf-8').replace(/^\uFEFF/, '')
      const parsed = JSON.parse(rawText) as unknown
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object'
          ? ((parsed as Record<string, unknown>).list as unknown[]) ||
            ((parsed as Record<string, unknown>).ani as unknown[]) ||
            []
          : []

      for (const item of list) {
        if (!item || typeof item !== 'object') continue
        const d = item as Record<string, unknown>
        let bgmSubjectId: number | null = null
        const bgmUrl = String(d.bgmUrl || '')
        const m = SUBJECT_RE.exec(bgmUrl)
        if (m) {
          bgmSubjectId = Number(m[1])
        } else if (/^\d+$/.test(String(d.bgmId || '').trim())) {
          bgmSubjectId = Number(String(d.bgmId).trim())
        }

        const tmdbObj = (d.tmdb && typeof d.tmdb === 'object' ? d.tmdb : {}) as Record<string, unknown>
        const rawTmdbId = String(tmdbObj.id || '').trim()
        const tmdbId = /^\d+$/.test(rawTmdbId) ? Number(rawTmdbId) : null

        subscriptions.push({
          id: String(d.id || ''),
          title: String(d.title || '').trim(),
          jpTitle: String(d.jpTitle || '').trim(),
          season: Number(d.season) > 0 ? Number(d.season) : 1,
          bgmSubjectId,
          tmdbId,
          tmdbName: String(tmdbObj.name || '').trim(),
          totalEpisodes: Number(d.totalEpisodeNumber) || 0,
          currentEpisodes: Number(d.currentEpisodeNumber) || 0,
          score: Number(d.score) || 0,
          releaseDate: String(d.releaseDate || '').trim(),
          imageUrl: String(d.image || '').trim(),
          subgroup: String(d.subgroup || '').trim(),
          customDownloadPath: Boolean(d.customDownloadPath),
          customDownloadPathTemplate: String(d.customDownloadPathTemplate || '').trim()
        })
      }
    } catch (err) {
      errorMsg = `解析 ${path.basename(aniFile)} 失败: ${(err as Error).message}`
    }
  }

  const config: AniRssConfig = { ...emptyConfig }
  if (cfgFile) {
    try {
      const rawText = fs.readFileSync(cfgFile, 'utf-8').replace(/^\uFEFF/, '')
      const data = JSON.parse(rawText) as Record<string, unknown>
      config.downloadPathTemplate = String(data.downloadPathTemplate || '')
      config.ovaDownloadPathTemplate = String(data.ovaDownloadPathTemplate || '')
      config.completedPathTemplate = String(data.completedPathTemplate || '')
      config.proxyEnabled = Boolean(data.proxy)
      config.proxyHost = String(data.proxyHost || '').trim()
      config.proxyPort = Number(data.proxyPort) || 0
      config.tmdbApi = String(data.tmdbApi || '').trim()
      config.bgmApi = String(data.bgmApi || '').trim()
      config.bgmToken = String(data.bgmToken || data.BgmToken || '').trim()
    } catch (err) {
      errorMsg = errorMsg || `解析 ${path.basename(cfgFile)} 失败: ${(err as Error).message}`
    }
  }

  return {
    found: true,
    dirPath,
    subscriptions,
    config,
    error: errorMsg
  }
}

export function inspectAniRssPreview(explicitDir?: string): AniRssImportPreview {
  const snap = loadAniRssSnapshot(explicitDir)
  const roots = new Set<string>()
  for (const tpl of [
    snap.config.downloadPathTemplate,
    snap.config.ovaDownloadPathTemplate,
    snap.config.completedPathTemplate
  ]) {
    const root = extractTemplateRoot(tpl)
    if (root && fs.existsSync(root)) {
      roots.add(root)
    }
  }
  for (const sub of snap.subscriptions) {
    if (sub.customDownloadPath && sub.customDownloadPathTemplate) {
      const root = extractTemplateRoot(sub.customDownloadPathTemplate)
      if (root && fs.existsSync(root)) {
        roots.add(root)
      }
    }
  }

  const proxyUrl =
    snap.config.proxyEnabled && snap.config.proxyHost && snap.config.proxyPort > 0
      ? `http://${snap.config.proxyHost}:${snap.config.proxyPort}`
      : ''

  return {
    found: snap.found,
    dirPath: snap.dirPath,
    subscriptionCount: snap.subscriptions.length,
    hasBgmToken: Boolean(snap.config.bgmToken),
    bgmToken: snap.config.bgmToken,
    proxyUrl,
    libraryRoots: Array.from(roots),
    error: snap.error
  }
}
