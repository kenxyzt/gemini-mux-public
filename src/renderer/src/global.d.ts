import type { GeminiMuxApi } from '../../shared/api'

declare global {
  interface Window {
    geminimux: GeminiMuxApi
  }
}

export {}
