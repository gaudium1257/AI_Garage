import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export interface CliResult {
  code: number
  stdout: string
  stderr: string
}

/** 테스트에서는 가짜로 바꿔 끼운다. */
export type RunClaude = (args: string[]) => Promise<CliResult>

const SAFE_ARGUMENT = /^[\w@.:/-]+$/

async function findClaude(): Promise<string> {
  const folders = (process.env['PATH'] ?? '').split(delimiter).filter(Boolean)
  folders.push(join(homedir(), '.local', 'bin'))
  for (const name of ['claude.exe', 'claude.cmd']) {
    for (const folder of folders) {
      const path = join(folder, name)
      if (await access(path).then(() => true, () => false)) return path
    }
  }
  throw new Error('Claude Code를 찾지 못했습니다. 설치되어 있는지 확인하세요.')
}

/** 프로젝트 설정이 섞이지 않도록 프로젝트가 아닌 폴더(`cwd`)에서 실행한다. */
export function claudeRunner(cwd: string): RunClaude {
  return async (args) => {
    // npm으로 설치한 claude.cmd는 cmd.exe를 거치므로, 명령으로 해석될 글자를 미리 막는다.
    for (const arg of args) {
      if (!SAFE_ARGUMENT.test(arg)) throw new Error(`명령에 쓸 수 없는 이름입니다: ${arg}`)
    }
    const path = await findClaude()
    const [file, all] = path.endsWith('.cmd')
      ? [process.env['ComSpec'] ?? 'cmd.exe', ['/d', '/s', '/c', `""${path}" ${args.join(' ')}"`]]
      : [path, args]
    return new Promise((resolve, reject) => {
      const child = execFile(
        file,
        all,
        {
          cwd,
          windowsHide: true,
          timeout: 60_000,
          maxBuffer: 32 * 1024 * 1024,
          windowsVerbatimArguments: path.endsWith('.cmd')
        },
        (error, stdout, stderr) => {
          if (error?.killed) reject(new Error('Claude Code가 1분 안에 응답하지 않았습니다.'))
          else if (error && typeof error.code !== 'number') reject(error)
          else resolve({ code: Number(error?.code ?? 0), stdout, stderr })
        }
      )
      child.stdin?.end()
    })
  }
}
