import { describe, expect, it } from 'vitest'
import { buildCloudHeaderArgs, buildPlaylistTargetArgs } from '../src/main/services/player'

describe('Player mpv CLI argument builders', () => {
  it('uses --http-header-fields-append so comma-containing Cookie headers are never split', () => {
    const args = buildCloudHeaderArgs({
      userAgent: 'AniShelf/1.0',
      referrer: 'https://pan.quark.cn/',
      extraHeaders: {
        Cookie: 'a=1, b=2; token=xyz',
        Authorization: 'Basic dXNlcjpwYXNz'
      }
    })

    expect(args).toEqual([
      '--user-agent=AniShelf/1.0',
      '--referrer=https://pan.quark.cn/',
      '--http-header-fields-append=Cookie: a=1, b=2; token=xyz',
      '--http-header-fields-append=Authorization: Basic dXNlcjpwYXNz'
    ])
  })

  it('wraps multi-episode cloud playlist entries in per-file option groups to preserve subtitles and headers', () => {
    const args = buildPlaylistTargetArgs([
      {
        target: 'https://cdn.example/ep01.mkv',
        headerArgs: ['--http-header-fields-append=Cookie: k=1'],
        subtitleTargets: ['https://cdn.example/ep01.ass']
      },
      {
        target: 'https://cdn.example/ep02.mkv',
        headerArgs: ['--http-header-fields-append=Cookie: k=2'],
        subtitleTargets: ['https://cdn.example/ep02.ass']
      }
    ])

    expect(args).toEqual([
      '--{',
      'https://cdn.example/ep01.mkv',
      '--http-header-fields-append=Cookie: k=1',
      '--sub-file=https://cdn.example/ep01.ass',
      '--}',
      '--{',
      'https://cdn.example/ep02.mkv',
      '--http-header-fields-append=Cookie: k=2',
      '--sub-file=https://cdn.example/ep02.ass',
      '--}'
    ])
  })

  it('keeps positional args simple for local multi-episode playback without per-file options', () => {
    const args = buildPlaylistTargetArgs([
      { target: 'D:\\Anime\\ep01.mkv' },
      { target: 'D:\\Anime\\ep02.mkv' }
    ])
    expect(args).toEqual(['D:\\Anime\\ep01.mkv', 'D:\\Anime\\ep02.mkv'])
  })
})
