import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { atomicWrite } from '../safety/atomic-write'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'

/** Windows 계정으로 잠그고 푼다. 테스트에서는 가짜로 바꿔 끼운다. */
export interface Cipher {
  encrypt(text: string): string
  decrypt(text: string): string
}

export interface Kept {
  id: string
  name: string
  /** `off`는 꺼 둔 것, `deleted`는 휴지통에 있는 것 */
  state: 'off' | 'deleted'
  /** 삭제할 때 켜져 있었는지. 복구하면 그 상태로 돌아간다. */
  wasOn: boolean
  savedAt: string
  /** 암호화한 설정. 키가 들어 있을 수 있어 풀어 쓴 값은 저장하지 않는다. */
  sealed: string
}

/** 끄거나 삭제한 MCP의 설정을 암호화해 보관한다. */
export class McpShelf {
  constructor(
    private readonly file: string,
    private readonly cipher: Cipher
  ) {}

  /** 망가진 파일은 덮어쓰지 않도록 오류를 그대로 알린다. */
  async all(): Promise<Kept[]> {
    const { servers } = await readConfig(this.file)
    if (servers === undefined) return []
    if (!Array.isArray(servers) || !servers.every(isKept)) throw new Error('보관한 MCP 설정 파일의 형식이 예상과 다릅니다.')
    return servers
  }

  async off(name: string): Promise<Kept | undefined> {
    return (await this.all()).find((one) => one.state === 'off' && one.name === name)
  }

  async deleted(id: string): Promise<Kept | undefined> {
    return (await this.all()).find((one) => one.state === 'deleted' && one.id === id)
  }

  /** 쓰기 전과 쓴 뒤에 다시 풀어 원래와 같은지 확인한 뒤에만 끝낸다. */
  async keep(name: string, server: JsonObject, state: Kept['state']): Promise<Kept> {
    const kept: Kept = {
      id: randomUUID(), name, state, wasOn: true, savedAt: new Date().toISOString(),
      sealed: this.cipher.encrypt(JSON.stringify(server))
    }
    if (!isDeepStrictEqual(this.open(kept), server)) throw new Error('MCP 설정을 암호화하지 못해 멈췄습니다.')
    // 같은 이름으로 꺼 둔 옛 설정이 있으면 잃지 않도록 휴지통으로 보낸다.
    const others = (await this.all()).map((one) =>
      state === 'off' && one.state === 'off' && one.name === name ? { ...one, state: 'deleted' as const, wasOn: false } : one
    )
    await this.write([...others, kept])
    const written = (await this.all()).find((one) => one.id === kept.id)
    if (!written || !isDeepStrictEqual(this.open(written), server)) {
      throw new Error('MCP 설정을 안전하게 보관하지 못해 멈췄습니다.')
    }
    return kept
  }

  open(kept: Kept): JsonObject {
    let server: unknown
    try {
      server = JSON.parse(this.cipher.decrypt(kept.sealed))
    } catch {
      // 원래 오류에 설정 내용이 섞일 수 있어 옮기지 않는다.
    }
    if (!isObject(server)) throw new Error('보관한 MCP 설정을 풀지 못했습니다. 이 PC의 같은 Windows 계정에서만 풀 수 있습니다.')
    return server
  }

  async change(id: string, change: Partial<Pick<Kept, 'state' | 'wasOn' | 'savedAt'>>): Promise<void> {
    await this.write((await this.all()).map((one) => (one.id === id ? { ...one, ...change } : one)))
  }

  async forget(id: string): Promise<void> {
    await this.write((await this.all()).filter((one) => one.id !== id))
  }

  private write(servers: Kept[]): Promise<void> {
    return atomicWrite(this.file, JSON.stringify({ servers }, null, 2) + '\n')
  }
}

const isKept = (value: unknown): value is Kept =>
  isObject(value) &&
  ['id', 'name', 'savedAt', 'sealed'].every((key) => typeof value[key] === 'string') &&
  (value['state'] === 'off' || value['state'] === 'deleted') &&
  typeof value['wasOn'] === 'boolean'
