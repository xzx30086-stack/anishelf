import type { AppSettings, AppUpdateInfo } from '@shared/types'
import { fetchJson } from './network'

export const GITHUB_REPO_SLUG = 'xzx30086-stack/anishelf'

export function parseSemverTuple(raw: string): [number, number, number] {
  const clean = (raw || '').trim().replace(/^v/i, '').split('-')[0]
  const parts = clean.split('.').map((p) => parseInt(p, 10))
  return [
    Number.isFinite(parts[0]) ? parts[0] : 0,
    Number.isFinite(parts[1]) ? parts[1] : 0,
    Number.isFinite(parts[2]) ? parts[2] : 0
  ]
}

export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseSemverTuple(latest)
  const b = parseSemverTuple(current)
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true
    if (a[i] < b[i]) return false
  }
  return false
}

export async function checkGitHubAppUpdate(
  currentVersion: string,
  settings: AppSettings
): Promise<AppUpdateInfo> {
  const fallbackUrl = `https://github.com/${GITHUB_REPO_SLUG}/releases`
  try {
    const data = await fetchJson<{
      tag_name?: string
      html_url?: string
      body?: string
      published_at?: string
    }>(`https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases/latest`, settings, {
      headers: {
        Accept: 'application/vnd.github+json'
      },
      timeoutMs: 10_000
    })

    const latestVersion = (data.tag_name || '').trim().replace(/^v/i, '') || currentVersion
    const hasUpdate = isNewerVersion(latestVersion, currentVersion)
    return {
      currentVersion,
      latestVersion,
      hasUpdate,
      releaseUrl: data.html_url || fallbackUrl,
      releaseNotes: (data.body || '').trim(),
      publishedAt: data.published_at || ''
    }
  } catch (err) {
    return {
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      releaseUrl: fallbackUrl,
      releaseNotes: '',
      publishedAt: '',
      error: (err as Error).message || '检查更新失败'
    }
  }
}
