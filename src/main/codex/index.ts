import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { CODEX, type Inventory, type Item, type ItemKind } from '../../shared/items'
import type { TrashEntry } from '../../shared/trash'
import { checkSkillName, installSkill } from '../claude/install'
import { addressOf } from '../claude/mcp'
import type { McpShelf } from '../claude/mcp-shelf'
import { readTextOrNull, type Backups } from '../safety/backups'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'
import type { Applied } from '../tool-module'
import type { CodexPaths } from './paths'
import { CodexRefusal, type AskCodex, type WithCodex } from './server'

interface FoundSkill {
  item: Item
  /** Codex가 켜고 끌 때 쓰는 `SKILL.md`의 위치 */
  file: string
}

const OLD = ':codex/'
const objects = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : [])
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** Codex의 스킬, 플러그인, MCP. 바꾸는 일은 모두 Codex에 맡기고 설정 파일을 직접 고치지 않는다. */
export class CodexModule {
  constructor(
    private readonly paths: CodexPaths,
    private readonly withCodex: WithCodex,
    private readonly backups: Backups,
    /** 프로젝트가 아닌 폴더. 프로젝트의 스킬이 섞이지 않게 한다. */
    private readonly cwd: string,
    /** 없으면 MCP를 삭제할 수 없다. */
    private readonly shelf?: McpShelf
  ) {}

  get settingsFile(): string {
    return this.paths.settings
  }

  /** Codex가 없으면 null */
  async list(): Promise<Inventory | null> {
    const parts: [ItemKind, (ask: AskCodex) => Promise<Item[]>][] = [
      ['skill', async (ask) => (await this.skills(ask)).map(({ item }) => item)],
      ['plugin', (ask) => this.pluginItems(ask)],
      ['mcp', async (ask) => Object.entries(await this.servers(ask)).map(([name, server]) => this.serverItem(name, server))]
    ]
    try {
      return await this.withCodex(async (ask) => {
        const results = await Promise.allSettled(parts.map(([, read]) => read(ask)))
        const inventory: Inventory = { items: [], problems: [] }
        results.forEach((result, index) => {
          if (result.status === 'fulfilled') inventory.items.push(...result.value)
          else inventory.problems.push({ kind: parts[index]![0], message: reasonOf(result.reason), tool: 'codex' })
        })
        return inventory
      })
    } catch (error) {
      return { items: [], problems: parts.map(([kind]) => ({ kind, message: reasonOf(error), tool: 'codex' as const })) }
    }
  }

  /** 이미 원하는 상태면 null */
  setEnabled(id: string, enabled: boolean): Promise<Applied | null> {
    const { kind, key } = parseId(id)
    return this.change(async (ask) => {
      if (kind === 'skill') {
        const { item, file } = await this.skill(ask, id)
        if (item.enabled === enabled) return null
        await this.switchSkill(ask, id, file, enabled)
        return { kind, name: item.name, before: { enabled: item.enabled } }
      }
      const entry = await this.entry(ask, kind, key)
      if (!entry) throw new Error('항목을 찾지 못했습니다. 목록을 새로 고치세요.')
      const before = entry['enabled'] ?? null
      if ((before !== false) === enabled) return null
      // 적혀 있지 않으면 켜진 것이지만, 플러그인은 항상 적어 둔다.
      await this.writeEnabled(ask, kind, key, enabled ? (kind === 'mcp' ? null : true) : false)
      return { kind, name: key, before: { enabled: before } }
    })
  }

  async restore(id: string, before: unknown): Promise<void> {
    const { kind, key } = parseId(id)
    const enabled = isObject(before) ? before['enabled'] : undefined
    if (typeof enabled !== 'boolean' && enabled !== null) throw new Error('기록에 원래 값이 없어 되돌릴 수 없습니다.')
    await this.change(async (ask) => {
      if (kind === 'skill') return this.switchSkill(ask, id, (await this.skill(ask, id)).file, enabled !== false)
      if (!(await this.entry(ask, kind, key))) throw new Error('항목을 찾지 못했습니다. 목록을 새로 고치세요.')
      await this.writeEnabled(ask, kind, key, enabled)
    })
  }

  /** 삭제할 수 있는 스킬이면 그 폴더 */
  async skillFolder(id: string): Promise<{ name: string; folder: string }> {
    const { key } = parseId(id)
    const folder = (await this.change((ask) => this.skill(ask, id))).item.folder
    if (!folder) throw new Error('Codex에 들어 있거나 다른 폴더에 연결된 스킬이라 여기서 바꿀 수 없습니다.')
    return { name: key, folder }
  }

