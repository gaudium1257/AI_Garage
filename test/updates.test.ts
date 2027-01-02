import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import type { RunClaude } from '../src/main/claude/cli'
import { claudePaths } from '../src/main/claude/paths'
import { Garage } from '../src/main/garage'
import { Backups } from '../src/main/safety/backups'
import { fakeGitHub, type FakeRepo } from './fake-github'
import { fakeHome } from './fake-home'

const skill = (text: string) => `---\ndescription: ${text}\n---\n`
const OLD = 'a'.repeat(40)
const NEW = 'b'.repeat(40)

interface Options {
  online?: boolean
  version?: string
  entry?: object
  manifest?: object
  onUpdate?: (args: string[]) => { code: number; stdout: string; version?: string }
}

async function setup(repos: Record<string, FakeRepo>, options: Options = {}) {
  const root = await fakeHome({
    'settings.json': {},
    'skills/mine/SKILL.md': skill('하나'),
    'installed/p/a.txt': '옛 내용',
    'market/.claude-plugin/marketplace.json': { name: 'm', plugins: [{ name: 'p', source: './p', ...options.entry }] },
    'market/p/.claude-plugin/plugin.json': { name: 'p', ...options.manifest },
    'market/p/a.txt': '새 내용',
    'plugins/known_marketplaces.json': {}
  })
  await writeFile(
    join(root, 'plugins/known_marketplaces.json'),
    JSON.stringify({ m: { source: { source: 'github', repo: 'o/market' }, installLocation: join(root, 'market') } })
  )
  let version = options.version
  const calls: string[] = []
  const run: RunClaude = async (args) => {
    if (args[1] === 'list') {
      const plugin = { id: 'p@m', scope: 'user', enabled: true, version, installPath: join(root, 'installed/p') }
      return { code: 0, stdout: JSON.stringify(version ? [plugin] : []), stderr: '' }
    }
    calls.push(args.slice(1).join(' '))
    if (args[1] === 'update') {
      const answer = options.onUpdate?.(args) ?? { code: 0, stdout: '{}', version: '2.0.0' }
      version = answer.version ?? version
      return { ...answer, stderr: '' }
    }
    return { code: 0, stdout: '{}', stderr: '' }
  }
  const { github, requests } = fakeGitHub(repos)
  const backups = new Backups(join(root, 'data/backups'))
  const garage = new Garage(
    new ClaudeModule(claudePaths(root), run, backups), backups, join(root, 'data'), github, () => options.online !== false
  )
  const install = async (address: string) => {
    const { token, choices } = await garage.inspect(address)
    await garage.install(token, choices[0]!.key)
  }
  return { root, garage, calls, requests, install }
}

/** 저장소에 새 커밋이 올라온 것처럼 바꾼다. */
function push(repo: FakeRepo, files: FakeRepo['files']): void {
  repo.old = { [repo.sha ?? OLD]: repo.files }
  repo.files = files
  repo.sha = NEW
}

it('새 커밋이 스킬 폴더를 바꿨을 때만 업데이트가 있다고 알린다', async () => {
  const repo: FakeRepo = { files: { 'skills/s/SKILL.md': skill('1'), 'README.md': '1' } }
  const { garage, install } = await setup({ 'o/r': repo })
  await install('https://github.com/o/r/tree/main/skills/s')
  expect((await garage.updates(true)).statuses['skill:s']).toEqual({ state: 'latest' })
  push(repo, { ...repo.files, 'README.md': '2' })
  expect((await garage.updates(true)).statuses['skill:s']).toEqual({ state: 'latest' })
  repo.files = { 'skills/s/SKILL.md': skill('2') }
  expect((await garage.updates(true)).statuses['skill:s']).toEqual({ state: 'available' })
  repo.files = { 'README.md': '3' }
  repo.sha = 'c'.repeat(40)
  repo.old = { [OLD]: { 'skills/s/SKILL.md': skill('1') } }
  expect((await garage.updates(true)).statuses['skill:s']).toMatchObject({ state: 'unknown', reason: expect.stringContaining('없어졌습니다') })
})

