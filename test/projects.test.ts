import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import type { RunClaude } from '../src/main/claude/cli'
import { claudePaths } from '../src/main/claude/paths'
import { Garage } from '../src/main/garage'
import { Backups } from '../src/main/safety/backups'
import { itemsInProject } from '../src/renderer/src/view'
import { fakeGitHub } from './fake-github'
import { fakeHome } from './fake-home'

const SKILL = '---\ndescription: 시험\n---\n'

async function setup(local?: string | object, shared?: object) {
  const root = await fakeHome({
    'pc/settings.json': { skillOverrides: { unity: 'off' } },
    'pc/skills/unity/SKILL.md': SKILL,
    'pc/skills/b/SKILL.md': SKILL,
    'game/readme.txt': '',
    'other/readme.txt': '',
    ...(local === undefined ? {} : { 'game/.claude/settings.local.json': local }),
    ...(shared ? { 'game/.claude/settings.json': shared } : {})
  })
  const game = join(root, 'game')
  const other = join(root, 'other')
  const recorded = [game.replaceAll('\\', '/'), game.toUpperCase(), join(root, '없는 폴더'), 'relative']
  await writeFile(join(root, 'pc/.claude.json'), JSON.stringify({ projects: Object.fromEntries(recorded.map((path) => [path, {}])) }))
  const run: RunClaude = async () => ({
    code: 0, stdout: JSON.stringify([{ id: 'p@m', scope: 'user', enabled: true }]), stderr: ''
  })
  const backups = new Backups(join(root, 'data/backups'))
  const garage = new Garage(
    new ClaudeModule(claudePaths(join(root, 'pc')), run, backups), backups, join(root, 'data'), fakeGitHub({}).github
  )
  const read = async (path: string) => JSON.parse(await readFile(join(root, path), 'utf8')) as unknown
  return { root, game, other, garage, read, local: () => read('game/.claude/settings.local.json') }
}

it('PC에서 끈 스킬을 한 프로젝트에서만 켜고, 되돌린다', async () => {
  const { garage, game, read, local } = await setup({ model: 'x' })
  const entry = await garage.setInProject(game, 'skill:unity', 'on')
  expect(await local()).toEqual({ model: 'x', skillOverrides: { unity: 'on' } })
  expect(await read('pc/settings.json')).toEqual({ skillOverrides: { unity: 'off' } })
  const enabled = async () => {
    const items = itemsInProject((await garage.list()).items, await garage.projectState(game))
    return items.find((item) => item.id === 'skill:unity')!.enabled
  }
  expect(await enabled()).toBe(true)
  expect((await garage.listHistory())[0]).toMatchObject({ action: 'enable', name: 'unity', project: game, undoable: true })
  await garage.undo(entry!.id)
  expect(await local()).toEqual({ model: 'x' })
  expect(await enabled()).toBe(false)
})

it('플러그인도 고르고, PC 설정 따름으로 돌리면 항목을 지운다', async () => {
  const { garage, game, local } = await setup()
  await garage.setInProject(game, 'plugin:p@m', 'on')
  await garage.setInProject(game, 'plugin:p@m', 'off')
  expect(await local()).toEqual({ enabledPlugins: { 'p@m': false } })
  expect(await garage.setInProject(game, 'plugin:p@m', 'off')).toBeNull()
  await garage.setInProject(game, 'plugin:p@m', 'inherit')
  expect(await local()).toEqual({})
  expect((await garage.listHistory()).map((entry) => entry.action)).toEqual(['inherit', 'disable', 'enable'])
})

it('같은 항목이라도 PC 전체와 프로젝트의 기록은 따로 되돌린다', async () => {
  const { garage, game, read } = await setup()
  const pc = await garage.setEnabled('skill:unity', true)
  await garage.setInProject(game, 'skill:unity', 'off')
  expect((await garage.listHistory()).map((entry) => entry.superseded)).toEqual([false, false])
  await garage.undo(pc!.id)
  expect(await read('pc/settings.json')).toEqual({ skillOverrides: { unity: 'off' } })
})

