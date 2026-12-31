import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import type { RunClaude } from '../src/main/claude/cli'
import { claudePaths } from '../src/main/claude/paths'
import { Garage } from '../src/main/garage'
import { GitHub } from '../src/main/install/github'
import { Backups } from '../src/main/safety/backups'
import { fakeHome } from './fake-home'

const SKILL = '---\ndescription: 시험\n---\n'

async function setup(settings: string | object = {}, options: { ignoreCommands?: boolean; fail?: string } = {}) {
  const root = await fakeHome({
    'settings.json': settings,
    'skills/a/SKILL.md': SKILL,
    'skills/b/SKILL.md': SKILL,
    'skills/synced/account/pdf/SKILL.md': SKILL
  })
  const plugin = { id: 'p@m', scope: 'user', enabled: true }
  const commands: string[] = []
  const run: RunClaude = async (args) => {
    if (args[1] === 'list') return { code: 0, stdout: JSON.stringify([plugin]), stderr: '' }
    commands.push(args.join(' '))
    if (options.fail) return { code: 1, stdout: JSON.stringify({ message: options.fail }), stderr: '' }
    if (!options.ignoreCommands) plugin.enabled = args[1] === 'enable'
    return { code: 0, stdout: '{}', stderr: '' }
  }
  const data = join(root, 'data')
  const backups = new Backups(join(data, 'backups'))
  const garage = new Garage(new ClaudeModule(claudePaths(root), run, backups), backups, data, new GitHub(fetch))
  const text = () => readFile(join(root, 'settings.json'), 'utf8')
  return { root, data, garage, plugin, commands, text, json: async () => JSON.parse(await text()) as unknown }
}

describe('스킬', () => {
  it.each([
    ['설정이 없음', {}],
    ['빈 설정이 있음', { skillOverrides: {} }],
    ['다른 스킬이 꺼져 있음', { skillOverrides: { b: 'off' } }],
    ['이름만 보이는 상태', { skillOverrides: { a: 'name-only' } }]
  ])('끄고 되돌리면 설정 값이 처음과 같다 (%s)', async (_name, settings) => {
    const { garage, json } = await setup({ model: 'x', ...settings })
    const entry = await garage.setEnabled('skill:a', false)
    expect(await json()).toMatchObject({ model: 'x', skillOverrides: { a: 'off' } })
    await garage.undo(entry!.id)
    expect(await json()).toEqual({ model: 'x', ...settings })
  })

  it('켜고 되돌리면 다시 꺼진다', async () => {
    const settings = { skillOverrides: { a: 'off' } }
    const { garage, json } = await setup(settings)
    const entry = await garage.setEnabled('skill:a', true)
    expect(await json()).toEqual({})
    await garage.undo(entry!.id)
    expect(await json()).toEqual(settings)
  })

  it('이미 원하는 상태면 아무것도 하지 않는다', async () => {
    const { garage, text } = await setup()
    const before = await text()
    expect(await garage.setEnabled('skill:a', true)).toBeNull()
    expect(await text()).toBe(before)
    expect(await garage.listHistory()).toEqual([])
  })

  it.each(['skill:없음', 'skill:synced/pdf', 'skill:plugin:p@m/x', 'mcp:x', 'plugin:p@m#project', 'plugin:x@builtin'])(
    '바꿀 수 없는 항목(%s)은 거절한다',
    async (id) => {
      const { garage, commands, text } = await setup()
      const before = await text()
      await expect(garage.setEnabled(id, false)).rejects.toThrow()
      expect(await text()).toBe(before)
      expect(commands).toEqual([])
    }
  )
})

