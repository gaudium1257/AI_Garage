import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import type { RunClaude } from '../src/main/claude/cli'
import { claudePaths } from '../src/main/claude/paths'
import { Garage } from '../src/main/garage'
import { Backups } from '../src/main/safety/backups'
import { fakeGitHub } from './fake-github'
import { fakeHome } from './fake-home'

const SKILL = '---\ndescription: 시험\n---\n'

/** `needs`는 켜져 있어야 하는 플러그인. 공식 명령처럼 어긋나면 거절한다. */
async function setup(needs: Record<string, string> = {}) {
  const root = await fakeHome({ 'settings.json': { model: 'x' }, 'skills/a/SKILL.md': SKILL, 'skills/b/SKILL.md': SKILL })
  const plugins = new Map([['p@m', true], ['q@m', true]])
  const control = { broken: new Set<string>(), list: true, ignore: false }
  const run: RunClaude = async (args) => {
    if (args[1] === 'list') {
      const list = [...plugins].map(([id, enabled]) => ({ id, scope: 'user', enabled }))
      return { code: control.list ? 0 : 1, stdout: JSON.stringify(list), stderr: '' }
    }
    const [, action, id = ''] = args
    const enable = action === 'enable'
    const blocked = enable
      ? needs[id] && !plugins.get(needs[id])
      : Object.entries(needs).some(([one, needed]) => needed === id && plugins.get(one))
    if (blocked || control.broken.has(`${action} ${id}`)) return { code: 1, stdout: '{"message":"안 됨"}', stderr: '' }
    if (!control.ignore) plugins.set(id, enable)
    return { code: 0, stdout: '{}', stderr: '' }
  }
  const backups = new Backups(join(root, 'data/backups'))
  const garage = new Garage(
    new ClaudeModule(claudePaths(root), run, backups), backups, join(root, 'data'), fakeGitHub({}).github
  )
  const state = async () =>
    Object.fromEntries((await garage.list()).items.filter((item) => item.kind !== 'mcp').map((item) => [item.name, item.enabled]))
  const save = async (name: string) => (await garage.savePreset(name)).find((preset) => preset.name === name)!.id
  const settings = async () => JSON.parse(await readFile(join(root, 'settings.json'), 'utf8')) as unknown
  return { root, garage, plugins, control, state, save, settings }
}

it('저장한 조합을 한 번에 불러오고 한 번에 되돌린다', async () => {
  const { garage, state, save, settings } = await setup()
  await garage.setEnabled('skill:a', false)
  await garage.setEnabled('plugin:p@m', false)
  const id = await save('게임')
  expect((await garage.listPresets())[0]).toMatchObject({ name: '게임', on: 2, off: 2 })
  await garage.setEnabled('skill:a', true)
  await garage.setEnabled('plugin:p@m', true)
  await garage.setEnabled('skill:b', false)
  const before = await state()

  expect(await garage.previewPreset(id)).toEqual({ enable: ['b'], disable: ['a', 'p'], mayNeedLogin: [], added: [], missing: [] })
  const entry = await garage.applyPreset(id)
  expect(await state()).toEqual({ a: false, b: true, p: false, q: true })
  expect(await settings()).toEqual({ model: 'x', skillOverrides: { a: 'off' } })
  const history = await garage.listHistory()
  expect(history[0]).toMatchObject({ kind: 'preset', action: 'preset', name: '게임', undoable: true, superseded: false })
  expect(history.slice(1, 4).map((one) => one.superseded)).toEqual([true, true, true])
  expect(await garage.applyPreset(id)).toBeNull()

  await garage.undo(entry!.id)
  expect(await state()).toEqual(before)
})

it('불러온 뒤에 바꾼 항목이 있으면 그것부터 되돌리게 한다', async () => {
  const { garage, save } = await setup()
  const id = await save('모두 켬')
  await garage.setEnabled('skill:a', false)
  const preset = await garage.applyPreset(id)
  const later = await garage.setEnabled('skill:a', false)
  await expect(garage.undo(preset!.id)).rejects.toThrow('최근 기록부터')
  await garage.undo(later!.id)
  await garage.undo(preset!.id)
})

