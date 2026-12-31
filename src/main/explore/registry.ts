import type { Found, McpHit, McpPreview, McpRequest } from '../../shared/explore'
import { withoutSecrets } from '../claude/plugins'
import { findOnPath } from '../on-path'
import { isObject, type JsonObject } from '../safety/config-file'
import { isWebAddress, waysOf } from './mcp-options'

const REGISTRY = 'https://registry.modelcontextprotocol.io/v0.1/servers'
/** 직접 입력한 주소의 id 앞에 붙인다. */
const ADDRESS = 'address:'

interface Entry {
  hit: McpHit
  server: JsonObject
}

/** 공식 MCP 레지스트리에서 찾고, 설치할 설정을 만든다. */
export class McpRegistry {
  private entries = new Map<string, Entry>()

  constructor(private readonly fetch: (url: string, init?: RequestInit) => Promise<Response>) {}

  async search(query: string): Promise<Found<McpHit>> {
    const words = query.trim()
    if (words.length < 3) throw new Error('MCP 이름을 세 글자 이상 넣어 주세요.')
    const data = await this.request(`${REGISTRY}?${new URLSearchParams({ search: words, limit: '100', version: 'latest' })}`)
    if (!Array.isArray(data['servers'])) throw new Error('MCP 목록의 형식이 예상과 다릅니다. 아래에 주소를 직접 넣어 추가할 수 있습니다.')
    const found = data['servers'].filter(isObject).flatMap(entryOf)
    this.entries = new Map(found.map((entry) => [entry.hit.id, entry]))
    const rank = ({ server }: Entry) => {
      const [owner, name] = splitName(String(server['name']))
      const parts = [name, ...owner.split('.')].map((part) => part.toLowerCase())
      return parts.includes(words.toLowerCase()) ? 0 : 1
    }
    const hits = found.sort((a, b) => rank(a) - rank(b)).map((entry) => entry.hit)
    const more = isObject(data['metadata']) && Boolean(data['metadata']['nextCursor'])
    return { hits, total: hits.length, more: more || undefined }
  }

  /** 검색에서 고른 것의 id나, 직접 입력한 주소를 받는다. */
  async preview(idOrAddress: string): Promise<McpPreview> {
    const { hit, server } = this.find(idOrAddress)
    const ways = waysOf(server)
    if (ways.length === 0) throw new Error('앱에서 설치할 수 없는 방식의 MCP입니다. 만든 곳의 설명을 보고 설치하세요.')
    const options = await Promise.all(
      ways.map(async ({ option, program }) => ({
        ...option,
        missing: program && !(await findOnPath(program)) ? program : undefined
      }))
    )
    const repository = isObject(server['repository']) ? server['repository']['url'] : undefined
    return {
      id: hit.id,
      title: hit.title,
      description: hit.description,
      owner: hit.owner || undefined,
      source: typeof repository === 'string' ? withoutSecrets(repository) : undefined,
      name: suggestName(String(server['name'])),
      options,
      warnings: [
        ...(hit.deprecated ? ['만든 곳에서 더는 쓰지 말라고 표시한 MCP입니다.'] : []),
        ...(options.some(({ run }) => /^http:\/\/(?!localhost|127\.0\.0\.1)/i.test(run)) ? ['암호화되지 않은 주소(http)입니다. 보내는 내용과 키를 다른 사람이 볼 수 있습니다.'] : [])
      ]
    }
  }

  /** 채운 값으로 등록할 설정을 만든다. 키가 들어 있으므로 화면이나 기록으로 보내지 않는다. */
  build({ id, option, values }: McpRequest): JsonObject {
    const way = waysOf(this.find(id).server).find((one) => one.option.key === option)
    if (!way) throw new Error('고른 설치 방법을 찾지 못했습니다. 다시 살펴보세요.')
    return way.build(values)
  }

  private find(id: string): Entry {
    const address = id.startsWith(ADDRESS) ? id.slice(ADDRESS.length) : id.trim()
    const entry = this.entries.get(id) ?? (/^https?:\/\//i.test(address) ? fromAddress(address) : undefined)
    if (!entry) throw new Error('MCP를 찾지 못했습니다. 다시 검색하거나, https://로 시작하는 주소를 넣으세요.')
    return entry
  }

  private async request(url: string): Promise<JsonObject> {
    try {
      const response = await this.fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'AI-Garage' }, signal: AbortSignal.timeout(30_000) })
      const data: unknown = response.ok ? await response.json() : undefined
      if (isObject(data)) return data
    } catch {
      // 아래에서 한 가지 말로 알린다.
    }
    throw new Error('MCP 목록에 연결하지 못했습니다. 아래에 주소를 직접 넣어 추가할 수 있습니다.')
  }
}

function entryOf(one: JsonObject): Entry[] {
  const server = one['server']
  if (!isObject(server) || typeof server['name'] !== 'string') return []
  const meta = isObject(one['_meta']) ? one['_meta']['io.modelcontextprotocol.registry/official'] : undefined
  const status = isObject(meta) ? meta['status'] : undefined
  if (status === 'deleted') return []
  const [owner, name] = splitName(server['name'])
  const title = server['title']
  const description = server['description']
  return [{
    server,
    hit: {
      id: server['name'],
      title: typeof title === 'string' && title ? title : name,
      description: typeof description === 'string' ? description : '',
      owner,
      deprecated: status === 'deprecated'
    }
  }]
}

/** 레지스트리에 없는 MCP. 로그인 방식이 아니면 키를 함께 넣을 수 있게 한다. */
function fromAddress(address: string): Entry {
  if (!isWebAddress(address)) throw new Error('MCP의 주소가 올바르지 않습니다.')
  // 주소 자체에 `{`가 있어도 채울 칸으로 읽지 않게 한다.
  const url = new URL(address).href.replaceAll('{', '%7B').replaceAll('}', '%7D')
  const { hostname } = new URL(url)
  const header = { name: 'Authorization', isSecret: true, description: '키가 필요한 MCP만 넣으세요. 보통 "Bearer 키" 모양입니다. 로그인하는 MCP는 비워 두세요.' }
  return {
    server: { name: `${hostname.split('.').reverse().join('.')}/mcp`, remotes: [{ type: 'streamable-http', url, headers: [header] }] },
    hit: { id: ADDRESS + url, title: hostname, description: '', owner: '', deprecated: false }
  }
}

function splitName(name: string): [owner: string, name: string] {
  const at = name.lastIndexOf('/')
  return [name.slice(0, Math.max(at, 0)), name.slice(at + 1)]
}

/** `com.figma.mcp/mcp`는 `figma`처럼, 뜻이 있는 부분을 이름으로 쓴다. */
function suggestName(full: string): string {
  const [owner, name] = splitName(full)
  const plain = /^(?:mcp|server|mcp-?server|api|www|com|io|org|net|dev|ai|app|github)$/i
  const best = [name, ...owner.split('.').reverse()].find((part) => part && !plain.test(part)) ?? name
  return best.replace(/[^\w-]+/g, '-').replace(/^[-_]+|-+$/g, '').slice(0, 60) || 'mcp'
}