it('바뀔 파일과 직접 고친 파일을 보여 주고, 이전 버전은 휴지통에 남긴다', async () => {
  const repo: FakeRepo = { files: { 'SKILL.md': skill('1'), 'a.md': 'a', 'old.md': 'x' } }
  const { garage, root, install } = await setup({ 'o/s': repo })
  await install('o/s')
  await writeFile(join(root, 'skills/s/a.md'), '내가 고침')
  push(repo, { 'SKILL.md': skill('2'), 'a.md': 'a', 'run.py': 'print()' })
  await expect(garage.update('skill:s')).rejects.toThrow('먼저 확인')
  const preview = await garage.previewUpdate('skill:s')
  expect(preview).toMatchObject({ added: ['run.py'], removed: ['old.md'], edited: ['a.md'] })
  expect(preview.changed.sort()).toEqual(['SKILL.md', 'a.md'])
  expect(preview.risks).toMatchObject([{ label: '스크립트', names: ['run.py'], texts: ['print()'] }])

  expect(await garage.update('skill:s')).toEqual({ status: 'updated' })
  expect(await readFile(join(root, 'skills/s/a.md'), 'utf8')).toBe('a')
  expect((await garage.updates(false)).statuses['skill:s']).toEqual({ state: 'latest' })
  const [old] = await garage.listTrash()
  expect(old).toMatchObject({ name: 's', previousVersion: true })
  expect(await readFile(join(root, 'data/trash', old!.id, 'content/a.md'), 'utf8')).toBe('내가 고침')

  await garage.remove('skill:s', false)
  await garage.restoreTrash(old!.id)
  expect((await garage.updates(true)).statuses['skill:s']).toEqual({ state: 'available' })
})

it('하루에 한 번만 확인하고, 인터넷이 없으면 조용히 넘어간다', async () => {
  const repo: FakeRepo = { files: { 'SKILL.md': skill('1') } }
  const { garage, requests, install } = await setup({ 'o/s': repo })
  await install('o/s')
  await garage.updates(false)
  const count = requests.length
  await garage.updates(false)
  expect(requests).toHaveLength(count)

  const offline = await setup({}, { online: false })
  expect(await offline.garage.updates(false)).toEqual({ statuses: {} })
  await expect(offline.garage.updates(true)).rejects.toThrow('인터넷')
  expect(offline.requests).toEqual([])
})

it('확인하는 동안 지운 스킬은 늦게 온 결과로 되살아나지 않는다', async () => {
  const { garage, install } = await setup({ 'o/s': { files: { 'SKILL.md': skill('1') } } })
  await install('o/s')
  const checking = garage.updates(true)
  await garage.remove('skill:s', false)
  expect((await checking).statuses).not.toHaveProperty('skill:s')
})

it('출처를 모르는 스킬에 주소를 연결한다', async () => {
  const same: FakeRepo = { files: { 'skills/mine/SKILL.md': skill('하나').replaceAll('\n', '\r\n') } }
  const other: FakeRepo = { files: { 'SKILL.md': skill('둘') } }
  const { garage, root } = await setup({ 'o/same': same, 'o/mine': other, 'o/none': { files: { 'x/SKILL.md': '', 'y/SKILL.md': '' } } })
  await expect(garage.previewUpdate('skill:mine')).rejects.toThrow('출처를 모르는')
  await expect(garage.linkSource('skill:mine', 'o/none')).rejects.toThrow('찾지 못했습니다')
  expect(await garage.linkSource('skill:mine', 'o/same')).toEqual({ state: 'latest' })
  expect(await garage.linkSource('skill:mine', 'o/mine')).toEqual({ state: 'available' })
  expect((await garage.list()).items.find((item) => item.id === 'skill:mine')?.source).toBe('https://github.com/o/mine')
  expect(await garage.previewUpdate('skill:mine')).toMatchObject({ changed: ['SKILL.md'], edited: null })
  await garage.update('skill:mine')
  expect(await readFile(join(root, 'skills/mine/SKILL.md'), 'utf8')).toBe(skill('둘'))
  expect(await readdir(join(root, 'data/temp')).catch(() => [])).not.toContain('update')
})

it.each<[string, Options, object]>([
  ['플러그인 파일의 버전이 같음', { version: '1.0.0', manifest: { version: '1.0.0' }, entry: { version: '9' } }, { state: 'latest' }],
  ['플러그인 파일의 버전이 다름', { version: '1.0.0', manifest: { version: '2.0.0' } }, { state: 'available' }],
  ['목록의 버전이 다름', { version: '1.0.0', entry: { version: '1.1.0' } }, { state: 'available' }],
  ['커밋이 같음', { version: 'c'.repeat(12) }, { state: 'latest' }],
  ['커밋이 다름', { version: 'd'.repeat(12) }, { state: 'available' }],
  ['버전 없음', { version: 'unknown' }, { state: 'unknown' }],
  ['다른 저장소의 버전', { version: '1.0.0', entry: { source: { source: 'github', repo: 'o/p' } } }, { state: 'available' }],
  ['비교할 수 없는 곳', { version: '1.0.0', entry: { source: { source: 'npm', package: 'p' } } }, { state: 'unknown' }],
  ['목록에서 사라짐', { version: '1.0.0', entry: { name: '다른 이름' } }, { state: 'unknown' }]
])('플러그인 비교: %s', async (_name, options, expected) => {
  const repos = {
    'o/market': { files: {}, sha: 'c'.repeat(40) },
    'o/p': { files: { '.claude-plugin/plugin.json': { version: '3.0.0' } } }
  }
  const { garage, calls } = await setup(repos, options)
  expect((await garage.updates(true)).statuses['plugin:p@m']).toMatchObject(expected)
  expect(calls).toEqual(['marketplace update m --json'])
})

