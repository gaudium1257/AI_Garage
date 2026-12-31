import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { fakeGitHub } from './fake-github'
import { realClaude } from './real-claude'

// Claude Code는 자기 세션 안에서 설정을 표준 입력으로 등록하는 것을 막는다. 일반 터미널에서 실행해야 확인된다.
const insideSession = Boolean(process.env['CLAUDECODE'])

it.skipIf(insideSession)('실제 Claude Code에서 MCP를 껐다 켜고, 삭제했다 복구해도 설정이 같다', async () => {
  const { config, garage, run } = await realClaude(fakeGitHub({}).github)
  const wanted = {
    local: { type: 'stdio', command: 'cmd', args: ['/c', '한글 "따옴표" & %PATH%'], env: { KEY: 'fake' }, timeout: 5000 },
    remote: { type: 'http', url: 'http://127.0.0.1:9/mcp?a=1', headers: { 'X-Key': 'fake' }, oauth: { clientId: 'a', callbackPort: 8080 } }
  }
  const servers = async () => (JSON.parse(await readFile(join(config, '.claude.json'), 'utf8')) as { mcpServers: object }).mcpServers
  for (const [name, server] of Object.entries(wanted)) {
    expect(await run(['mcp', 'add-json', name, '-', '--scope', 'user'], JSON.stringify(server))).toMatchObject({ code: 0 })
  }
  expect(await servers()).toEqual(wanted)
  for (const name of Object.keys(wanted)) {
    await garage.setEnabled(`mcp:${name}`, false)
    expect(await servers()).not.toHaveProperty(name)
    await garage.setEnabled(`mcp:${name}`, true)
  }
  expect(await servers()).toEqual(wanted)
  await garage.remove('mcp:local', false)
  await garage.restoreTrash((await garage.listTrash())[0]!.id)
  expect(await servers()).toEqual(wanted)
})

it.skipIf(insideSession)('실제 Claude Code에 탐색에서 고른 MCP를 추가한다', async () => {
  const { config, garage } = await realClaude(fakeGitHub({}).github)
  const { id } = await garage.previewMcp('http://127.0.0.1:9/mcp?a=1')
  await garage.installMcp({ id, option: 'remote-0', name: 'added', values: { 'header-Authorization': 'Bearer fake' } })
  const { mcpServers } = JSON.parse(await readFile(join(config, '.claude.json'), 'utf8')) as { mcpServers: object }
  expect(mcpServers).toEqual({ added: { type: 'http', url: 'http://127.0.0.1:9/mcp?a=1', headers: { Authorization: 'Bearer fake' } } })
})
