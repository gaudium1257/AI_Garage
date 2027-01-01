import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import { McpShelf } from '../src/main/claude/mcp-shelf'
import { claudePaths } from '../src/main/claude/paths'
import { CodexModule } from '../src/main/codex'
import { codexServerOf } from '../src/main/codex'
import { codexFit } from '../src/main/codex/compat'
import { McpRegistry } from '../src/main/explore/registry'
import { Garage } from '../src/main/garage'
import { Backups } from '../src/main/safety/backups'
import { pairsOf } from '../src/shared/items'
import { fakeCodex } from './fake-codex'
import { fakeGitHub, type FakeRepo } from './fake-github'
import { fakeHome } from './fake-home'
import { fakeCipher } from './fake-mcp'

const skill = (description = '시험') => `---\nname: x\n${description && `description: ${description}\n`}---\n본문`
const server = { command: 'C:\\bin\\run.exe', args: ['--key', 'secret1'], env: { KEY: 'secret2' }, cwd: 'C:/x' }

async function setup(config: object = {}, repos: Record<string, FakeRepo> = {}) {
  const root = await fakeHome({
    'claude/settings.json': {},
    'claude/skills/both/SKILL.md': skill(),
    'agents/skills/both/SKILL.md': skill(),
    'agents/skills/broken/SKILL.md': skill(''),
    'codex/skills/old/SKILL.md': skill('예전'),
    'elsewhere/linked/SKILL.md': skill(),
    'codex/config.toml': { mcp_servers: { a: server, b: { url: 'https://x.test/mcp?key=secret3', enabled: true } }, plugins: { 'p@m': { enabled: true } }, ...config }
  })
  const codex = fakeCodex(root)
  const data = join(root, 'data')
  const backups = new Backups(join(data, 'backups'))
  const claude = new ClaudeModule(claudePaths(join(root, 'claude')), async () => ({ code: 0, stdout: '[]', stderr: '' }), backups)
  const module = new CodexModule(codex.paths, codex.withCodex, backups, data, new McpShelf(join(data, 'codex-mcp.json'), fakeCipher))
  const registry = new McpRegistry(() => Promise.reject(new Error('연결 없음')))
  const garage = new Garage(claude, backups, data, fakeGitHub(repos).github, undefined, registry, undefined, module)
  const exists = (path: string) => access(join(root, path)).then(() => true, () => false)
  return { root, data, garage, codex, exists }
}

it('Codex의 것을 함께 보여 주고, 같은 스킬은 Claude Code의 것과 짝을 짓는다', async () => {
  const { garage } = await setup()
  const { items, problems } = await garage.list()
  expect(problems).toEqual([])
  expect(items.map((item) => item.id).sort()).toEqual([
    'codex:mcp:a', 'codex:mcp:b', 'codex:plugin:p@m', 'codex:skill::codex/old', 'codex:skill::system/imagegen', 'codex:skill:both', 'codex:skill:broken', 'skill:both'
  ])
  expect([...pairsOf(items)].map(([id, pair]) => [id, pair.id])).toEqual([['skill:both', 'codex:skill:both']])
  expect(items.find((item) => item.id === 'codex:skill:broken')?.lock?.reason).toContain('description')
  expect(JSON.stringify(items)).not.toContain('secret')
})

it('Codex가 없으면 Claude Code의 것만 보인다', async () => {
  const { garage, codex } = await setup()
  codex.control.installed = false
  const { items, problems } = await garage.list()
  expect(items.map((item) => item.id)).toEqual(['skill:both'])
  expect(problems).toEqual([])
  await expect(garage.setEnabled('codex:skill:both', false)).rejects.toThrow('Codex가 없습니다')
})

it.each(['codex:skill:both', 'codex:skill::codex/old', 'codex:plugin:p@m', 'codex:mcp:a', 'codex:mcp:b'])('%s만 끄고, 되돌리면 설정이 처음과 같다', async (id) => {
  const { garage, codex, root } = await setup({ off: [] })
  const enabled = async () => (await garage.list()).items.filter((item) => !item.enabled && !item.lock).map((item) => item.id)
  const before = await codex.config()
  const entry = await garage.setEnabled(id, false)
  expect(await enabled()).toEqual([id])
  expect(await garage.setEnabled(id, false)).toBeNull()
  expect(JSON.parse(await readFile(join(root, 'claude/settings.json'), 'utf8'))).toEqual({})
  await garage.undo(entry!.id)
  expect(await codex.config()).toEqual(before)
  expect((await garage.listBackups()).every((backup) => backup.tool === 'codex')).toBe(true)
})

