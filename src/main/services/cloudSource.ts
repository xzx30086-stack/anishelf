import type { AppSettings, CloudSourceConfig, CloudSourceTestResult } from '@shared/types'
import { fetchJson, netRequest } from './network'

export interface CloudDirEntry {
  name: string
  remotePath: string
  isDir: boolean
  size: number
  mtimeMs: number
}

export interface ResolvedCloudPlayback {
  url: string
  userAgent?: string
  referrer?: string
  extraHeaders: Record<string, string>
}

const tokenCache = new Map<string, { token: string; fetchedAt: number }>()

export function isCloudPath(targetPath: string | null | undefined): boolean {
  return Boolean(targetPath && targetPath.startsWith('cloud://'))
}

export function normalizeRemotePath(raw: string): string {
  const clean = (raw || '/').trim().replace(/\\/g, '/').replace(/\/+/g, '/')
  if (!clean || clean === '/') return '/'
  const withLead = clean.startsWith('/') ? clean : `/${clean}`
  return withLead.length > 1 ? withLead.replace(/\/+$/, '') : withLead
}

export function joinRemotePath(parent: string, child: string): string {
  const base = normalizeRemotePath(parent)
  const seg = child.replace(/^\/+|\/+$/g, '')
  if (!seg) return base
  return base === '/' ? `/${seg}` : `${base}/${seg}`
}

export function buildCloudPath(sourceId: string, remotePath: string): string {
  return `cloud://${sourceId}${normalizeRemotePath(remotePath)}`
}

export function parseCloudPath(
  cloudPath: string
): { sourceId: string; remotePath: string } | null {
  if (!isCloudPath(cloudPath)) return null
  const rest = cloudPath.slice('cloud://'.length)
  const slashIdx = rest.indexOf('/')
  if (slashIdx <= 0) {
    return rest ? { sourceId: rest, remotePath: '/' } : null
  }
  return {
    sourceId: rest.slice(0, slashIdx),
    remotePath: normalizeRemotePath(rest.slice(slashIdx))
  }
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `http://${trimmed}`
}

function encodeRemoteUrlPath(remotePath: string): string {
  return normalizeRemotePath(remotePath)
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
}

/**
 * LAN / private addresses (like fnOS NAS OpenList on 192.168.x.x) should bypass HTTP/SOCKS proxies.
 */
function isPrivateLanHost(baseUrl: string): boolean {
  try {
    const u = new URL(baseUrl)
    const host = u.hostname.toLowerCase()
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.lan')
    ) {
      return true
    }
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
    if (!ipv4) return false
    const a = Number(ipv4[1])
    const b = Number(ipv4[2])
    if (a === 10 || a === 127) return true
    if (a === 192 && b === 168) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 100 && b >= 64 && b <= 127) return true // CGNAT / Tailscale
    return false
  } catch {
    return false
  }
}

function effectiveSettingsForUrl(baseUrl: string, settings: AppSettings): AppSettings {
  if (isPrivateLanHost(baseUrl)) {
    return { ...settings, proxyMode: 'direct' }
  }
  return settings
}

function buildBasicAuthHeader(username: string, password: string): Record<string, string> {
  if (!username && !password) return {}
  const encoded = Buffer.from(`${username}:${password}`, 'utf-8').toString('base64')
  return { Authorization: `Basic ${encoded}` }
}

async function getOpenListToken(
  source: CloudSourceConfig,
  settings: AppSettings,
  forceRefresh = false
): Promise<string> {
  if (source.token.trim()) {
    return source.token.trim()
  }
  if (!source.username.trim() && !source.password) {
    return ''
  }

  const cacheKey = `${source.id}|${source.baseUrl}|${source.username}`
  const cached = tokenCache.get(cacheKey)
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 20 * 60 * 1000) {
    return cached.token
  }

  const base = normalizeBaseUrl(source.baseUrl)
  const reqSettings = effectiveSettingsForUrl(base, settings)
  const res = await fetchJson<{
    code?: number
    message?: string
    data?: { token?: string }
  }>(`${base}/api/auth/login`, reqSettings, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: source.username.trim(),
      password: source.password
    }),
    timeoutMs: 12_000
  })

  if (res.code !== 200 || !res.data?.token) {
    throw new Error(res.message || `OpenList 登录失败 (code=${res.code ?? 'unknown'})`)
  }

  tokenCache.set(cacheKey, { token: res.data.token, fetchedAt: Date.now() })
  return res.data.token
}

