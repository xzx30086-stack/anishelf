import fs from 'node:fs'
import path from 'node:path'
import { MEDIA_PROTOCOL } from '@shared/constants'

export interface AppPaths {
  dataRoot: string
  dbPath: string
  coversDir: string
  backdropsDir: string
  thumbsDir: string
  playbackDir: string
  bundledMpvPath: string
}

let cachedPaths: AppPaths | null = null

function detectDataRoot(): string {
  if (process.env.ANISHELF_DATA_DIR) {
    return path.resolve(process.env.ANISHELF_DATA_DIR)
  }

  // electron-builder Portable executable sets PORTABLE_EXECUTABLE_DIR
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    return path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'AniShelf-Data')
  }

  // Check if portable.flag exists alongside executable
  const exeDir = path.dirname(process.execPath)
  if (fs.existsSync(path.join(exeDir, 'portable.flag'))) {
    return path.join(exeDir, 'AniShelf-Data')
  }

  const localAppData =
    process.env.LOCALAPPDATA ||
    path.join(process.env.USERPROFILE || process.cwd(), 'AppData', 'Local')
  return path.join(localAppData, 'AniShelf')
}

function detectBundledMpvPath(): string {
  const resourcesBase =
    process.resourcesPath && !process.resourcesPath.includes('node_modules')
      ? process.resourcesPath
      : path.join(process.cwd(), 'resources')

  return path.join(resourcesBase, 'mpv', 'mpv.exe')
}

export function getAppPaths(): AppPaths {
  if (cachedPaths && !process.env.ANISHELF_DATA_DIR) {
    return cachedPaths
  }

  const dataRoot = detectDataRoot()
  const coversDir = path.join(dataRoot, 'cache', 'covers')
  const backdropsDir = path.join(dataRoot, 'cache', 'backdrops')
  const thumbsDir = path.join(dataRoot, 'cache', 'thumbs')
  const playbackDir = path.join(dataRoot, 'cache', 'playback')

  for (const dir of [dataRoot, coversDir, backdropsDir, thumbsDir, playbackDir]) {
    fs.mkdirSync(dir, { recursive: true })
  }

  const result: AppPaths = {
    dataRoot,
    dbPath: path.join(dataRoot, 'library.db'),
    coversDir,
    backdropsDir,
    thumbsDir,
    playbackDir,
    bundledMpvPath: detectBundledMpvPath()
  }

  if (!process.env.ANISHELF_DATA_DIR) {
    cachedPaths = result
  }
  return result
}

export const ALLOWED_MEDIA_IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.avif',
  '.gif'
])

export function isSubPath(parentDir: string, targetPath: string): boolean {
  if (!parentDir || !targetPath) return false
  const normParent = path.resolve(parentDir).toLowerCase()
  const normTarget = path.resolve(targetPath).toLowerCase()
  const rel = path.relative(normParent, normTarget)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

export function isAllowedMediaPath(
  targetPath: string,
  dataRoot: string,
  libraryDirs: string[]
): boolean {
  if (!targetPath) return false
  const resolved = path.resolve(targetPath)
  if (isSubPath(dataRoot, resolved)) {
    return true
  }
  const ext = path.extname(resolved).toLowerCase()
  if (!ALLOWED_MEDIA_IMAGE_EXTS.has(ext)) {
    return false
  }
  return libraryDirs.some((dir) => Boolean(dir) && isSubPath(dir, resolved))
}

export function toMediaUrl(localFilePath: string | null | undefined): string | null {
  if (!localFilePath) return null
  try {
    const resolved = path.resolve(localFilePath)
    if (!fs.existsSync(resolved)) return null
    const stat = fs.statSync(resolved)
    return `${MEDIA_PROTOCOL}://local?path=${encodeURIComponent(resolved)}&v=${Math.floor(stat.mtimeMs)}`
  } catch {
    return null
  }
}
