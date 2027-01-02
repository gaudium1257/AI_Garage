import { mkdir } from 'node:fs/promises'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { NATURES } from '../shared/summary'
import type { Package } from '../shared/clis'
import type { Tool } from '../shared/install'
import type { GarageApi, Page, Reply } from '../shared/api'
import type { Garage } from './garage'
import { isObject } from './safety/config-file'
import type { SelfUpdate } from './self-update'

const KINDS = ['skill', 'plugin', 'mcp'] as const

type Handlers = { [Name in keyof GarageApi]: (...args: unknown[]) => Promise<unknown> }

export function registerIpc(garage: Garage, backupFolder: string, self: SelfUpdate): void {
  const handlers: Handlers = {
    appVersion: async () => app.getVersion(),
    checkApp: () => self.check(),
    updateApp: () => self.install(),
    appProgress: async () => self.progress(),
    list: () => garage.list(),
    setEnabled: (itemId, enabled) => garage.setEnabled(text(itemId), flag(enabled)),
    undo: (entryId) => garage.undo(text(entryId)),
    inspect: (address) => garage.inspect(text(address)),
    searchSkills: (query) => garage.searchSkills(text(query)),
    searchMcp: (query) => garage.searchMcp(text(query)),
    previewMcp: (idOrAddress) => garage.previewMcp(text(idOrAddress)),
    installMcp: async (request) => {
      if (!isObject(request) || !isObject(request['values'])) throw new Error('잘못된 요청입니다.')
      const values = Object.fromEntries(Object.entries(request['values']).map(([key, value]) => [key, text(value)]))
      return garage.installMcp({ id: text(request['id']), option: text(request['option']), name: text(request['name']), values, tools: toolsOf(request['tools']) })
    },
    searchPlugins: (query) => garage.searchPlugins(text(query)),
    inspectPlugin: (id) => garage.inspectPlugin(text(id)),
    previewInstall: (token, key) => garage.previewInstall(text(token), text(key)),
    install: (token, key, approval, tools) =>
      garage.install(text(token), text(key), optional(approval), toolsOf(tools)),
    contents: (itemId) => garage.contents(text(itemId)),
    codexFit: (itemId) => garage.codexFit(text(itemId)),
    copySkill: (itemId) => garage.copySkill(text(itemId)),
    updates: (force) => garage.updates(flag(force)),
    linkSource: (itemId, address) => garage.linkSource(text(itemId), text(address)),
    previewUpdate: (itemId) => garage.previewUpdate(text(itemId)),
    update: (itemId, approval) => garage.update(text(itemId), optional(approval)),
    listSummaries: () => garage.listSummaries(),
    setSummaryMode: (on) => garage.setSummaryMode(flag(on)),
    summarizeNext: () => garage.summarizeNext(),
    summarizeFound: async (item) => {
      const kind = isObject(item) && KINDS.find((one) => one === item['kind'])
      if (!kind) throw new Error('잘못된 요청입니다.')
      return garage.summarizeFound({ kind, name: text(item['name']), description: text(item['description']) })
    },
    setNature: async (itemId, nature) => {
      const known = NATURES.find((one) => one === nature)
      if (nature !== undefined && !known) throw new Error('잘못된 요청입니다.')
      return garage.setNature(text(itemId), known)
    },
    remove: (itemId, withData) => garage.remove(text(itemId), flag(withData)),
    listClis: (quick, checkNow) => garage.listClis(flag(quick), flag(checkNow)),
    changeCli: async (command, action, shown) => {
      if (action !== 'install' && action !== 'remove' && action !== 'update') throw new Error('잘못된 요청입니다.')
      return garage.changeCli(text(command), action, packageOf(shown))
    },
    cliBlockers: (command) => garage.cliBlockers(text(command)),
    closeCliBlockers: async (command, shown) => {
      if (!Array.isArray(shown)) throw new Error('잘못된 요청입니다.')
      return garage.closeCliBlockers(text(command), shown.map(text))
    },
    addCli: async (command, target) => {
      return garage.addCli(text(command), packageOf(target))
    },
    dropCli: (command) => garage.dropCli(text(command)),
    setNeed: (itemId, name, needed) => garage.setNeed(text(itemId), text(name), flag(needed)),
    listTrash: () => garage.listTrash(),
    restoreTrash: (trashId) => garage.restoreTrash(text(trashId)),
    eraseTrash: async (trashIds) => {
      if (!Array.isArray(trashIds)) throw new Error('잘못된 요청입니다.')
      await garage.eraseTrash(trashIds.map(text))
    },
    listHistory: () => garage.listHistory(),
    listBackups: () => garage.listBackups(),
    restoreBackup: (backupId, project, tool) => garage.restoreBackup(text(backupId), optional(project), tool === 'codex' ? tool : undefined),
    listPresets: () => garage.listPresets(),
    savePreset: (name) => garage.savePreset(text(name)),
    removePreset: (id) => garage.removePreset(text(id)),
    previewPreset: (id) => garage.previewPreset(text(id)),
    applyPreset: (id) => garage.applyPreset(text(id)),
    listProjects: () => garage.listProjects(),
    addProject: async () => {
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]!
      const { filePaths } = await dialog.showOpenDialog(window, { title: '프로젝트 폴더 고르기', properties: ['openDirectory'] })
      return filePaths[0] ? garage.addProject(filePaths[0]) : null
    },
    setProjectHidden: (path, hidden) => garage.setProjectHidden(text(path), flag(hidden)),
    projectState: (path) => garage.projectState(text(path)),
    setInProject: async (path, itemId, choice) => {
      if (choice !== 'inherit' && choice !== 'on' && choice !== 'off') throw new Error('잘못된 요청입니다.')
      return garage.setInProject(text(path), text(itemId), choice)
    },
    openItemFolder: async (itemId) => {
      const folder = garage.shownItem(text(itemId))?.folder
      if (!folder) throw new Error('열 수 있는 폴더가 없습니다.')
      await open(folder)
    },
    openBackupFolder: async () => {
      await mkdir(backupFolder, { recursive: true })
      await open(backupFolder)
    },
    openItemSource: async (itemId) => {
      const source = garage.shownItem(text(itemId))?.source
      if (!source?.startsWith('https://')) throw new Error('열 수 있는 출처 주소가 없습니다.')
      await shell.openExternal(source)
    },
    openPage: async (page) => {
      if (typeof page !== 'string' || !Object.hasOwn(PAGES, page)) throw new Error('잘못된 요청입니다.')
      await shell.openExternal(PAGES[page as Page])
    }
  }
  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle(name, async (_event, ...args: unknown[]): Promise<Reply> => {
      try {
        return { ok: true, value: await handler(...args) }
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) }
      }
    })
  }
}

