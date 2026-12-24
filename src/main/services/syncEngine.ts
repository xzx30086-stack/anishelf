import { BGM_COLLECTION_LABELS } from '@shared/constants'
import type { BangumiCollectionType } from '@shared/types'
import { AppDatabase, type ProgressUpdateResult } from '../db/database'
import {
  getBangumiMe,
  getBangumiSubjectEpisodes,
  getUserSubjectCollection,
  getUserSubjectEpisodeStates,
  putUserEpisodeWatchState,
  setUserSubjectCollection
} from './bangumi'

export interface SyncToast {
  type: 'info' | 'success' | 'warning' | 'error'
  message: string
}

export class BangumiSyncEngine {
  private isFlushing = false

  constructor(
    private readonly db: AppDatabase,
    private readonly onStateChanged?: () => void,
    private readonly onToast?: (toast: SyncToast) => void
  ) {}

  async verifyToken(explicitToken?: string): Promise<{
    ok: boolean
    username: string
    nickname: string
    userId: number | null
    avatarUrl: string
    error?: string
  }> {
    const settings = this.db.getSettings()
    const token = (explicitToken !== undefined ? explicitToken : settings.bgmAccessToken).trim()
    if (!token) {
      return {
        ok: false,
        username: '',
        nickname: '',
        userId: null,
        avatarUrl: '',
        error: '请先填写 Bangumi Personal Access Token'
      }
    }

    try {
      const me = await getBangumiMe(token, settings)
      this.db.updateSettings({
        bgmAccessToken: token,
        bgmUsername: me.username,
        bgmNickname: me.nickname,
        bgmUserId: me.id,
        bgmAvatarUrl: me.avatarUrl
      })
      this.onStateChanged?.()
      return {
        ok: true,
        username: me.username,
        nickname: me.nickname,
        userId: me.id,
        avatarUrl: me.avatarUrl
      }
    } catch (err) {
      return {
        ok: false,
        username: '',
        nickname: '',
        userId: null,
        avatarUrl: '',
        error: (err as Error).message
      }
    }
  }

  /**
   * Reacts to playback progress or manual episode mark, enqueuing Bangumi check-in & smart collection status transitions.
   */
  handleProgressOutcome(outcome: ProgressUpdateResult | null, explicitWatchToggle?: boolean): void {
    if (!outcome || !outcome.bgmSubjectId) return

    const settings = this.db.getSettings()
    let queuedAny = false

    // 1. Smart collection status transition: Uncollected(0) / Wish(1) -> Doing(3) on first watch
    if (
      settings.bgmSmartCollection &&
      (outcome.firstWatchInSeason || outcome.newlyWatched) &&
      (outcome.seasonCollectionStatus === 0 || outcome.seasonCollectionStatus === 1) &&
      !outcome.allNormalEpisodesWatched
    ) {
      this.db.db
        .prepare('UPDATE seasons SET collection_status = 3, updated_at = ? WHERE id = ?')
        .run(Date.now(), outcome.seasonId)

      this.db.enqueueSyncTask({
        actionType: 'subject_collection',
        bgmSubjectId: outcome.bgmSubjectId,
        targetStatus: 3,
        seasonId: outcome.seasonId,
        label: `《${outcome.seriesTitle}》收藏状态 → 在看`
      })
      outcome.seasonCollectionStatus = 3
      queuedAny = true
    }

    // 2. Episode check-in ("打格子")
    if (outcome.newlyWatched || explicitWatchToggle !== undefined) {
      const targetWatched = explicitWatchToggle !== undefined ? explicitWatchToggle : true
      const epRow = this.db.db
        .prepare(
          'SELECT id, bgm_episode_id, sort_order FROM episodes WHERE season_id = ? AND is_special = ? AND episode_number = ? LIMIT 1'
        )
        .get(
          outcome.seasonId,
          outcome.isSpecial ? 1 : 0,
          outcome.episodeNumber
        ) as { id: number; bgm_episode_id: number | null; sort_order: number } | undefined

      this.db.enqueueSyncTask({
        actionType: 'episode_status',
        bgmSubjectId: outcome.bgmSubjectId,
        bgmEpisodeId: outcome.bgmEpisodeId ?? epRow?.bgm_episode_id ?? null,
        episodeSort: outcome.episodeNumber,
        targetStatus: targetWatched ? 2 : 0,
        seasonId: outcome.seasonId,
        episodeId: epRow?.id ?? null,
        label: `《${outcome.seriesTitle}》EP ${outcome.episodeNumber} → ${targetWatched ? '看过' : '未看'}`
      })
      queuedAny = true
    }

    // 3. Smart collection status transition: All episodes watched -> Collect(2 "看过")
    if (
      settings.bgmSmartCollection &&
      outcome.allNormalEpisodesWatched &&
      outcome.seasonCollectionStatus !== 2
    ) {
      this.db.db
        .prepare('UPDATE seasons SET collection_status = 2, updated_at = ? WHERE id = ?')
        .run(Date.now(), outcome.seasonId)

      this.db.enqueueSyncTask({
        actionType: 'subject_collection',
        bgmSubjectId: outcome.bgmSubjectId,
        targetStatus: 2,
        seasonId: outcome.seasonId,
        label: `《${outcome.seriesTitle}》全季看完 → 看过`
      })
      queuedAny = true
      this.onToast?.({
        type: 'success',
        message: `《${outcome.seriesTitle}》本季已全部看完，已自动标记为「看过」`
      })
    }

    if (queuedAny) {
      this.onStateChanged?.()
      void this.flushQueue()
    }
  }

