import { access, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import type { RunClaude } from '../src/main/claude/cli'
import { checkSkillName } from '../src/main/claude/install'
import { claudePaths } from '../src/main/claude/paths'
import { Garage } from '../src/main/garage'
import { GitHub, parseAddress } from '../src/main/install/github'
import { mentionedTools } from '../src/main/install/scan'
import { Backups } from '../src/main/safety/backups'
import { fakeGitHub, type FakeRepo } from './fake-github'
import { fakeHome } from './fake-home'

const skill = (body = '본문', header = '') => `---\nname: x\ndescription: 시험\n${header}---\n${body}`

async function setup(repos: Record<string, FakeRepo>, run?: RunClaude, home: Record<string, string | object> = {}) {
  const root = await fakeHome({ 'settings.json': {}, ...home })
  const { github, requests } = fakeGitHub(repos)
  const backups = new Backups(join(root, 'data', 'backups'))
  const claude = new ClaudeModule(claudePaths(root), run ?? (async () => ({ code: 0, stdout: '[]', stderr: '' })), backups)
  const garage = new Garage(claude, backups, join(root, 'data'), github)
  return { root, garage, requests }
}

describe('주소', () => {
  it.each([
    ['o/r', { owner: 'o', repo: 'r' }],
    [' https://github.com/o/r.git ', { owner: 'o', repo: 'r' }],
    ['github.com/o/r/?tab=readme#top', { owner: 'o', repo: 'r' }],
    ['https://github.com/o/r/tree/main/skills/a%20b', { owner: 'o', repo: 'r', ref: 'main', path: 'skills/a b' }],
    ['https://github.com/o/r/blob/v1/skills/a/SKILL.md', { owner: 'o', repo: 'r', ref: 'v1', path: 'skills/a' }]
  ])('%s', (input, expected) => expect(parseAddress(input)).toEqual(expected))

  it.each(['', 'o', 'https://gitlab.com/o/r', 'https://github.com/o', '../..', 'o/..', 'https://github.com/o/r/tree/main/%2e%2e/x', 'o/r;calc'])(
    '%s 거절', (input) => expect(() => parseAddress(input)).toThrow()
  )
})

describe('스킬 설치', () => {
  const repo: FakeRepo = {
    files: {
      'README.md': '설명',
      'skills/one/SKILL.md': skill('`ffmpeg-없는것 -i`\n```sh\nzzz\n```\nmcp__unity__create 사용', 'hooks:\n  Stop: []\n'),
      'skills/one/run.py': 'print(1)',
      'skills/one/tool.exe': '',
      'skills/one/nested/SKILL.md': skill(),
      'skills/two/참고.md': '예: !`rm x`',
      'skills/two/SKILL.md': skill('현재 상태: !`git status`')
    },
    links: { 'skills/one/link': '..' }
  }

  it('여러 개면 고르게 하고, 위험 신호를 이름까지 보여 준다', async () => {
    const { garage } = await setup({ 'o/r': repo })
    const found = await garage.inspect('o/r')
    expect(found.repo).toMatchObject({ stars: 12, license: 'MIT', url: 'https://github.com/o/r' })
    expect(found.choices.map((choice) => choice.key)).toEqual(['skill:skills/one', 'skill:skills/two'])
    const one = await garage.previewInstall(found.token, 'skill:skills/one')
    expect(Object.fromEntries(one.risks.map((risk) => [risk.label.split(' ')[0], risk.names]))).toEqual({
      훅: ['SKILL.md'], 실행: ['tool.exe'], 스크립트: ['run.py']
    })
    expect(one.missing).toEqual(['unity (MCP)'])
    expect(one.warnings.join()).toContain('skills/one/link')
    const two = await garage.previewInstall(found.token, 'skill:skills/two')
    expect(two.risks).toMatchObject([{ label: '불러올 때 실행되는 명령', names: ['SKILL.md'], texts: ['git status'], auto: true }])
  })

  it('파일만 복사하고, 출처와 기록을 남긴다', async () => {
    const { garage, root } = await setup({ 'o/r': repo })
    const { token } = await garage.inspect('https://github.com/o/r/tree/main/skills/one')
    expect(await garage.install(token, 'skill:skills/one')).toEqual({ status: 'installed', name: 'one' })
    expect((await readdir(join(root, 'skills/one'))).sort()).toEqual(['SKILL.md', 'nested', 'run.py', 'tool.exe'])
    expect(await readdir(join(root, 'skills'))).toEqual(['one'])
    expect((await garage.list()).items).toMatchObject([{ id: 'skill:one', source: 'https://github.com/o/r', enabled: true }])
    expect(await garage.listHistory()).toMatchObject([{ action: 'install', undoable: false, name: 'one' }])
    const records = JSON.parse(await readFile(join(root, 'data/skills.json'), 'utf8')) as Record<string, object>
    expect(records['one']).toMatchObject({ ref: 'main', path: 'skills/one', sha: 'a'.repeat(40) })
  })

  it('저장소 자체가 스킬이면 저장소 이름으로 설치한다', async () => {
    const { garage } = await setup({ 'o/my-skill': { files: { 'SKILL.md': skill(), 'extra/SKILL.md': skill() } } })
    const { token, choices } = await garage.inspect('o/my-skill')
    expect(choices).toMatchObject([{ key: 'skill:', name: 'my-skill' }])
    await garage.install(token, 'skill:')
    expect((await garage.list()).items).toMatchObject([{ id: 'skill:my-skill' }])
  })

  it('이름이 대소문자만 달라도 막고, 기존 스킬은 그대로 둔다', async () => {
    const { garage, root } = await setup({ 'o/r': repo }, undefined, { 'skills/ONE/SKILL.md': '원래 것' })
    const { token } = await garage.inspect('o/r')
    expect((await garage.previewInstall(token, 'skill:skills/one')).conflict).toContain('이미 설치')
    await expect(garage.install(token, 'skill:skills/one')).rejects.toThrow('이미 설치')
    expect(await readFile(join(root, 'skills/ONE/SKILL.md'), 'utf8')).toBe('원래 것')
  })

  it('설치할 것이 없거나 저장소가 없으면 이유를 알려 주고 임시 파일을 남기지 않는다', async () => {
    const { garage, root } = await setup({ 'o/empty': { files: { 'a.txt': '' } } })
    await expect(garage.inspect('o/empty')).rejects.toThrow('설치할 수 있는')
    await expect(garage.inspect('o/none')).rejects.toThrow('찾지 못했습니다')
    expect(await readdir(join(root, 'data/temp/install'))).toEqual([])
  })

  it.each(['synced', 'CON', '.hidden', 'a:b', 'a/b', '끝점.', ''])('폴더 이름으로 쓸 수 없는 "%s"는 거절한다', (name) => {
    expect(() => checkSkillName(name)).toThrow()
  })
})

describe('플러그인 설치', () => {
  const market = (source: unknown, more = {}) => ({ name: 'm', plugins: [{ name: 'p', description: '설명', source, ...more }] })

  function fakeClaude(install: (args: string[]) => object = () => ({})) {
    const calls: string[] = []
    let installed = false
    const run: RunClaude = async (args) => {
      if (args[1] === 'list') {
        return { code: 0, stdout: JSON.stringify(installed ? [{ id: 'p@m', scope: 'user', enabled: true }] : []), stderr: '' }
      }
      calls.push(args.slice(1).join(' '))
      if (args[1] !== 'install') return { code: 0, stdout: '{}', stderr: '' }
      const answer = install(args)
      installed = !('failureCode' in answer)
      return { code: installed ? 0 : 1, stdout: `안내 글\n${JSON.stringify(answer)}\n`, stderr: '' }
    }
    return { run, calls }
  }

  it('저장소 안의 플러그인을 미리 보고 공식 명령으로 설치한다', async () => {
    const { run, calls } = fakeClaude()
    const { garage } = await setup({
      'o/r': {
        files: {
          '.claude-plugin/marketplace.json': market('./plugins/p', { mcpServers: { extra: {} } }),
          'plugins/p/hooks/hooks.json': { hooks: { PostToolUse: [] } },
          'plugins/p/.mcp.json': { mcpServers: { server: { env: { KEY: 'secret' } } } },
          'plugins/p/skills/a/SKILL.md': skill()
        }
      }
    }, run)
    const { token, choices } = await garage.inspect('o/r')
    expect(choices).toEqual([{ key: 'plugin:p@m', kind: 'plugin', name: 'p', description: '설명' }])
    const preview = await garage.previewInstall(token, 'plugin:p@m')
    expect(preview.risks.map((risk) => risk.names)).toEqual([['PostToolUse'], ['server', 'extra']])
    expect(JSON.stringify(preview)).not.toContain('secret')
    expect(await garage.install(token, 'plugin:p@m')).toEqual({ status: 'installed', name: 'p' })
    expect(calls).toEqual(['marketplace add o/r --json', 'install p@m --scope user --json'])
    expect((await garage.previewInstall(token, 'plugin:p@m')).conflict).toContain('이미 설치')
  })

  it('다른 저장소에 있는 플러그인은 정해진 커밋의 내용을 받아 본다', async () => {
    const sha = 'b'.repeat(40)
    const { garage, requests } = await setup({
      'o/r': { files: { '.claude-plugin/marketplace.json': market({ source: 'git-subdir', url: 'https://github.com/x/y.git', path: 'sub', sha }) } },
      'x/y': { files: { 'sub/bin/tool': '', 'other.py': '' }, sha }
    })
    const { token } = await garage.inspect('o/r')
    expect((await garage.previewInstall(token, 'plugin:p@m')).risks).toMatchObject([{ label: '실행 파일', names: ['bin/tool'] }])
    expect(requests).toContain(`https://codeload.github.com/x/y/tar.gz/${sha}`)
  })

  it.each([
    [{ source: 'npm', package: 'x' }, '미리 확인하지 못했습니다'],
    ['../../밖', '저장소 밖']
  ])('내용을 볼 수 없으면 알려 준다', async (source, warning) => {
    const { garage } = await setup({ 'o/r': { files: { '.claude-plugin/marketplace.json': market(source) } } })
    const { token } = await garage.inspect('o/r')
    expect((await garage.previewInstall(token, 'plugin:p@m')).warnings.join()).toContain(warning)
  })

  it('명령 실행이 필요하면 멈추고, 허락한 명령만 실행한다', async () => {
    const { run, calls } = fakeClaude((args) =>
      args.includes('abc123') ? {} : { failureCode: 'command_source_refused', shownCommand: { command: 'echo hello', sha256: 'abc123' } }
    )
    const { garage } = await setup({
      'o/r': { files: { '.claude-plugin/marketplace.json': market({ source: 'command', command: 'echo hello' }) } }
    }, run)
    const { token } = await garage.inspect('o/r')
    expect((await garage.previewInstall(token, 'plugin:p@m')).risks[0]!.names).toEqual(['echo hello'])
    expect(await garage.install(token, 'plugin:p@m')).toEqual({ status: 'needs-approval', command: 'echo hello', approval: 'abc123' })
    expect(calls.at(-1)).toBe('marketplace remove m --json')
    expect(await garage.listHistory()).toEqual([])
    expect(await garage.install(token, 'plugin:p@m', 'abc123')).toMatchObject({ status: 'installed' })
    expect(calls.at(-1)).toBe('install p@m --scope user --json --accept-command abc123')
  })

  it('이름만 같은 다른 마켓플레이스가 있으면 설치하지 않는다', async () => {
    const { run, calls } = fakeClaude()
    const { garage } = await setup(
      { 'o/r': { files: { '.claude-plugin/marketplace.json': market('./') } } }, run,
      { 'plugins/known_marketplaces.json': { m: { source: { source: 'github', repo: 'other/r' } } } }
    )
    const { token } = await garage.inspect('o/r')
    await expect(garage.install(token, 'plugin:p@m')).rejects.toThrow('다른 마켓플레이스')
    expect(calls).toEqual([])
  })
})

it('깃허브 요청 한도를 넘으면 언제 다시 되는지 알려 준다', async () => {
  const headers = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1798700000' }
  const github = new GitHub(async () => new Response('', { status: 403, headers }))
  await expect(github.info({ owner: 'o', repo: 'r' })).rejects.toThrow('이후에 다시 시도')
})

it('풀면 지나치게 많은 파일이 나오는 저장소는 거절한다', async () => {
  const files = Object.fromEntries(Array.from({ length: 30 }, (_, n) => [`f${n}`, '']))
  const { github } = fakeGitHub({ 'o/r': { files } })
  const root = await fakeHome()
  await expect(github.download({ owner: 'o', repo: 'r' }, 'a'.repeat(40), join(root, 'x'), { files: 10 })).rejects.toThrow('너무 커서')
  await expect(access(join(root, `${'a'.repeat(40)}.tar.gz`))).rejects.toThrow()
})

it('코드로 적힌 명령만 필요한 프로그램으로 본다', () => {
  expect(mentionedTools('go to the git page. `ffmpeg -i a` and\n```sh\ncd x && uv run a.py\n```\n`digit`').cli).toEqual(['ffmpeg', 'uv'])
})
