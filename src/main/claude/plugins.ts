import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import type { Item, Lock } from '../../shared/items'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'
import { readTextOrNull, type Backups } from '../safety/backups'
import { UnexpectedToolResult, type CatalogPlugin, type PendingCommand } from '../tool-module'
import { failureOf, pendingCommand, type RunClaude } from './cli'
import type { ClaudePaths } from './paths'
import { readSkill, readSkillsIn, type SkillFile } from './skill-files'
import { endpointOf, type Found } from './duplicates'

interface Installed {
  id: string
  scope: string
  enabled: boolean
  version?: string
  installPath?: string
  displayName?: string
  summary?: string
  mcpServers: JsonObject
}

export async function readInstalled(run: RunClaude): Promise<Installed[]> {
  const result = await run(['plugin', 'list', '--json'])
  if (result.code !== 0) throw new Error('Claude Code가 플러그인 목록을 돌려주지 않았습니다.')
  let list: unknown
  try {
    list = JSON.parse(result.stdout)
  } catch {
    list = undefined
  }
  if (!Array.isArray(list)) throw new Error('플러그인 목록의 형식이 예상과 다릅니다.')
  return list.map((entry: unknown) => {
    if (
      !isObject(entry) ||
      typeof entry['id'] !== 'string' ||
      typeof entry['enabled'] !== 'boolean' ||
      typeof entry['scope'] !== 'string'
    ) {
      throw new Error('플러그인 목록의 형식이 예상과 다릅니다.')
    }
    const text = (key: string) => (typeof entry[key] === 'string' ? entry[key] : undefined)
    return {
      id: entry['id'],
      scope: entry['scope'],
      enabled: entry['enabled'],
      version: text('version'),
      installPath: text('installPath'),
      displayName: text('displayName'),
      summary: text('summary'),
      mcpServers: isObject(entry['mcpServers']) ? entry['mcpServers'] : {}
    }
  })
}

/** 공식 명령으로 켜고 끈다. 이미 원하는 상태면 false */
export async function setPlugin(
  paths: ClaudePaths,
  backups: Backups,
  run: RunClaude,
  pluginId: string,
  enabled: boolean
): Promise<boolean> {
  const stateNow = async () =>
    (await readInstalled(run)).find((plugin) => plugin.id === pluginId && plugin.scope === 'user')?.enabled
  const now = await stateNow()
  if (now === undefined) throw new Error('설치된 플러그인을 찾지 못했습니다. 목록을 새로 고치세요.')
  if (now === enabled) return false

  // 명령이 설정 파일을 고치므로, 망가진 파일이면 멈추고 아니면 백업부터 한다.
  await readConfig(paths.settings)
  const text = await readTextOrNull(paths.settings)
  if (text !== null) await backups.save(paths.settings, text)

  const result = await run(['plugin', enabled ? 'enable' : 'disable', pluginId, '--scope', 'user', '--json'])
  if ((await stateNow()) === enabled) return true
  if (result.code !== 0) throw new Error(failureOf(result, '플러그인 상태를 바꾸지 못했습니다.'))
  throw new UnexpectedToolResult('Claude Code가 성공했다고 답했지만 플러그인 상태가 바뀌지 않았습니다.')
}

/** 업데이트하려면 명령 실행이 필요할 때는 업데이트하지 않고 그 명령을 돌려준다. */
export async function updatePlugin(
  paths: ClaudePaths,
  backups: Backups,
  run: RunClaude,
  pluginId: string,
  approval?: string
): Promise<PendingCommand | boolean> {
  const version = async () =>
    (await readInstalled(run)).find((plugin) => plugin.id === pluginId && plugin.scope === 'user')?.version
  const before = await version()
  await readConfig(paths.settings)
  const text = await readTextOrNull(paths.settings)
  if (text !== null) await backups.save(paths.settings, text)
  const accept = approval ? ['--accept-command', approval] : []
  const result = await run(['plugin', 'update', pluginId, '--scope', 'user', '--json', ...accept])
  if (result.code === 0) return (await version()) !== before
  const pending = pendingCommand(result)
  if (pending) return pending
  throw new Error(failureOf(result, '플러그인을 업데이트하지 못했습니다.'))
}

