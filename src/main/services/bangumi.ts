import type {
  AppSettings,
  BangumiCollectionType,
  BangumiSearchCandidate
} from '@shared/types'
import { fetchJson, netRequest } from './network'

export interface BangumiSubjectDetail {
  id: number
  name: string
  nameCn: string
  summary: string
  date: string
  totalEpisodes: number
  score: number
  coverLargeUrl: string
  tags: string[]
}

export interface BangumiEpisodeMeta {
  id: number
  type: number // 0 = 本篇, 1 = SP, 2 = OP, 3 = ED
  ep: number
  sort: number
  name: string
  nameCn: string
  airdate: string
  durationSeconds: number
}

export interface BangumiRelationItem {
  id: number
  type: number
  relation: string
  name: string
  nameCn: string
}

export interface BangumiUserEpisodeState {
  episodeId: number
  sort: number
  ep: number
  epType: number
  watchType: number // 0=未看, 1=想看, 2=看过, 3=抛弃
}

function getBgmBase(settings: AppSettings): string {
  return (settings.bgmApiBase || 'https://api.bgm.tv').replace(/\/+$/, '')
}

function parseDurationToSeconds(raw: string | undefined): number {
  if (!raw) return 0
  // Formats like "00:24:12" or "24:00" or "24m"
  const hms = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(raw.trim())
  if (hms) {
    return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3])
  }
  const ms = /^(\d{1,3}):(\d{2})$/.exec(raw.trim())
  if (ms) {
    return Number(ms[1]) * 60 + Number(ms[2])
  }
  const mOnly = /^(\d{1,3})\s*m/i.exec(raw.trim())
  if (mOnly) {
    return Number(mOnly[1]) * 60
  }
  return 0
}

export async function searchBangumiSubjects(
  keyword: string,
  settings: AppSettings,
  limit = 10
): Promise<BangumiSearchCandidate[]> {
  const q = keyword.trim()
  if (!q) return []

  // Direct numeric subject ID shortcut
  if (/^\d+$/.test(q)) {
    try {
      const detail = await getBangumiSubjectDetail(Number(q), settings)
      return [
        {
          id: detail.id,
          name: detail.name,
          nameCn: detail.nameCn,
          summary: detail.summary,
          date: detail.date,
          score: detail.score,
          totalEpisodes: detail.totalEpisodes,
          imageUrl: detail.coverLargeUrl
        }
      ]
    } catch {
      // Fall through to normal search
    }
  }

  const base = getBgmBase(settings)
  const data = await fetchJson<{
    data?: Array<{
      id: number
      name?: string
      name_cn?: string
      summary?: string
      date?: string
      eps?: number
      total_episodes?: number
      score?: number
      rating?: { score?: number }
      images?: { large?: string; common?: string; medium?: string }
      image?: string
    }>
  }>(`${base}/v0/search/subjects?limit=${limit}`, settings, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      keyword: q,
      filter: { type: [2] }
    })
  })

  return (data.data || []).map((item) => ({
    id: Number(item.id),
    name: String(item.name || ''),
    nameCn: String(item.name_cn || ''),
    summary: String(item.summary || ''),
    date: String(item.date || ''),
    score: Number(item.rating?.score ?? item.score ?? 0),
    totalEpisodes: Number(item.eps || item.total_episodes || 0),
    imageUrl: String(
      item.images?.large || item.images?.common || item.images?.medium || item.image || ''
    )
  }))
}

export async function getBangumiSubjectDetail(
  subjectId: number,
  settings: AppSettings
): Promise<BangumiSubjectDetail> {
  const base = getBgmBase(settings)
  const raw = await fetchJson<{
    id: number
    name?: string
    name_cn?: string
    summary?: string
    date?: string
    total_episodes?: number
    eps?: number
    rating?: { score?: number }
    images?: { large?: string; common?: string; medium?: string }
    tags?: Array<{ name?: string; count?: number }>
  }>(`${base}/v0/subjects/${subjectId}`, settings)

  const tags = (raw.tags || [])
    .map((t) => String(t.name || '').trim())
    .filter(Boolean)
    .slice(0, 10)

  return {
    id: Number(raw.id),
    name: String(raw.name || ''),
    nameCn: String(raw.name_cn || ''),
    summary: String(raw.summary || ''),
    date: String(raw.date || ''),
    totalEpisodes: Number(raw.eps || raw.total_episodes || 0),
    score: Number(raw.rating?.score || 0),
    coverLargeUrl: String(raw.images?.large || raw.images?.common || raw.images?.medium || ''),
    tags
  }
}

export async function getBangumiSubjectEpisodes(
  subjectId: number,
  settings: AppSettings
): Promise<BangumiEpisodeMeta[]> {
  const base = getBgmBase(settings)
  const all: BangumiEpisodeMeta[] = []
  let offset = 0
  const limit = 100

  while (offset < 1000) {
    const page = await fetchJson<{
      total?: number
      data?: Array<{
        id: number
        type?: number
        ep?: number
        sort?: number
        name?: string
        name_cn?: string
        airdate?: string
        duration?: string
      }>
    }>(`${base}/v0/episodes?subject_id=${subjectId}&limit=${limit}&offset=${offset}`, settings)

    const items = page.data || []
    for (const ep of items) {
      all.push({
        id: Number(ep.id),
        type: Number(ep.type ?? 0),
        ep: Number(ep.ep ?? ep.sort ?? 0),
        sort: Number(ep.sort ?? ep.ep ?? 0),
        name: String(ep.name || ''),
        nameCn: String(ep.name_cn || ''),
        airdate: String(ep.airdate || ''),
        durationSeconds: parseDurationToSeconds(ep.duration)
      })
    }

    if (items.length < limit || (page.total !== undefined && offset + items.length >= page.total)) {
      break
    }
    offset += limit
  }

  return all
}

