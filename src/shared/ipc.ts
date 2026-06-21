// src/shared/ipc.ts
// Single source of truth for IPC channel names and the renderer-visible Api shape.
// Imported by both src/main (handler side) and src/preload (bridge side).
export const IpcChannels = {
  ping: 'ping'
} as const

export interface Api {
  ping: () => Promise<string> // resolves to 'pong'
}
