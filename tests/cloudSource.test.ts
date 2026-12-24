import { describe, expect, it } from 'vitest'
import {
  buildCloudPath,
  getCloudWebUrl,
  isCloudPath,
  parseCloudPath,
  parseWebDavPropfindXml
} from '../src/main/services/cloudSource'
import { DEFAULT_SETTINGS } from '../src/shared/constants'

describe('Cloud Source (OpenList / WebDAV) utilities', () => {
  it('builds and parses cloud:// virtual paths cleanly', () => {
    const p = buildCloudPath('src_nas', '/夸克/番剧/葬送的芙莉莲 (2023)/Season 1/ep01.mkv')
    expect(isCloudPath(p)).toBe(true)
    expect(isCloudPath('E:\\Media\\Videos\\ep01.mkv')).toBe(false)

    const parsed = parseCloudPath(p)
    expect(parsed).toEqual({
      sourceId: 'src_nas',
      remotePath: '/夸克/番剧/葬送的芙莉莲 (2023)/Season 1/ep01.mkv'
    })
  })

  it('builds OpenList web URL for opening cloud directories in browser', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      cloudSources: [
        {
          id: 'src_nas',
          name: '飞牛 OpenList',
          type: 'openlist' as const,
          baseUrl: 'http://192.168.1.10:5244/',
          rootPath: '/夸克/番剧',
          username: 'admin',
          password: 'secret',
          token: '',
          enabled: true
        }
      ]
    }
    const url = getCloudWebUrl('cloud://src_nas/夸克/番剧/Season 1', settings)
    expect(url).toBe('http://192.168.1.10:5244/%E5%A4%B8%E5%85%8B/%E7%95%AA%E5%89%A7/Season%201')
  })

  it('parses WebDAV PROPFIND XML responses into directory and file entries', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
    <D:multistatus xmlns:D="DAV:">
      <D:response>
        <D:href>/dav/%E7%95%AA%E5%89%A7/</D:href>
        <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat>
      </D:response>
      <D:response>
        <D:href>/dav/%E7%95%AA%E5%89%A7/Season%201/</D:href>
        <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat>
      </D:response>
      <D:response>
        <D:href>/dav/%E7%95%AA%E5%89%A7/ep01.mkv</D:href>
        <D:propstat><D:prop><D:getcontentlength>123456</D:getcontentlength></D:prop></D:propstat>
      </D:response>
    </D:multistatus>`

    const entries = parseWebDavPropfindXml(xml, '/dav/番剧')
    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({ name: 'Season 1', isDir: true, remotePath: '/dav/番剧/Season 1' })
    expect(entries[1]).toMatchObject({
      name: 'ep01.mkv',
      isDir: false,
      size: 123456,
      remotePath: '/dav/番剧/ep01.mkv'
    })
  })
})