it('플러그인은 공식 명령으로 업데이트하고, 명령 실행은 허락받는다', async () => {
  const shownCommand = { command: 'make it', sha256: 'f'.repeat(64) }
  const { garage, calls } = await setup({}, {
    version: '1.0.0',
    manifest: { version: '2.0.0' },
    onUpdate: (args) =>
      args.includes('--accept-command')
        ? { code: 0, stdout: '{}', version: '2.0.0' }
        : { code: 1, stdout: JSON.stringify({ failureCode: 'command_source_refused', shownCommand }) }
  })
  expect(await garage.previewUpdate('plugin:p@m')).toMatchObject({ added: ['.claude-plugin/plugin.json'], changed: ['a.txt'], edited: [] })
  const asked = await garage.update('plugin:p@m')
  expect(asked).toEqual({ status: 'needs-approval', command: 'make it', approval: 'f'.repeat(64) })
  expect(await garage.update('plugin:p@m', 'f'.repeat(64))).toEqual({ status: 'updated' })
  expect(calls.at(-1)).toBe(`update p@m --scope user --json --accept-command ${'f'.repeat(64)}`)
  expect((await garage.listHistory())[0]).toMatchObject({ action: 'update', kind: 'plugin' })
})

it('버전이 그대로면 업데이트했다고 하지 않는다', async () => {
  const { garage } = await setup({}, { version: '1.0.0', manifest: { version: '2.0.0' }, onUpdate: () => ({ code: 0, stdout: '{}' }) })
  await garage.previewUpdate('plugin:p@m')
  await expect(garage.update('plugin:p@m')).rejects.toThrow('바꾼 것이 없습니다')
  expect(await garage.listHistory()).toEqual([])
})

it('여러 개를 확인해 두고 차례로 업데이트하며, 새로 생긴 명령을 알린다', async () => {
  const a: FakeRepo = { files: { 'SKILL.md': skill('가'), 'run.sh': 'echo 1' } }
  const b: FakeRepo = { files: { 'SKILL.md': skill('나') } }
  const { garage, install, root } = await setup({ 'o/a': a, 'o/b': b })
  await install('o/a')
  await install('o/b')
  push(a, { 'SKILL.md': skill('가2'), 'run.sh': 'echo 1' })
  push(b, { 'SKILL.md': skill('나2'), 'new.sh': 'echo 2' })
  expect(await garage.previewUpdate('skill:a')).toMatchObject({ changed: ['SKILL.md'], newRisks: false })
  expect(await garage.previewUpdate('skill:b')).toMatchObject({ added: ['new.sh'], newRisks: true })
  expect(await Promise.all([garage.update('skill:a'), garage.update('skill:b')])).toEqual([{ status: 'updated' }, { status: 'updated' }])
  expect(await readFile(join(root, 'skills/a/SKILL.md'), 'utf8')).toBe(skill('가2'))
  expect(await readFile(join(root, 'skills/b/SKILL.md'), 'utf8')).toBe(skill('나2'))
  await expect(garage.update('skill:a')).rejects.toThrow('먼저 확인')
})

it('설치가 끝나기 전에 다른 것을 살펴보고 이어서 설치할 수 있다', async () => {
  const { garage, root } = await setup({
    'o/a': { files: { 'SKILL.md': skill('가') } }, 'o/many': { files: { 'x/SKILL.md': skill('엑스'), 'y/SKILL.md': skill('와이') } }
  })
  const first = await garage.inspect('o/a')
  const installing = garage.install(first.token, first.choices[0]!.key)
  const second = await garage.inspect('o/many')
  const both = second.choices.map((choice) => garage.install(second.token, choice.key))
  expect((await garage.inspect('o/a')).token).not.toBe(first.token)
  await Promise.all([installing, ...both])
  expect((await readdir(join(root, 'skills'))).sort()).toEqual(['a', 'mine', 'x', 'y'])
  await expect(garage.install(first.token, first.choices[0]!.key)).rejects.toThrow('받아 둔 내용이 없습니다')
  await garage.dispose()
})
