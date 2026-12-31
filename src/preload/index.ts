import { contextBridge, ipcRenderer } from 'electron'
import type { GarageApi } from '../shared/api'

const api: GarageApi = {
  appVersion: () => ipcRenderer.invoke('appVersion')
}

contextBridge.exposeInMainWorld('garage', api)
