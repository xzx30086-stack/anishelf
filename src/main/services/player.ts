import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  AppSettings,
  PlaybackStatusEvent,
  PlayerDiagnostic
} from '@shared/types'
import { AppDatabase } from '../db/database'
import { getAppPaths } from '../paths'
import { isCloudPath, resolveCloudPlaybackTarget } from './cloudSource'
import type { BangumiSyncEngine } from './syncEngine'

interface LuaProgressEvent {
  seq: number
  event: 'loaded' | 'playing' | 'paused' | 'end' | 'shutdown'
  playlistPos: number
  pos: number
  duration: number
  ts: number
}

function findPlayerInSystemPath(): string | null {
  const candidates = process.platform === 'win32' ? ['mpv.exe', 'mpvnet.exe'] : ['mpv']
  for (const bin of candidates) {
    try {
      const cmd = process.platform === 'win32' ? 'where.exe' : 'which'
      const out = execFileSync(cmd, [bin], {
        encoding: 'utf-8',
        timeout: 2000,
        windowsHide: true
      })
      const firstLine = out
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l && fs.existsSync(l))
      if (firstLine) return firstLine
    } catch {
      // Not in PATH
    }
  }
  return null
}

export function resolvePlayerExecutable(settings: AppSettings): PlayerDiagnostic {
  const paths = getAppPaths()
  const bundledPath = paths.bundledMpvPath
  const customClean = (settings.customMpvPath || '').trim().replace(/^"+|"+$/g, '')

  if (settings.playerMode === 'custom') {
    if (customClean && fs.existsSync(customClean) && fs.statSync(customClean).isFile()) {
      return {
        ok: true,
        resolvedPath: customClean,
        source: 'custom',
        message: `使用自定义播放器：${customClean}`,
        bundledPath
      }
    }
    return {
      ok: false,
      resolvedPath: null,
      source: 'missing',
      message: customClean
        ? `自定义播放器路径不存在：${customClean}`
        : '已切至自定义播放器模式，但尚未选择 mpv / mpv.net 可执行文件',
      bundledPath
    }
  }

  // Bundled mode: check bundled portable mpv first, then gracefully fall back to configured custom path or system PATH
  if (fs.existsSync(bundledPath) && fs.statSync(bundledPath).isFile()) {
    return {
      ok: true,
      resolvedPath: bundledPath,
      source: 'bundled',
      message: `使用内置便携版 mpv：${bundledPath}`,
      bundledPath
    }
  }

  if (customClean && fs.existsSync(customClean) && fs.statSync(customClean).isFile()) {
    return {
      ok: true,
      resolvedPath: customClean,
      source: 'custom',
      message: `内置 mpv 未就位，已自动回退至自定义播放器：${customClean}`,
      bundledPath
    }
  }

  const fromPath = findPlayerInSystemPath()
  if (fromPath) {
    return {
      ok: true,
      resolvedPath: fromPath,
      source: 'path',
      message: `使用系统 PATH 播放器：${fromPath}`,
      bundledPath
    }
  }

  return {
    ok: false,
    resolvedPath: null,
    source: 'missing',
    message: '未检测到内置便携 mpv 或系统 mpv，请在「设置 → 播放器」中选择本地 mpv.exe / mpv.net.exe',
    bundledPath
  }
}

function splitCliArgs(raw: string): string[] {
  const args: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    args.push(m[1] ?? m[2] ?? m[3])
  }
  return args
}

export function buildCloudHeaderArgs(headers: {
  userAgent?: string
  referrer?: string
  extraHeaders?: Record<string, string>
}): string[] {
  const args: string[] = []
  if (headers.userAgent) {
    args.push(`--user-agent=${headers.userAgent}`)
  }
  if (headers.referrer) {
    args.push(`--referrer=${headers.referrer}`)
  }
  for (const [k, v] of Object.entries(headers.extraHeaders || {})) {
    if (!k || !v) continue
    // Use --http-header-fields-append per header so values containing commas (e.g. Cookie) are never split by mpv
    args.push(`--http-header-fields-append=${k}: ${v}`)
  }
  return args
}

