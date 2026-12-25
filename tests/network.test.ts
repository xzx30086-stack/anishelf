import { describe, expect, it } from 'vitest'
import {
  parseWindowsProxyRegOutput,
  resolveEffectiveProxyUrl
} from '../src/main/services/network'
import { DEFAULT_SETTINGS } from '../src/shared/constants'

describe('Async Windows proxy detection & resolution', () => {
  it('parses Windows registry ProxyEnable and ProxyServer values accurately', () => {
    const enabledSingle = `
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    127.0.0.1:7897
`
    expect(parseWindowsProxyRegOutput(enabledSingle)).toBe('http://127.0.0.1:7897')

    const enabledMulti = `
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    http=127.0.0.1:8080;https=127.0.0.1:8443
`
    expect(parseWindowsProxyRegOutput(enabledMulti)).toBe('http://127.0.0.1:8080')

    const disabled = `
    ProxyEnable    REG_DWORD    0x0
    ProxyServer    REG_SZ    127.0.0.1:7897
`
    expect(parseWindowsProxyRegOutput(disabled)).toBe('')
  })

  it('resolves direct and custom proxy modes asynchronously', async () => {
    expect(
      await resolveEffectiveProxyUrl({ ...DEFAULT_SETTINGS, proxyMode: 'direct' })
    ).toBe('')

    expect(
      await resolveEffectiveProxyUrl({
        ...DEFAULT_SETTINGS,
        proxyMode: 'custom',
        customProxyUrl: '127.0.0.1:10809'
      })
    ).toBe('http://127.0.0.1:10809')
  })
})
