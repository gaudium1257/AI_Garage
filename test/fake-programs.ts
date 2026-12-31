import type { Programs } from '../src/main/cli/programs'

export interface FakePc {
  /** 명령어와 버전 */
  commands: Record<string, string>
  winget: Record<string, string>
  npm: Record<string, string>
}

/** 가짜 PC. 실제 프로그램을 찾거나 실행하지 않는다. */
export function fakePrograms(start: Partial<FakePc> = {}) {
  const pc: FakePc = { commands: { winget: '1', npm: '11.0.0' }, winget: {}, npm: {}, ...start }
  const calls: string[] = []
  const programs: Programs = {
    find: async (command) => (Object.hasOwn(pc.commands, command) ? `C:\\fake\\${command}.exe` : undefined),
    run: async (path, args) => {
      const command = /(\w[\w.-]*)\.exe$/.exec(path)![1]!
      calls.push([command, ...args].join(' '))
      const reply = (stdout: string, code = 0) => ({ code, stdout, stderr: '' })
      if (command === 'winget' && args[0] === 'list') {
        return reply(['이름    장치 ID    버전', '-----', ...Object.entries(pc.winget).map(([id, version]) => `어떤 앱 1.0 (x64)   ${id}   ${version}`)].join('\r\n'))
      }
      if (command === 'npm' && args[0] === 'ls') {
        return reply(JSON.stringify({ dependencies: Object.fromEntries(Object.entries(pc.npm).map(([id, version]) => [id, { version }])) }), 1)
      }
      return reply(`${command} version ${pc.commands[command]}\n`)
    }
  }
  return { programs, pc, calls }
}
