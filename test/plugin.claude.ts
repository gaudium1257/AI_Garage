import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { TEXT_ONLY } from '../src/main/claude/cli'
import { fakeGitHub } from './fake-github'
import { realClaude } from './real-claude'

it('플러그인의 새 버전을 찾아 업데이트하고 지운다', async () => {
  const { root, garage } = await realClaude(fakeGitHub({}).github)
  const id = 'plugin:sample@garage-test'
  expect((await garage.updates(true)).statuses[id]).toEqual({ state: 'latest' })
  await writeFile(join(root, 'market/sample/.claude-plugin/plugin.json'), '{"name":"sample","version":"2.0.0"}')
  expect((await garage.updates(true)).statuses[id]).toEqual({ state: 'available' })
  await garage.previewUpdate(id)
  expect(await garage.update(id)).toEqual({ status: 'updated' })
  expect((await garage.list()).items.find((item) => item.id === id)?.version).toBe('2.0.0')
  await garage.remove(id, false)
  expect((await garage.list()).items.some((item) => item.id === id)).toBe(false)
})

it('요약할 때는 도구, 스킬, MCP가 모두 비어 있다', async () => {
  const { session } = await realClaude(fakeGitHub({}).github)
  expect(await session(TEXT_ONLY)).toMatchObject({ tools: [], skills: [], mcp_servers: [] })
})