it('바꿨다고 답하고 바꾸지 않았으면 알린다', async () => {
  const { garage, codex } = await setup()
  codex.control.ignore = true
  for (const id of ['codex:skill:both', 'codex:plugin:p@m', 'codex:mcp:a']) await expect(garage.setEnabled(id, false)).rejects.toThrow('그대로')
  await expect(garage.remove('codex:mcp:a', false)).rejects.toThrow('그대로')
  expect(await garage.listTrash()).toEqual([])
  expect(await garage.listHistory()).toEqual([])
})

it('설정 파일이 망가졌으면 이유를 알리고 Claude Code는 그대로 쓴다', async () => {
  const { garage, codex } = await setup()
  await codex.reset()
  const { items, problems } = await garage.list()
  expect(items.map((item) => item.id)).toEqual(['skill:both'])
  expect(problems).toHaveLength(3)
  expect(problems.every((problem) => problem.tool === 'codex' && problem.message.includes('config.toml'))).toBe(true)
  await garage.setEnabled('skill:both', false)
})

it.each([['codex:skill:both', 'agents/skills/both'], ['codex:skill::codex/old', 'codex/skills/old']])('%s 삭제하고 원래 자리에 복구한다', async (id, place) => {
  const { garage, exists } = await setup()
  await garage.remove(id, false)
  expect(await exists(place)).toBe(false)
  expect(await exists('claude/skills/both')).toBe(true)
  const [entry] = await garage.listTrash()
  expect(entry).toMatchObject({ tool: 'codex', name: place.split('/').at(-1) })
  await garage.restoreTrash(entry!.id)
  expect(await exists(`${place}/SKILL.md`)).toBe(true)
  expect(await garage.listTrash()).toEqual([])
})

it('다른 폴더에 연결되었거나 내장된 스킬은 삭제하지 않는다', async () => {
  const { garage, codex, exists, root } = await setup()
  codex.control.linked.push(join(root, 'elsewhere/linked'), join(root, 'claude/skills/both'))
  for (const id of ['codex:skill::link/linked', 'codex:skill::link/both', 'codex:skill::system/imagegen']) {
    await expect(garage.remove(id, false)).rejects.toThrow('연결된')
  }
  expect(await exists('elsewhere/linked/SKILL.md')).toBe(true)
  expect(await exists('claude/skills/both/SKILL.md')).toBe(true)
})

it('Claude Code가 링크로 함께 쓰는 폴더는 삭제하지 않는다', async () => {
  const { garage, exists, root } = await setup()
  const { rm, symlink } = await import('node:fs/promises')
  await rm(join(root, 'claude/skills/both'), { recursive: true })
  await symlink(join(root, 'agents/skills/both'), join(root, 'claude/skills/both'), 'junction')
  await expect(garage.remove('codex:skill:both', false)).rejects.toThrow('함께 쓰고')
  expect(await exists('agents/skills/both/SKILL.md')).toBe(true)
})

it('MCP를 삭제하면 암호화해 보관하고, 복구하면 설정이 처음과 같다', async () => {
  const { garage, codex, data } = await setup()
  await garage.remove('codex:mcp:a', false)
  expect((await codex.config()).mcp_servers).not.toHaveProperty('a')
  expect(await readFile(join(data, 'codex-mcp.json'), 'utf8')).not.toContain('secret')
  await garage.restoreTrash((await garage.listTrash())[0]!.id)
  expect((await codex.config()).mcp_servers?.['a']).toEqual(server)
  expect(await readFile(join(data, 'history.json'), 'utf8')).not.toContain('secret')
})

it('플러그인을 지우고, 프리셋은 두 도구의 상태를 함께 되돌린다', async () => {
  const { garage, codex } = await setup()
  const [preset] = await garage.savePreset('모두 켬')
  await garage.setEnabled('codex:skill:both', false)
  await garage.setEnabled('skill:both', false)
  expect((await garage.previewPreset(preset!.id)).enable).toEqual(['both', 'both (Codex)'])
  const entry = await garage.applyPreset(preset!.id)
  expect((await codex.config()).off).toEqual([])
  await garage.undo(entry!.id)
  expect((await codex.config()).off).toHaveLength(1)
  await garage.remove('codex:plugin:p@m', false)
  expect((await codex.config()).plugins).toEqual({})
})

it.each([[['claude', 'codex'], true, true], [['codex'], false, true], [['claude'], true, false]] as const)('스킬을 고른 곳(%s)에 설치하고 출처를 기억한다', async (tools, claude, codex) => {
  const { garage, exists } = await setup({}, { 'o/r': { files: { 'skills/new/SKILL.md': skill() } } })
  const { token, pick } = await garage.inspect('o/r')
  expect((await garage.previewInstall(token, pick!)).codex).toEqual({ usable: true, reasons: [], conflict: undefined })
  await garage.install(token, pick!, undefined, [...tools])
  expect([await exists('claude/skills/new/SKILL.md'), await exists('agents/skills/new/SKILL.md')]).toEqual([claude, codex])
  const sources = (await garage.list()).items.filter((item) => item.source === 'https://github.com/o/r').map((item) => item.id)
  expect(sources.sort()).toEqual([codex && 'codex:skill:new', claude && 'skill:new'].filter(Boolean))
  const { statuses } = await garage.updates(true)
  expect(Object.keys(statuses).sort()).toEqual(sources)
})

