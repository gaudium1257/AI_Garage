import { open, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { claudeFolders, findOnPath } from '../on-path'
import { runProgram, type CliResult } from '../run-program'
import { errorCode } from '../safety/atomic-write'
import { isObject, type JsonObject } from '../safety/config-file'
import type { PendingCommand } from '../tool-module'

export type { CliResult }

/** `input`은 명령에 넣어 줄 글. 테스트에서는 가짜로 바꿔 끼운다. */
export type RunClaude = (args: string[], input?: string) => Promise<CliResult>

/** `--json` 답은 한 줄이고, 앞에 사람이 읽는 글이 올 수 있다. */
export function answerOf(result: CliResult): JsonObject {
  const line = result.stdout.split('\n').findLast((text) => text.startsWith('{'))
  try {
    const answer: unknown = JSON.parse(line ?? '')
    return isObject(answer) ? answer : {}
  } catch {
    return {}
  }
}

/** 사용자가 허락해야 하는 명령이 있어 멈췄으면 그 명령 */
export function pendingCommand(result: CliResult): PendingCommand | null {
  const shown = answerOf(result)['shownCommand']
  return isObject(shown) && typeof shown['command'] === 'string' && typeof shown['sha256'] === 'string'
    ? { command: shown['command'], approval: shown['sha256'] }
    : null
}

export function failureOf(result: CliResult, fallback: string): string {
  const message = answerOf(result)['message']
  return typeof message === 'string' ? `Claude Code의 답: ${message}` : `Claude Code가 ${fallback}`
}

/** 도구, 스킬, MCP, 사용자 설정을 모두 끈다. 외부에서 온 글을 넣어도 아무것도 실행할 수 없다. */
export const TEXT_ONLY = [
  '-p', '--tools', '', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands',
  '--no-session-persistence', '--model', 'haiku'
]

/** 로그인하지 않았거나 로그인이 만료됐을 때 Claude Code가 하는 답 */
const SIGNED_OUT = /failed to authenticate|not logged in|please run \/login/i

export async function askClaude(run: RunClaude, prompt: string): Promise<string> {
  const result = await run([...TEXT_ONLY, '--output-format', 'json'], prompt)
  const answer = answerOf(result)
  const text = answer['result']
  if (result.code === 0 && answer['is_error'] !== true && typeof text === 'string') return text
  if (typeof text === 'string' && SIGNED_OUT.test(text)) {
    throw new Error('Claude Code의 로그인이 풀렸습니다. 터미널에서 claude auth login을 실행해 다시 로그인하세요.')
  }
  throw new Error(typeof text === 'string' && text ? `Claude Code의 답: ${text.slice(0, 200)}` : 'Claude Code가 답하지 못했습니다.')
}

/**
 * npm 설치가 중간에 끊기면 실행할 파일 없이 `claude.cmd`만 남는다.
 * 설치 스크립트가 막히면 `claude.exe` 자리에 안내문만 남는다. 둘 다 건너뛴다.
 */
async function hasProgram(path: string): Promise<boolean> {
  if (!path.endsWith('.cmd')) return canRun(path)
  const text = await readFile(path, 'utf8').catch(() => '')
  const program = [...text.matchAll(/"%(?:dp0%|~dp0)\\([^"]+)"/g)].at(-1)?.[1]
  return !program || canRun(join(dirname(path), program))
}

/** Windows의 실행 파일은 `MZ`로 시작한다. 열 수 없는 것은 깨졌다고 보지 않는다. */
async function canRun(path: string): Promise<boolean> {
  try {
    const file = await open(path)
    try {
      const { buffer } = await file.read(Buffer.alloc(2), 0, 2, 0)
      return !/\.exe$/i.test(path) || buffer.toString('latin1') === 'MZ'
    } finally {
      await file.close()
    }
  } catch (error) {
    return errorCode(error) !== 'ENOENT'
  }
}

export const findWorkingClaude = (): Promise<string | undefined> =>
  findOnPath('claude', ['.exe', '.cmd'], claudeFolders(), hasProgram)

export async function findClaude(): Promise<string> {
  const path = await findWorkingClaude()
  if (path) return path
  const broken = await findOnPath('claude', ['.exe', '.cmd'], claudeFolders())
  if (broken) throw new Error(`Claude Code의 실행 파일이 없습니다. 다시 설치하세요: ${broken}`)
  throw new Error('이 PC에 Claude Code가 없습니다. 설치됨 화면의 안내를 따라 먼저 설치하세요.')
}

/** 프로젝트 설정이 섞이지 않도록 프로젝트가 아닌 폴더(`cwd`)에서 실행한다. */
export const claudeRunner = (cwd: string): RunClaude => async (args, input) =>
  runProgram(await findClaude(), args, { cwd, input, minutes: input === undefined ? 1 : 5, who: 'Claude Code가' })
