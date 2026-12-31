import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import type { RunClaude } from '../src/main/claude/cli'
import { Backups } from '../src/main/safety/backups'
import { claudePaths } from '../src/main/claude/paths'
import { fakeHome } from './fake-home'

const skill = (description: string, name = 'x') => `---\nname: ${name}\ndescription: ${description}\n---\n본문`

async function setup(files: Record<string, string | object>, plugins: object[] = []) {
  const root = await fakeHome(files)
  const run: RunClaude = async () => ({ code: 0, stdout: JSON.stringify(plugins), stderr: '' })
  return { root, module: new ClaudeModule(claudePaths(root), run, new Backups(join(root, 'backups'))) }
}

it('스킬을 폴더 이름으로 구분하고 켜짐 상태를 읽는다', async () => {
  const { module } = await setup({
    'settings.json': { skillOverrides: { 'folder-a': 'off', b: 'name-only', 'inner-c': 'off' } },
    'skills/folder-a/SKILL.md': skill('가', 'inner-a'),
    'skills/b/SKILL.md': skill('나'),
    'skills/c/SKILL.md': skill('다', 'inner-c'),
    'skills/constructor/SKILL.md': skill('라'),
    'skills/.trash/old/SKILL.md': skill('휴지통'),
    'skills/그냥폴더/README.md': '스킬 아님'
  })
  const { items, problems } = await module.list()
  expect(problems).toEqual([])
  expect(items.map((item) => [item.id, item.enabled])).toEqual([
    ['skill:b', true],
    ['skill:c', true],
    ['skill:constructor', true],
    ['skill:folder-a', false]
  ])
  expect(items[0]!.note).toContain('이름만')
})

it('설명이 YAML로 틀려도 읽고, 못 읽으면 이유를 남긴다', async () => {
  const { module } = await setup({
    'skills/a/SKILL.md': skill('Use when: "x": y'),
    'skills/b/SKILL.md': '머리말 없음',
    'skills/c/SKILL.md': '---\r\ndescription: >\r\n  여러\r\n  줄\r\n---\r\n'
  })
  const { items } = await module.list()
  expect(items.map((item) => item.description)).toEqual(['Use when: "x": y', '', '여러 줄'])
  expect(items[1]!.note).toContain('설명 부분이 없습니다')
})

it('링크로 연결된 스킬도 읽는다', async () => {
  const { root, module } = await setup({ 'elsewhere/SKILL.md': skill('링크') })
  await mkdir(join(root, 'skills'))
  await symlink(join(root, 'elsewhere'), join(root, 'skills', 'linked'), 'junction')
  expect((await module.list()).items).toMatchObject([{ id: 'skill:linked', description: '링크' }])
})

it('동기화된 스킬은 계정이 여럿이어도 하나만, 잠근 채로 보여 준다', async () => {
  const { module } = await setup({
    'skills/synced/account-1/pdf/SKILL.md': skill('문서'),
    'skills/synced/account-2/pdf/SKILL.md': skill('문서'),
    'skills/synced/.bucket-1/pdf/SKILL.md': skill('숨김')
  })
  const { items } = await module.list()
  expect(items).toHaveLength(1)
  expect(items[0]).toMatchObject({ id: 'skill:synced/pdf', lock: { where: 'claude.ai의 스킬 설정' } })
})

it('플러그인과 그 안의 스킬, MCP를 읽는다', async () => {
  const root = await fakeHome({
    'market/.claude-plugin/marketplace.json': {
      plugins: [
        { name: 'picked', source: './', strict: false, skills: ['./skills/one', '../../outside'] },
        { name: 'full', source: { source: 'url', url: 'https://user:key@example.com/full.git?token=1' } }
      ]
    },
    'plugins/known_marketplaces.json': {},
    'p1/skills/one/SKILL.md': skill('하나'),
    'p1/skills/two/SKILL.md': skill('목록에 없음'),
    'p2/.claude-plugin/plugin.json': { description: '전체', skills: './extra' },
    'p2/skills/a/SKILL.md': skill('a'),
    'p2/extra/b/SKILL.md': skill('b'),
    'outside/SKILL.md': skill('폴더 밖')
  })
  const known = { m: { source: { source: 'github', repo: 'o/r' }, installLocation: join(root, 'market') } }
  await writeFile(join(root, 'plugins/known_marketplaces.json'), JSON.stringify(known))
  const plugin = (id: string, path: string, more = {}) => ({
    id, scope: 'user', enabled: true, version: '1.0', installPath: join(root, path), ...more
  })
  const list = [
    plugin('picked@m', 'p1', { enabled: false }),
    plugin('full@m', 'p2', { mcpServers: { server: { env: { KEY: 'secret' } } } }),
    plugin('full@m', 'p2', { scope: 'project' }),
    { id: 'tips@builtin', scope: 'user', enabled: true, version: 'unknown', displayName: 'Tips', summary: '도움말' }
  ]
  const module = new ClaudeModule(claudePaths(root), async () => ({ code: 0, stdout: JSON.stringify(list), stderr: '' }), new Backups(join(root, 'backups')))
  const { items, problems } = await module.list()
  expect(problems).toEqual([])
  const by = Object.fromEntries(items.map((item) => [item.id, item]))
  expect(Object.keys(by)).toHaveLength(items.length)
  expect(items.filter((item) => item.partOf === 'plugin:picked@m')).toMatchObject([
    { name: 'picked:one', enabled: false, lock: { where: '플러그인 picked' } }
  ])
  expect(by['plugin:picked@m']).toMatchObject({ enabled: false, source: 'https://github.com/o/r', lock: undefined })
  expect(by['plugin:full@m']).toMatchObject({ description: '전체', source: 'https://example.com/full' })
  expect(items.filter((item) => item.partOf === 'plugin:full@m').map((item) => item.name)).toEqual([
    'full:a', 'full:b', 'server'
  ])
  expect(by['plugin:full@m#project']!.lock).toBeDefined()
  expect(by['plugin:tips@builtin']).toMatchObject({ name: 'Tips', version: undefined, lock: { where: 'Claude Code의 /plugin' } })
  expect(JSON.stringify(items)).not.toMatch(/secret|token|key@/)
})

it('MCP의 키가 될 수 있는 값은 내보내지 않는다', async () => {
  const { module } = await setup({
    '.claude.json': {
      mcpServers: {
        local: { command: 'C:\\tools\\npx.cmd', args: ['--key', 'secret1'], env: { KEY: 'secret2' } },
        remote: { type: 'http', url: 'https://u:secret3@example.com/mcp?key=secret4', headers: { A: 'secret5' } }
      }
    }
  })
  const { items } = await module.list()
  expect(items.map((item) => item.source)).toEqual(['npx.cmd 명령으로 실행', 'https://example.com/mcp'])
  expect(JSON.stringify(items)).not.toContain('secret')
})

it('한 종류를 읽지 못해도 나머지는 보여 준다', async () => {
  const root = await fakeHome({ 'settings.json': '{ 망가짐', '.claude.json': { mcpServers: { a: { command: 'x' } } } })
  const module = new ClaudeModule(claudePaths(root), async () => ({ code: 0, stdout: '{"new":"format"}', stderr: '' }), new Backups(join(root, 'backups')))
  const { items, problems } = await module.list()
  expect(items.map((item) => item.id)).toEqual(['mcp:a'])
  expect(problems.map((problem) => problem.kind)).toEqual(['skill', 'plugin'])
})
