import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import { McpShelf } from '../src/main/claude/mcp-shelf'
import { claudePaths } from '../src/main/claude/paths'
import { Garage } from '../src/main/garage'
import { Backups } from '../src/main/safety/backups'
import { fakeGitHub } from './fake-github'
import { fakeHome } from './fake-home'
import { fakeCipher, fakeMcp } from './fake-mcp'

const LOCAL = { type: 'stdio', command: 'npx', args: ['-y', '"따옴표" & %PATH%'], env: { KEY: 'secret-1' }, timeout: 5000 }
const REMOTE = { type: 'http', url: 'https://example.com/mcp?key=secret-2', headers: { 'X-Key': 'secret-3' }, oauth: { clientId: 'a' } }

async function setup(mcpServers: Record<string, object> = { local: LOCAL, remote: REMOTE }, encrypted = true) {
  const root = await fakeHome({ 'settings.json': {}, '.claude.json': { other: 1, mcpServers } })
  const fake = fakeMcp(root)
  const backups = new Backups(join(root, 'data/backups'))
  const shelfFile = join(root, 'data/mcp.json')
  const shelf = encrypted ? new McpShelf(shelfFile, fakeCipher) : undefined
  const garage = new Garage(new ClaudeModule(claudePaths(root), fake.run, backups, shelf), backups, join(root, 'data'), fakeGitHub({}).github)
  const item = async (name: string) => (await garage.list()).items.find((one) => one.id === `mcp:${name}`)
  return { ...fake, root, garage, item, shelfFile }
}

it('껐다 켜면 설정이 끄기 전과 같고, 키는 명령줄, 기록, 화면에 나오지 않는다', async () => {
  const { garage, servers, item, calls, root, shelfFile } = await setup()
  const before = await servers()
  for (const name of ['local', 'remote']) {
    await garage.setEnabled(`mcp:${name}`, false)
    expect(await servers()).not.toHaveProperty(name)
    expect(await item(name)).toMatchObject({ enabled: false, lock: undefined })
    expect(await garage.setEnabled(`mcp:${name}`, false)).toBeNull()
  }
  expect((await item('local'))!.source).toBe('npx 명령으로 실행')
  expect(await readFile(shelfFile, 'utf8')).not.toContain('secret')
  await garage.setEnabled('mcp:local', true)
  await garage.setEnabled('mcp:remote', true)
  expect(await servers()).toEqual(before)
  expect(JSON.parse(await readFile(shelfFile, 'utf8'))).toEqual({ servers: [] })
  const seen = [calls.map((call) => call.args), await garage.list(), await readFile(join(root, 'data/history.json'), 'utf8')]
  expect(JSON.stringify(seen)).not.toContain('secret')
})

it('켜고 끈 기록을 되돌린다', async () => {
  const { garage, servers } = await setup()
  const off = await garage.setEnabled('mcp:local', false)
  await garage.undo(off!.id)
  expect((await servers())['local']).toEqual(LOCAL)
  expect((await garage.listHistory())[0]).toMatchObject({ kind: 'mcp', name: 'local', action: 'disable' })
})

it('뜻이 같은 표기 차이는 같은 설정으로 본다', async () => {
  const { garage, servers } = await setup({ a: { command: 'x' }, b: { type: 'streamable-http', url: 'https://example.com' } })
  for (const id of ['mcp:a', 'mcp:b']) {
    await garage.setEnabled(id, false)
    await garage.setEnabled(id, true)
  }
  expect(Object.keys(await servers())).toEqual(['a', 'b'])
})

it('그대로 다시 등록할 수 없는 것은 끄지도 지우지도 않는다', async () => {
  const { garage, item, calls } = await setup({
    cwd: { ...LOCAL, cwd: 'C:/' }, 'a.b': LOCAL, odd: { type: 'new' }, deep: { ...REMOTE, oauth: { clientId: 'a', other: 1 } }
  })
  expect((await item('cwd'))!.lock!.reason).toContain('cwd')
  expect((await item('deep'))!.lock!.reason).toContain('other')
  for (const name of ['cwd', 'a.b', 'odd', 'deep']) {
    expect((await item(name))!.lock).toBeDefined()
    await expect(garage.setEnabled(`mcp:${name}`, false)).rejects.toThrow('바꿀 수 있는 곳')
    await expect(garage.remove(`mcp:${name}`, false)).rejects.toThrow('바꿀 수 있는 곳')
  }
  expect(calls).toEqual([])
})