it('팀 설정은 읽기만 하고, 내 설정이 우선한다', async () => {
  const shared = { skillOverrides: { b: 'off' }, enabledPlugins: { 'p@m': false } }
  const { garage, game, read } = await setup({ skillOverrides: { b: 'name-only' } }, shared)
  const state = await garage.projectState(game)
  expect(state).toMatchObject({ choices: { 'skill:b': 'on' }, shared: { 'skill:b': 'off', 'plugin:p@m': 'off' } })
  const items = itemsInProject((await garage.list()).items, state)
  expect(items.map((item) => [item.id, item.enabled])).toEqual(
    expect.arrayContaining([['skill:b', true], ['plugin:p@m', false], ['skill:unity', false]])
  )
  await garage.setInProject(game, 'plugin:p@m', 'on')
  expect(await read('game/.claude/settings.json')).toEqual(shared)
})

it('기록된 폴더 중 있는 것만 한 번씩 보여 주고, 추가하고 숨길 수 있다', async () => {
  const { garage, game, other, root } = await setup()
  expect((await garage.listProjects()).map((project) => project.name)).toEqual(['game'])
  await garage.addProject(other)
  await garage.setProjectHidden(game, true)
  expect((await garage.listProjects()).map(({ name, hidden }) => [name, hidden])).toEqual([['game', true], ['other', false]])
  await garage.addProject(game)
  expect((await garage.listProjects())[0]).toMatchObject({ name: 'game', hidden: false })
  await expect(garage.setInProject(root, 'skill:b', 'off')).rejects.toThrow('찾지 못했습니다')
})

it('PC 전체 설정 폴더는 프로젝트로 받지 않는다', async () => {
  const root = await fakeHome({ '.claude/settings.json': {} })
  const backups = new Backups(join(root, 'data/backups'))
  const run: RunClaude = async () => ({ code: 0, stdout: '[]', stderr: '' })
  const garage = new Garage(
    new ClaudeModule(claudePaths('', root), run, backups), backups, join(root, 'data'), fakeGitHub({}).github
  )
  await writeFile(join(root, '.claude.json'), JSON.stringify({ projects: { [root]: {} } }))
  expect(await garage.listProjects()).toEqual([])
  await expect(garage.addProject(root)).rejects.toThrow('PC 전체 설정')
})

it('지워진 프로젝트 폴더를 새로 만들지 않고, 망가진 설정은 고치지 않는다', async () => {
  const { garage, game, root } = await setup('{ 망가짐')
  await expect(garage.setInProject(game, 'skill:b', 'off')).rejects.toThrow('문법 오류')
  expect(await readFile(join(game, '.claude/settings.local.json'), 'utf8')).toBe('{ 망가짐')
  await rm(join(game, '.claude/settings.local.json'))
  const entry = await garage.setInProject(game, 'skill:b', 'off')
  await rm(game, { recursive: true })
  await expect(garage.undo(entry!.id)).rejects.toThrow('찾지 못했습니다')
  await expect(stat(join(root, 'game'))).rejects.toThrow()
})

it('프로젝트 설정 파일의 백업도 되돌린다', async () => {
  const { garage, game, local } = await setup({ model: 'x' })
  await garage.setInProject(game, 'skill:b', 'off')
  await garage.setEnabled('skill:b', false)
  const backups = await garage.listBackups()
  expect(backups.filter((backup) => backup.original).map((backup) => backup.project)).toEqual([undefined, game])
  await garage.restoreBackup('original', game)
  expect(await local()).toEqual({ model: 'x' })
})

it('개인 설정 파일이 git에 올라갈 수 있으면 알린다', async () => {
  const { garage, game } = await setup()
  expect((await garage.projectState(game)).exposed).toBe(false)
  const env = { ...process.env, GIT_CONFIG_GLOBAL: 'NUL' }
  execFileSync('git', ['init', '-q'], { cwd: game, env })
  // PC의 전역 제외 목록이 결과를 바꾸지 않게 한다.
  execFileSync('git', ['config', 'core.excludesFile', 'none'], { cwd: game, env })
  expect((await garage.projectState(game)).exposed).toBe(true)
  await writeFile(join(game, '.gitignore'), '.claude/settings.local.json\n')
  expect((await garage.projectState(game)).exposed).toBe(false)
})
