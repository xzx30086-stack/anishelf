import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { ProxyAgent, fetch as undiciFetch } from 'undici'
import type { AppSettings } from '@shared/types'
import { loadAniRssSnapshot } from './anirss'

const execFileAsync = promisify(execFile)

export const USER_AGENT =
  'AniShelf/1.0.1 (Windows NT 10.0; Win64; x64) (https://github.com/xzx30086-stack/anishelf)'

let cachedSysProxy: { value: string; expiresAt: number } | null = null
let inflightSysProxy: Promise<string> | null = null
const proxyAgentCache = new Map<string, ProxyAgent>()

function normalizeProxyUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    return trimmed
  }
  // Windows registry ProxyServer can be "127.0.0.1:7897" or "http=127.0.0.1:7897;https=127.0.0.1:7897"
  if (trimmed.includes('=')) {
    const parts = trimmed.split(';')
    for (const part of parts) {
      const [scheme, addr] = part.split('=')
      if (addr && (scheme === 'https' || scheme === 'http')) {
        return addr.includes('://') ? addr : `http://${addr}`
      }
    }
    const firstAddr = parts[0]?.split('=')[1]
    return firstAddr ? `http://${firstAddr}` : ''
  }
  return `http://${trimmed}`
}

export function parseWindowsProxyRegOutput(out: string): string {
  const enableMatch = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/.exec(out)
  const enabled = enableMatch ? parseInt(enableMatch[1], 16) !== 0 : false
  if (!enabled) return ''
  const serverMatch = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/.exec(out)
  return serverMatch ? normalizeProxyUrl(serverMatch[1]) : ''
}

async function detectWindowsSystemProxy(): Promise<string> {
  const now = Date.now()
  if (cachedSysProxy && cachedSysProxy.expiresAt > now) {
    return cachedSysProxy.value
  }

  const envProxy =
    process.env.HTTPS_PROXY ||
    process.env.HTTP_PROXY ||
    process.env.https_proxy ||
    process.env.http_proxy ||
    ''
  if (envProxy) {
    const norm = normalizeProxyUrl(envProxy)
    cachedSysProxy = { value: norm, expiresAt: now + 15_000 }
    return norm
  }

  if (process.platform !== 'win32') {
    cachedSysProxy = { value: '', expiresAt: now + 15_000 }
    return ''
  }

  if (inflightSysProxy) {
    return inflightSysProxy
  }

  inflightSysProxy = (async () => {
    try {
      const { stdout } = await execFileAsync(
        'reg.exe',
        [
          'query',
          'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
        ],
        { encoding: 'utf-8', timeout: 2500, windowsHide: true }
      )
      const server = parseWindowsProxyRegOutput(stdout)
      cachedSysProxy = { value: server, expiresAt: Date.now() + 15_000 }
      return server
    } catch {
      cachedSysProxy = { value: '', expiresAt: Date.now() + 15_000 }
      return ''
    } finally {
      inflightSysProxy = null
    }
  })()

  return inflightSysProxy
}

export async function resolveEffectiveProxyUrl(settings: AppSettings): Promise<string> {
  if (settings.proxyMode === 'direct') {
    return ''
  }
  if (settings.proxyMode === 'custom') {
    return normalizeProxyUrl(settings.customProxyUrl)
  }
  if (settings.proxyMode === 'anirss') {
    const snap = loadAniRssSnapshot(settings.anirssDir)
    if (snap.config.proxyEnabled && snap.config.proxyHost && snap.config.proxyPort > 0) {
      return `http://${snap.config.proxyHost}:${snap.config.proxyPort}`
    }
    return detectWindowsSystemProxy()
  }
  return detectWindowsSystemProxy()
}

function getProxyAgent(proxyUrl: string): ProxyAgent | undefined {
  if (!proxyUrl || !/^https?:\/\//i.test(proxyUrl)) {
    return undefined
  }
  let agent = proxyAgentCache.get(proxyUrl)
  if (!agent) {
    agent = new ProxyAgent(proxyUrl)
    proxyAgentCache.set(proxyUrl, agent)
  }
  return agent
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  headers?: Record<string, string>
  body?: string
  timeoutMs?: number
}

export async function netRequest(
  url: string,
  settings: AppSettings,
  options: RequestOptions = {}
): Promise<{ status: number; ok: boolean; text: () => Promise<string>; arrayBuffer: () => Promise<ArrayBuffer> }> {
  const timeoutMs = options.timeoutMs ?? 15_000
  const proxyUrl = await resolveEffectiveProxyUrl(settings)
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json, */*',
    ...(options.headers || {})
  }

  // If socks5 proxy is configured and we are inside Electron main process, use Chromium session net.fetch
  if (proxyUrl.toLowerCase().startsWith('socks') && process.versions.electron) {
    const electron = await import('electron')
    const ses = electron.session.fromPartition('persist:anishelf-proxy')
    await ses.setProxy({ proxyRules: proxyUrl })
    const res = await ses.fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body,
      signal: AbortSignal.timeout(timeoutMs)
    })
    return {
      status: res.status,
      ok: res.ok,
      text: () => res.text(),
      arrayBuffer: () => res.arrayBuffer()
    }
  }

  const dispatcher = getProxyAgent(proxyUrl)
  const res = await undiciFetch(url, {
    method: options.method ?? 'GET',
    headers,
    body: options.body,
    dispatcher,
    signal: AbortSignal.timeout(timeoutMs)
  })

  return {
    status: res.status,
    ok: res.ok,
    text: () => res.text(),
    arrayBuffer: () => res.arrayBuffer()
  }
}

export async function fetchJson<T>(
  url: string,
  settings: AppSettings,
  options: RequestOptions = {}
): Promise<T> {
  const res = await netRequest(url, settings, options)
  const bodyText = await res.text()
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${bodyText.slice(0, 240) || url}`)
  }
  if (!bodyText.trim()) {
    return {} as T
  }
  return JSON.parse(bodyText) as T
}

export async function downloadImageToCache(
  imageUrl: string,
  destPath: string,
  settings: AppSettings,
  overwrite = false
): Promise<string | null> {
  if (!imageUrl) return null
  if (!overwrite && fs.existsSync(destPath)) {
    const stat = fs.statSync(destPath)
    if (stat.size > 512) return destPath
  }

  try {
    fs.mkdirSync(path.dirname(destPath), { recursive: true })
    const res = await netRequest(imageUrl, settings, {
      headers: { Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
      timeoutMs: 20_000
    })
    if (!res.ok) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.byteLength < 512) return null

    const tmpPath = `${destPath}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(tmpPath, buf)
    fs.renameSync(tmpPath, destPath)
    return destPath
  } catch {
    return null
  }
}
