import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Need } from '../../shared/clis'
import { isCodex, type Item } from '../../shared/items'
import { mentionedTools } from '../install/scan'
import { atomicWrite } from '../safety/atomic-write'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'
import { mainName } from './catalog'
import type { Programs } from './programs'

interface Edit {
  add: string[]
  drop: string[]
}

const COMMAND = /^[a-z\d][\w.+-]{0,60}$/i

export function checkCommand(name: string): string {
  const command = name.trim()
  if (!COMMAND.test(command)) throw new Error('명령어 이름은 영어, 숫자, -, _, .만 쓸 수 있습니다. 예: ffmpeg')
  return command.replace(/\.(exe|cmd)$/i, '').toLowerCase()
}

/** 스킬마다 필요한 프로그램과 MCP. 스킬 파일로 추정하고, 사용자가 고친 것을 합친다. */
export class Needs {
  constructor(
    private readonly file: string,
    private readonly programs: Programs
  ) {}

  async of(items: Item[]): Promise<Record<string, Need[]>> {
    const edits = await this.read()
    // 다른 도구에 등록된 MCP는 쓸 수 없다.
    const finders = { claude: mcpFinder(items.filter((item) => !isCodex(item.id))), codex: mcpFinder(items.filter((item) => isCodex(item.id))) }
    const present = new Map<string, Promise<boolean>>()
    const has = (command: string) => {
      const found = present.get(command) ?? this.programs.find(command).then(Boolean)
      present.set(command, found)
      return found
    }
    const skills = items.filter((item) => item.kind === 'skill' && item.folder)
    const lists = await Promise.all(
      skills.map(async (item): Promise<[string, Need[]]> => {
        const text = await readFile(join(item.folder!, 'SKILL.md'), 'utf8').catch(() => '')
        const guess = mentionedTools(text)
        const known = isCodex(item.id) ? finders.codex : finders.claude
        const { add, drop } = edits[item.id] ?? { add: [], drop: [] }
        const clis = [...new Set([...guess.cli, ...add])].filter((name) => !drop.includes(name))
        return [item.id, [
          ...(await Promise.all(clis.map(async (name) => ({ name, kind: 'cli' as const, missing: !(await has(name)), added: add.includes(name) })))),
          ...guess.mcp.filter((name) => !drop.includes(name)).map((name) => ({ name, kind: 'mcp' as const, missing: !known(name), added: false }))
        ]]
      })
    )
    return Object.fromEntries(lists.filter(([, needs]) => needs.length > 0))
  }

  /** 추정이 틀렸을 때 고친다. */
  async set(itemId: string, name: string, needed: boolean): Promise<void> {
    const edits = await this.read()
    const { add, drop } = edits[itemId] ?? { add: [], drop: [] }
    const without = (names: string[]) => names.filter((one) => one !== name)
    // 뺐던 것을 다시 더하면 추정으로 돌아가지 않고 사용자가 정한 것으로 남긴다.
    edits[itemId] = needed ? { add: [...without(add), name], drop: without(drop) } : { add: without(add), drop: [...without(drop), name] }
    await atomicWrite(this.file, JSON.stringify(edits, null, 2) + '\n')
  }

  private async read(): Promise<Record<string, Edit>> {
    const data = await readConfig(this.file).catch((): JsonObject => ({}))
    const texts = (value: unknown) => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [])
    return Object.fromEntries(
      Object.entries(data).flatMap(([id, one]) => (isObject(one) ? [[id, { add: texts(one['add']).map(mainName), drop: texts(one['drop']) }]] : []))
    )
  }
}

/** 등록된 MCP인지 알려 주는 함수 */
export function mcpFinder(items: Item[]): (name: string) => boolean {
  const servers = [...new Set(items.filter((item) => item.kind === 'mcp').map((item) => normal(item.name)))]
  // 플러그인의 MCP는 `plugin_플러그인_서버`처럼 적힌다.
  return (name) => servers.some((server) => normal(name).endsWith(server))
}

const normal = (name: string): string => name.toLowerCase().replace(/[^a-z\d]/g, '_')
