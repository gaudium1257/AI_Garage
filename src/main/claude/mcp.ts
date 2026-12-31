import { basename } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { Lock } from '../../shared/items'
import type { TrashEntry } from '../../shared/trash'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'
import { UnexpectedToolResult } from '../tool-module'
import type { RunClaude } from './cli'
import { endpointOf, type Found } from './duplicates'
import type { Kept, McpShelf } from './mcp-shelf'
import type { ClaudePaths } from './paths'
import { withoutSecrets } from './plugins'

const REMOTE = ['type', 'url', 'headers', 'headersHelper', 'oauth', 'timeout', 'alwaysLoad']
/** `claude mcp add-json`이 그대로 저장하는 항목. 나머지는 말없이 버려진다. */
const KEPT_KEYS: Record<string, string[]> = {
  stdio: ['type', 'command', 'args', 'env', 'timeout', 'alwaysLoad'],
  http: REMOTE,
  'streamable-http': REMOTE,
  sse: REMOTE,
  ws: REMOTE
}
const KEPT_OAUTH = ['clientId', 'callbackPort', 'authServerMetadataUrl', 'scopes']
/** Claude Code의 명령으로 등록할 수 있는 이름 */
const NAME = /^\w[\w-]*$/
const KEPT_TEXTS = {
  failed: 'Claude Code가 MCP를 등록하지 못했습니다. 보관한 설정은 그대로 있습니다.',
  changed: '다시 등록한 MCP 설정이 보관한 것과 다릅니다. 보관한 설정은 그대로 있습니다.'
}
/** 설정을 표준 입력으로 받는 첫 버전 */
const STDIN_SINCE = [2, 1, 327]

/** PC 전체에 등록된 MCP와 앱이 꺼 둔 MCP */
export class McpServers {
  private canRegister = false

  constructor(
    private readonly paths: ClaudePaths,
    private readonly run: RunClaude,
    /** 이 PC에서 암호화를 쓸 수 없으면 없다. 그때는 보기만 한다. */
    private readonly shelf: McpShelf | undefined
  ) {}

  /** 인자, 환경 변수, 헤더에는 키가 있을 수 있어 화면으로 보내지 않는다. */
  async list(): Promise<Found[]> {
    const registered = await this.registered()
    const items = Object.entries(registered).map(([name, server]) => itemOf(name, server, true, this.lockOf(name, server)))
    for (const kept of (await this.shelf?.all()) ?? []) {
      if (kept.state !== 'off' || Object.hasOwn(registered, kept.name)) continue
      try {
        items.push(itemOf(kept.name, this.shelf!.open(kept), false))
      } catch (error) {
        items.push({ ...itemOf(kept.name, undefined, false), note: (error as Error).message })
      }
    }
    return items
  }

  /** 이미 원하는 상태면 false */
  async setEnabled(name: string, enabled: boolean): Promise<boolean> {
    const shelf = this.needShelf()
    const server = await this.find(name)
    const kept = await shelf.off(name)
    if (server === undefined && !kept) throw new Error('MCP를 찾지 못했습니다. 목록을 새로 고치세요.')
    if (enabled === (server !== undefined)) return false
    if (enabled) {
      await this.register(name, shelf.open(kept!))
      await shelf.forget(kept!.id)
    } else {
      await this.unregister(name, server, 'off')
    }
    return true
  }

  /** 새로 등록한다. 앱이 꺼 둔 것과 이름이 겹쳐도 막는다. */
  async install(name: string, server: JsonObject): Promise<void> {
    if (!NAME.test(name)) throw new Error('MCP 이름에는 영어, 숫자, -, _만 쓸 수 있습니다.')
    const problem = problemOf(name, server)
    if (problem) throw new Error(problem)
    const names = [...Object.keys(await this.registered()), ...((await this.shelf?.all()) ?? []).filter((one) => one.state === 'off').map((one) => one.name)]
    if (names.some((other) => other.toLowerCase() === name.toLowerCase())) {
      throw new Error('이름이 같은 MCP가 이미 있습니다. 다른 이름을 쓰거나 기존 것을 먼저 삭제하세요.')
    }
    await this.checkVersion()
    await this.register(name, server, {
      failed: 'Claude Code가 MCP를 등록하지 못했습니다.',
      changed: '등록된 MCP 설정이 입력한 것과 다릅니다. Claude Code의 /mcp에서 확인하세요.'
    })
  }

