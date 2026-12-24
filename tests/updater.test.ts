import { describe, expect, it } from 'vitest'
import { isNewerVersion, parseSemverTuple } from '../src/main/services/updater'

describe('App updater semver comparison', () => {
  it('parses semver tags with or without v prefix and pre-release suffix', () => {
    expect(parseSemverTuple('v1.2.3')).toEqual([1, 2, 3])
    expect(parseSemverTuple('1.0.0-beta.1')).toEqual([1, 0, 0])
  })

  it('detects newer versions accurately', () => {
    expect(isNewerVersion('v1.0.1', '1.0.0')).toBe(true)
    expect(isNewerVersion('1.1.0', '1.0.9')).toBe(true)
    expect(isNewerVersion('2.0.0', '1.9.9')).toBe(true)
    expect(isNewerVersion('v1.0.0', '1.0.0')).toBe(false)
    expect(isNewerVersion('0.9.9', '1.0.0')).toBe(false)
  })
})