  /** 스킬이 원래 있어야 할 자리 */
  skillPlace(key: string): string {
    const old = key.startsWith(OLD)
    const parts = (old ? key.slice(OLD.length) : key).split('/')
    parts.forEach(checkSkillName)
    return join(old ? this.paths.oldSkills : this.paths.skills, ...parts)
  }

  installSkill(from: string, key: string): Promise<void> {
    const place = this.skillPlace(key)
    return installSkill({ skills: dirname(place) }, from, basename(place))
  }

  /** Claude Code의 모양으로 적은 설정을 받아 Codex에 등록한다. */
  async installMcp(name: string, server: JsonObject): Promise<void> {
    const mine = codexServerOf(server)
    if (!/^\w[\w-]*$/.test(name)) throw new Error('MCP 이름에는 영어, 숫자, -, _만 쓸 수 있습니다.')
    await this.change((ask) => this.addServer(ask, name, mine))
  }

  async removePlugin(id: string): Promise<string> {
    const { kind, key } = parseId(id)
    if (kind !== 'plugin') throw new Error('플러그인이 아닙니다.')
    await this.change(async (ask) => {
      await ask('plugin/uninstall', { pluginId: key })
      if ((await this.plugins(ask)).some((plugin) => plugin['id'] === key)) throw new Error('Codex가 삭제했다고 답했지만 플러그인이 그대로 있습니다.')
    })
    return key
  }

  /** 설정을 휴지통에 보관한 뒤 제거한다. */
  async removeMcp(id: string): Promise<string> {
    const { kind, key } = parseId(id)
    const shelf = this.needShelf()
    if (kind !== 'mcp') throw new Error('MCP가 아닙니다.')
    await this.change(async (ask) => {
      const server = await this.entry(ask, 'mcp', key)
      if (!server) throw new Error('MCP를 찾지 못했습니다. 목록을 새로 고치세요.')
      const kept = await shelf.keep(key, server, 'deleted')
      let failure: unknown
      await write(ask, keyPath('mcp', key), null).catch((error: unknown) => (failure = error))
      // 여기서 읽지 못하면 제거됐는지 알 수 없으므로 보관한 것을 그대로 둔다.
      if (!(await this.entry(ask, 'mcp', key))) return
      await shelf.forget(kept.id)
      throw failure ?? new Error('Codex가 MCP를 제거했다고 답했지만 그대로 있습니다.')
    })
    return key
  }

  async mcpTrash(): Promise<TrashEntry[]> {
    return ((await this.shelf?.all()) ?? []).map(({ id, name, savedAt }) => ({
      id, kind: 'mcp', name, deletedAt: savedAt, previousVersion: false, tool: 'codex'
    }))
  }

  /** 복구한 이름. 휴지통에 있는 MCP가 아니면 null */
  async restoreMcp(trashId: string): Promise<string | null> {
    const kept = await this.shelf?.deleted(trashId)
    if (!kept) return null
    const server = this.needShelf().open(kept)
    await this.change((ask) => this.addServer(ask, kept.name, server))
    await this.shelf!.forget(trashId)
    return kept.name
  }

  /** 휴지통에 있는 MCP가 아니면 false */
  async eraseMcp(trashId: string): Promise<boolean> {
    if (!(await this.shelf?.deleted(trashId))) return false
    await this.shelf!.forget(trashId)
    return true
  }

  private async addServer(ask: AskCodex, name: string, server: JsonObject): Promise<void> {
    const names = Object.keys(await this.servers(ask))
    if (names.some((other) => other.toLowerCase() === name.toLowerCase())) {
      throw new Error('이름이 같은 MCP가 Codex에 이미 있습니다. 다른 이름을 쓰거나 기존 것을 먼저 삭제하세요.')
    }
    await write(ask, keyPath('mcp', name), server)
    if (!isDeepStrictEqual(await this.entry(ask, 'mcp', name), server)) {
      throw new Error('Codex에 등록된 MCP 설정이 넣은 것과 다릅니다. Codex에서 확인하세요.')
    }
  }

  /** 바꾸기 전에 설정 파일을 백업한다. 같은 내용이면 백업이 늘지 않는다. */
  private async change<T>(work: (ask: AskCodex) => Promise<T>): Promise<T> {
    const before = await readTextOrNull(this.paths.settings)
    if (before !== null) await this.backups.save(this.paths.settings, before)
    // 없는 것과 바꿀 것이 없는 것(null)을 구별하려고 감싼다.
    const done = await this.withCodex(async (ask) => ({ value: await work(ask) })).catch((error: unknown) => {
      throw new Error(reasonOf(error))
    })
    if (!done) throw new Error('이 PC에 Codex가 없습니다.')
    return done.value
  }

  private async switchSkill(ask: AskCodex, id: string, file: string, enabled: boolean): Promise<void> {
    await ask('skills/config/write', { path: file, enabled })
    if ((await this.skill(ask, id)).item.enabled !== enabled) throw new Error('Codex가 바꿨다고 답했지만 그대로입니다. Codex의 설정을 확인하세요.')
  }

