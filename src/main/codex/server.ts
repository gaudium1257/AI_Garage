import { spawn } from 'node:child_process'
import { findOnPath } from '../on-path'
import { isObject, type JsonObject } from '../safety/config-file'

/** Codex에 하는 요청. 실패하면 `CodexRefusal` */
export type AskCodex = (method: string, params?: JsonObject) => Promise<JsonObject>

/** Codex를 켜고 일을 마치면 끈다. 테스트에서는 가짜로 바꿔 끼운다. Codex가 없으면 null */
export type WithCodex = <T>(work: (ask: AskCodex) => Promise<T>) => Promise<T | null>

/** Codex가 요청을 거절했다. 답에 설정 파일의 키가 섞일 수 있어 그 내용은 옮기지 않는다. */
export class CodexRefusal extends Error {}

const SECONDS = 60

export const findCodex = (): Promise<string | undefined> => findOnPath('codex', ['.exe', '.cmd'])

/** Codex의 공식 통로인 `codex app-server`와 JSON을 한 줄씩 주고받는다. */
export const codexServer =
  (cwd: string, environment: NodeJS.ProcessEnv = {}): WithCodex =>
  async (work) => {
    const path = await findCodex()
    if (!path) return null
    const script = path.toLowerCase().endsWith('.cmd')
    const child = spawn(
      script ? (process.env['ComSpec'] ?? 'cmd.exe') : path,
      script ? ['/d', '/s', '/c', `""${path}" app-server"`] : ['app-server'],
      { cwd, env: { ...process.env, ...environment }, windowsHide: true, windowsVerbatimArguments: script, stdio: ['pipe', 'pipe', 'ignore'] }
    )
    const waiting = new Map<number, { resolve(answer: JsonObject): void; reject(error: Error): void }>()
    let stopped: Error | undefined
    const stop = (error: Error) => {
      stopped ??= error
      for (const { reject } of waiting.values()) reject(stopped)
      waiting.clear()
    }
    const exited = new Promise<void>((resolve) => child.once('close', () => resolve()))
    child.once('error', () => stop(new Error('Codex를 실행하지 못했습니다.')))
    child.once('close', () => stop(new Error('Codex가 답하기 전에 끝났습니다. Codex를 업데이트해 보세요.')))
    child.stdin.on('error', () => undefined)

    let rest = ''
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      const lines = (rest + text).split('\n')
      rest = lines.pop()!
      for (const line of lines) {
        const answer = parse(line)
        const one = typeof answer['id'] === 'number' ? waiting.get(answer['id']) : undefined
        if (!one) continue
        waiting.delete(answer['id'] as number)
        if (isObject(answer['result'])) one.resolve(answer['result'])
        else one.reject(new CodexRefusal('Codex가 요청을 거절했습니다.'))
      }
    })

    let last = 0
    const ask: AskCodex = (method, params = {}) =>
      new Promise((resolve, reject) => {
        if (stopped) return reject(stopped)
        const id = ++last
        waiting.set(id, { resolve, reject })
        child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
      })
    const timer = setTimeout(() => stop(new Error(`Codex가 ${SECONDS}초 안에 답하지 않았습니다.`)), SECONDS * 1000)
    try {
      await ask('initialize', { clientInfo: { name: 'ai_garage', title: 'AI Garage', version: '1' } })
      child.stdin.write('{"method":"initialized"}\n')
      return await work(ask)
    } finally {
      clearTimeout(timer)
      child.stdin.end()
      const late = setTimeout(() => {
        // `.cmd`로 켠 것은 그 아래에서 도는 Codex까지 함께 끈다.
        if (child.pid) spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill())
      }, 5000)
      void exited.then(() => clearTimeout(late))
    }
  }

function parse(line: string): JsonObject {
  try {
    const data: unknown = JSON.parse(line)
    return isObject(data) ? data : {}
  } catch {
    return {}
  }
}
