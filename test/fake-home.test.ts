import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { fakeHome } from './fake-home'

it('가짜 설정 폴더에 파일을 만든다', async () => {
  const root = await fakeHome({ 'claude/settings.json': { model: 'x' } })
  expect(JSON.parse(await readFile(join(root, 'claude/settings.json'), 'utf8'))).toEqual({ model: 'x' })
})