it('다시 켤 수 없는 옛 버전이거나 암호화할 수 없으면 끄지 않는다', async () => {
  const old = await setup()
  old.control.version = '2.1.326 (Claude Code)'
  await expect(old.garage.setEnabled('mcp:local', false)).rejects.toThrow('2.1.327 이상')
  old.control.version = '2.1.327 (Claude Code)'
  await old.garage.setEnabled('mcp:local', false)
  const plain = await setup(undefined, false)
  expect((await plain.item('local'))!.lock!.reason).toContain('암호화할 수 없어')
  await expect(plain.garage.setEnabled('mcp:local', false)).rejects.toThrow('보기만')
  expect(plain.calls).toEqual([])
})

it('제거에 실패하면 켜진 채로 두고, 등록에 실패하면 보관한 설정을 남긴다', async () => {
  const { garage, control, item, servers } = await setup()
  control.remove = 'fail'
  await expect(garage.setEnabled('mcp:local', false)).rejects.toThrow('제거하지 못했습니다')
  expect(await item('local')).toMatchObject({ enabled: true })
  control.remove = 'ok'
  await garage.setEnabled('mcp:local', false)
  control.add = 'fail'
  const failure = await garage.setEnabled('mcp:local', true).catch((error: Error) => error.message)
  expect(failure).toContain('보관한 설정은 그대로')
  expect(failure).not.toContain('secret')
  control.add = 'session'
  await expect(garage.setEnabled('mcp:local', true)).rejects.toThrow('시작 메뉴에서')
  expect(await item('local')).toMatchObject({ enabled: false })
  control.add = 'ok'
  await garage.setEnabled('mcp:local', true)
  expect((await servers())['local']).toEqual(LOCAL)
})

it.each([['remove', 'ignore'], ['add', 'ignore'], ['add', 'change']] as const)('%s 결과가 답과 다르면(%s) 읽기만 한다', async (step, how) => {
  const { garage, control, shelfFile } = await setup()
  if (step === 'add') await garage.setEnabled('mcp:local', false)
  control[step] = how
  await expect(garage.setEnabled('mcp:local', step === 'add')).rejects.toThrow(/그대로 있습니다|목록에 없습니다/)
  await expect(garage.setEnabled('mcp:remote', false)).rejects.toThrow('보기만')
  const { servers } = JSON.parse(await readFile(shelfFile, 'utf8')) as { servers: unknown[] }
  expect(servers).toHaveLength(step === 'add' ? 1 : 0)
})

it('삭제하면 휴지통에 보관하고, 삭제할 때의 켜짐 상태로 복구한다', async () => {
  const { garage, servers, item } = await setup()
  await garage.remove('mcp:local', false)
  await garage.setEnabled('mcp:remote', false)
  await garage.remove('mcp:remote', false)
  expect((await garage.list()).items).toEqual([])
  const trash = await garage.listTrash()
  expect(trash.map((one) => [one.kind, one.name])).toEqual(expect.arrayContaining([['mcp', 'local'], ['mcp', 'remote']]))
  for (const { id } of trash) await garage.restoreTrash(id)
  expect((await servers())['local']).toEqual(LOCAL)
  expect(await item('remote')).toMatchObject({ enabled: false })
  await garage.remove('mcp:remote', false)
  await garage.eraseTrash([(await garage.listTrash())[0]!.id])
  expect(await garage.listTrash()).toEqual([])
})

it('꺼 둔 동안 같은 이름이 새로 등록되면 둘 다 잃지 않는다', async () => {
  const { garage, root, servers, item } = await setup()
  await garage.setEnabled('mcp:local', false)
  const fresh = { type: 'stdio', command: 'new', args: [] }
  await writeFile(join(root, '.claude.json'), JSON.stringify({ mcpServers: { local: fresh } }))
  expect(await item('local')).toMatchObject({ enabled: true })
  await garage.setEnabled('mcp:local', false)
  const [old] = await garage.listTrash()
  expect(old).toMatchObject({ kind: 'mcp', name: 'local' })
  await expect(garage.restoreTrash(old!.id)).rejects.toThrow('이미 있어')
  await garage.setEnabled('mcp:local', true)
  expect((await servers())['local']).toEqual(fresh)
})