async function openListApiPost<T>(
  source: CloudSourceConfig,
  endpoint: string,
  body: Record<string, unknown>,
  settings: AppSettings
): Promise<T> {
  const base = normalizeBaseUrl(source.baseUrl)
  if (!base) throw new Error('未填写服务器地址')
  const reqSettings = effectiveSettingsForUrl(base, settings)

  const attempt = async (forceRefreshToken: boolean): Promise<{ code?: number; message?: string; data?: T }> => {
    const token = await getOpenListToken(source, settings, forceRefreshToken)
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    }
    if (token) {
      headers.Authorization = token
    }
    return fetchJson<{ code?: number; message?: string; data?: T }>(
      `${base}${endpoint}`,
      reqSettings,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        timeoutMs: 18_000
      }
    )
  }

  let res = await attempt(false)
  if (res.code === 401 && !source.token.trim() && (source.username.trim() || source.password)) {
    res = await attempt(true)
  }
  if (res.code !== 200) {
    throw new Error(res.message || `OpenList 请求失败 (code=${res.code ?? 'unknown'})`)
  }
  return res.data as T
}

function decodeXmlSimple(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()
}

export function parseWebDavPropfindXml(xml: string, requestedRemotePath: string): CloudDirEntry[] {
  const entries: CloudDirEntry[] = []
  const reqNorm = normalizeRemotePath(requestedRemotePath)
  const responseRe = /<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?response>/gi
  let match: RegExpExecArray | null

  while ((match = responseRe.exec(xml)) !== null) {
    const block = match[1]
    const hrefMatch = /<(?:[a-zA-Z0-9_-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?href>/i.exec(block)
    if (!hrefMatch) continue

    let hrefRaw = decodeXmlSimple(hrefMatch[1])
    try {
      if (/^https?:\/\//i.test(hrefRaw)) {
        hrefRaw = new URL(hrefRaw).pathname
      }
      hrefRaw = decodeURIComponent(hrefRaw)
    } catch {
      // keep raw
    }

    const isCollection =
      /<(?:[a-zA-Z0-9_-]+:)?collection\b[^>]*\/?>/i.test(block) || hrefRaw.endsWith('/')
    const entryPath = normalizeRemotePath(hrefRaw)

    // Skip the directory itself
    if (entryPath === reqNorm || entryPath.endsWith(reqNorm) && entryPath.length === reqNorm.length) {
      continue
    }

    const segments = entryPath.split('/').filter(Boolean)
    const name = segments[segments.length - 1]
    if (!name) continue

    const sizeMatch =
      /<(?:[a-zA-Z0-9_-]+:)?getcontentlength\b[^>]*>(\d+)<\/(?:[a-zA-Z0-9_-]+:)?getcontentlength>/i.exec(
        block
      )
    const mtimeMatch =
      /<(?:[a-zA-Z0-9_-]+:)?getlastmodified\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?getlastmodified>/i.exec(
        block
      )
    const mtimeMs = mtimeMatch ? Date.parse(decodeXmlSimple(mtimeMatch[1])) || 0 : 0

    // Reconstruct relative to requestedRemotePath so mounted subpaths (e.g. /dav/...) stay consistent
    const childRemotePath = joinRemotePath(reqNorm, name)
    entries.push({
      name,
      remotePath: childRemotePath,
      isDir: isCollection,
      size: sizeMatch ? Number(sizeMatch[1]) : 0,
      mtimeMs
    })
  }

  return entries
}

export async function listCloudDirectory(
  source: CloudSourceConfig,
  remotePath: string,
  settings: AppSettings
): Promise<CloudDirEntry[]> {
  const normPath = normalizeRemotePath(remotePath)

  if (source.type === 'webdav') {
    const base = normalizeBaseUrl(source.baseUrl)
    if (!base) throw new Error('未填写 WebDAV 地址')
    const reqSettings = effectiveSettingsForUrl(base, settings)
    const url = `${base}${encodeRemoteUrlPath(normPath)}${normPath === '/' ? '' : '/'}`
    const res = await netRequest(url, reqSettings, {
      method: 'PROPFIND' as 'GET',
      headers: {
        Depth: '1',
        'Content-Type': 'application/xml; charset=utf-8',
        ...buildBasicAuthHeader(source.username, source.password)
      },
      timeoutMs: 18_000
    })
    const xml = await res.text()
    if (!res.ok && res.status !== 207) {
      throw new Error(`WebDAV PROPFIND 失败 (HTTP ${res.status})`)
    }
    return parseWebDavPropfindXml(xml, normPath)
  }

  // OpenList / AList v3 API
  const allEntries: CloudDirEntry[] = []
  let page = 1
  const perPage = 200

  while (page <= 5) {
    const data = await openListApiPost<{
      content?: Array<{
        name?: string
        size?: number
        is_dir?: boolean
        modified?: string
      }> | null
      total?: number
    }>(
      source,
      '/api/fs/list',
      {
        path: normPath,
        password: '',
        page,
        per_page: perPage,
        refresh: false
      },
      settings
    )

    const items = data?.content || []
    for (const item of items) {
      const name = String(item.name || '').trim()
      if (!name) continue
      allEntries.push({
        name,
        remotePath: joinRemotePath(normPath, name),
        isDir: Boolean(item.is_dir),
        size: Number(item.size || 0),
        mtimeMs: item.modified ? Date.parse(item.modified) || 0 : 0
      })
    }

    if (items.length < perPage || (data?.total !== undefined && allEntries.length >= data.total)) {
      break
    }
    page++
  }

  return allEntries
}

export async function testCloudSource(
  source: CloudSourceConfig,
  settings: AppSettings
): Promise<CloudSourceTestResult> {
  const base = normalizeBaseUrl(source.baseUrl)
  if (!base) {
    return { ok: false, message: '请先填写服务器地址（例如 http://192.168.1.10:5244）' }
  }
  try {
    const entries = await listCloudDirectory(source, source.rootPath || '/', settings)
    const sample = entries.slice(0, 5).map((e) => (e.isDir ? `${e.name}/` : e.name))
    const label = source.type === 'webdav' ? 'WebDAV' : 'OpenList / AList'
    return {
      ok: true,
      message: `${label} 连接成功，当前目录下发现 ${entries.length} 个项目`,
      sampleEntries: sample
    }
  } catch (err) {
    const msg = (err as Error).message || String(err)
    return {
      ok: false,
      message: `连接失败：${msg.slice(0, 160)}`
    }
  }
}

export async function resolveCloudPlaybackTarget(
  cloudFilePath: string,
  settings: AppSettings
): Promise<ResolvedCloudPlayback | null> {
  const parsed = parseCloudPath(cloudFilePath)
  if (!parsed) return null

  const source = (settings.cloudSources || []).find((s) => s.id === parsed.sourceId)
  if (!source) return null

  const base = normalizeBaseUrl(source.baseUrl)
  if (!base) return null

  if (source.type === 'webdav') {
    const url = `${base}${encodeRemoteUrlPath(parsed.remotePath)}`
    return {
      url,
      extraHeaders: buildBasicAuthHeader(source.username, source.password)
    }
  }

  // OpenList / AList v3 /api/fs/get -> returns direct raw_url + required headers (critical for Quark & 115!)
  const data = await openListApiPost<{
    raw_url?: string
    sign?: string
    header?: Record<string, string | string[]> | null
  }>(
    source,
    '/api/fs/get',
    {
      path: parsed.remotePath,
      password: ''
    },
    settings
  )

  let url = (data?.raw_url || '').trim()
  if (!url) {
    const signQuery = data?.sign ? `?sign=${encodeURIComponent(data.sign)}` : ''
    url = `${base}/d${encodeRemoteUrlPath(parsed.remotePath)}${signQuery}`
  }

  let userAgent: string | undefined
  let referrer: string | undefined
  const extraHeaders: Record<string, string> = {}

  if (data?.header && typeof data.header === 'object') {
    for (const [k, v] of Object.entries(data.header)) {
      const val = Array.isArray(v) ? v.join('; ') : String(v || '').trim()
      if (!val) continue
      const lower = k.toLowerCase()
      if (lower === 'user-agent') {
        userAgent = val
      } else if (lower === 'referer' || lower === 'referrer') {
        referrer = val
      } else {
        extraHeaders[k] = val
      }
    }
  }

  return {
    url,
    userAgent,
    referrer,
    extraHeaders
  }
}

export function getCloudWebUrl(cloudPath: string, settings: AppSettings): string | null {
  const parsed = parseCloudPath(cloudPath)
  if (!parsed) return null
  const source = (settings.cloudSources || []).find((s) => s.id === parsed.sourceId)
  if (!source) return null
  const base = normalizeBaseUrl(source.baseUrl)
  if (!base) return null
  return `${base}${encodeRemoteUrlPath(parsed.remotePath)}`
}