  async remove(name: string): Promise<void> {
    const shelf = this.needShelf()
    const server = await this.find(name)
    if (server !== undefined) return this.unregister(name, server, 'deleted')
    const kept = await shelf.off(name)
    if (!kept) throw new Error('MCP를 찾지 못했습니다. 목록을 새로 고치세요.')
    await shelf.change(kept.id, { state: 'deleted', wasOn: false, savedAt: new Date().toISOString() })
  }

  async trash(): Promise<TrashEntry[]> {
    return ((await this.shelf?.all()) ?? [])
      .filter((one) => one.state === 'deleted')
      .map(({ id, name, savedAt }) => ({ id, kind: 'mcp', name, deletedAt: savedAt, previousVersion: false }))
  }

  /** 휴지통에 있는 MCP가 아니면 null */
  async restore(id: string): Promise<string | null> {
    const kept = await this.shelf?.deleted(id)
    if (!kept) return null
    const shelf = this.needShelf()
    if ((await this.find(kept.name)) !== undefined || (await shelf.off(kept.name))) {
      throw new Error('이름이 같은 MCP가 이미 있어 복구하지 않았습니다. 그 MCP를 먼저 삭제하세요.')
    }
    if (kept.wasOn) {
      await this.register(kept.name, shelf.open(kept))
      await shelf.forget(id)
    } else {
      await shelf.change(id, { state: 'off' })
    }
    return kept.name
  }

  /** 휴지통에 있는 MCP가 아니면 false */
  async erase(id: string): Promise<boolean> {
    if (!(await this.shelf?.deleted(id))) return false
    await this.shelf!.forget(id)
    return true
  }

  /** 보관이 끝난 뒤에만 제거하고, 제거하지 못했으면 보관한 것을 지운다. */
  private async unregister(name: string, server: unknown, state: Kept['state']): Promise<void> {
    const lock = this.lockOf(name, server)
    if (lock) throw new Error(`${lock.reason} 바꿀 수 있는 곳: ${lock.where}`)
    await this.checkVersion()
    const shelf = this.needShelf()
    const kept = await shelf.keep(name, server as JsonObject, state)
    let code: number | undefined
    let failure: unknown
    try {
      code = (await this.run(['mcp', 'remove', name, '--scope', 'user'])).code
    } catch (error) {
      failure = error
    }
    // 여기서 읽지 못하면 제거됐는지 알 수 없으므로 보관한 것을 그대로 둔다.
    if ((await this.find(name)) === undefined) return
    await shelf.forget(kept.id)
    if (failure) throw failure
    if (code !== 0) throw new Error('Claude Code가 MCP를 제거하지 못했습니다.')
    throw new UnexpectedToolResult('Claude Code가 MCP를 제거했다고 답했지만 그대로 있습니다.')
  }

  /** 설정에 키가 있을 수 있어 명령줄에 쓰지 않고 표준 입력으로 넘긴다. */
  private async register(name: string, server: JsonObject, texts = KEPT_TEXTS): Promise<void> {
    const { code, stderr } = await this.run(['mcp', 'add-json', name, '-', '--scope', 'user'], JSON.stringify(server))
    const now = await this.find(name)
    if (now === undefined) {
      if (code === 0) throw new UnexpectedToolResult('Claude Code가 MCP를 등록했다고 답했지만 목록에 없습니다.')
      // 답에 설정 내용이 섞일 수 있어 그대로 옮기지 않는다.
      throw new Error(
        /inside a Claude Code session/i.test(stderr)
          ? 'Claude Code 세션 안에서 앱을 열어 MCP를 등록할 수 없습니다. 시작 메뉴에서 앱을 다시 여세요.'
          : texts.failed
      )
    }
    if (!isDeepStrictEqual(normal(now), normal(server))) {
      throw new UnexpectedToolResult(texts.changed)
    }
  }

