import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import { claudePaths } from '../src/main/claude/paths'
import { isNewer, parseWinget } from '../src/main/cli/managers'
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
    '카카오톡    Kakao.KakaoTalk    26.11.0.5380', 'FFmpeg   Gyan.FFmpeg   9.0.2   9.1',
    'Zoom Workplace   Zoom.Zoom.EXE    7.2.5 (51704)    7.3.0 (55624)'
  ].join('\r\n')
  expect(parseWinget(text).map((one) => `${one.id} ${one.version}${one.latest ? ` → ${one.latest}` : ''}`)).toEqual([
    'Python.Python.3.14 3.14.3 → 3.14.11', 'Python.Launcher < 3.14.7 → 3.15.3', 'Kakao.KakaoTalk 26.11.0.5380', 'Gyan.FFmpeg 9.0.2 → 9.1',
    'Zoom.Zoom.EXE 7.2.5 → 7.3.0'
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

const FFMPEG = { manager: 'winget', id: 'Gyan.FFmpeg' } as const
const VERCEL = { manager: 'npm', id: 'vercel' } as const
const store = {
  'Gyan.FFmpeg': { command: 'ffmpeg', version: '9.1' }, 'Typst.Typst': { command: 'typst', version: '0.15.0' }, vercel: { command: 'vercel', version: '65.9.0' }
}

it('없는 것을 설치하고 지우며, 기록에 남긴다', async () => {
  const { garage, calls } = await setup({ video: '`ffmpeg -i a`' }, { store })
  expect(await garage.changeCli('ffmpeg', 'install', FFMPEG)).toBe('')
  expect(calls).toContain('winget install --id Gyan.FFmpeg --exact --source winget --accept-source-agreements --accept-package-agreements --disable-interactivity')
  expect(calls.at(-1)).toBe('PATH 새로 읽기')
  const { clis, needs } = await garage.listClis()
  expect(clis.find((cli) => cli.command === 'ffmpeg')).toMatchObject({ installed: true, version: '9.1', managed: true })
  expect(needs['skill:video']![0]!.missing).toBe(false)
  await expect(garage.changeCli('ffmpeg', 'install', FFMPEG)).rejects.toThrow('이미 설치되어')

  await garage.changeCli('vercel', 'install', VERCEL)
  await garage.changeCli('vercel', 'remove', VERCEL)
  expect(calls).toEqual(expect.arrayContaining(['npm install --global vercel', 'npm uninstall --global vercel']))
  expect((await garage.listHistory()).map((entry) => [entry.kind, entry.name, entry.action, entry.undoable])).toEqual([
    ['cli', 'vercel', 'remove', false], ['cli', 'vercel', 'install', false], ['cli', 'ffmpeg', 'install', false]
  ])
})

it('실패하면 이유를 알리고 기록하지 않으며, 다시 할 수 있다', async () => {
  const { garage, control } = await setup({}, { store })
  control.fail = true
  await expect(garage.changeCli('ffmpeg', 'install', FFMPEG)).rejects.toThrow('winget의 답: 설치 관리자가 실패했습니다. 종료 코드: 1603')
  await expect(garage.changeCli('vercel', 'install', VERCEL)).rejects.toThrow('npm의 답: 찾을 수 없음')
  expect(await garage.listHistory()).toEqual([])
  control.fail = false
  await garage.changeCli('ffmpeg', 'install', FFMPEG)
})

it('관리하지 않는 것과 claude는 지우지 않고, 하고 있는 것을 또 하지 않는다', async () => {
  const { garage, calls } = await setup({}, {
    commands: { winget: '1', npm: '1', git: '2.5.1', claude: '2.1.346' }, npm: { '@anthropic-ai/claude-code': '2.1.346' }, store
  })
  await expect(garage.changeCli('git', 'remove', { manager: 'winget', id: 'Git.Git' })).rejects.toThrow('앱에서 바꿀 수 없습니다')
  await expect(garage.changeCli('claude', 'remove', { manager: 'npm', id: '@anthropic-ai/claude-code' })).rejects.toThrow('바꾸지 않습니다')
  await expect(garage.changeCli('모름', 'install', FFMPEG)).rejects.toThrow('설치 방법을 모릅니다')
  expect(calls.filter((call) => /install/.test(call))).toEqual([])
  await expect(garage.changeCli('ffmpeg', 'install', VERCEL)).rejects.toThrow('설치 방법이 바뀌었습니다')
  expect(calls.filter((call) => /install/.test(call))).toEqual([])
  const first = garage.changeCli('ffmpeg', 'install', FFMPEG)
  await expect(garage.changeCli('ffmpeg', 'install', FFMPEG)).rejects.toThrow('이미 설치하거나 삭제하는 중')
  await first
})

it('하나를 설치하는 동안 다른 것도 설치하고, npm은 한 번에 하나씩만 한다', async () => {
  const { garage, programs, pc } = await setup({}, { store: { ...store, pnpm: { command: 'pnpm', version: '1' }, bun: { command: 'bun', version: '1' } } })
  const real = programs.run
  const running = new Set<string>()
  const together: string[][] = []
  let open = () => {}
  const wall = new Promise<void>((resolve) => (open = resolve))
  programs.run = async (path, args, minutes) => {
    if (args[0] !== 'install') return real(path, args, minutes)
    const id = args.find((arg) => pc.store[arg])!
    running.add(id)
    together.push([...running])
    await wall
    try {
      return await real(path, args, minutes)
    } finally {
      running.delete(id)
    }
  }
  await garage.addCli('tool-a', { manager: 'npm', id: 'pnpm' })
  await garage.addCli('tool-b', { manager: 'npm', id: 'bun' })
  const all = Promise.all([
    garage.changeCli('ffmpeg', 'install', FFMPEG), garage.changeCli('tool-a', 'install', { manager: 'npm', id: 'pnpm' }),
    garage.changeCli('tool-b', 'install', { manager: 'npm', id: 'bun' })
  ])
  await expect.poll(() => running.size).toBe(2)
  expect(running).toContain(FFMPEG.id)
  open()
  await all
  expect(together.every((ids) => !(ids.includes('pnpm') && ids.includes('bun')))).toBe(true)
  expect(pc.npm).toEqual({ pnpm: '1', bun: '1' })
  expect((await garage.listHistory()).filter((entry) => entry.action === 'install')).toHaveLength(3)
})

it('명령어가 바로 보이지 않거나 다른 설치본이 남으면 알려 준다', async () => {
  const { garage, control } = await setup({}, { store })
  control.appears = false
  expect(await garage.changeCli('ffmpeg', 'install', FFMPEG)).toContain('다시 시작')
  control.appears = true
  await garage.changeCli('vercel', 'install', VERCEL)
  control.appears = false
  expect(await garage.changeCli('vercel', 'remove', VERCEL)).toContain('남아 있어')
})

it('패키지 관리자가 없으면 얻는 방법을 알린다', async () => {
  const { garage } = await setup({}, { commands: { npm: '1' }, store })
  await expect(garage.changeCli('ffmpeg', 'install', FFMPEG)).rejects.toThrow('앱 설치 관리자')
  const { clis } = await garage.listClis()
  // winget이 없으면 npm으로 설치할 수 있는 방법을 고른다.
  expect(clis.find((cli) => cli.command === 'codex')?.package).toEqual({ manager: 'npm', id: '@openai/codex' })
})

it('목록에 없는 프로그램을 확인한 뒤 더하고 뺀다', async () => {
  const { garage, open, calls } = await setup({}, { store })
  await garage.addCli('Typst', { manager: 'winget', id: ' Typst.Typst ' })
  expect(calls.some((call) => call.startsWith('winget install'))).toBe(false)
  const again = await open()
  await again.changeCli('typst', 'install', { manager: 'winget', id: 'Typst.Typst' })
  const of = async () => (await again.listClis()).clis.find((cli) => cli.command === 'typst')
  expect(await of()).toMatchObject({ group: 'added', installed: true, managed: true, version: '0.15.0' })
  await again.dropCli('typst')
  expect(await of()).toBeUndefined()
  await expect(garage.addCli('npx', { manager: 'npm', id: 'x' })).rejects.toThrow('이미 목록에')
  await expect(garage.addCli('x', { manager: 'npm', id: 'none' })).rejects.toThrow('찾지 못했습니다')
  await expect(garage.addCli('x', { manager: 'npm', id: '--version' })).rejects.toThrow('올바르지 않습니다')
  await expect(garage.addCli('x', { manager: 'winget', id: 'a.b & calc' })).rejects.toThrow('올바르지 않습니다')
})

it('패키지 목록은 겹쳐 묻지 않고, 바뀌었을 때만 다시 읽는다', async () => {
  const { garage, calls } = await setup({}, { store })
  const reads = () => calls.filter((call) => call.startsWith('winget list')).length
  await Promise.all([garage.listClis(), garage.listClis()])
  expect(reads()).toBe(1)
  expect((await garage.listClis(true)).complete).toBe(true)
  await garage.changeCli('ffmpeg', 'install', FFMPEG)
  expect((await garage.listClis(true)).complete).toBe(false)
  expect(reads()).toBe(1)
  await garage.listClis()
  await garage.changeCli('ffmpeg', 'remove', FFMPEG)
  expect(reads()).toBe(2)
})

const old = () => ({
  commands: { winget: '1', npm: '1', ffmpeg: '9.0.2', vercel: '65.9.0', claude: '2.1.1' }, winget: { 'Gyan.FFmpeg': '9.0.2' },
  npm: { vercel: '65.9.0', '@anthropic-ai/claude-code': '2.1.1' },
  store: { 'Gyan.FFmpeg': { command: 'ffmpeg', version: '9.1' }, vercel: { command: 'vercel', version: '66.0.0' }, '@anthropic-ai/claude-code': { command: 'claude', version: '2.2.0' } }
})

it('새 버전을 알리고, 확인한 것만 업데이트한다. claude는 안내만 한다', async () => {
  const { garage, calls } = await setup({}, old())
  const latest = async () => Object.fromEntries((await garage.listClis()).clis.filter((cli) => cli.installed).map((cli) => [cli.command, cli.latest]))
  expect(await latest()).toEqual({ claude: '2.2.0', ffmpeg: '9.1', vercel: '66.0.0' })
  await garage.changeCli('ffmpeg', 'update', FFMPEG)
  await garage.changeCli('vercel', 'update', VERCEL)
  expect(calls).toEqual(expect.arrayContaining([
    'winget upgrade --id Gyan.FFmpeg --exact --source winget --accept-source-agreements --accept-package-agreements --disable-interactivity', 'npm install --global vercel@latest'
  ]))
  // 하루가 지나지 않아 npm에 다시 묻지 않아도, 방금 업데이트한 것은 새 버전이 있다고 하지 않는다.
  expect(await latest()).toEqual({ claude: '2.2.0', ffmpeg: undefined, vercel: undefined })
  await expect(garage.changeCli('ffmpeg', 'update', FFMPEG)).rejects.toThrow('새 버전이 없습니다')
  await expect(garage.changeCli('claude', 'update', { manager: 'npm', id: '@anthropic-ai/claude-code' })).rejects.toThrow('claude update')
  expect((await garage.listHistory()).map((entry) => entry.action)).toEqual(['update', 'update'])
})

it('npm에는 하루에 한 번만 묻고, 묻지 못하면 전에 받은 답을 쓴다', async () => {
  const { garage, open, calls, control, pc } = await setup({}, old())
  const asked = () => calls.filter((call) => call === 'latest vercel').length
  const vercel = async (of: Garage, checkNow = false) => (await of.listClis(false, checkNow)).clis.find((cli) => cli.command === 'vercel')?.latest
  pc.npm['내-비공개-패키지'] = '1.0.0'
  await vercel(garage)
  expect(calls.filter((call) => call.startsWith('latest')).sort()).toEqual(['latest @anthropic-ai/claude-code', 'latest vercel'])
  const again = await open()
  expect(await vercel(again)).toBe('66.0.0')
  expect(asked()).toBe(1)
  control.fail = true
  expect(await vercel(again, true)).toBe('66.0.0')
  expect(asked()).toBe(2)
})

it('버전은 숫자로 비교한다', () => {
  expect(isNewer('2.10.0', '2.9.9')).toBe(true)
  expect(isNewer('2.9.9', '2.10.0')).toBe(false)
  expect(isNewer('1.2', '1.2.0')).toBe(false)
  expect(isNewer('2.0.0', '2.0.0-beta.1')).toBe(false)
})

it('git을 쓰는 프로그램은 확인받은 것만 닫고, 새로 켜진 것이 있으면 하나도 닫지 않는다', async () => {
  const { garage, calls, running, control } = await setup({}, { commands: { winget: '1', git: '2.5.1' } })
  const closed = () => calls.filter((call) => call.startsWith('닫기'))
  const [bash, late] = [{ id: 7, name: 'bash', started: '100', from: 'claude' }, { id: 8, name: 'mintty', started: '200' }]
  expect(await garage.closeCliBlockers('git', [])).toEqual([])
  running.push(bash)
  expect(await garage.cliBlockers('git')).toEqual([bash])
  expect(await garage.cliBlockers('winget')).toEqual([])
  running.push(late)
  expect(await garage.closeCliBlockers('git', ['7:100'])).toEqual([bash, late])
  // 번호가 같아도 다시 켜진 것은 다른 프로그램이다.
  expect(await garage.closeCliBlockers('git', ['7:100', '8:199'])).toEqual([bash, late])
  expect(closed()).toEqual([])
  control.stuck = true
  await expect(garage.closeCliBlockers('git', ['7:100', '8:200'])).rejects.toThrow('직접 닫은 뒤에')
  control.stuck = false
  expect(await garage.closeCliBlockers('git', ['7:100', '8:200'])).toEqual([])
  expect(closed()).toEqual(['닫기 7:100,8:200', '닫기 7:100,8:200'])
})

it('git 업데이트가 실패했을 때 쓰는 프로그램이 있으면 이유로 알린다', async () => {
  const { garage, control, running } = await setup({}, {
    commands: { winget: '1', git: '2.5.1' }, winget: { 'Git.Git': '2.5.1' }, store: { 'Git.Git': { command: 'git', version: '2.6.0' } }
  })
  control.fail = true
  const update = () => garage.changeCli('git', 'update', { manager: 'winget', id: 'Git.Git' })
  await expect(update()).rejects.toThrow(/^winget이 업데이트하지 못했습니다/)
  running.push({ id: 7, name: 'bash', started: '100' })
  await expect(update()).rejects.toThrow('프로그램(bash)이 켜져')
})
