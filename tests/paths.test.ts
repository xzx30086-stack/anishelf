import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { isAllowedMediaPath, isSubPath } from '../src/main/paths'

describe('Media protocol path security & library artwork allowlist', () => {
  const dataRoot = path.resolve('C:\\Users\\Demo\\AppData\\Local\\AniShelf')
  const libDir = path.resolve('D:\\Media\\Anime')

  it('prevents sibling directory prefix bypass attacks', () => {
    const siblingPrefix = path.resolve('C:\\Users\\Demo\\AppData\\Local\\AniShelf-backup\\secret.jpg')
    expect(isSubPath(dataRoot, siblingPrefix)).toBe(false)
    expect(isAllowedMediaPath(siblingPrefix, dataRoot, [libDir])).toBe(false)
  })

  it('allows cached images under dataRoot', () => {
    const cachedCover = path.join(dataRoot, 'cache', 'covers', 'bgm_123.jpg')
    expect(isAllowedMediaPath(cachedCover, dataRoot, [libDir])).toBe(true)
  })

  it('allows local poster/fanart images inside configured libraryDirs while blocking non-image files', () => {
    const poster = path.join(libDir, 'Frieren', 'poster.jpg')
    const fanart = path.join(libDir, 'Frieren', 'fanart.webp')
    const nfoFile = path.join(libDir, 'Frieren', 'tvshow.nfo')
    const videoFile = path.join(libDir, 'Frieren', 'Season 1', 'ep01.mkv')
    const outsideImg = path.resolve('D:\\Media\\AnimeOther\\poster.jpg')

    expect(isAllowedMediaPath(poster, dataRoot, [libDir])).toBe(true)
    expect(isAllowedMediaPath(fanart, dataRoot, [libDir])).toBe(true)
    expect(isAllowedMediaPath(nfoFile, dataRoot, [libDir])).toBe(false)
    expect(isAllowedMediaPath(videoFile, dataRoot, [libDir])).toBe(false)
    expect(isAllowedMediaPath(outsideImg, dataRoot, [libDir])).toBe(false)
  })
})
