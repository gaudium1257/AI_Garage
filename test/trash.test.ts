import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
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

async function setup(options: { uninstallWorks?: boolean } = {}) {
  const root = await fakeHome({
    'settings.json': {}, 'skills/a/SKILL.md': SKILL, 'skills/a/깊은/파일.txt': '내용', 'original/SKILL.md': SKILL
  })
  await symlink(join(root, 'original'), join(root, 'skills/linked'), 'junction')
  let installed = true
  const calls: string[] = []
  const run: RunClaude = async (args) => {
    if (args[1] === 'list') {
      return { code: 0, stdout: JSON.stringify(installed ? [{ id: 'p@m', scope: 'user', enabled: true }] : []), stderr: '' }
    }
    calls.push(args.slice(1).join(' '))
    if (options.uninstallWorks !== false) installed = false
    return { code: 0, stdout: '{}', stderr: '' }
  }
  const { github } = fakeGitHub({ 'o/new': { files: { 'SKILL.md': SKILL } } })
  const backups = new Backups(join(root, 'data/backups'))
  const garage = new Garage(new ClaudeModule(claudePaths(root), run, backups), backups, join(root, 'data'), github)
  const skills = () => readdir(join(root, 'skills'))
  return { root, garage, calls, skills }
}

it('깃허브 주소로 설치한 스킬을 삭제했다가 복구하면 그대로 돌아온다', async () => {
  const { garage, root, skills } = await setup()
  const { token } = await garage.inspect('o/new')
  await garage.install(token, 'skill:')
  const records = await readFile(join(root, 'data/skills.json'), 'utf8')
  await garage.setEnabled('skill:new', false)
  await garage.remove('skill:new', false)
  expect(await skills()).not.toContain('new')
  const [entry] = await garage.listTrash()
  expect(entry).toMatchObject({ name: 'new', previousVersion: false })
  await garage.restoreTrash(entry!.id)
  expect((await garage.list()).items.find((item) => item.id === 'skill:new')).toMatchObject({
    enabled: false, source: 'https://github.com/o/new'
  })
  expect(await readFile(join(root, 'data/skills.json'), 'utf8')).toBe(records)
  expect(await garage.listTrash()).toEqual([])
  expect((await garage.listHistory()).map((one) => one.action)).toEqual(['restore', 'remove', 'disable', 'install'])
})

it('링크로 연결된 스킬은 링크만 지우고 원본은 남긴다', async () => {
  const { garage, root, skills } = await setup()
  await garage.remove('skill:linked', false)
  expect(await skills()).toEqual(['a'])
  expect(await readdir(join(root, 'original'))).toEqual(['SKILL.md'])
  await garage.restoreTrash((await garage.listTrash())[0]!.id)
  expect((await garage.list()).items.map((item) => item.id)).toContain('skill:linked')
})

it('같은 이름이 새로 생겼으면 덮어쓰지 않고 휴지통에 남긴다', async () => {
  const { garage, root } = await setup()
  await garage.remove('skill:a', false)
  await mkdir(join(root, 'skills/a'))
  await writeFile(join(root, 'skills/a/SKILL.md'), '새 것')
  const [entry] = await garage.listTrash()
  await expect(garage.restoreTrash(entry!.id)).rejects.toThrow('이미 있어')
  expect(await readFile(join(root, 'skills/a/SKILL.md'), 'utf8')).toBe('새 것')
  expect(await garage.listTrash()).toHaveLength(1)
})

it('고른 것만 완전히 지우고, 휴지통 밖은 건드리지 않는다', async () => {
  const { garage, root } = await setup()
  await garage.remove('skill:a', false)
  await garage.remove('skill:linked', false)
  for (const id of ['..', '../../skills', 'x'.repeat(36)]) await expect(garage.eraseTrash([id])).rejects.toThrow()
  const linked = (await garage.listTrash()).find((entry) => entry.name === 'linked')!
  await garage.eraseTrash([linked.id])
  expect((await garage.listTrash()).map((entry) => entry.name)).toEqual(['a'])
  expect(await readdir(join(root, 'original'))).toEqual(['SKILL.md'])
})

it.each([[false, ' --keep-data'], [true, '']])('플러그인은 공식 명령으로 지운다 (데이터 삭제 %s)', async (withData, flag) => {
  const { garage, calls } = await setup()
  await garage.remove('plugin:p@m', withData)
  expect(calls).toEqual([`uninstall p@m --scope user --json${flag}`])
  expect(await garage.listBackups()).toHaveLength(2)
})

it('삭제했다는데 남아 있으면 멈추고, 없는 항목은 거절한다', async () => {
  const { garage } = await setup({ uninstallWorks: false })
  await expect(garage.remove('skill:없음', false)).rejects.toThrow('찾지 못했습니다')
  await expect(garage.remove('mcp:x', false)).rejects.toThrow()
  await expect(garage.remove('plugin:p@m', false)).rejects.toThrow('남아 있습니다')
  await expect(garage.remove('skill:a', false)).rejects.toThrow('보기만')
})