export interface PlaylistTargetEntry {
  target: string
  headerArgs?: string[]
  subtitleTargets?: string[]
}

export function buildPlaylistTargetArgs(entries: PlaylistTargetEntry[]): string[] {
  if (entries.length === 0) return []
  if (entries.length === 1) {
    const only = entries[0]
    const args: string[] = [...(only.headerArgs || [])]
    for (const sub of only.subtitleTargets || []) {
      args.push(`--sub-file=${sub}`)
    }
    args.push(only.target)
    return args
  }

  const hasPerEntryOptions = entries.some(
    (e) => (e.headerArgs && e.headerArgs.length > 0) || (e.subtitleTargets && e.subtitleTargets.length > 0)
  )
  if (!hasPerEntryOptions) {
    return entries.map((e) => e.target)
  }

  // Use mpv per-file option groups (--{ ... --}) so each cloud/local playlist item keeps its own subtitles & HTTP headers
  const args: string[] = []
  for (const entry of entries) {
    args.push('--{', entry.target)
    if (entry.headerArgs && entry.headerArgs.length > 0) {
      args.push(...entry.headerArgs)
    }
    for (const sub of entry.subtitleTargets || []) {
      args.push(`--sub-file=${sub}`)
    }
    args.push('--}')
  }
  return args
}

function buildLuaScript(options: {
  eventsFilePath: string
  initialSeekSeconds: number
  snapMap: Record<number, string>
}): string {
  const snapEntries = Object.entries(options.snapMap)
    .map(([idx, p]) => `  [${idx}] = [==[${p}]==]`)
    .join(',\n')

  return `-- AniShelf mpv/mpv.net progress & exit-frame tracker
local EVENTS_PATH = [==[${options.eventsFilePath}]==]
local INITIAL_SEEK = ${options.initialSeekSeconds > 5 ? options.initialSeekSeconds.toFixed(2) : '0'}
local SNAP_MAP = {
${snapEntries}
}

local seq = 0
local last_emit = -1e9
local initial_seek_applied = false
local early_snap_taken = {}

local function append_event(ev_name)
  seq = seq + 1
  local ppos = mp.get_property_number("playlist-pos", 0)
  if ppos == nil or ppos < 0 then ppos = 0 end
  local pos = mp.get_property_number("time-pos", -1)
  local dur = mp.get_property_number("duration", 0)
  if pos == nil then pos = -1 end
  if dur == nil then dur = 0 end

  local fh = io.open(EVENTS_PATH, "a")
  if not fh then return end
  fh:write(string.format(
    '{"seq":%d,"event":"%s","playlistPos":%d,"pos":%.3f,"duration":%.3f,"ts":%d}\\n',
    seq, ev_name, ppos, pos, dur, os.time()
  ))
  fh:close()
end

local function take_snapshot()
  local ppos = mp.get_property_number("playlist-pos", 0)
  if ppos == nil or ppos < 0 then ppos = 0 end
  local target = SNAP_MAP[ppos]
  if not target or target == "" then return end
  pcall(function()
    mp.commandv("screenshot-to-file", target, "video")
  end)
end

mp.register_event("file-loaded", function()
  local ppos = mp.get_property_number("playlist-pos", 0)
  if not initial_seek_applied and ppos == 0 and INITIAL_SEEK > 5 then
    initial_seek_applied = true
    pcall(function()
      mp.commandv("seek", tostring(INITIAL_SEEK), "absolute")
    end)
  end
  append_event("loaded")
end)

mp.observe_property("pause", "bool", function(_, paused)
  if paused == true then
    take_snapshot()
    append_event("paused")
  end
end)

mp.register_event("end-file", function()
  append_event("end")
end)

mp.register_event("shutdown", function()
  take_snapshot()
  append_event("shutdown")
end)

mp.observe_property("time-pos", "number", function(_, v)
  if v == nil then return end
  local now = mp.get_time()
  local ppos = mp.get_property_number("playlist-pos", 0) or 0
  if v >= 12 and not early_snap_taken[ppos] then
    early_snap_taken[ppos] = true
    take_snapshot()
  end
  if now - last_emit >= 2.0 then
    last_emit = now
    append_event("playing")
  end
end)
`
}

