import { contextBridge, ipcRenderer } from 'electron'
import type { GarageApi, Reply } from '../shared/api'

async function call(name: keyof GarageApi, ...args: unknown[]): Promise<any> {
  const reply: Reply = await ipcRenderer.invoke(name, ...args)
  if (!reply.ok) throw new Error(reply.message)
  return reply.value
}

const api: GarageApi = {
  appVersion: () => call('appVersion'),
  checkApp: () => call('checkApp'),
  updateApp: () => call('updateApp'),
  appProgress: () => call('appProgress'),
  list: () => call('list'),
  setEnabled: (itemId, enabled) => call('setEnabled', itemId, enabled),
  undo: (entryId) => call('undo', entryId),
  inspect: (text) => call('inspect', text),
  searchSkills: (query) => call('searchSkills', query),
  searchMcp: (query) => call('searchMcp', query),
  previewMcp: (idOrAddress) => call('previewMcp', idOrAddress),
  installMcp: (request) => call('installMcp', request),
  searchPlugins: (query) => call('searchPlugins', query),
  inspectPlugin: (id) => call('inspectPlugin', id),
  previewInstall: (token, key) => call('previewInstall', token, key),
  install: (token, key, approval, tools) => call('install', token, key, approval, tools),
  contents: (itemId) => call('contents', itemId),
  codexFit: (itemId) => call('codexFit', itemId),
  copySkill: (itemId) => call('copySkill', itemId),
  updates: (force) => call('updates', force),
  linkSource: (itemId, address) => call('linkSource', itemId, address),
  previewUpdate: (itemId) => call('previewUpdate', itemId),
  update: (itemId, approval) => call('update', itemId, approval),
  listSummaries: () => call('listSummaries'),
  setSummaryMode: (on) => call('setSummaryMode', on),
  summarizeNext: () => call('summarizeNext'),
  summarizeFound: (item) => call('summarizeFound', item),
  setNature: (itemId, nature) => call('setNature', itemId, nature),
  remove: (itemId, withData) => call('remove', itemId, withData),
  listClis: (quick, checkNow) => call('listClis', quick, checkNow),
  changeCli: (command, action, shown) => call('changeCli', command, action, shown),
  cliBlockers: (command) => call('cliBlockers', command),
  closeCliBlockers: (command, shown) => call('closeCliBlockers', command, shown),
  addCli: (command, target) => call('addCli', command, target),
  dropCli: (command) => call('dropCli', command),
  setNeed: (itemId, name, needed) => call('setNeed', itemId, name, needed),
  listTrash: () => call('listTrash'),
  restoreTrash: (trashId) => call('restoreTrash', trashId),
  eraseTrash: (trashIds) => call('eraseTrash', trashIds),
  listHistory: () => call('listHistory'),
  listBackups: () => call('listBackups'),
  restoreBackup: (backupId, project, tool) => call('restoreBackup', backupId, project, tool),
  listPresets: () => call('listPresets'),
  savePreset: (name) => call('savePreset', name),
  removePreset: (id) => call('removePreset', id),
  previewPreset: (id) => call('previewPreset', id),
  applyPreset: (id) => call('applyPreset', id),
  listProjects: () => call('listProjects'),
  addProject: () => call('addProject'),
  setProjectHidden: (path, hidden) => call('setProjectHidden', path, hidden),
  projectState: (path) => call('projectState', path),
  setInProject: (path, itemId, choice) => call('setInProject', path, itemId, choice),
  openItemFolder: (itemId) => call('openItemFolder', itemId),
  openBackupFolder: () => call('openBackupFolder'),
  openItemSource: (itemId) => call('openItemSource', itemId),
  openPage: (page) => call('openPage', page)
}

contextBridge.exposeInMainWorld('garage', api)
