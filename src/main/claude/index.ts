import { join } from 'node:path'
import type { Inventory, Item, ItemKind } from '../../shared/items'
import type { Backups } from '../safety/backups'
import type { Applied, CatalogPlugin, PendingCommand, ToolModule } from '../tool-module'
import { askClaude, type RunClaude } from './cli'
import { isObject } from '../safety/config-file'
import { checkSkillName, installPlugin, installSkill } from './install'
import { listMcp } from './mcp'
import type { ClaudePaths } from './paths'
import { listPlugins, refreshedPlugins, removePlugin, setPlugin, updatePlugin } from './plugins'
import { listSkills, restoreSkill, setSkill } from './skills'

export class ClaudeModule implements ToolModule {
  constructor(
    private readonly paths: ClaudePaths,
    private readonly run: RunClaude,
    private readonly backups: Backups
  ) {}

  get settingsFile(): string {
    return this.paths.settings
  }

  async setEnabled(id: string, enabled: boolean): Promise<Applied | null> {
    const { kind, key } = parseId(id)
    if (kind === 'plugin') {
      const changed = await setPlugin(this.paths, this.backups, this.run, key, enabled)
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
    await setPlugin(this.paths, this.backups, this.run, key, before['enabled'])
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

  ask(prompt: string): Promise<string> {
    return askClaude(this.run, prompt)
  }

  installSkill(from: string, name: string): Promise<void> {
    return installSkill(this.paths, from, name)
  }

  installPlugin(source: string, marketplace: string, name: string, approval?: string): Promise<PendingCommand | null> {
    return installPlugin(this.paths, this.backups, this.run, source, marketplace, name, approval)
  }

  async list(): Promise<Inventory> {
    const parts: [ItemKind, Promise<Item[]>][] = [
      ['skill', listSkills(this.paths)],
      ['plugin', listPlugins(this.paths, this.run)],
      ['mcp', listMcp(this.paths)]
    ]
    const results = await Promise.allSettled(parts.map(([, items]) => items))
    const inventory: Inventory = { items: [], problems: [] }
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') inventory.items.push(...result.value)
      else inventory.problems.push({ kind: parts[index]![0], message: messageOf(result.reason) })
    })
    return inventory
  }
}

/** 플러그인 안의 항목과 MCP처럼 여기서 바꿀 수 없는 것은 거절한다. */
function parseId(id: string): { kind: 'skill' | 'plugin'; key: string } {
  const match = /^(skill|plugin):(.+)$/s.exec(id)
  const kind = match?.[1]
  const key = match?.[2]
  if (!key || (kind !== 'skill' && kind !== 'plugin')) throw new Error('이 항목은 여기서 바꿀 수 없습니다.')
  if (kind === 'plugin' && (key.includes('#') || key.endsWith('@builtin'))) {
    throw new Error('이 플러그인은 여기서 바꿀 수 없습니다.')
  }
  return { kind, key }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