  async setSeasonCollectionManual(
    seasonId: number,
    status: BangumiCollectionType
  ): Promise<void> {
    const row = this.db.db
      .prepare(
        `SELECT sn.id, sn.bgm_subject_id, s.canonical_title
         FROM seasons sn
         JOIN series s ON s.id = sn.series_id
         WHERE sn.id = ?`
      )
      .get(seasonId) as
      | { id: number; bgm_subject_id: number | null; canonical_title: string }
      | undefined
    if (!row) return

    this.db.db
      .prepare('UPDATE seasons SET collection_status = ?, updated_at = ? WHERE id = ?')
      .run(status, Date.now(), seasonId)

    if (row.bgm_subject_id && status > 0) {
      this.db.enqueueSyncTask({
        actionType: 'subject_collection',
        bgmSubjectId: row.bgm_subject_id,
        targetStatus: status,
        seasonId,
        label: `《${row.canonical_title}》收藏状态 → ${BGM_COLLECTION_LABELS[status] || status}`
      })
      this.onStateChanged?.()
      await this.flushQueue()
    } else {
      this.onStateChanged?.()
    }
  }

  async flushQueue(): Promise<{ pushed: number; failed: number; remaining: number }> {
    if (this.isFlushing) {
      const rem = this.db.getPendingSyncTasks().length
      return { pushed: 0, failed: 0, remaining: rem }
    }

    const settings = this.db.getSettings()
    const token = settings.bgmAccessToken.trim()
    const tasks = this.db.getPendingSyncTasks()

    if (!token || tasks.length === 0) {
      return { pushed: 0, failed: 0, remaining: tasks.length }
    }

    this.isFlushing = true
    let pushed = 0
    let failed = 0

    try {
      // Process subject_collection tasks before episode_status tasks for the same subject
      const ordered = [...tasks].sort((a, b) => {
        if (a.bgmSubjectId === b.bgmSubjectId && a.actionType !== b.actionType) {
          return a.actionType === 'subject_collection' ? -1 : 1
        }
        return a.createdAt - b.createdAt
      })

      for (const task of ordered) {
        try {
          if (task.actionType === 'subject_collection') {
            await setUserSubjectCollection(
              task.bgmSubjectId,
              task.targetStatus as BangumiCollectionType,
              token,
              settings
            )
            this.db.markSyncTaskDone(task.id)
            pushed++
          } else if (task.actionType === 'episode_status') {
            let bgmEpId = task.bgmEpisodeId

            // Lazily resolve bgmEpisodeId from Bangumi subject episodes if scanned offline earlier
            if (!bgmEpId && task.episodeSort !== null) {
              const eps = await getBangumiSubjectEpisodes(task.bgmSubjectId, settings)
              const matched = eps.find(
                (e) => e.type === 0 && (e.sort === task.episodeSort || e.ep === task.episodeSort)
              )
              if (matched) {
                bgmEpId = matched.id
                if (task.episodeId) {
                  this.db.db
                    .prepare('UPDATE episodes SET bgm_episode_id = ? WHERE id = ?')
                    .run(bgmEpId, task.episodeId)
                }
              }
            }

            if (!bgmEpId) {
              throw new Error(`未在 Bangumi 条目 #${task.bgmSubjectId} 中找到对应集号 (${task.episodeSort})`)
            }

            try {
              await putUserEpisodeWatchState(bgmEpId, task.targetStatus, token, settings)
            } catch (epErr) {
              const msg = (epErr as Error).message
              // Bangumi API v0 returns HTTP 400 if subject is not yet in user's collection
              if (msg.includes('400')) {
                await setUserSubjectCollection(task.bgmSubjectId, 3, token, settings)
                if (task.seasonId) {
                  this.db.db
                    .prepare(
                      'UPDATE seasons SET collection_status = CASE WHEN collection_status = 0 THEN 3 ELSE collection_status END WHERE id = ?'
                    )
                    .run(task.seasonId)
                }
                await putUserEpisodeWatchState(bgmEpId, task.targetStatus, token, settings)
              } else {
                throw epErr
              }
            }

            this.db.markSyncTaskDone(task.id, task.episodeId)
            pushed++
            this.onToast?.({
              type: 'success',
              message: `已同步至 Bangumi：${task.label}`
            })
          }
        } catch (err) {
          failed++
          this.db.markSyncTaskFailed(task.id, (err as Error).message)
        }
      }
    } finally {
      this.isFlushing = false
      this.onStateChanged?.()
    }

    const remaining = this.db.getPendingSyncTasks().length
    return { pushed, failed, remaining }
  }

