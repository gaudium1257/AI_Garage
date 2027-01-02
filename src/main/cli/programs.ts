import { execFile } from 'node:child_process'
import { delimiter, join } from 'node:path'
import { findWorkingClaude } from '../claude/cli'
import { claudeFolders, findOnPath } from '../on-path'
import { isObject } from '../safety/config-file'
import type { Running } from '../../shared/clis'
import { closeAll, usingGit } from './in-use'
import { runProgram, type CliResult } from '../run-program'

/** PC의 프로그램을 찾고 실행한다. 테스트에서는 가짜로 바꿔 끼운다. */
export interface Programs {
  find(command: string): Promise<string | undefined>
  run(path: string, args: string[], minutes?: number): Promise<CliResult>
  /** npm 저장소에 있는 최신 버전 */
  latest(npmPackage: string): Promise<string | undefined>
  /** `git.exe`가 있는 git의 파일을 쓰고 있는 프로그램 */
  usingGit(path: string): Promise<Running[]>
  /** 저장하지 않은 것이 있어도 닫는다. 사용자가 확인한 것만 넘긴다. */
  close(running: Running[]): Promise<void>
  /** 앱이 켜진 뒤에 설치한 것도 찾도록 PATH를 새로 읽는다. */
  refresh(): Promise<void>
}

/** PATH에 없을 수 있는 것. LibreOffice는 설치해도 PATH에 넣지 않는다. */
const EXTRA_FOLDERS: Record<string, () => string[]> = {
  claude: claudeFolders,
  soffice: () => [join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'LibreOffice', 'program')]
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>
const offline: Fetch = () => Promise.reject(new Error('연결 없음'))

export const realPrograms = (cwd: string, fetch = offline): Programs => ({
  find: async (command) =>
    (command === 'claude' ? await findWorkingClaude() : undefined) ??
    findOnPath(command, undefined, Object.hasOwn(EXTRA_FOLDERS, command) ? EXTRA_FOLDERS[command]!() : []),
  run: (path, args, minutes = 1) => runProgram(path, args, { cwd, minutes, who: '프로그램이' }),
  // `npm outdated -g`는 nvm처럼 설치 폴더가 링크면 새 버전이 없다고 답한다.
  latest: async (npmPackage) => {
    const response = await fetch(`https://registry.npmjs.org/${npmPackage}/latest`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
    const data: unknown = response.ok ? await response.json() : undefined
    return isObject(data) && typeof data['version'] === 'string' ? data['version'] : undefined
  },
  usingGit,
  close: closeAll,
  refresh: async () => {
    const saved = await savedPath().catch(() => '')
    const folders = [...saved.split(delimiter), ...(process.env['PATH'] ?? '').split(delimiter)].map((one) => one.trim()).filter(Boolean)
    process.env['PATH'] = [...new Map(folders.map((one) => [one.toLowerCase(), one])).values()].join(delimiter)
  }
})

/** Windows에 저장된 PATH. 켜져 있는 프로그램에는 바뀐 값이 전해지지 않는다. */
const savedPath = (): Promise<string> =>
  new Promise((resolve, reject) => {
    const script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 30_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)))
  })
