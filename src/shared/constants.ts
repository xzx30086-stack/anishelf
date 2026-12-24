import type { AppSettings, OrganizeRuleConfig } from './types'

export const APP_NAME = 'AniShelf'
export const MEDIA_PROTOCOL = 'anishelf-media'

export const DEFAULT_ORGANIZE_RULE: OrganizeRuleConfig = {
  tokens: [
    { id: 'subgroup', enabled: true },
    { id: 'title', enabled: true },
    { id: 'year', enabled: true },
    { id: 'episode', enabled: true },
    { id: 'version', enabled: true }
  ],
  episodeCase: 'lower',
  separator: 'auto',
  customRegex: '',
  customRegexTarget: 'subgroup'
}

export const DEFAULT_SETTINGS: AppSettings = {
  libraryDirs: [],
  cloudSources: [],
  playerMode: 'bundled',
  customMpvPath: '',
  mpvExtraArgs: '--hwdec=auto',
  autoPlayNext: true,
  completionThreshold: 85,
  bgmAccessToken: '',
  bgmUsername: '',
  bgmNickname: '',
  bgmUserId: null,
  bgmAvatarUrl: '',
  bgmSmartCollection: true,
  anirssEnabled: false,
  anirssDir: '',
  tmdbApiKey: '',
  autoCaptureLocalThumbnails: false,
  proxyMode: 'system',
  customProxyUrl: 'http://127.0.0.1:7897',
  bgmApiBase: 'https://api.bgm.tv',
  tmdbApiBase: 'https://api.themoviedb.org/3',
  theme: 'system',
  sidebarCollapsed: false,
  onboardingCompleted: false,
  organizeRule: DEFAULT_ORGANIZE_RULE
}

export const BGM_COLLECTION_LABELS: Record<number, string> = {
  0: '未收藏',
  1: '想看',
  2: '看过',
  3: '在看',
  4: '搁置',
  5: '抛弃'
}

export const VIDEO_EXTENSIONS = new Set([
  '.mkv',
  '.mp4',
  '.avi',
  '.mov',
  '.webm',
  '.ts',
  '.m2ts',
  '.flv',
  '.wmv'
])

export const SUBTITLE_EXTENSIONS = new Set([
  '.ass',
  '.ssa',
  '.srt',
  '.vtt',
  '.sup',
  '.sub',
  '.idx'
])