/**
 * Brings the spawned mpv / mpv.net window reliably to foreground on Windows.
 */
function bringPidToForegroundWindows(pid: number): void {
  if (process.platform !== 'win32') return
  const psCode = `
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WinFg {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder strText, int maxCount);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();

  public static bool ActivatePid(uint targetPid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hWnd, lParam) => {
      uint wpid;
      GetWindowThreadProcessId(hWnd, out wpid);
      if (wpid != targetPid || !IsWindowVisible(hWnd)) return true;
      var sb = new StringBuilder(256);
      GetWindowText(hWnd, sb, 256);
      if (sb.ToString().Trim().Length == 0) return true;
      found = hWnd;
      return false;
    }, IntPtr.Zero);
    if (found == IntPtr.Zero) return false;
    IntPtr fg = GetForegroundWindow();
    uint fgPid;
    uint fgTid = GetWindowThreadProcessId(fg, out fgPid);
    uint myTid = GetCurrentThreadId();
    bool attached = false;
    if (fgTid != 0 && fgTid != myTid) attached = AttachThreadInput(fgTid, myTid, true);
    try {
      ShowWindow(found, 3);
      SwitchToThisWindow(found, true);
      SetForegroundWindow(found);
    } finally {
      if (attached) AttachThreadInput(fgTid, myTid, false);
    }
    return GetForegroundWindow() == found;
  }
}
"@
for ($i = 0; $i -lt 22; $i++) {
  if ([WinFg]::ActivatePid(${pid})) { break }
  Start-Sleep -Milliseconds 350
}
`
  const helper = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psCode],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    }
  )
  helper.unref()
}

export class PlayerService {
  private activeChild: ChildProcess | null = null
  private activeTimer: ReturnType<typeof setInterval> | null = null
  private status: PlaybackStatusEvent = {
    active: false,
    episodeId: null,
    seriesTitle: '',
    episodeLabel: '',
    message: ''
  }

  constructor(
    private readonly db: AppDatabase,
    private readonly syncEngine: BangumiSyncEngine,
    private readonly onPlaybackStatus?: (ev: PlaybackStatusEvent) => void,
    private readonly onLibraryUpdated?: () => void
  ) {}

  private stopActivePlayer(): void {
    if (this.activeTimer) {
      clearInterval(this.activeTimer)
      this.activeTimer = null
    }
    const prev = this.activeChild
    this.activeChild = null
    if (prev && !prev.killed && prev.exitCode === null) {
      try {
        prev.kill()
      } catch {
        // Ignore if process already exited
      }
    }
  }

  getStatus(): PlaybackStatusEvent {
    return { ...this.status }
  }

  private emitStatus(next: PlaybackStatusEvent): void {
    this.status = next
    this.onPlaybackStatus?.(next)
  }

