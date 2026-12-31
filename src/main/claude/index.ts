import type { Inventory, Item, ItemKind } from '../../shared/items'
import type { ToolModule } from '../tool-module'
import type { RunClaude } from './cli'
import { listMcp } from './mcp'
import type { ClaudePaths } from './paths'
import { listPlugins } from './plugins'
import { listSkills } from './skills'

export class ClaudeModule implements ToolModule {
  constructor(
    private readonly paths: ClaudePaths,
    private readonly run: RunClaude
  ) {}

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

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
