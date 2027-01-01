import { isAbsolute, join, resolve } from 'node:path'
import type { Inventory, ItemKind } from '../../shared/items'
import type { Choice } from '../../shared/projects'
import type { TrashEntry } from '../../shared/trash'
import type { Backups } from '../safety/backups'
import type { Applied, AvailablePlugin, CatalogPlugin, PendingCommand, ToolModule } from '../tool-module'
import { askClaude, type RunClaude } from './cli'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'
import { availablePlugins } from './catalog'
import { markDuplicates, type Found } from './duplicates'
import { checkSkillName, installAvailable, installPlugin, installSkill } from './install'
import { McpServers } from './mcp'
import type { McpShelf } from './mcp-shelf'
import type { ClaudePaths } from './paths'
import { listPlugins, marketplaceEntry, readInstalled, refreshedPlugins, removePlugin, setPlugin, updatePlugin } from './plugins'
import { isExposed, localSettings, readProject, restoreInProject, setInProject } from './project'
import { PROJECT_MCP, projectServers, setProjectServer } from './project-mcp'
import { listSkills, restoreSkill, setSkill } from './skills'

export class ClaudeModule implements ToolModule {
  private readonly mcp: McpServers

  constructor(
    private readonly paths: ClaudePaths,
    private readonly run: RunClaude,
    private readonly backups: Backups,
    /** 없으면 MCP는 보기만 한다. */
    shelf?: McpShelf
  ) {
    this.mcp = new McpServers(paths, run, shelf)
  }

  get settingsFile(): string {
    return this.paths.settings
  }

  async setEnabled(id: string, enabled: boolean): Promise<Applied | null> {
    const { kind, key } = parseId(id)
    if (kind === 'plugin') {
      const changed = await setPlugin(this.paths, this.backups, this.run, key, enabled)
      return changed ? { kind, name: key, before: { enabled: !enabled } } : null
    }
    if (kind === 'mcp') {
      const changed = await this.mcp.setEnabled(key, enabled)
      return changed ? { kind, name: key, before: { enabled: !enabled } } : null
    }
    await this.skillFolder(id)
    return setSkill(this.paths, this.backups, key, enabled)
  }

  async restore(id: string, before: unknown): Promise<void> {
    const { kind, key } = parseId(id)
    if (kind === 'skill') return restoreSkill(this.paths, this.backups, key, before)
    if (!isObject(before) || typeof before['enabled'] !== 'boolean') {
      throw new Error('기록에 원래 값이 없어 되돌릴 수 없습니다.')
    }
    if (kind === 'mcp') await this.mcp.setEnabled(key, before['enabled'])
    else await setPlugin(this.paths, this.backups, this.run, key, before['enabled'])
  }

  /** 설정 폴더가 PC 전체 설정과 같은 곳은 프로젝트로 다루지 않는다. */
  async recordedProjects(): Promise<string[]> {
    const { projects } = await readConfig(this.paths.state)
    return isObject(projects) ? Object.keys(projects).filter((path) => isAbsolute(path) && !this.isHome(path)) : []
  }

  projectSettingsFile(project: string): string {
    if (this.isHome(project)) throw new Error('이 폴더의 설정은 PC 전체 설정이라 프로젝트로 쓸 수 없습니다.')
    return localSettings(project)
  }

  async projectState(project: string) {
    const [values, servers, exposed] = await Promise.all([
      readProject(project), projectServers(this.paths, project), isExposed(project)
    ])
    return { ...values, servers, exposed }
  }

  async setInProject(project: string, id: string, choice: Choice): Promise<Applied | null> {
    if (id.startsWith(PROJECT_MCP)) {
      this.projectSettingsFile(project)
      const server = (await projectServers(this.paths, project)).find((one) => one.id === id)
      if (!server || choice === 'inherit') throw new Error('이 프로젝트에서 MCP를 찾지 못했습니다. 목록을 새로 고치세요.')
      if (server.lock) throw new Error(`${server.lock.reason} 바꿀 수 있는 곳: ${server.lock.where}`)
      const changed = await setProjectServer(this.backups, project, server.name, choice === 'on')
      return changed ? { kind: 'mcp', name: server.name, before: { enabled: choice !== 'on' } } : null
    }
    const { kind, key } = parseId(id)
    if (kind === 'mcp') throw new Error(PC_WIDE_MCP)
    this.projectSettingsFile(project)
    if (kind === 'skill') {
      await this.skillFolder(id)
    } else if (!(await readInstalled(this.run)).some((plugin) => plugin.id === key && plugin.scope === 'user')) {
      throw new Error('설치된 플러그인을 찾지 못했습니다. 목록을 새로 고치세요.')
    }
    const before = await setInProject(this.backups, project, kind, key, choice)
    return before && { kind, name: key, before }
  }