it('보관 파일이 망가졌거나 풀 수 없으면 덮어쓰지 않고 알린다', async () => {
  const { garage, shelfFile, item, calls } = await setup()
  await garage.setEnabled('mcp:local', false)
  const kept = await readFile(shelfFile, 'utf8')
  await writeFile(shelfFile, kept.replace(/"sealed": ".*"/, '"sealed": "AAAA"'))
  expect((await item('local'))!.note).toContain('풀지 못했습니다')
  await expect(garage.setEnabled('mcp:local', true)).rejects.toThrow('풀지 못했습니다')
  await writeFile(shelfFile, '{ 망가짐')
  const count = calls.length
  await expect(garage.setEnabled('mcp:remote', false)).rejects.toThrow('문법 오류')
  expect(calls).toHaveLength(count)
  expect(await readFile(shelfFile, 'utf8')).toBe('{ 망가짐')
})

it('프로젝트의 .mcp.json에 있는 MCP를 그 프로젝트에서만 끈다', async () => {
  const { garage, root } = await setup()
  const project = join(root, 'game')
  const file = join(project, '.claude/settings.local.json')
  await mkdir(join(project, '.claude'), { recursive: true })
  await writeFile(join(project, '.mcp.json'), JSON.stringify({ mcpServers: { db: LOCAL, web: REMOTE, team: LOCAL } }))
  await writeFile(join(project, '.claude/settings.json'), JSON.stringify({ disabledMcpjsonServers: ['team'] }))
  await writeFile(file, JSON.stringify({ model: 'x', disabledMcpjsonServers: ['old'] }))
  await garage.addProject(project)
  const settings = async () => JSON.parse(await readFile(file, 'utf8')) as unknown
  const states = async () => (await garage.projectState(project)).servers.map((one) => [one.name, one.enabled, !!one.lock])

  expect(await states()).toEqual([['db', true, false], ['web', true, false], ['team', false, true]])
  expect(JSON.stringify(await garage.projectState(project))).not.toContain('secret')
  const entry = await garage.setInProject(project, 'project-mcp:db', 'off')
  expect(await settings()).toEqual({ model: 'x', disabledMcpjsonServers: ['old', 'db'] })
  expect((await states())[0]).toEqual(['db', false, false])
  expect(await garage.setInProject(project, 'project-mcp:db', 'off')).toBeNull()
  await garage.undo(entry!.id)
  expect(await settings()).toEqual({ model: 'x', disabledMcpjsonServers: ['old'] })

  await expect(garage.setInProject(project, 'project-mcp:team', 'on')).rejects.toThrow('팀 설정')
  await expect(garage.setInProject(project, 'project-mcp:none', 'off')).rejects.toThrow('찾지 못했습니다')
  await expect(garage.setInProject(project, 'mcp:local', 'off')).rejects.toThrow('/mcp를 쓰세요')
  await expect(garage.setEnabled('project-mcp:db', false)).rejects.toThrow()
})

it('프리셋이 MCP도 함께 바꾸고, 실패하면 되돌린다', async () => {
  const { garage, control, servers } = await setup()
  const before = await servers()
  await garage.setEnabled('mcp:local', false)
  await garage.setEnabled('mcp:remote', false)
  const { id } = (await garage.savePreset('끔'))[0]!
  await garage.setEnabled('mcp:local', true)
  await garage.setEnabled('mcp:remote', true)
  expect(await garage.previewPreset(id)).toMatchObject({ disable: ['local', 'remote'], mayNeedLogin: ['remote'] })
  const entry = await garage.applyPreset(id)
  expect(await servers()).toEqual({})
  await garage.undo(entry!.id)
  expect(await servers()).toEqual(before)
  control.remove = 'fail'
  await expect(garage.applyPreset(id)).rejects.toThrow('모두 원래대로')
  expect(await servers()).toEqual(before)
})