export async function getBangumiSubjectRelations(
  subjectId: number,
  settings: AppSettings
): Promise<BangumiRelationItem[]> {
  const base = getBgmBase(settings)
  try {
    const list = await fetchJson<
      Array<{
        id: number
        type?: number
        relation?: string
        name?: string
        name_cn?: string
      }>
    >(`${base}/v0/subjects/${subjectId}/relations`, settings)
    if (!Array.isArray(list)) return []
    return list
      .filter((r) => Number(r.type ?? 2) === 2)
      .map((r) => ({
        id: Number(r.id),
        type: Number(r.type ?? 2),
        relation: String(r.relation || ''),
        name: String(r.name || ''),
        nameCn: String(r.name_cn || '')
      }))
  } catch {
    return []
  }
}

// ---- Authenticated User APIs ----
export async function getBangumiMe(
  token: string,
  settings: AppSettings
): Promise<{
  id: number
  username: string
  nickname: string
  avatarUrl: string
}> {
  const base = getBgmBase(settings)
  const data = await fetchJson<{
    id: number
    username?: string
    nickname?: string
    avatar?: { large?: string; medium?: string; small?: string }
  }>(`${base}/v0/me`, settings, {
    headers: { Authorization: `Bearer ${token.trim()}` }
  })

  return {
    id: Number(data.id),
    username: String(data.username || data.id),
    nickname: String(data.nickname || data.username || data.id),
    avatarUrl: String(data.avatar?.large || data.avatar?.medium || '')
  }
}

export async function getUserSubjectCollection(
  username: string,
  subjectId: number,
  token: string,
  settings: AppSettings
): Promise<{ type: BangumiCollectionType; epStatus: number }> {
  const base = getBgmBase(settings)
  const res = await netRequest(
    `${base}/v0/users/${encodeURIComponent(username)}/collections/${subjectId}`,
    settings,
    {
      headers: { Authorization: `Bearer ${token.trim()}` }
    }
  )
  if (res.status === 404) {
    return { type: 0, epStatus: 0 }
  }
  if (!res.ok) {
    const errText = await res.text()
    throw new Error(`查询收藏状态失败 (HTTP ${res.status}): ${errText.slice(0, 180)}`)
  }
  const body = JSON.parse(await res.text()) as { type?: number; ep_status?: number }
  const t = Number(body.type || 0)
  return {
    type: (t >= 1 && t <= 5 ? t : 0) as BangumiCollectionType,
    epStatus: Number(body.ep_status || 0)
  }
}

export async function setUserSubjectCollection(
  subjectId: number,
  collectionType: BangumiCollectionType,
  token: string,
  settings: AppSettings
): Promise<void> {
  if (collectionType === 0) return
  const base = getBgmBase(settings)
  const res = await netRequest(`${base}/v0/users/-/collections/${subjectId}`, settings, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token.trim()}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ type: collectionType })
  })
  if (!res.ok) {
    const errText = await res.text()
    throw new Error(`更新收藏状态失败 (HTTP ${res.status}): ${errText.slice(0, 200)}`)
  }
}

export async function getUserSubjectEpisodeStates(
  subjectId: number,
  token: string,
  settings: AppSettings
): Promise<BangumiUserEpisodeState[]> {
  const base = getBgmBase(settings)
  const out: BangumiUserEpisodeState[] = []
  let offset = 0
  const limit = 100

  while (offset < 1000) {
    const res = await netRequest(
      `${base}/v0/users/-/collections/${subjectId}/episodes?limit=${limit}&offset=${offset}`,
      settings,
      {
        headers: { Authorization: `Bearer ${token.trim()}` }
      }
    )
    if (res.status === 404) {
      return []
    }
    if (!res.ok) {
      const errText = await res.text()
      throw new Error(`拉取单集同步状态失败 (HTTP ${res.status}): ${errText.slice(0, 200)}`)
    }
    const page = JSON.parse(await res.text()) as {
      total?: number
      data?: Array<{
        type?: number
        episode?: { id?: number; sort?: number; ep?: number; type?: number }
      }>
    }
    const list = page.data || []
    for (const item of list) {
      if (!item.episode?.id) continue
      out.push({
        episodeId: Number(item.episode.id),
        sort: Number(item.episode.sort ?? 0),
        ep: Number(item.episode.ep ?? item.episode.sort ?? 0),
        epType: Number(item.episode.type ?? 0),
        watchType: Number(item.type ?? 0)
      })
    }
    if (list.length < limit || (page.total !== undefined && offset + list.length >= page.total)) {
      break
    }
    offset += limit
  }

  return out
}

export async function putUserEpisodeWatchState(
  bgmEpisodeId: number,
  watchType: number,
  token: string,
  settings: AppSettings
): Promise<void> {
  const base = getBgmBase(settings)
  const res = await netRequest(
    `${base}/v0/users/-/collections/-/episodes/${bgmEpisodeId}`,
    settings,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token.trim()}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ type: watchType })
    }
  )
  if (!res.ok) {
    const errText = await res.text()
    throw new Error(`单集打格子失败 (HTTP ${res.status}): ${errText.slice(0, 200)}`)
  }
}
