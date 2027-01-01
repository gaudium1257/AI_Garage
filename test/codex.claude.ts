import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import { McpShelf } from '../src/main/claude/mcp-shelf'
import { claudePaths } from '../src/main/claude/paths'
import { CodexModule } from '../src/main/codex'
import { codexPaths } from '../src/main/codex/paths'
import { codexServer, findCodex } from '../src/main/codex/server'
import { Garage } from '../src/main/garage'
import { Backups } from '../src/main/safety/backups'
import { fakeGitHub } from './fake-github'
import { fakeHome } from './fake-home'
import { fakeCipher } from './fake-mcp'

const SETTINGS = `# 그대로 남아야 하는 메모
model = "x"

[mcp_servers.files] # 줄 끝 메모
command = "node"
cwd = "C:/tmp"
env = { KEY = "secret" }

[mcp_servers."with.dot"]
url = "https://example.test/mcp"
enabled = true

[marketplaces.m]
source_type = "local"
source = 'ROOT'
`

// PATH에 있는 Codex를 임시 설정 폴더로 실행한다. 로그인하지 않아 사용량이 들지 않는다.
it.skipIf(!(await findCodex()))('실제 Codex에서 끄고 되돌리면 설정 파일이 글자까지 처음과 같다', async () => {
  const skill = '---\nname: 다른-이름\ndescription: 시험\n---\n본문'
  const root = await fakeHome({
    'codex/skills/one/SKILL.md': skill,
    'codex/skills/broken/SKILL.md': '본문만',
    'market/.agents/plugins/marketplace.json': { name: 'm', plugins: [{ name: 'p', source: { source: 'local', path: './p' }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' } }] },
    'market/p/.codex-plugin/plugin.json': { name: 'p', version: '1.0.0', description: '시험 플러그인' },
    'market/p/skills/inside/SKILL.md': skill,
    'claude/settings.json': {}
  })
  const file = join(root, 'codex/config.toml')
  const { writeFile } = await import('node:fs/promises')
  await writeFile(file, SETTINGS.replace('ROOT', join(root, 'market')))
  const data = join(root, 'data')
  await mkdir(data)
  const withCodex = codexServer(data, { CODEX_HOME: join(root, 'codex') })
  await withCodex((ask) => ask('plugin/install', { marketplacePath: join(root, 'market/.agents/plugins/marketplace.json').replaceAll('/', '\\'), pluginName: 'p' }))
  const backups = new Backups(join(data, 'backups'))
  const claude = new ClaudeModule(claudePaths(join(root, 'claude')), async () => ({ code: 0, stdout: '[]', stderr: '' }), backups)
  const codex = new CodexModule(codexPaths(join(root, 'codex'), root), withCodex, backups, data, new McpShelf(join(data, 'mcp.json'), fakeCipher))
  const garage = new Garage(claude, backups, data, fakeGitHub({}).github, undefined, undefined, undefined, codex)

  const { items, problems } = await garage.list()
  expect(problems).toEqual([])
  const own = items.filter((item) => !item.id.includes(':system/'))
  expect(own.map((item) => item.id).sort()).toEqual([
    'codex:mcp:files', 'codex:mcp:with.dot', 'codex:plugin:p@m', 'codex:skill::codex/broken', 'codex:skill::codex/one', 'codex:skill:plugin:p@m/inside'
  ])
  expect(own.find((item) => item.kind === 'plugin')).toMatchObject({ version: '1.0.0', description: '시험 플러그인', enabled: true })
  const system = items.find((item) => item.id.includes(':system/'))!

  for (const id of ['codex:skill::codex/one', system.id, 'codex:mcp:files', 'codex:mcp:with.dot', 'codex:plugin:p@m']) {
    const before = await readFile(file, 'utf8')
    const entry = await garage.setEnabled(id, false)
    expect((await garage.list()).items.find((item) => item.id === id)?.enabled).toBe(false)
    await garage.undo(entry!.id)
    expect(await readFile(file, 'utf8'), id).toBe(before)
  }

  await garage.remove('codex:mcp:files', false)
  expect(await readFile(file, 'utf8')).not.toContain('secret')
  await garage.restoreTrash((await garage.listTrash())[0]!.id)
  await garage.remove('codex:plugin:p@m', false)
  await garage.remove('codex:skill::codex/one', false)
  expect((await garage.list()).items.filter((item) => !item.id.includes(':system/')).map((item) => item.id).sort()).toEqual([
    'codex:mcp:files', 'codex:mcp:with.dot', 'codex:skill::codex/broken'
  ])
})