/** 설치된 플러그인마다, 새로 받은 마켓플레이스 정보에서 그 플러그인을 찾아 돌려준다. */
export async function refreshedPlugins(paths: ClaudePaths, run: RunClaude): Promise<CatalogPlugin[]> {
  const installed = (await readInstalled(run)).filter(
    (plugin) => plugin.scope === 'user' && plugin.installPath && !plugin.id.endsWith('@builtin')
  )
  const nameOf = (id: string) => id.slice(id.lastIndexOf('@') + 1)
  const failed = new Set<string>()
  for (const marketplace of new Set(installed.map((plugin) => nameOf(plugin.id)))) {
    const result = await run(['plugin', 'marketplace', 'update', marketplace, '--json'])
    if (result.code !== 0) failed.add(marketplace)
  }
  const known = await readConfig(paths.marketplaces)
  return Promise.all(
    installed.map(async (plugin) => {
      const marketplace = known[nameOf(plugin.id)]
      const base = { id: plugin.id, version: plugin.version, installPath: plugin.installPath! }
      if (failed.has(nameOf(plugin.id)) || !isObject(marketplace)) return base
      const entry = await marketplaceEntry(marketplace, plugin.id.slice(0, plugin.id.lastIndexOf('@')))
      const root = marketplace['installLocation']
      if (typeof entry['name'] !== 'string' || typeof root !== 'string') return base
      return { ...base, entry, marketplace: { root, source: marketplace['source'] } }
    })
  )
}

/** 저장 데이터는 `withData`일 때만 함께 지운다. */
export async function removePlugin(
  paths: ClaudePaths,
  backups: Backups,
  run: RunClaude,
  pluginId: string,
  withData: boolean
): Promise<void> {
  const isInstalled = async () =>
    (await readInstalled(run)).some((plugin) => plugin.id === pluginId && plugin.scope === 'user')
  if (!(await isInstalled())) throw new Error('설치된 플러그인을 찾지 못했습니다. 목록을 새로 고치세요.')
  await readConfig(paths.settings)
  const text = await readTextOrNull(paths.settings)
  if (text !== null) await backups.save(paths.settings, text)

  const data = withData ? [] : ['--keep-data']
  const result = await run(['plugin', 'uninstall', pluginId, '--scope', 'user', '--json', ...data])
  if (!(await isInstalled())) return
  if (result.code !== 0) throw new Error(failureOf(result, '플러그인을 삭제하지 못했습니다.'))
  throw new UnexpectedToolResult('Claude Code가 삭제했다고 답했지만 플러그인이 목록에 남아 있습니다.')
}

export async function listPlugins(paths: ClaudePaths, run: RunClaude): Promise<Found[]> {
  const installed = await readInstalled(run)
  const marketplaces = await readConfig(paths.marketplaces).catch((): JsonObject => ({}))
  return (await Promise.all(installed.map((plugin) => itemsOf(plugin, marketplaces)))).flat()
}

async function itemsOf(plugin: Installed, marketplaces: JsonObject): Promise<Found[]> {
  const at = plugin.id.lastIndexOf('@')
  const name = plugin.id.slice(0, at)
  const marketplaceName = plugin.id.slice(at + 1)
  const known = marketplaces[marketplaceName]
  const marketplace = isObject(known) ? known : {}
  const entry = await marketplaceEntry(marketplace, name)
  const manifest = plugin.installPath
    ? await readConfig(join(plugin.installPath, '.claude-plugin', 'plugin.json')).catch((): JsonObject => ({}))
    : {}

  const id = plugin.scope === 'user' ? `plugin:${plugin.id}` : `plugin:${plugin.id}#${plugin.scope}`
  const item: Item = {
    id,
    kind: 'plugin',
    name: plugin.displayName ?? name,
    description: firstText(manifest['description'], entry['description'], plugin.summary) ?? '',
    enabled: plugin.enabled,
    lock: lockOf(plugin, marketplaceName),
    source: sourceOf(entry, marketplace, manifest),
    version: plugin.version === 'unknown' ? undefined : plugin.version,
    folder: plugin.installPath
  }
  const inside = {
    partOf: id,
    enabled: plugin.enabled,
    lock: { reason: '플러그인에 들어 있어 따로 끌 수 없습니다.', where: `플러그인 ${item.name}` }
  }
  const skills = plugin.installPath ? await skillsOf(plugin.installPath, name, manifest, entry) : []
  return [
    item,
    ...skills.map(
      (skill): Item => ({
        ...inside,
        id: `skill:${id}/${skill.name}`,
        kind: 'skill',
        name: `${name}:${skill.name}`,
        description: skill.description,
        note: skill.problem,
        folder: skill.folder
      })
    ),
    ...Object.entries(plugin.mcpServers).map(
      ([server, config]): Found => ({
        ...inside,
        id: `mcp:${id}/${server}`,
        kind: 'mcp',
        name: server,
        description: '',
        endpoint: endpointOf(config)
      })
    )
  ]
}

