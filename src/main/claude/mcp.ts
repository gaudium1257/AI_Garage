import { basename } from 'node:path'
import type { Item } from '../../shared/items'
import { isObject, readConfig } from '../safety/config-file'
import type { ClaudePaths } from './paths'
import { withoutSecrets } from './plugins'

/** PC 전체에 등록된 MCP. 인자, 환경 변수, 헤더에는 키가 있을 수 있어 화면으로 보내지 않는다. */
export async function listMcp(paths: ClaudePaths): Promise<Item[]> {
  const state = await readConfig(paths.state)
  const servers = isObject(state['mcpServers']) ? state['mcpServers'] : {}
  return Object.entries(servers).map(([name, server]) => ({
    id: `mcp:${name}`,
    kind: 'mcp',
    name,
    description: '',
    enabled: true,
    source: addressOf(server),
    lock: { reason: '이 버전에서는 MCP를 보기만 할 수 있습니다.', where: 'Claude Code의 /mcp' }
  }))
}

function addressOf(server: unknown): string | undefined {
  if (!isObject(server)) return undefined
  if (typeof server['url'] === 'string') return withoutSecrets(server['url'])
  return typeof server['command'] === 'string' ? `${basename(server['command'])} 명령으로 실행` : undefined
}
