import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { findClaude } from '../src/main/claude/cli'
import { realPrograms } from '../src/main/cli/programs'
import { fakeHome } from './fake-home'

// 이 PC에 설치된 Claude Code를 찾지 않도록 사용자 폴더도 가짜로 바꾼다.
vi.mock('node:os', async (original) => ({ ...(await original<typeof import('node:os')>()), homedir: vi.fn() }))

const NATIVE = '@ECHO off\r\n"%dp0%\\node_modules\\claude-code\\bin\\claude.exe"   %*\r\n'
const SCRIPT = 'IF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\n"%_prog%"  "%dp0%\\node_modules\\claude-code\\cli.js" %*\r\n'

async function setup(files: Record<string, string>) {
  const root = await fakeHome(files)
  vi.mocked(homedir).mockReturnValue(join(root, 'home'))
  vi.stubEnv('PATH', [join(root, 'first'), join(root, 'second')].join(delimiter))
  return root
}

it.each([
  ['실행 파일', NATIVE, 'bin/claude.exe'],
  ['스크립트', SCRIPT, 'cli.js']
])('%s이 사라진 claude.cmd는 건너뛰고 다음 것을 쓴다', async (_, cmd, program) => {
  const root = await setup({
    'first/claude.cmd': cmd,
    'second/claude.cmd': cmd,
    [`second/node_modules/claude-code/${program}`]: 'MZ'
  })
  expect(await findClaude()).toBe(join(root, 'second', 'claude.cmd'))
})

it('실행 파일 자리에 안내문만 있는 것은 건너뛰고 다음 것을 쓴다', async () => {
  const notice = 'echo "Error: claude native binary not installed."'
  const root = await setup({
    'first/claude.cmd': NATIVE,
    'first/node_modules/claude-code/bin/claude.exe': notice,
    'second/claude.cmd': NATIVE,
    'second/node_modules/claude-code/bin/claude.exe': 'MZ'
  })
  const path = join(root, 'second', 'claude.cmd')
  expect(await findClaude()).toBe(path)
  expect(await realPrograms(root).find('claude')).toBe(path)

  const only = await setup({ 'first/claude.exe': notice })
  await expect(findClaude()).rejects.toThrow(`다시 설치하세요: ${join(only, 'first', 'claude.exe')}`)
  expect(await realPrograms(only).find('claude')).toBe(join(only, 'first', 'claude.exe'))
})

it('쓸 수 있는 것이 없으면 이유를 구분해서 알린다', async () => {
  const root = await setup({ 'first/claude.cmd': NATIVE })
  await expect(findClaude()).rejects.toThrow(`다시 설치하세요: ${join(root, 'first', 'claude.cmd')}`)
  await setup({})
  await expect(findClaude()).rejects.toThrow('Claude Code가 없습니다')
})

it('공식 설치 프로그램이 넣은 것은 PATH에 없어도 CLI 목록과 실행에서 똑같이 찾는다', async () => {
  const root = await setup({ 'home/.local/bin/claude.exe': 'MZ' })
  const path = join(root, 'home', '.local', 'bin', 'claude.exe')
  expect(await findClaude()).toBe(path)
  expect(await realPrograms(root).find('claude')).toBe(path)
})
