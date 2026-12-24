import type { AniShelfApi } from '@shared/types'

declare global {
  interface Window {
    anishelf: AniShelfApi
  }
}