  async pullSeasonFromBangumi(seasonId: number): Promise<{ ok: boolean; message: string }> {
    const settings = this.db.getSettings()
    const token = settings.bgmAccessToken.trim()
    if (!token) {
      return { ok: false, message: '尚未配置 Bangumi Access Token' }
    }

    let username = settings.bgmUsername.trim()
    if (!username) {
      const verify = await this.verifyToken(token)
      if (!verify.ok) {
        return { ok: false, message: verify.error || 'Bangumi Token 验证失败' }
      }
      username = verify.username
    }

    const season = this.db.db
      .prepare(
        `SELECT sn.id, sn.bgm_subject_id, sn.series_id, sn.season_number, s.canonical_title
         FROM seasons sn
         JOIN series s ON s.id = sn.series_id
         WHERE sn.id = ?`
      )
      .get(seasonId) as
      | {
          id: number
          bgm_subject_id: number | null
          series_id: number
          season_number: number
          canonical_title: string
        }
      | undefined

    if (!season || !season.bgm_subject_id) {
      return { ok: false, message: '该季度尚未绑定 Bangumi 条目' }
    }

    // Flush pending outgoing queue first so local recent check-ins take precedence
    await this.flushQueue()

    const subjectId = season.bgm_subject_id
    const now = Date.now()

    // Ensure local episodes have bgm_episode_id & titles hydrated
    const bgmEpisodes = await getBangumiSubjectEpisodes(subjectId, settings)
    this.db.inTransaction(() => {
      for (const ep of bgmEpisodes) {
        if (ep.type !== 0 && ep.type !== 1) continue
        const isSp = ep.type === 1 || season.season_number === 0
        const epNum = ep.sort || ep.ep
        if (epNum <= 0 && !isSp) continue
        this.db.upsertEpisodeMeta({
          seasonId: season.id,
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

    // Pull collection status
    const col = await getUserSubjectCollection(username, subjectId, token, settings)
    this.db.db
      .prepare('UPDATE seasons SET collection_status = ?, last_synced_at = ?, updated_at = ? WHERE id = ?')
      .run(col.type, now, now, season.id)

    // Pull per-episode states
    const remoteEps = await getUserSubjectEpisodeStates(subjectId, token, settings)
    const remoteWatchedIds = new Set<number>()
    const remoteStateById = new Map<number, number>()
    for (const re of remoteEps) {
      remoteStateById.set(re.episodeId, re.watchType)
      if (re.watchType === 2) {
        remoteWatchedIds.add(re.episodeId)
      }
    }

    const localEps = this.db.db
      .prepare('SELECT id, episode_number, is_special, bgm_episode_id, watch_state, bgm_synced FROM episodes WHERE season_id = ?')
      .all(season.id) as Array<{
      id: number
      episode_number: number
      is_special: number
      bgm_episode_id: number | null
      watch_state: string
      bgm_synced: number
    }>

    let pulledWatched = 0
    for (const le of localEps) {
      if (!le.bgm_episode_id) continue
      if (remoteWatchedIds.has(le.bgm_episode_id)) {
        if (le.watch_state !== 'watched' || le.bgm_synced === 0) {
          this.db.db
            .prepare(
              `UPDATE episodes SET
                 watch_state = 'watched',
                 progress_percent = CASE WHEN progress_percent < 100 THEN 100 ELSE progress_percent END,
                 watched_at = COALESCE(watched_at, ?),
                 bgm_synced = 1,
                 updated_at = ?
               WHERE id = ?`
            )
            .run(now, now, le.id)
          pulledWatched++
        }
      } else if (le.watch_state === 'watched' && le.bgm_synced === 0) {
        // Local is watched but never synced to Bangumi -> enqueue push!
        const remoteWatchType = remoteStateById.get(le.bgm_episode_id) ?? 0
        if (remoteWatchType !== 2) {
          this.db.enqueueSyncTask({
            actionType: 'episode_status',
            bgmSubjectId: subjectId,
            bgmEpisodeId: le.bgm_episode_id,
            episodeSort: le.episode_number,
            targetStatus: 2,
            seasonId: season.id,
            episodeId: le.id,
            label: `《${season.canonical_title}》EP ${le.episode_number} → 看过`
          })
        }
      }
    }

    await this.flushQueue()
    this.onStateChanged?.()
    return {
      ok: true,
      message:
        pulledWatched > 0
          ? `同步完成：从 Bangumi 更新了 ${pulledWatched} 集观看进度`
          : '同步完成：本地与 Bangumi 状态已一致'
    }
  }

  async syncAll(): Promise<{
    ok: boolean
    pulledSeasons: number
    pushedQueue: number
    failedQueue: number
    message: string
  }> {
    const settings = this.db.getSettings()
    if (!settings.bgmAccessToken.trim()) {
      return {
        ok: false,
        pulledSeasons: 0,
        pushedQueue: 0,
        failedQueue: 0,
        message: '请先在设置或同步中心配置 Bangumi Personal Access Token'
      }
    }

    const flush1 = await this.flushQueue()
    const boundSeasons = this.db.db
      .prepare('SELECT id FROM seasons WHERE bgm_subject_id IS NOT NULL')
      .all() as Array<{ id: number }>

    let pulledSeasons = 0
    for (const sn of boundSeasons) {
      try {
        const res = await this.pullSeasonFromBangumi(sn.id)
        if (res.ok) pulledSeasons++
      } catch {
        // Continue syncing remaining seasons
      }
    }

    const flush2 = await this.flushQueue()
    const totalPushed = flush1.pushed + flush2.pushed
    const totalFailed = flush2.failed

    this.onStateChanged?.()
    return {
      ok: totalFailed === 0,
      pulledSeasons,
      pushedQueue: totalPushed,
      failedQueue: totalFailed,
      message:
        totalFailed > 0
          ? `已同步 ${pulledSeasons} 季，推送 ${totalPushed} 项，另有 ${totalFailed} 项留在待重试队列`
          : `双向同步完成：已同步 ${pulledSeasons} 季，推送 ${totalPushed} 项更新`
    }
  }
}