describe('플러그인', () => {
  it('공식 명령으로 끄고, 백업한 뒤 되돌린다', async () => {
    const { garage, plugin, commands } = await setup()
    const entry = await garage.setEnabled('plugin:p@m', false)
    expect(plugin.enabled).toBe(false)
    expect(await garage.listBackups()).toHaveLength(2)
    await garage.undo(entry!.id)
    expect(plugin.enabled).toBe(true)
    expect(commands).toEqual(['plugin disable p@m --scope user --json', 'plugin enable p@m --scope user --json'])
  })

  it('설정 파일이 망가져 있으면 명령을 실행하지 않는다', async () => {
    const { garage, commands } = await setup('{ 망가짐')
    await expect(garage.setEnabled('plugin:p@m', false)).rejects.toThrow('문법 오류')
    expect(commands).toEqual([])
  })

  it('실패하면 이유를 알려 주고 계속 쓸 수 있다', async () => {
    const { garage } = await setup({}, { fail: 'needed by q' })
    await expect(garage.setEnabled('plugin:p@m', false)).rejects.toThrow('needed by q')
    expect(await garage.listHistory()).toEqual([])
    await expect(garage.setEnabled('skill:a', false)).resolves.not.toBeNull()
  })

  it('성공했다는데 바뀌지 않으면 그 뒤로는 보기만 한다', async () => {
    const { garage } = await setup({}, { ignoreCommands: true })
    await expect(garage.setEnabled('plugin:p@m', false)).rejects.toThrow('바뀌지 않았습니다')
    await expect(garage.setEnabled('skill:a', false)).rejects.toThrow('보기만')
    expect((await garage.list()).items.length).toBeGreaterThan(0)
  })
})

describe('기록', () => {
  it('동시에 눌러도 모두 반영하고 최신 것부터 보여 준다', async () => {
    const { garage, json } = await setup()
    await Promise.all([garage.setEnabled('skill:a', false), garage.setEnabled('skill:b', false)])
    expect(await json()).toEqual({ skillOverrides: { a: 'off', b: 'off' } })
    const history = await garage.listHistory()
    expect(history.map((entry) => entry.name)).toEqual(['b', 'a'])
    expect(history[0]).not.toHaveProperty('before')
  })

  it('되돌리기는 그 항목만 바꾸고 두 번 되돌리지 않는다', async () => {
    const { garage, json } = await setup()
    const a = await garage.setEnabled('skill:a', false)
    await garage.setEnabled('skill:b', false)
    await garage.undo(a!.id)
    expect(await json()).toEqual({ skillOverrides: { b: 'off' } })
    await expect(garage.undo(a!.id)).rejects.toThrow('이미 되돌린')
  })

  it('나중에 또 바꾼 항목은 최근 기록부터 되돌리게 한다', async () => {
    const { garage } = await setup()
    const first = await garage.setEnabled('skill:a', false)
    const second = await garage.setEnabled('skill:a', true)
    await expect(garage.undo(first!.id)).rejects.toThrow('최근 기록부터')
    await garage.undo(second!.id)
    await garage.undo(first!.id)
  })

  it('기록을 남기지 못하면 바꾼 것도 취소한다', async () => {
    const { garage, data, json } = await setup({ model: 'x' })
    await mkdir(join(data, 'history.json'), { recursive: true })
    await expect(garage.setEnabled('skill:a', false)).rejects.toThrow()
    expect(await json()).toEqual({ model: 'x' })
    await rm(join(data, 'history.json'), { recursive: true })
  })

  it('기록 파일이 망가지면 옆에 남겨 두고 새로 시작한다', async () => {
    const { garage, data } = await setup()
    await mkdir(data, { recursive: true })
    await writeFile(join(data, 'history.json'), '망가짐')
    await garage.setEnabled('skill:a', false)
    expect(await garage.listHistory()).toHaveLength(1)
    expect((await readdir(data)).some((name) => name.startsWith('history.json.broken-'))).toBe(true)
  })

  it('설정 파일 전체를 최초 원본으로 되돌린다', async () => {
    const { garage, json } = await setup({ model: 'x' })
    await garage.setEnabled('skill:a', false)
    await garage.setEnabled('skill:b', false)
    await garage.restoreBackup('original')
    expect(await json()).toEqual({ model: 'x' })
  })
})