function lockOf(plugin: Installed, marketplace: string): Lock | undefined {
  if (marketplace === 'builtin') {
    return { reason: 'Claude Code에 내장된 플러그인입니다.', where: 'Claude Code의 /plugin' }
  }
  if (plugin.scope === 'managed') return { reason: '관리자가 설치한 플러그인입니다.', where: 'PC 관리자' }
  if (plugin.scope !== 'user') {
    return { reason: '한 프로젝트에만 설치된 플러그인입니다.', where: '그 프로젝트에서 연 Claude Code의 /plugin' }
  }
  return undefined
}

export async function marketplaceEntry(marketplace: JsonObject, name: string): Promise<JsonObject> {
  const location = marketplace['installLocation']
  if (typeof location !== 'string') return {}
  return (await catalogEntries(location)).find((plugin) => plugin['name'] === name) ?? {}
}

/** 마켓플레이스 폴더의 목록 파일에 적힌 플러그인들 */
export async function catalogEntries(root: string): Promise<JsonObject[]> {
  const catalog = await readConfig(join(root, '.claude-plugin', 'marketplace.json')).catch((): JsonObject => ({}))
  const plugins: unknown[] = Array.isArray(catalog['plugins']) ? catalog['plugins'] : []
  return plugins.filter(isObject)
}

function sourceOf(entry: JsonObject, marketplace: JsonObject, manifest: JsonObject): string | undefined {
  // 마켓플레이스 저장소 안에 든 플러그인은 source가 './폴더'처럼 글자로 적혀 있다.
  const source = isObject(entry['source']) ? entry['source'] : marketplace['source']
  if (isObject(source)) {
    if (typeof source['repo'] === 'string') return `https://github.com/${source['repo']}`
    if (typeof source['url'] === 'string') return withoutSecrets(source['url'])
  }
  return firstText(entry['homepage'], manifest['repository'], manifest['homepage'])
}

/** 주소에 든 계정 정보와 쿼리를 뺀다. 여기에 키가 들어 있는 경우가 있다. */
export function withoutSecrets(address: string): string | undefined {
  if (!URL.canParse(address)) return undefined
  const url = new URL(address)
  url.username = ''
  url.password = ''
  url.search = ''
  url.hash = ''
  return url.href.replace(/\.git$/, '')
}

export async function skillsOf(
  root: string,
  pluginName: string,
  manifest: JsonObject,
  entry: JsonObject
): Promise<SkillFile[]> {
  const listed = [...pathList(entry['skills']), ...pathList(manifest['skills'])]
  // strict가 false이고 스킬을 골라 적었으면 적힌 것만 설치된다.
  const onlyListed = entry['strict'] === false && pathList(entry['skills']).length > 0
  const folders = onlyListed ? listed : ['skills', ...listed]
  const found = await Promise.all(
    folders.map(async (folder) => {
      const path = resolve(root, folder)
      if (!isInside(root, path)) return []
      const single = await readSkill(path, path === resolve(root) ? pluginName : basename(path))
      return single ? [single] : readSkillsIn(path)
    })
  )
  return [...new Map(found.flat().map((skill) => [skill.name, skill])).values()]
}

export const pathList = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((path) => typeof path === 'string')

/** 플러그인이 적어 둔 경로가 자기 폴더 밖을 가리키면 읽지 않는다. */
export function isInside(root: string, path: string): boolean {
  const way = relative(resolve(root), path)
  return !way.startsWith('..') && !isAbsolute(way)
}

const firstText = (...values: unknown[]): string | undefined =>
  values.find((value): value is string => typeof value === 'string' && value !== '')
