import { isObject, readConfig, type JsonObject } from '../safety/config-file'
import type { AvailablePlugin } from '../tool-module'
import type { RunClaude } from './cli'
import type { ClaudePaths } from './paths'
import { catalogEntries } from './plugins'

/** 등록된 마켓플레이스에서 찾을 수 있는 플러그인 전부 */
export async function availablePlugins(paths: ClaudePaths, run: RunClaude): Promise<AvailablePlugin[]> {
  const result = await run(['plugin', 'list', '--available', '--json'])
  let answer: unknown
  try {
    answer = JSON.parse(result.stdout)
  } catch {
    answer = undefined
  }
  const list = isObject(answer) ? answer['available'] : undefined
  if (result.code !== 0 || !Array.isArray(list)) throw new Error('Claude Code가 설치할 수 있는 플러그인 목록을 돌려주지 않았습니다.')
  const catalogs = await localCatalogs(paths)
  return list.filter(isObject).flatMap((plugin): AvailablePlugin[] => {
    const { pluginId: id, name, marketplaceName: marketplace, description, installCount } = plugin
    if (typeof id !== 'string' || typeof name !== 'string' || typeof marketplace !== 'string') return []
    const local = catalogs.get(marketplace)
    const entry = local?.plugins.get(name)
    return [{
      id,
      name,
      marketplace,
      description: typeof description === 'string' ? description : '',
      installs: typeof installCount === 'number' ? installCount : undefined,
      // 답에 적힌 출처는 실제로 설치되는 커밋과 다를 수 있어, 이 PC의 목록에 있으면 그것을 쓴다.
      entry: entry ?? plugin,
      local: entry && { root: local!.root, source: local!.source }
    }]
  })
}

interface Catalog {
  root: string
  source: unknown
  plugins: Map<string, JsonObject>
}

/** Claude Code가 이 PC에 받아 둔 목록. 이름만으로 설치되는 것은 여기에 있는 것뿐이다. */
async function localCatalogs(paths: ClaudePaths): Promise<Map<string, Catalog>> {
  const known = await readConfig(paths.marketplaces)
  const catalogs = new Map<string, Catalog>()
  for (const [name, marketplace] of Object.entries(known)) {
    if (!isObject(marketplace) || typeof marketplace['installLocation'] !== 'string') continue
    const root = marketplace['installLocation']
    const plugins = (await catalogEntries(root)).flatMap((entry): [string, JsonObject][] =>
      typeof entry['name'] === 'string' ? [[entry['name'], entry]] : []
    )
    catalogs.set(name, { root, source: marketplace['source'], plugins: new Map(plugins) })
  }
  return catalogs
}
