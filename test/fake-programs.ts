import { runningKey, type Running } from '../src/shared/clis'
import type { Programs } from '../src/main/cli/programs'

export interface FakePc {
  /** 명령어와 버전 */
  commands: Record<string, string>
  winget: Record<string, string>
  npm: Record<string, string>
  /** 설치하면 생기는 명령어와, 저장소에 있는 패키지 */
  store: Record<string, { command: string; version: string }>
}

/** 가짜 PC. 실제 프로그램을 찾거나 실행하지 않는다. */
export function fakePrograms(start: Partial<FakePc> = {}) {
  const pc: FakePc = { commands: { winget: '1', npm: '11.0.0' }, winget: {}, npm: {}, store: {}, ...start }
  const control = { fail: false, appears: true, stuck: false }
  /** git을 쓰고 있는 프로그램 */
  const running: Running[] = []
  const calls: string[] = []
  const programs: Programs = {
    latest: async (id) => {
      calls.push(`latest ${id}`)
      if (control.fail) throw new Error('연결 없음')
      return pc.store[id]?.version
    },
    usingGit: async () => [...running],
    close: async (ones) => {
      calls.push(`닫기 ${ones.map(runningKey).join()}`)
      if (!control.stuck) running.splice(0, running.length, ...running.filter((one) => !ones.some((other) => other.id === one.id)))
    },
    refresh: async () => void calls.push('PATH 새로 읽기'),
    find: async (command) => (Object.hasOwn(pc.commands, command) ? `C:\\fake\\${command}.exe` : undefined),
    run: async (path, args) => {
      const command = /(\w[\w.-]*)\.exe$/.exec(path)![1]!
      calls.push([command, ...args].join(' '))
      const reply = (stdout: string, code = 0) => ({ code, stdout, stderr: '' })
      if (command === 'winget' && args[0] === 'list') {
        return reply(['이름    장치 ID    버전', '-----', ...Object.entries(pc.winget).map(([id, version]) => `어떤 앱 1.0 (x64)   ${id}   ${version}   ${pc.store[id] && pc.store[id].version !== version ? pc.store[id].version : ''}`)].join('\r\n'))
      }
      if (command === 'npm' && args[0] === 'ls') {
        return reply(JSON.stringify({ dependencies: Object.fromEntries(Object.entries(pc.npm).map(([id, version]) => [id, { version }])) }), 1)
      }
      if (command === 'winget' || command === 'npm') {
        const id = command === 'npm' ? args[args[0] === 'view' ? 1 : 2]!.replace(/(?<=.)@latest$/, '') : args[args.indexOf('--id') + 1]!
        const found = pc.store[id]
        if (['show', 'view'].includes(args[0]!)) return reply('', found ? 0 : 1)
        if (control.fail || !found) return { code: 1603, stdout: '   - \r 10%\r\n설치 관리자가 실패했습니다. 종료 코드: 1603\r\n\r\n', stderr: 'npm error code E404\nnpm error 찾을 수 없음\n' }
        if (args[0] !== 'uninstall') {
          pc[command][id] = found.version
          if (control.appears) pc.commands[found.command] = found.version
        } else {
          delete pc[command][id]
          if (control.appears) delete pc.commands[found.command]
        }
        return reply('')
      }
      return reply(`${command} version ${pc.commands[command]}\n`)
    }
  }
  return { programs, pc, calls, control, running }
}