  private async writeEnabled(ask: AskCodex, kind: 'plugin' | 'mcp', key: string, value: boolean | null): Promise<void> {
    await write(ask, `${keyPath(kind, key)}.enabled`, value)
    if (((await this.entry(ask, kind, key))?.['enabled'] ?? null) !== value) throw new Error('Codex가 바꿨다고 답했지만 그대로입니다. Codex의 설정을 확인하세요.')
  }

  private async skill(ask: AskCodex, id: string): Promise<FoundSkill> {
    const found = (await this.skills(ask)).find(({ item }) => item.id === id)
    if (!found) throw new Error('스킬을 찾지 못했습니다. 목록을 새로 고치세요.')
    if (found.item.lock) throw new Error(`${found.item.lock.reason} 바꿀 수 있는 곳: ${found.item.lock.where}`)
    return found
  }

  private async skills(ask: AskCodex): Promise<FoundSkill[]> {
    const { data } = await ask('skills/list', { cwds: [this.cwd], forceReload: true })
    const [skills, oldSkills] = await Promise.all([this.paths.skills, this.paths.oldSkills].map(real))
    /** 개인 스킬 폴더 안의 위치로 만든 이름. 링크로 연결된 것은 원본이 다른 곳에 있어 여기에 들지 않는다. */
    const keyOf = (folder: string): string | undefined => {
      const inside = within(skills!, folder)
      const old = within(oldSkills!, folder)
      return inside ?? (old && !old.startsWith('.') ? OLD + old : undefined)
    }
    const found: FoundSkill[] = []
    for (const entry of objects(data)) {
      // 설정 파일이 망가졌으면 목록 대신 오류만 온다.
      if (objects(entry['errors']).some((one) => basename(text(one['path'])) !== 'SKILL.md')) throw new CodexRefusal()
      for (const skill of objects(entry['skills'])) {
        const file = text(skill['path'])
        if (!isAbsolute(file)) continue
        const folder = await real(dirname(file))
        const plugin = text(skill['pluginId'])
        const key = keyOf(folder)
        const shown = basename(folder)
        const base = { kind: 'skill' as const, description: text(skill['description']), enabled: skill['enabled'] !== false }
        if (plugin) {
          found.push({ file, item: { ...base, id: `${CODEX}skill:plugin:${plugin}/${shown}`, name: shown, folder, partOf: `${CODEX}plugin:${plugin}`, lock: { reason: '플러그인에 들어 있는 스킬입니다.', where: '그 플러그인의 스위치' } } })
        } else if (skill['scope'] === 'user') {
          found.push({ file, item: { ...base, id: `${CODEX}skill:${key ?? `:link/${shown}`}`, name: shown, folder: key && folder, note: key ? undefined : `다른 폴더에 연결된 스킬입니다: ${folder}` } })
        } else {
          const from = skill['scope'] === 'system' ? 'Codex에 들어 있는 스킬' : 'PC 관리자가 넣은 스킬'
          found.push({ file, item: { ...base, id: `${CODEX}skill:${skill['scope'] === 'system' ? ':system' : ':other'}/${shown}`, name: shown, source: from } })
        }
      }
      for (const { path } of objects(entry['errors'])) {
        const folder = await real(dirname(text(path)))
        const shown = basename(folder)
        found.push({
          file: text(path),
          item: {
            id: `${CODEX}skill:${keyOf(folder) ?? `:link/${shown}`}`, kind: 'skill', name: shown, description: '', enabled: false, folder,
            lock: { reason: 'Codex가 이 스킬을 읽지 못합니다. SKILL.md 맨 위에 description이 있어야 합니다.', where: '그 폴더의 SKILL.md' }
          }
        })
      }
    }
    // 이름이 같은 링크가 둘이면 하나만 보여 준다.
    return [...new Map(found.map((one) => [one.item.id, one])).values()]
  }

  private async plugins(ask: AskCodex): Promise<(JsonObject & { marketplace: string })[]> {
    const { marketplaces } = await ask('plugin/installed')
    return objects(marketplaces).flatMap((market) =>
      objects(market['plugins'])
        .filter((plugin) => plugin['installed'] === true)
        .map((plugin) => ({ ...plugin, marketplace: text(market['name']) }))
    )
  }

