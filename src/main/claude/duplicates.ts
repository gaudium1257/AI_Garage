import type { Item } from '../../shared/items'
import { isObject } from '../safety/config-file'

/** `endpoint`에는 키가 있을 수 있어 비교에만 쓰고 화면으로 보내지 않는다. */
export type Found = Item & { endpoint?: string }

/** Claude Code와 같은 기준으로, 대소문자나 끝의 `/`만 다른 주소는 같은 곳으로 본다. */
export function endpointOf(server: unknown): string | undefined {
  if (!isObject(server)) return undefined
  const { url, command, args } = server
  if (typeof url === 'string') return URL.canParse(url) ? new URL(url).href.replace(/\/$/, '') : url
  return typeof command === 'string' ? JSON.stringify([command, args ?? []]) : undefined
}

/** 이름이 같은 스킬, 이름이나 연결하는 곳이 같은 MCP를 서로 이어 준다. */
export function markDuplicates(found: Found[]): Item[] {
  return found.map((one) => {
    const { endpoint, ...item } = one
    const same = found.filter((other) => other !== one && isSame(one, other)).map((other) => other.id)
    return same.length > 0 ? { ...item, sameAs: same } : item
  })
}

function isSame(a: Found, b: Found): boolean {
  if (a.kind !== b.kind || a.kind === 'plugin') return false
  // 한 플러그인을 여러 범위에 설치한 것은 중복으로 보지 않는다.
  if (a.partOf && b.partOf && pluginOf(a.partOf) === pluginOf(b.partOf)) return false
  return bareName(a) === bareName(b) || (a.endpoint !== undefined && a.endpoint === b.endpoint)
}

const pluginOf = (id: string) => id.split('#')[0]
/** 플러그인의 스킬은 `플러그인:스킬`로 보여 주므로 앞을 뗀다. */
const bareName = (item: Item) => (item.kind === 'skill' && item.partOf ? item.name.slice(item.name.indexOf(':') + 1) : item.name).toLowerCase()
