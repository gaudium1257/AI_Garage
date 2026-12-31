import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { fakeGitHub } from './fake-github'
import { realClaude } from './real-claude'

it('.mcp.json의 MCP를 끄면 그 프로젝트의 새 세션에서 연결하지 않는다', async () => {
  const { root, garage, session } = await realClaude(fakeGitHub({}).github)
  const game = join(root, 'game')
  await mkdir(game)
  const server = { type: 'http', url: 'http://127.0.0.1:9/mcp' }
  await writeFile(join(game, '.mcp.json'), JSON.stringify({ mcpServers: { kept: server, dropped: { ...server, url: `${server.url}2` } } }))
  await garage.addProject(game)
  const names = async () => ((await session(['-p'], game)).mcp_servers as { name: string }[]).map((one) => one.name).sort()
  expect(await names()).toEqual(['dropped', 'kept'])
  await garage.setInProject(game, 'project-mcp:dropped', 'off')
  expect(await names()).toEqual(['kept'])
})