async function open(folder: string): Promise<void> {
  const problem = await shell.openPath(folder)
  if (problem) throw new Error(`폴더를 열지 못했습니다. ${problem}`)
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('잘못된 요청입니다.')
  return value
}

const PAGES: Record<Page, string> = {
  connectors: 'https://claude.ai/customize/connectors',
  guide: 'https://github.com/gaudium1257/AI_Garage/blob/main/docs/%EC%82%AC%EC%9A%A9%EC%84%A4%EB%AA%85%EC%84%9C.md',
  report: 'https://github.com/gaudium1257/AI_Garage/issues/new/choose',
  sponsor: 'https://github.com/sponsors/gaudium1257'
}

function packageOf(value: unknown): Package {
  const manager = isObject(value) ? value['manager'] : undefined
  if (!isObject(value) || (manager !== 'winget' && manager !== 'npm')) throw new Error('잘못된 요청입니다.')
  return { manager, id: text(value['id']) }
}

function toolsOf(value: unknown): Tool[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0 || !value.every((one): one is Tool => one === 'claude' || one === 'codex')) throw new Error('잘못된 요청입니다.')
  return [...new Set(value)]
}

const optional = (value: unknown): string | undefined => (value === undefined ? undefined : text(value))

function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('잘못된 요청입니다.')
  return value
}
