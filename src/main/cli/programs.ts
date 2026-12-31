import { join } from 'node:path'
import { findOnPath } from '../on-path'
import { runProgram, type CliResult } from '../run-program'

/** PC의 프로그램을 찾고 실행한다. 테스트에서는 가짜로 바꿔 끼운다. */
export interface Programs {
  find(command: string): Promise<string | undefined>
  run(path: string, args: string[], minutes?: number): Promise<CliResult>
}

/** LibreOffice는 설치해도 PATH에 넣지 않아, 정해진 설치 폴더도 본다. */
const EXTRA_FOLDERS: Record<string, string[]> = {
  soffice: [join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'LibreOffice', 'program')]
}

export const realPrograms = (cwd: string): Programs => ({
  find: (command) => findOnPath(command, undefined, Object.hasOwn(EXTRA_FOLDERS, command) ? EXTRA_FOLDERS[command] : []),
  run: (path, args, minutes = 1) => runProgram(path, args, { cwd, minutes, who: '프로그램이' })
})