it('Codex에 같은 이름이 있으면 어느 쪽에도 설치하지 않는다', async () => {
  const { garage, exists } = await setup({}, { 'o/r': { files: { 'skills/old/SKILL.md': skill() } } })
  const { token, pick } = await garage.inspect('o/r')
  expect((await garage.previewInstall(token, pick!)).codex?.conflict).toContain('이미')
  await expect(garage.install(token, pick!, undefined, ['claude', 'codex'])).rejects.toThrow('이미')
  expect(await exists('claude/skills/old')).toBe(false)
})

it('한쪽에만 있는 스킬을 다른 쪽에 복사한다', async () => {
  const { garage, exists } = await setup()
  await garage.copySkill('codex:skill::codex/old')
  expect(await exists('claude/skills/old/SKILL.md')).toBe(true)
  await expect(garage.copySkill('skill:both')).rejects.toThrow('이미')
  await garage.setEnabled('codex:skill:both', false)
  await garage.remove('codex:skill:both', false)
  await garage.copySkill('skill:both')
  expect(await exists('agents/skills/both/SKILL.md')).toBe(true)
  expect((await garage.list()).items.find((item) => item.id === 'codex:skill:both')?.enabled).toBe(true)
})

it('MCP를 Codex의 모양으로 바꿔 추가하고, 옮길 수 없으면 아무 데도 추가하지 않는다', async () => {
  const { garage, codex } = await setup()
  const request = { id: 'https://example.test/mcp', option: 'remote-0', name: 'new', values: { 'header-Authorization': 'Bearer secret4' }, tools: ['codex' as const] }
  await garage.installMcp(request)
  expect((await codex.config()).mcp_servers?.['new']).toEqual({ url: 'https://example.test/mcp', http_headers: { Authorization: 'Bearer secret4' } })
  await expect(garage.installMcp(request)).rejects.toThrow('이미')
  expect(JSON.stringify(await garage.listHistory())).not.toContain('secret')
  expect(() => codexServerOf({ type: 'sse', url: 'https://x.test' })).toThrow('SSE')
  expect(codexServerOf({ type: 'stdio', command: 'x', args: [], env: { A: 'b' } })).toEqual({ command: 'x', args: [], env: { A: 'b' } })
})

it('Codex에서 안 될 수 있는 이유를 찾는다', async () => {
  const root = await fakeHome({
    'plain/SKILL.md': skill(),
    'none/SKILL.md': '본문',
    'many/SKILL.md': '---\ndescription: x\nhooks:\n  Stop: []\n---\nAskUserQuestion $ARGUMENTS ~/.claude/x mcp__unity__a mcp__known__b\n!`git status`'
  })
  const fit = (name: string) => codexFit(join(root, name), (mcp) => mcp === 'known')
  expect(await fit('plain')).toEqual({ usable: true, reasons: [] })
  expect((await fit('none')).usable).toBe(false)
  const { usable, reasons } = await fit('many')
  expect(usable).toBe(true)
  expect(reasons).toHaveLength(6)
  expect(reasons.at(-1)).toMatch(/: unity$/)
})

it('Codex에 설치한 스킬만 업데이트하고, 이전 버전은 Codex의 자리로 복구한다', async () => {
  const repos: Record<string, FakeRepo> = { 'o/r': { files: { 'skills/new/SKILL.md': skill('처음') } } }
  const { garage, root } = await setup({}, repos)
  const read = (path: string) => readFile(join(root, path, 'skills/new/SKILL.md'), 'utf8')
  const { token, pick } = await garage.inspect('o/r')
  await garage.install(token, pick!, undefined, ['claude', 'codex'])
  repos['o/r']!.files = { 'skills/new/SKILL.md': skill('나중') }
  repos['o/r']!.sha = 'b'.repeat(40)
  expect((await garage.updates(true)).statuses['codex:skill:new']).toEqual({ state: 'available' })
  await garage.previewUpdate('codex:skill:new')
  await garage.update('codex:skill:new')
  expect([await read('agents'), await read('claude')].map((one) => one.includes('나중'))).toEqual([true, false])
  const [old] = await garage.listTrash()
  expect(old).toMatchObject({ name: 'new', tool: 'codex', previousVersion: true })
  await garage.remove('codex:skill:new', false)
  await garage.restoreTrash(old!.id)
  expect(await read('agents')).toContain('처음')
})
