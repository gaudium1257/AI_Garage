import { execFile } from 'node:child_process'
import { delimiter, join } from 'node:path'
import { findOnPath } from '../on-path'
import { runProgram, type CliResult } from '../run-program'

/** PC의 프로그램을 찾고 실행한다. 테스트에서는 가짜로 바꿔 끼운다. */
export interface Programs {
  find(command: string): Promise<string | undefined>
  run(path: string, args: string[], minutes?: number): Promise<CliResult>
  /** 앱이 켜진 뒤에 설치한 것도 찾도록 PATH를 새로 읽는다. */
  refresh(): Promise<void>
}

/** LibreOffice는 설치해도 PATH에 넣지 않아, 정해진 설치 폴더도 본다. */
const EXTRA_FOLDERS: Record<string, string[]> = {
  soffice: [join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'LibreOffice', 'program')]
}

export const realPrograms = (cwd: string): Programs => ({
  find: (command) => findOnPath(command, undefined, Object.hasOwn(EXTRA_FOLDERS, command) ? EXTRA_FOLDERS[command] : []),
  run: (path, args, minutes = 1) => runProgram(path, args, { cwd, minutes, who: '프로그램이' }),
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