  async playEpisode(options: {
    episodeId: number
    fileId?: number
    fromBeginning?: boolean
  }): Promise<{ ok: boolean; message: string }> {
    const settings = this.db.getSettings()
    const diag = resolvePlayerExecutable(settings)
    if (!diag.ok || !diag.resolvedPath) {
      return { ok: false, message: diag.message }
    }

    const rawQueue = this.db.getPlayableQueue(
      options.episodeId,
      options.fileId,
      settings.autoPlayNext
    )
    if (rawQueue.length === 0) {
      return { ok: false, message: '未找到该集对应的本地视频文件（文件可能已被移动或删除）' }
    }

    const isCloudSession = isCloudPath(rawQueue[0].file.filePath)
    // Cap positional playlist length (6 for cloud to avoid Quark/115 rate limits; 24 for local)
    const queue = rawQueue.slice(0, isCloudSession ? 6 : 24)
    const first = queue[0]
    const paths = getAppPaths()
    const sessionId = crypto.randomUUID().slice(0, 12)
    const eventsFilePath = path.join(paths.playbackDir, `events-${sessionId}.jsonl`)
    const luaFilePath = path.join(paths.playbackDir, `tracker-${sessionId}.lua`)

    // Determine initial resume offset: resume if watched < threshold and > 5s and not explicitly fromBeginning
    const shouldResume =
      !options.fromBeginning &&
      first.watchState !== 'watched' &&
      first.lastPositionSeconds > 5
    const initialSeek = shouldResume ? first.lastPositionSeconds : 0

    const snapMap: Record<number, string> = {}
    for (let i = 0; i < queue.length; i++) {
      snapMap[i] = path.join(paths.thumbsDir, `ep_${queue[i].episodeId}.jpg`)
    }

    fs.writeFileSync(eventsFilePath, '', 'utf-8')
    fs.writeFileSync(
      luaFilePath,
      buildLuaScript({
        eventsFilePath,
        initialSeekSeconds: initialSeek,
        snapMap
      }),
      'utf-8'
    )

    const mpvArgs: string[] = [
      '--fullscreen=yes',
      '--sub-auto=fuzzy',
      `--script=${luaFilePath}`
    ]

    if (settings.mpvExtraArgs.trim()) {
      mpvArgs.push(...splitCliArgs(settings.mpvExtraArgs))
    }

    const playlistEntries: PlaylistTargetEntry[] = []
    if (isCloudSession) {
      for (const item of queue) {
        if (!isCloudPath(item.file.filePath)) {
          playlistEntries.push({
            target: item.file.filePath,
            subtitleTargets: item.file.subtitlePaths.filter((s) => !isCloudPath(s) && fs.existsSync(s))
          })
          continue
        }
        try {
          const resolved = await resolveCloudPlaybackTarget(item.file.filePath, settings)
          if (!resolved) {
            if (playlistEntries.length === 0) {
              return { ok: false, message: '无法解析网盘直链：请检查设置中的 OpenList / WebDAV 配置' }
            }
            break
          }
          const subtitleTargets: string[] = []
          for (const subPath of item.file.subtitlePaths) {
            if (isCloudPath(subPath)) {
              try {
                const subRes = await resolveCloudPlaybackTarget(subPath, settings)
                if (subRes?.url) {
                  subtitleTargets.push(subRes.url)
                }
              } catch {
                // ignore optional subtitle failure
              }
            } else if (fs.existsSync(subPath)) {
              subtitleTargets.push(subPath)
            }
          }
          playlistEntries.push({
            target: resolved.url,
            headerArgs: buildCloudHeaderArgs(resolved),
            subtitleTargets
          })
        } catch (err) {
          if (playlistEntries.length === 0) {
            return {
              ok: false,
              message: `获取网盘播放直链失败：${(err as Error).message}`
            }
          }
          break
        }
      }
    } else {
      for (const item of queue) {
        playlistEntries.push({
          target: item.file.filePath,
          subtitleTargets:
            queue.length === 1
              ? item.file.subtitlePaths.filter((s) => fs.existsSync(s))
              : undefined
        })
      }
    }

    mpvArgs.push(...buildPlaylistTargetArgs(playlistEntries))

    // Ensure any previous mpv instance launched by AniShelf is terminated before starting a new one
    this.stopActivePlayer()

    let child: ChildProcess
    try {
      child = spawn(diag.resolvedPath, mpvArgs, {
        cwd: isCloudSession ? paths.playbackDir : path.dirname(first.file.filePath),
        stdio: 'ignore',
        windowsHide: false
      })
    } catch (err) {
      return {
        ok: false,
        message: `启动播放器失败: ${(err as Error).message}`
      }
    }

    this.activeChild = child
    if (child.pid) {
      bringPidToForegroundWindows(child.pid)
    }

    this.emitStatus({
      active: true,
      episodeId: first.episodeId,
      seriesTitle: first.seriesTitle,
      episodeLabel: `EP ${first.episodeNumber}`,
      message: `正在播放：${first.seriesTitle} 第 ${first.episodeNumber} 话`
    })

    // Monitor JSONL events stream in real time
    let processedLines = 0
    const latestPosByIndex = new Map<number, { pos: number; duration: number }>()

    const drainEvents = (): void => {
      if (!fs.existsSync(eventsFilePath)) return
      let content: string
      try {
        content = fs.readFileSync(eventsFilePath, 'utf-8')
      } catch {
        return
      }
      const lines = content.split(/\r?\n/).filter((l) => l.trim().startsWith('{'))
      if (lines.length <= processedLines) return

      const freshLines = lines.slice(processedLines)
      processedLines = lines.length
      let shouldNotifyUi = false

      const liveSettings = this.db.getSettings()

      for (const line of freshLines) {
        let ev: LuaProgressEvent
        try {
          ev = JSON.parse(line) as LuaProgressEvent
        } catch {
          continue
        }

        const idx = ev.playlistPos >= 0 && ev.playlistPos < queue.length ? ev.playlistPos : 0
        const qItem = queue[idx]
        if (!qItem) continue

        if (ev.event === 'loaded' && this.activeChild === child) {
          this.emitStatus({
            active: true,
            episodeId: qItem.episodeId,
            seriesTitle: qItem.seriesTitle,
            episodeLabel: `EP ${qItem.episodeNumber}`,
            message: `正在播放：${qItem.seriesTitle} 第 ${qItem.episodeNumber} 话`
          })
          shouldNotifyUi = true
        }

        let effectivePos = ev.pos
        let effectiveDur = ev.duration
        const prevTrack = latestPosByIndex.get(idx)

        if (effectivePos >= 0 && effectiveDur > 0) {
          latestPosByIndex.set(idx, { pos: effectivePos, duration: effectiveDur })
        } else if ((ev.event === 'end' || ev.event === 'shutdown') && prevTrack) {
          effectivePos = prevTrack.pos
          effectiveDur = prevTrack.duration
        }

        if (effectivePos >= 0) {
          const snapCandidate = snapMap[idx]
          const outcome = this.db.recordPlaybackProgress({
            episodeId: qItem.episodeId,
            filePath: qItem.file.filePath,
            positionSeconds: effectivePos,
            durationSeconds: effectiveDur,
            thumbnailPath: snapCandidate && fs.existsSync(snapCandidate) ? snapCandidate : null,
            completionThreshold: liveSettings.completionThreshold
          })
          if (
            ev.event !== 'playing' ||
            (outcome &&
              (outcome.newlyWatched ||
                outcome.firstWatchInSeason ||
                outcome.allNormalEpisodesWatched))
          ) {
            shouldNotifyUi = true
          }
          if (outcome && (outcome.newlyWatched || outcome.firstWatchInSeason || outcome.allNormalEpisodesWatched)) {
            this.syncEngine.handleProgressOutcome(outcome)
          }
        }
      }

      if (shouldNotifyUi) {
        this.onLibraryUpdated?.()
      }
    }

    const timer = setInterval(drainEvents, 1500)
    this.activeTimer = timer

    child.on('exit', () => {
      clearInterval(timer)
      if (this.activeTimer === timer) {
        this.activeTimer = null
      }
      // Give filesystem 250ms to flush shutdown screenshot & final JSONL line
      setTimeout(() => {
        drainEvents()
        // Final check if screenshot landed right on shutdown
        for (let i = 0; i < queue.length; i++) {
          const track = latestPosByIndex.get(i)
          const snapCandidate = snapMap[i]
          if (track && snapCandidate && fs.existsSync(snapCandidate)) {
            this.db.recordPlaybackProgress({
              episodeId: queue[i].episodeId,
              filePath: queue[i].file.filePath,
              positionSeconds: track.pos,
              durationSeconds: track.duration,
              thumbnailPath: snapCandidate,
              completionThreshold: this.db.getSettings().completionThreshold,
              updateHistory: false
            })
          }
        }

        // Cleanup temporary session files
        for (const tmp of [eventsFilePath, luaFilePath]) {
          try {
            if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
          } catch {
            // Ignore cleanup errors
          }
        }

        if (this.activeChild === child) {
          this.activeChild = null
          this.emitStatus({
            active: false,
            episodeId: null,
            seriesTitle: '',
            episodeLabel: '',
            message: ''
          })
        }
        this.onLibraryUpdated?.()
      }, 250)
    })

    return {
      ok: true,
      message:
        queue.length > 1
          ? `已启动播放（已自动挂载同季共 ${queue.length} 集播放列表）`
          : '已启动全屏播放'
    }
  }
}