  private async pluginItems(ask: AskCodex): Promise<Item[]> {
    const config = await this.userConfig(ask)
    const written = isObject(config['plugins']) ? config['plugins'] : {}
    return Promise.all(
      (await this.plugins(ask)).map(async (plugin): Promise<Item> => {
        const id = text(plugin['id'])
        const name = text(plugin['name'])
        const about = isObject(plugin['interface']) ? plugin['interface'] : {}
        const version = text(plugin['localVersion']) || undefined
        const folder = version && (await real(join(this.paths.plugins, plugin.marketplace, name, version)))
        const manifest = folder ? await readConfig(join(folder, '.codex-plugin', 'plugin.json')).catch((): JsonObject => ({})) : {}
        return {
          id: `${CODEX}plugin:${id}`, kind: 'plugin', name, version, source: plugin.marketplace,
          description: text(about['shortDescription']) || text(manifest['description']),
          enabled: plugin['enabled'] === true,
          folder: Object.keys(manifest).length > 0 ? folder : undefined,
          lock: Object.hasOwn(written, id) ? undefined : { reason: '이 PC의 Codex 설정에 적혀 있지 않은 플러그인입니다.', where: 'Codex의 /plugins' }
        }
      })
    )
  }

  /** 인자, 환경 변수, 헤더에는 키가 있을 수 있어 화면으로 보내지 않는다. */
  private serverItem(name: string, server: JsonObject): Item {
    return {
      id: `${CODEX}mcp:${name}`, kind: 'mcp', name, description: '', enabled: server['enabled'] !== false, source: addressOf(server),
      lock: this.shelf ? undefined : { reason: '이 PC에서 설정을 암호화할 수 없어 보기만 할 수 있습니다.', where: 'Codex의 config.toml' }
    }
  }

  private async servers(ask: AskCodex): Promise<Record<string, JsonObject>> {
    const { mcp_servers: servers } = await this.userConfig(ask)
    return isObject(servers) ? Object.fromEntries(Object.entries(servers).filter((one): one is [string, JsonObject] => isObject(one[1]))) : {}
  }

  private async entry(ask: AskCodex, kind: 'plugin' | 'mcp', key: string): Promise<JsonObject | undefined> {
    const config = await this.userConfig(ask)
    const all = config[kind === 'mcp' ? 'mcp_servers' : 'plugins']
    const one = isObject(all) && Object.hasOwn(all, key) ? all[key] : undefined
    return isObject(one) ? one : undefined
  }

  /** 기본값을 더하지 않은, `config.toml`에 적힌 그대로의 내용 */
  private async userConfig(ask: AskCodex): Promise<JsonObject> {
    const { layers } = await ask('config/read', { includeLayers: true })
    const user = objects(layers).find(({ name }) => isObject(name) && name['type'] === 'user' && !name['profile'])
    return isObject(user?.['config']) ? user['config'] : {}
  }

  private needShelf(): McpShelf {
    if (!this.shelf) throw new Error('이 PC에서 설정을 암호화할 수 없어 MCP는 보기만 할 수 있습니다.')
    return this.shelf
  }
}

/** 같은 뜻의 Codex 설정. 옮길 수 없으면 오류 */
export function codexServerOf({ type, headers, ...rest }: JsonObject): JsonObject {
  if (type === 'sse') throw new Error('Codex는 이 MCP의 연결 방식(SSE)을 지원하지 않습니다. Claude Code만 고르세요.')
  return { ...rest, ...(headers !== undefined && { http_headers: headers }) }
}

const write = (ask: AskCodex, path: string, value: unknown): Promise<JsonObject> =>
  ask('config/value/write', { keyPath: path, value, mergeStrategy: 'replace' })

function keyPath(kind: 'plugin' | 'mcp', key: string): string {
  if (/["\\\p{Cc}]/u.test(key)) throw new Error('이름에 특수한 글자가 있어 여기서 바꿀 수 없습니다.')
  return `${kind === 'mcp' ? 'mcp_servers' : 'plugins'}."${key}"`
}

function parseId(id: string): { kind: ItemKind; key: string } {
  const match = /^codex:(skill|plugin|mcp):(.+)$/s.exec(id)
  if (!match) throw new Error('이 항목은 여기서 바꿀 수 없습니다.')
  return { kind: match[1] as ItemKind, key: match[2]! }
}

/** Codex가 알려 주는 위치는 링크를 따라간 실제 위치다. 짧은 이름(`RUNNER~1`)도 원래 이름으로 맞춘다. */
const real = (path: string): Promise<string> => realpath(path).catch(() => path)

function within(parent: string, folder: string): string | undefined {
  const path = relative(parent, folder)
  return path && !path.startsWith('..') && !isAbsolute(path) ? path.replaceAll('\\', '/') : undefined
}

const reasonOf = (error: unknown): string =>
  error instanceof CodexRefusal
    ? 'Codex가 요청을 거절했습니다. 터미널에서 codex를 실행해 설정 파일(config.toml)에 오류가 있는지 확인하세요.'
    : error instanceof Error ? error.message : String(error)
