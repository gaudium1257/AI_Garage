import { execFile } from 'node:child_process'

export interface CliResult {
  code: number
  stdout: string
  stderr: string
}

const SAFE_ARGUMENT = /^[\w@.:/+-]*$/
const MINUTE = 60_000

/** 프로그램을 실행하고 끝날 때까지 기다린다. `who`는 오류 문구에 쓸 이름 */
export async function runProgram(
  path: string,
  args: string[],
  { cwd, minutes, who, input }: { cwd: string; minutes: number; who: string; input?: string }
): Promise<CliResult> {
  // `.cmd`는 cmd.exe를 거치므로, 명령으로 해석될 글자를 미리 막는다.
  for (const arg of args) {
    if (!SAFE_ARGUMENT.test(arg)) throw new Error(`명령에 쓸 수 없는 이름입니다: ${arg}`)
  }
  const script = /\.(cmd|bat)$/i.test(path)
  const [file, all] = script
    ? [process.env['ComSpec'] ?? 'cmd.exe', ['/d', '/s', '/c', `""${path}" ${args.map((arg) => arg || '""').join(' ')}"`]]
    : [path, args]
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      all,
      { cwd, windowsHide: true, timeout: minutes * MINUTE, maxBuffer: 32 * 1024 * 1024, windowsVerbatimArguments: script },
      (error, stdout, stderr) => {
        if (error?.killed) reject(new Error(`${who} ${minutes}분 안에 응답하지 않았습니다.`))
        else if (error && typeof error.code !== 'number') reject(error)
        else resolve({ code: Number(error?.code ?? 0), stdout, stderr })
      }
    )
    // 명령이 입력을 읽지 않고 끝나도 앱이 멈추지 않게 한다. 실패는 종료 코드로 안다.
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(input)
  })
}
