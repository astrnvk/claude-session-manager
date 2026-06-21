// src/preload/index.ts
import { contextBridge, ipcRenderer } from 'electron'
import { IpcChannels, type Api } from '../shared/ipc'

const api: Api = {
  ping: () => ipcRenderer.invoke(IpcChannels.ping)
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // contextIsolation is true in this app; this branch should never run.
  // @ts-ignore (define in dts)
  window.api = api
}
