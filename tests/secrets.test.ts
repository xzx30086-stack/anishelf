import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/main/db/database'
import {
  configureSecretCrypto,
  decryptSecret,
  encryptSecret,
  SECRET_PREFIX,
  type SecretCryptoProvider
} from '../src/main/db/secrets'
import { DEFAULT_SETTINGS } from '../src/shared/constants'

const mockProvider: SecretCryptoProvider = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(`mock:${plain}`, 'utf-8'),
  decryptString: (buf) => {
    const str = buf.toString('utf-8')
    if (!str.startsWith('mock:')) {
      throw new Error('Corrupted ciphertext')
    }
    return str.slice('mock:'.length)
  }
}

describe('DPAPI / safeStorage secret encryption & migration', () => {
  let tmpDir: string
  let db: AppDatabase

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anishelf-secrets-'))
    db = new AppDatabase(path.join(tmpDir, 'test.db'))
    configureSecretCrypto(mockProvider)
  })

  afterEach(() => {
    configureSecretCrypto(null)
    db.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('encrypts sensitive settings at rest in SQLite and transparently decrypts on read', () => {
    db.updateSettings({
      bgmAccessToken: 'bgm_super_secret',
      tmdbApiKey: 'tmdb_v4_token_xyz',
      cloudSources: [
        {
          id: 'src1',
          name: 'OpenList',
          type: 'openlist',
          baseUrl: 'http://192.168.1.10:5244',
          rootPath: '/anime',
          username: 'admin',
          password: 'nas_password_123',
          token: 'openlist_static_token',
          enabled: true
        }
      ]
    })

    const rawRow = db.db
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get('app_settings') as { value_json: string }

    // Raw DB row must NOT contain plaintext secrets
    expect(rawRow.value_json).not.toContain('bgm_super_secret')
    expect(rawRow.value_json).not.toContain('tmdb_v4_token_xyz')
    expect(rawRow.value_json).not.toContain('nas_password_123')
    expect(rawRow.value_json).not.toContain('openlist_static_token')
    expect(rawRow.value_json).toContain(SECRET_PREFIX)

    // Reading via getSettings() returns decrypted plaintext transparently
    const loaded = db.getSettings()
    expect(loaded.bgmAccessToken).toBe('bgm_super_secret')
    expect(loaded.tmdbApiKey).toBe('tmdb_v4_token_xyz')
    expect(loaded.cloudSources[0].password).toBe('nas_password_123')
    expect(loaded.cloudSources[0].token).toBe('openlist_static_token')
  })

  it('automatically migrates legacy plaintext secrets in SQLite to encrypted form on first read', () => {
    const legacy = {
      ...DEFAULT_SETTINGS,
      bgmAccessToken: 'legacy_plain_bgm_token',
      tmdbApiKey: 'legacy_plain_tmdb_key'
    }
    db.db
      .prepare('INSERT OR REPLACE INTO settings (key, value_json) VALUES (?, ?)')
      .run('app_settings', JSON.stringify(legacy))

    const loaded = db.getSettings()
    expect(loaded.bgmAccessToken).toBe('legacy_plain_bgm_token')
    expect(loaded.tmdbApiKey).toBe('legacy_plain_tmdb_key')

    const migratedRow = db.db
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get('app_settings') as { value_json: string }
    expect(migratedRow.value_json).not.toContain('legacy_plain_bgm_token')
    expect(migratedRow.value_json).not.toContain('legacy_plain_tmdb_key')
    expect(migratedRow.value_json).toContain(SECRET_PREFIX)
  })

  it('handles corrupted ciphertext gracefully without throwing', () => {
    const encrypted = encryptSecret('hello')
    expect(decryptSecret(encrypted)).toBe('hello')
    expect(decryptSecret(`${SECRET_PREFIX}${Buffer.from('invalid').toString('base64')}`)).toBe('')
  })
})
