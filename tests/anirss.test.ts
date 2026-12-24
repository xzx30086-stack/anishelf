import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { inspectAniRssPreview, loadAniRssSnapshot } from '../src/main/services/anirss'

describe('ANI-RSS Optional Importer', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anirss-test-'))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('parses BOM-prefixed ani.v2.json and config.v2.json cleanly', () => {
    const libraryRoot = path.join(tmpDir, 'AnimeLib')
    fs.mkdirSync(libraryRoot, { recursive: true })

    fs.writeFileSync(
      path.join(tmpDir, 'ani.v2.json'),
      '\uFEFF' +
        JSON.stringify([
          {
            id: 'sub-1',
            title: '学生会也有洞！',
            jpTitle: '生徒会にも穴はある！',
            season: 1,
            bgmUrl: 'https://bgm.tv/subject/554779',
            tmdb: { id: '283938', name: '学生会也有洞！' },
            totalEpisodeNumber: 12,
            score: 7.6
          }
        ]),
      'utf-8'
    )

    fs.writeFileSync(
      path.join(tmpDir, 'config.v2.json'),
      JSON.stringify({
        downloadPathTemplate: `${libraryRoot.replace(/\\/g, '/')}/\${title}/Season \${season}`,
        proxy: true,
        proxyHost: '127.0.0.1',
        proxyPort: 7897,
        bgmToken: 'test_bgm_secret_token'
      }),
      'utf-8'
    )

    const snap = loadAniRssSnapshot(tmpDir)
    expect(snap.found).toBe(true)
    expect(snap.subscriptions).toHaveLength(1)
    expect(snap.subscriptions[0].bgmSubjectId).toBe(554779)
    expect(snap.subscriptions[0].tmdbId).toBe(283938)

    const preview = inspectAniRssPreview(tmpDir)
    expect(preview.hasBgmToken).toBe(true)
    expect(preview.proxyUrl).toBe('http://127.0.0.1:7897')
    expect(preview.libraryRoots).toHaveLength(1)
  })
})
