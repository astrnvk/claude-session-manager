// src/preload/index.d.ts
import type { Api } from '../shared/ipc'

declare global {
  interface Window {
    api: Api
  }
}
