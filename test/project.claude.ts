import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { fakeGitHub } from './fake-github'
import { realClaude } from './real-claude'

it('PC에서 끈 스킬이 한 프로젝트에서만 켜지고, 프리셋 하나로 조합이 바뀐다', async () => {
  const { root, garage, session } = await realClaude(fakeGitHub({}).github)
  const [game, other] = [join(root, 'game'), join(root, 'other')]
  await Promise.all([mkdir(game), mkdir(other)])
  await garage.addProject(game)
  const skillsIn = async (folder: string) =>
    (await session(['-p'], folder)).skills.filter((name) => /folder-name|inside/.test(name)).sort()

  const { id: all } = (await garage.savePreset('모두 켬'))[0]!
  await garage.setEnabled('skill:folder-name', false)
  await garage.setEnabled('plugin:sample@garage-test', false)
  await garage.setInProject(game, 'skill:folder-name', 'on')
  await garage.setInProject(game, 'plugin:sample@garage-test', 'on')
  expect(await Promise.all([skillsIn(game), skillsIn(other)])).toEqual([['folder-name', 'sample:inside'], []])

  await garage.applyPreset(all)
  await garage.setInProject(game, 'skill:folder-name', 'off')
  await garage.setInProject(game, 'plugin:sample@garage-test', 'inherit')
  expect(await Promise.all([skillsIn(game), skillsIn(other)])).toEqual([['sample:inside'], ['folder-name', 'sample:inside']])
})
