import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { fakeGitHub } from './fake-github'
import { realClaude } from './real-claude'

// Claude Code가 업데이트된 뒤에도 앱이 기대하는 동작이 그대로인지 확인한다.
it('끈 스킬과 플러그인이 새 세션에서 사라지고, 되돌리면 설정 값이 처음과 같다', async () => {
  const { config, garage, session } = await realClaude(fakeGitHub({}).github)
  const settings = async () => JSON.parse(await readFile(join(config, 'settings.json'), 'utf8')) as unknown
  const sessionSkills = async () => (await session()).skills.filter((name) => /folder-name|inside/.test(name)).sort()

  const before = await settings()
  expect(await sessionSkills()).toEqual(['folder-name', 'sample:inside'])
  const first = await garage.setEnabled('skill:folder-name', false)
  const second = await garage.setEnabled('plugin:sample@garage-test', false)
  expect(await sessionSkills()).toEqual([])
  const { items, problems } = await garage.list()
  expect(problems).toEqual([])
  expect(items.filter((item) => /folder-name|sample/.test(item.id)).every((item) => !item.enabled)).toBe(true)

  await garage.undo(second!.id)
  await garage.undo(first!.id)
  expect(await settings()).toEqual(before)
  expect(await sessionSkills()).toEqual(['folder-name', 'sample:inside'])
})