  async restoreInProject(project: string, id: string, before: unknown): Promise<void> {
    if (id.startsWith(PROJECT_MCP)) {
      if (!isObject(before) || typeof before['enabled'] !== 'boolean') {
        throw new Error('기록에 원래 값이 없어 되돌릴 수 없습니다.')
      }
      await setProjectServer(this.backups, project, id.slice(PROJECT_MCP.length), before['enabled'])
      return
    }
    const { kind, key } = parseId(id)
    if (kind === 'mcp') throw new Error(PC_WIDE_MCP)
    return restoreInProject(this.backups, project, kind, key, before)
  }

  private isHome(project: string): boolean {
    const same = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase()
    return same(join(project, '.claude'), this.paths.config)
  }

  async skillFolder(id: string): Promise<{ name: string; folder: string }> {
    const skill = (await listSkills(this.paths)).find((item) => item.id === id)
    if (!skill?.folder) throw new Error('스킬을 찾지 못했습니다. 목록을 새로 고치세요.')
    if (skill.lock) throw new Error(`${skill.lock.reason} 바꿀 수 있는 곳: ${skill.lock.where}`)
    return { name: skill.name, folder: skill.folder }
  }

  skillPlace(name: string): string {
    checkSkillName(name)
    return join(this.paths.skills, name)
  }

  async pluginEntry(id: string): Promise<JsonObject> {
    const key = id.replace(/^plugin:/, '').split('#')[0]!
    const at = key.lastIndexOf('@')
    const marketplace = (await readConfig(this.paths.marketplaces))[key.slice(at + 1)]
    return isObject(marketplace) ? marketplaceEntry(marketplace, key.slice(0, at)) : {}
  }

  refreshedPlugins(): Promise<CatalogPlugin[]> {
    return refreshedPlugins(this.paths, this.run)
  }

  updatePlugin(id: string, approval?: string): Promise<PendingCommand | boolean> {
    return updatePlugin(this.paths, this.backups, this.run, parseId(id).key, approval)
  }

  async removePlugin(id: string, withData: boolean): Promise<string> {
    const { kind, key } = parseId(id)
    if (kind !== 'plugin') throw new Error('플러그인이 아닙니다.')
    await removePlugin(this.paths, this.backups, this.run, key, withData)
    return key
  }

  installMcp(name: string, server: JsonObject): Promise<void> {
    return this.mcp.install(name, server)
  }

  async removeMcp(id: string): Promise<string> {
    const { kind, key } = parseId(id)
    if (kind !== 'mcp') throw new Error('MCP가 아닙니다.')
    await this.mcp.remove(key)
    return key
  }

  mcpTrash(): Promise<TrashEntry[]> {
    return this.mcp.trash()
  }

  restoreMcp(trashId: string): Promise<string | null> {
    return this.mcp.restore(trashId)
  }

  eraseMcp(trashId: string): Promise<boolean> {
    return this.mcp.erase(trashId)
  }

  ask(prompt: string): Promise<string> {
    return askClaude(this.run, prompt)
  }

  installSkill(from: string, name: string): Promise<void> {
    return installSkill(this.paths, from, name)
  }

  installPlugin(source: string, marketplace: string, name: string, approval?: string): Promise<PendingCommand | null> {
    return installPlugin(this.paths, this.backups, this.run, source, marketplace, name, approval)
  }

  availablePlugins(): Promise<AvailablePlugin[]> {
    return availablePlugins(this.paths, this.run)
  }

  installAvailable(marketplace: string, name: string, entry: JsonObject, approval?: string): Promise<PendingCommand | null> {
    return installAvailable(this.paths, this.backups, this.run, marketplace, name, entry, approval)
  }

  async list(): Promise<Inventory> {
    const parts: [ItemKind, Promise<Found[]>][] = [
      ['skill', listSkills(this.paths)],
      ['plugin', listPlugins(this.paths, this.run)],
      ['mcp', this.mcp.list()]
    ]
    const results = await Promise.allSettled(parts.map(([, items]) => items))
    const found: Found[] = []
    const problems: Inventory['problems'] = []
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') found.push(...result.value)
      else problems.push({ kind: parts[index]![0], message: messageOf(result.reason) })
    })
    return { items: markDuplicates(found), problems }
  }
}

const PC_WIDE_MCP = 'PC 전체 MCP를 한 프로젝트에서만 끄려면 그 프로젝트에서 연 Claude Code의 /mcp를 쓰세요.'

/** 플러그인 안의 항목처럼 여기서 바꿀 수 없는 것은 거절한다. */
function parseId(id: string): { kind: ItemKind; key: string } {
  const match = /^(skill|plugin|mcp):(.+)$/s.exec(id)
  const kind = match?.[1] as ItemKind | undefined
  const key = match?.[2]
  if (!key || !kind) throw new Error('이 항목은 여기서 바꿀 수 없습니다.')
  if (kind === 'plugin' && (key.includes('#') || key.endsWith('@builtin'))) {
    throw new Error('이 플러그인은 여기서 바꿀 수 없습니다.')
  }
  return { kind, key }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
