import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import { claudePaths } from '../src/main/claude/paths'
import { parseWinget } from '../src/main/cli/managers'
import { Garage } from '../src/main/garage'
import { mentionedTools } from '../src/main/install/scan'
import { Backups } from '../src/main/safety/backups'
import { fakeGitHub } from './fake-github'
import { fakeHome } from './fake-home'
import { fakePrograms, type FakePc } from './fake-programs'

const skill = (body: string) => `---\ndescription: x\n---\n${body}`

async function setup(skills: Record<string, string> = {}, pc?: Partial<FakePc>) {
  const root = await fakeHome({
    'settings.json': {}, '.claude.json': { mcpServers: { figma: { type: 'http', url: 'https://example.com' } } },
    ...Object.fromEntries(Object.entries(skills).map(([name, body]) => [`skills/${name}/SKILL.md`, skill(body)]))
  })
  const fake = fakePrograms(pc)
  const backups = new Backups(join(root, 'data/backups'))
  const claude = new ClaudeModule(claudePaths(root), async () => ({ code: 0, stdout: '[]', stderr: '' }), backups)
  const open = async () => {
    const garage = new Garage(claude, backups, join(root, 'data'), fakeGitHub({}).github, undefined, undefined, fake.programs)
    await garage.list()
    return garage
  }
  return { ...fake, root, open, garage: await open() }
}

it('어떤 언어의 winget 출력에서도 이름과 버전을 찾는다', () => {
  const text = [
    '이름                장치 ID              버전           사용 가능', '------------',
    'Python 3.14.3 (64-bit)      Python.Python.3.14     3.14.3     3.14.11', 'Python Launcher     Python.Launcher     < 3.14.7    3.15.3',
    '카카오톡    Kakao.KakaoTalk    26.11.0.5380', 'FFmpeg   Gyan.FFmpeg   9.0.2   9.1'
  ].join('\r\n')
  expect(parseWinget(text).map((one) => `${one.id} ${one.version}`)).toEqual([
    'Python.Python.3.14 3.14.3', 'Python.Launcher < 3.14.7', 'Kakao.KakaoTalk 26.11.0.5380', 'Gyan.FFmpeg 9.0.2'
  ])
})

it('설치한 방법과 버전, 없는 것을 구분한다', async () => {
  const { garage } = await setup({}, {
    commands: { winget: '1', npm: '11.0.0', git: '2.5.1', node: '26.1.0', vercel: '65.9.0' },
    winget: { 'Git.Git': '2.5.1.2', 'OpenJS.NodeJS.24': '24.18.0' }, npm: { vercel: '65.9.0' }
  })
  const { clis, problems } = await garage.listClis()
  const of = (command: string) => clis.find((cli) => cli.command === command)
  expect(problems).toEqual([])
  expect(of('git')).toMatchObject({ installed: true, version: '2.5.1', managed: true, package: { manager: 'winget', id: 'Git.Git' } })
  expect(of('vercel')).toMatchObject({ managed: true, package: { manager: 'npm', id: 'vercel' } })
  expect(of('node')).toMatchObject({ installed: true, version: '26.1.0', managed: false, package: undefined })
  expect(of('ffmpeg')).toMatchObject({ installed: false, version: undefined, package: { manager: 'winget', id: 'Gyan.FFmpeg' } })
})

it('패키지 관리자가 없거나 읽지 못해도 나머지를 보여 준다', async () => {
  const { garage, pc } = await setup({}, { commands: { git: '2.5.1' } })
  expect((await garage.listClis()).problems).toEqual([])
  pc.commands['winget'] = '1'
  pc.winget = new Proxy({}, { ownKeys: () => { throw new Error('고장') } })
  const report = await garage.listClis()
  expect(report.problems).toEqual([expect.stringContaining('winget 목록을 읽지 못해')])
  expect(report.clis.find((cli) => cli.command === 'git')?.installed).toBe(true)
})

it('스킬에 필요한 것을 추정하고, 사용자가 고친 것을 기억한다', async () => {
  const { garage, open } = await setup({
    video: '`ffprobe a.mp4` 다음 `ffmpeg -i a`\n`mcp__figma__get` `mcp__unity__run` `mcp__claude_ai_Gmail__send`', plain: '설명'
  })
  const { needs, clis } = await garage.listClis()
  expect(needs).toEqual({
    'skill:video': [
      { name: 'ffmpeg', kind: 'cli', missing: true, added: false }, { name: 'figma', kind: 'mcp', missing: false, added: false },
      { name: 'unity', kind: 'mcp', missing: true, added: false }
    ]
  })
  expect(clis.filter((cli) => cli.command === 'ffmpeg')).toHaveLength(1)

  await garage.setNeed('skill:video', 'ffmpeg', false)
  await garage.setNeed('skill:video', 'unity', false)
  await garage.setNeed('skill:plain', ' Typst.exe ', true)
  await garage.setNeed('skill:plain', 'npx', true)
  const again = await (await open()).listClis()
  expect(again.needs['skill:video']!.map((need) => need.name)).toEqual(['figma'])
  expect(again.needs['skill:plain']).toEqual([
    { name: 'typst', kind: 'cli', missing: true, added: true }, { name: 'node', kind: 'cli', missing: true, added: true }
  ])
  expect(again.clis.find((cli) => cli.command === 'typst')).toMatchObject({ installed: false, package: undefined })
  await garage.setNeed('skill:video', 'ffmpeg', true)
  expect((await garage.setNeed('skill:plain', 'typst', false))['skill:plain']!.map((need) => need.name)).toEqual(['node'])
  await expect(garage.setNeed('skill:plain', 'a & b', true)).rejects.toThrow('명령어 이름')
  await expect(garage.setNeed('skill:없음', 'git', true)).rejects.toThrow('찾지 못했습니다')
})

it('모르는 프로그램과 버전을 물을 수 없는 프로그램은 실행하지 않는다', async () => {
  const { garage, calls } = await setup({ a: '`soffice --convert a`' }, { commands: { soffice: '1', notepad: '1' } })
  await garage.setNeed('skill:a', 'notepad', true)
  const { clis } = await garage.listClis()
  expect(clis.filter((cli) => cli.group === 'used').map((cli) => [cli.command, cli.installed])).toEqual([['notepad', true], ['soffice', true]])
  expect(calls).toEqual([])
})

it('npm 대신 쓰는 도구와 Claude에 들어 있는 MCP는 필요한 것으로 보지 않는다', () => {
  expect(mentionedTools('`npm i x` `pnpm add x` `bun add x` `mcp__claude-in-chrome__find`')).toEqual({ cli: ['node'], mcp: [] })
  expect(mentionedTools('`pnpm add x`').cli).toEqual(['pnpm'])
})

it('빠르게 물으면 winget과 npm을 실행하지 않는다', async () => {
  const { garage, calls } = await setup({}, { commands: { winget: '1', npm: '1', git: '2.5.1' }, winget: { 'Git.Git': '2.5.1' } })
  const report = await garage.listClis(true)
  expect(report).toMatchObject({ complete: false, problems: [] })
  expect(report.clis.find((cli) => cli.command === 'git')).toMatchObject({ installed: true, version: '2.5.1' })
  expect(calls).toEqual(['git --version'])
})