  private lockOf(name: string, server: unknown): Lock | undefined {
    const reason = !this.shelf
      ? '이 PC에서 설정을 암호화할 수 없어 보기만 할 수 있습니다.'
      : problemOf(name, server)
    return reason ? { reason, where: 'Claude Code의 /mcp' } : undefined
  }

  /** 옛 버전에서 끄면 다시 켤 수 없으므로 끄기 전에 확인한다. */
  private async checkVersion(): Promise<void> {
    if (this.canRegister) return
    const { stdout } = await this.run(['--version'])
    const version = /(\d+)\.(\d+)\.(\d+)/.exec(stdout)?.slice(1).map(Number)
    const difference = version?.map((part, index) => part - STDIN_SINCE[index]!).find((part) => part !== 0) ?? 0
    if (!version || difference < 0) {
      throw new Error(`MCP를 추가하거나 끄거나 삭제하려면 Claude Code ${STDIN_SINCE.join('.')} 이상이 필요합니다. Claude Code를 업데이트하세요.`)
    }
    this.canRegister = true
  }

  private needShelf(): McpShelf {
    if (!this.shelf) throw new Error('이 PC에서 설정을 암호화할 수 없어 MCP는 보기만 할 수 있습니다.')
    return this.shelf
  }

  private async registered(): Promise<JsonObject> {
    const { mcpServers } = await readConfig(this.paths.state)
    return isObject(mcpServers) ? mcpServers : {}
  }

  private async find(name: string): Promise<unknown> {
    const servers = await this.registered()
    return Object.hasOwn(servers, name) ? servers[name] : undefined
  }
}

/** 껐다 켰을 때 설정이 달라질 수 있으면 그 이유 */
function problemOf(name: string, server: unknown): string | undefined {
  if (!NAME.test(name)) return 'Claude Code의 명령으로 다시 등록할 수 없는 이름입니다.'
  const type = isObject(server) ? (server['type'] ?? 'stdio') : undefined
  const keys = typeof type === 'string' && Object.hasOwn(KEPT_KEYS, type) ? KEPT_KEYS[type]! : undefined
  if (!isObject(server) || !keys) return '앱이 모르는 형식의 MCP입니다.'
  const oauth = server['oauth']
  const lost = [
    ...Object.keys(server).filter((key) => !keys.includes(key)),
    ...(isObject(oauth) ? Object.keys(oauth).filter((key) => !KEPT_OAUTH.includes(key)) : [])
  ]
  return lost.length > 0 ? `다시 켤 때 사라지는 설정이 있어 끌 수 없습니다: ${lost.join(', ')}.` : undefined
}

/** Claude Code가 등록하면서 뜻은 같게 바꿔 적는 것을 맞춘다. */
function normal(server: unknown): unknown {
  if (!isObject(server)) return server
  const type = server['type'] ?? 'stdio'
  if (type === 'stdio') return { ...server, type, args: server['args'] ?? [] }
  return { ...server, type: type === 'streamable-http' ? 'http' : type }
}

function itemOf(name: string, server: unknown, enabled: boolean, lock?: Lock): Found {
  const remote = isObject(server) && typeof server['url'] === 'string'
  const headers = remote && isObject(server['headers']) ? Object.keys(server['headers']) : []
  return {
    id: `mcp:${name}`,
    kind: 'mcp',
    name,
    description: '',
    enabled,
    source: addressOf(server),
    endpoint: endpointOf(server),
    lock,
    mayNeedLogin: (remote && !server['headersHelper'] && !headers.some((key) => key.toLowerCase() === 'authorization')) || undefined
  }
}

export function addressOf(server: unknown): string | undefined {
  if (!isObject(server)) return undefined
  if (typeof server['url'] === 'string') return withoutSecrets(server['url'])
  return typeof server['command'] === 'string' ? `${basename(server['command'])} 명령으로 실행` : undefined
}