it('저장한 뒤에 설치한 것은 두고, 없는 것은 건너뛴다', async () => {
  const { garage, root, state, save } = await setup()
  await garage.setEnabled('skill:b', false)
  const id = await save('x')
  await garage.setEnabled('skill:b', true)
  await rm(join(root, 'skills/a'), { recursive: true })
  await mkdir(join(root, 'skills/c'))
  await writeFile(join(root, 'skills/c/SKILL.md'), SKILL)
  expect(await garage.previewPreset(id)).toEqual({ enable: [], disable: ['b'], mayNeedLogin: [], added: ['c'], missing: ['a'] })
  await garage.applyPreset(id)
  expect(await state()).toMatchObject({ b: false, c: true })
})

it('서로 필요한 플러그인은 순서를 바꿔서라도 모두 바꾼다', async () => {
  const { garage, plugins, save } = await setup({ 'q@m': 'p@m' })
  const on = await save('켬')
  await garage.setEnabled('plugin:q@m', false)
  await garage.setEnabled('plugin:p@m', false)
  const off = await save('끔')
  await garage.applyPreset(on)
  expect([...plugins.values()]).toEqual([true, true])
  const entry = await garage.applyPreset(off)
  expect([...plugins.values()]).toEqual([false, false])
  await garage.undo(entry!.id)
  expect([...plugins.values()]).toEqual([true, true])
})

it('하나라도 실패하면 모두 원래대로 돌리고, 돌리지 못한 것을 알린다', async () => {
  const { garage, control, state, save, settings } = await setup()
  await garage.setEnabled('skill:a', false)
  await garage.setEnabled('plugin:p@m', false)
  await garage.setEnabled('plugin:q@m', false)
  const id = await save('끔')
  await garage.setEnabled('skill:a', true)
  await garage.setEnabled('plugin:p@m', true)
  await garage.setEnabled('plugin:q@m', true)
  const before = await state()
  const count = (await garage.listHistory()).length

  control.broken.add('disable q@m')
  await expect(garage.applyPreset(id)).rejects.toThrow('바꾼 것은 모두 원래대로 돌렸습니다. 이유: q: Claude Code의 답: 안 됨')
  expect(await state()).toEqual(before)
  expect(await settings()).toEqual({ model: 'x' })
  expect(await garage.listHistory()).toHaveLength(count)

  control.broken.add('enable p@m')
  await expect(garage.applyPreset(id)).rejects.toThrow('되돌리지 못한 것: p')
})

it('Claude Code가 예상과 다르게 동작하면 그 뒤로는 보기만 한다', async () => {
  const { garage, control, save } = await setup()
  const id = await save('켬')
  await garage.setEnabled('plugin:p@m', false)
  control.ignore = true
  await expect(garage.applyPreset(id)).rejects.toThrow('바뀌지 않았습니다')
  await expect(garage.setEnabled('skill:a', false)).rejects.toThrow('보기만')
})

it('이름이 비거나 겹치면 저장하지 않고, 목록을 다 읽지 못하면 쓰지 않는다', async () => {
  const { garage, control, root, save } = await setup()
  const id = await save('하나')
  await expect(garage.savePreset(' ')).rejects.toThrow('이름을 넣어')
  await expect(garage.savePreset('하나 ')).rejects.toThrow('이름이 같은')
  control.list = false
  await expect(garage.applyPreset(id)).rejects.toThrow('다 읽지 못해')
  await expect(garage.savePreset('둘')).rejects.toThrow('다 읽지 못해')
  expect(await garage.removePreset(id)).toEqual([])
  await writeFile(join(root, 'data/presets.json'), '{ 망가짐')
  await expect(garage.listPresets()).rejects.toThrow('문법 오류')
})
