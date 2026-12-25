import type { AppSettings } from '@shared/types'

export const SECRET_PREFIX = 'enc:v1:'

export interface SecretCryptoProvider {
  isEncryptionAvailable: () => boolean
  encryptString: (plainText: string) => Buffer
  decryptString: (encrypted: Buffer) => string
}

let activeProvider: SecretCryptoProvider | null = null

export function configureSecretCrypto(provider: SecretCryptoProvider | null): void {
  activeProvider = provider
}

export function isSecretEncryptionReady(): boolean {
  if (!activeProvider) return false
  try {
    return Boolean(activeProvider.isEncryptionAvailable())
  } catch {
    return false
  }
}

export function encryptSecret(plain: string): string {
  if (!plain) return ''
  if (plain.startsWith(SECRET_PREFIX)) return plain
  if (!isSecretEncryptionReady() || !activeProvider) return plain
  try {
    const encrypted = activeProvider.encryptString(plain)
    return `${SECRET_PREFIX}${encrypted.toString('base64')}`
  } catch {
    return plain
  }
}

export function decryptSecret(stored: string): string {
  if (!stored) return ''
  if (!stored.startsWith(SECRET_PREFIX)) return stored
  if (!isSecretEncryptionReady() || !activeProvider) return ''
  try {
    const buf = Buffer.from(stored.slice(SECRET_PREFIX.length), 'base64')
    return activeProvider.decryptString(buf)
  } catch {
    // Gracefully fall back to empty string if encrypted on another machine/user profile
    return ''
  }
}

export function encryptSettingsSecrets(settings: AppSettings): AppSettings {
  return {
    ...settings,
    bgmAccessToken: encryptSecret(settings.bgmAccessToken),
    tmdbApiKey: encryptSecret(settings.tmdbApiKey),
    cloudSources: (settings.cloudSources || []).map((src) => ({
      ...src,
      password: encryptSecret(src.password || ''),
      token: encryptSecret(src.token || '')
    }))
  }
}

export function decryptSettingsSecrets(settings: AppSettings): {
  decrypted: AppSettings
  hadPlaintextSecrets: boolean
} {
  let hadPlaintextSecrets = false

  const checkAndDecrypt = (raw: string): string => {
    if (!raw) return ''
    if (!raw.startsWith(SECRET_PREFIX)) {
      hadPlaintextSecrets = true
      return raw
    }
    return decryptSecret(raw)
  }

  const decrypted: AppSettings = {
    ...settings,
    bgmAccessToken: checkAndDecrypt(settings.bgmAccessToken || ''),
    tmdbApiKey: checkAndDecrypt(settings.tmdbApiKey || ''),
    cloudSources: (settings.cloudSources || []).map((src) => ({
      ...src,
      password: checkAndDecrypt(src.password || ''),
      token: checkAndDecrypt(src.token || '')
    }))
  }

  return { decrypted, hadPlaintextSecrets }
}
