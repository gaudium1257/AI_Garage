import { expect, it } from 'vitest'
import { fakeGitHub } from './fake-github'
import { realClaude } from './real-claude'

it('깃허브 주소로 설치한 스킬을 지웠다가 복구하면 새 세션에서 다시 쓸 수 있다', async () => {
  const { github } = fakeGitHub({ 'o/new-skill': { files: { 'SKILL.md': '---\ndescription: 시험\n---\n본문' } } })
  const { garage, session } = await realClaude(github)
  const has = async () => (await session()).skills.includes('new-skill')
  const { token } = await garage.inspect('o/new-skill')
  await garage.install(token, 'skill:')
  expect(await has()).toBe(true)
  await garage.remove('skill:new-skill', false)
  expect(await has()).toBe(false)
  await garage.restoreTrash((await garage.listTrash())[0]!.id)
  expect(await has()).toBe(true)
})
