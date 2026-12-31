import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import { McpShelf } from '../src/main/claude/mcp-shelf'
import { claudePaths } from '../src/main/claude/paths'
import { waysOf } from '../src/main/explore/mcp-options'
import { McpRegistry } from '../src/main/explore/registry'
import { Garage } from '../src/main/garage'
import { Backups } from '../src/main/safety/backups'
import { fakeGitHub } from './fake-github'
import { fakeHome } from './fake-home'
import { fakeCipher, fakeMcp } from './fake-mcp'

const npm = (more: object = {}) => ({ packages: [{ registryType: 'npm', identifier: '@a/b', version: '1.0.0', transport: { type: 'stdio' }, ...more }] })
const remote = (more: object = {}) => ({ remotes: [{ type: 'streamable-http', url: 'https://example.com/mcp', ...more }] })
const only = (server: object) => {
  const [way, ...others] = waysOf(server as Record<string, unknown>)
  expect(others).toEqual([])
  return way!
}

describe('설치 방법', () => {
  it('npm, pypi, docker 패키지를 버전을 고정해 실행한다', () => {
    expect(only(npm()).build({})).toEqual({ type: 'stdio', command: 'npx', args: ['-y', '@a/b@1.0.0'] })
    expect(only(npm({ registryType: 'pypi', identifier: 'a-b' })).build({})).toMatchObject({ command: 'uvx', args: ['a-b@1.0.0'] })
    const docker = only(npm({ registryType: 'oci', identifier: 'ghcr.io/a/b:2', version: undefined, environmentVariables: [{ name: 'KEY' }, { name: 'EMPTY' }] }))
    expect(docker.build({ 'env-KEY': 'x' })).toEqual({ type: 'stdio', command: 'docker', args: ['run', '-i', '--rm', '-e', 'KEY', 'ghcr.io/a/b:2'], env: { KEY: 'x' } })
  })

  it('정해진 값, 채울 값, 비워 둔 값을 구분한다', () => {
    const way = only(npm({
      environmentVariables: [
        { name: 'API_KEY', isRequired: true, isSecret: true, description: '키' }, { name: 'MODE', value: 'safe' },
        { name: 'SIZE', default: '10' }, { name: 'URL', value: 'https://{host}/{id}', variables: { host: { isRequired: false } } }
      ],
      packageArguments: [
        { type: 'positional', value: '--stdio' }, { type: 'named', name: '--port', description: '포트' }, { type: 'positional', valueHint: 'folder' }
      ]
    }))
    expect(way.option.run).toBe('MODE=safe npx -y @a/b@1.0.0 --stdio --port <--port> <folder>')
    expect(way.option.fields.map(({ label, required, secret, value }) => [label, required, secret, value])).toEqual([
      ['API_KEY', true, true, undefined], ['SIZE', false, false, '10'], ['host', false, false, undefined], ['id', false, false, undefined],
      ['--port', false, false, undefined], ['folder', false, false, undefined]
    ])
    expect(() => way.build({})).toThrow('API_KEY 값을 입력')
    expect(way.build({ 'env-API_KEY': ' k ', 'arg-2': 'C:/a & b' })).toEqual({
      type: 'stdio', command: 'npx', args: ['-y', '@a/b@1.0.0', '--stdio', 'C:/a & b'], env: { API_KEY: 'k', MODE: 'safe', SIZE: '10' }
    })
    expect(way.build({ 'env-API_KEY': 'k', 'env-SIZE': '', 'env-URL-host': 'h', 'env-URL-id': '$&', 'arg-1': '80' })).toMatchObject({
      args: ['-y', '@a/b@1.0.0', '--stdio', '--port', '80'], env: { API_KEY: 'k', MODE: 'safe', URL: 'https://h/$&' }
    })
    expect(() => way.build({ 'env-API_KEY': 'a\nb' })).toThrow('줄바꿈')
  })

  it('주소의 변수와 머리글을 채운다', () => {
    const way = only(remote({
      url: 'https://{team}.example.com/mcp', variables: { team: { isRequired: true } },
      headers: [{ name: 'Authorization', value: 'Bearer {key}', isSecret: true }]
    }))
    expect(way.option.run).toBe('https://<team>.example.com/mcp')
    expect(way.option.fields.map((field) => field.secret)).toEqual([false, true])
    expect(way.build({ 'url-team': 'me', 'header-Authorization-key': 'k' })).toEqual({
      type: 'http', url: 'https://me.example.com/mcp', headers: { Authorization: 'Bearer k' }
    })
    expect(way.build({ 'url-team': 'me' })).toEqual({ type: 'http', url: 'https://me.example.com/mcp' })
    expect(() => way.build({ 'url-team': 'a b' })).toThrow('올바르지 않습니다')
  })

  it('정해진 것 중에서만 고를 수 있다', () => {
    const way = only(npm({ environmentVariables: [{ name: 'MODE', choices: ['a', 'b'] }] }))
    expect(() => way.build({ 'env-MODE': 'c' })).toThrow('정해진 것')
  })

  it.each([
    ['옵션처럼 보이는 이름', npm({ identifier: '--version' })],
    ['명령이 섞인 버전', npm({ version: '1 & calc' })],
    ['다른 저장소의 패키지', npm({ registryBaseUrl: 'https://evil.example' })],
    ['모르는 실행 인자', npm({ runtimeArguments: [{ type: 'named', name: '--call', value: 'x' }] })],
    ['쓸 수 없는 환경 변수 이름', npm({ environmentVariables: [{ name: 'A B' }] })],
    ['모르는 종류', npm({ registryType: 'mcpb' })],
    ['표준 입출력이 아닌 패키지', npm({ transport: { type: 'streamable-http' } })],
    ['웹 주소가 아닌 것', remote({ url: 'file:///c:/x' })]
  ])('%s은 설치 방법으로 보여 주지 않는다', (_, server) => expect(waysOf(server as Record<string, unknown>)).toEqual([]))
})

describe('MCP 탐색', () => {
  const entry = (name: string, server: object, status = 'active') => ({
    server: { name, description: `${name} 설명`, ...server }, _meta: { 'io.modelcontextprotocol.registry/official': { status } }
  })
  const answer = {
    servers: [
      entry('ai.other/figma-helper', npm()),
      entry('com.figma.mcp/mcp', { title: 'Figma', repository: { url: 'https://user:pw@github.com/figma/x' }, ...remote({ headers: [{ name: 'X-Key', isSecret: true }] }) }),
      entry('io.old/figma-old', remote(), 'deprecated'), entry('io.gone/figma', remote(), 'deleted'), entry('io.odd/figma-odd', {}), {}
    ],
    metadata: { nextCursor: 'x' }
  }

  async function setup(fetch: (url: string) => Promise<Response> = async () => Response.json(answer)) {
    const root = await fakeHome({ 'settings.json': {}, '.claude.json': { mcpServers: { Used: { type: 'stdio', command: 'x', args: [] } } } })
    const fake = fakeMcp(root)
    const backups = new Backups(join(root, 'data/backups'))
    const claude = new ClaudeModule(claudePaths(root), fake.run, backups, new McpShelf(join(root, 'data/mcp.json'), fakeCipher))
    const asked: string[] = []
    const registry = new McpRegistry((url) => {
      asked.push(url)
      return fetch(url)
    })
    const garage = new Garage(claude, backups, join(root, 'data'), fakeGitHub({}).github, () => true, registry)
    return { ...fake, root, garage, asked }
  }

  it('이름이 맞는 것을 앞에 두고, 지워진 것은 빼고, 누가 등록했는지 보여 준다', async () => {
    const { garage, asked } = await setup()
    const found = await garage.searchMcp(' figma ')
    expect(found.hits.map((hit) => hit.id)).toEqual(['com.figma.mcp/mcp', 'ai.other/figma-helper', 'io.old/figma-old', 'io.odd/figma-odd'])
    expect(found).toMatchObject({ more: true, hits: [{ title: 'Figma', owner: 'com.figma.mcp', deprecated: false }, {}, { deprecated: true }, {}] })
    expect(new URL(asked[0]!).searchParams.get('version')).toBe('latest')
    await expect(garage.searchMcp('ab')).rejects.toThrow('세 글자')
    expect(asked).toHaveLength(1)
  })

  it('등록하면 키는 명령줄, 기록, 답에 남지 않는다', async () => {
    const { garage, servers, calls, root } = await setup()
    await garage.searchMcp('figma')
    const preview = await garage.previewMcp('com.figma.mcp/mcp')
    expect(preview).toMatchObject({ name: 'figma', source: 'https://github.com/figma/x', options: [{ kind: 'remote', run: 'https://example.com/mcp' }] })
    await garage.installMcp({ id: preview.id, option: 'remote-0', name: ' figma ', values: { 'header-X-Key': 'secret-1' } })
    expect((await servers())['figma']).toEqual({ type: 'http', url: 'https://example.com/mcp', headers: { 'X-Key': 'secret-1' } })
    expect(JSON.stringify(calls.map((call) => call.args))).not.toContain('secret-1')
    expect(await garage.listHistory()).toMatchObject([{ itemId: 'mcp:figma', kind: 'mcp', action: 'install' }])
    expect(await readFile(join(root, 'data/history.json'), 'utf8')).not.toContain('secret-1')
    expect(JSON.stringify(await garage.list())).not.toContain('secret-1')
  })

  it('이름이 겹치거나 쓸 수 없으면 등록하지 않는다. 꺼 둔 MCP와도 비교한다', async () => {
    const { garage, calls } = await setup()
    await garage.searchMcp('figma')
    const install = (name: string) => garage.installMcp({ id: 'com.figma.mcp/mcp', option: 'remote-0', name, values: {} })
    await expect(install('used')).rejects.toThrow('이미 있습니다')
    await garage.setEnabled('mcp:Used', false)
    calls.length = 0
    await expect(install('used')).rejects.toThrow('이미 있습니다')
    await expect(install('--scope')).rejects.toThrow('영어, 숫자')
    await expect(install('한글')).rejects.toThrow('영어, 숫자')
    expect(calls).toEqual([])
  })

  it('등록에 실패하면 설정 내용 없이 이유를 알리고 기록하지 않는다', async () => {
    const { garage, control } = await setup()
    await garage.searchMcp('figma')
    control.add = 'fail'
    const install = garage.installMcp({ id: 'com.figma.mcp/mcp', option: 'remote-0', name: 'figma', values: { 'header-X-Key': 'secret-1' } })
    await expect(install).rejects.toThrow(/^Claude Code가 MCP를 등록하지 못했습니다\.$/)
    expect(await garage.listHistory()).toEqual([])
  })

  it('레지스트리에 연결되지 않아도 주소로 추가할 수 있다', async () => {
    const { garage, servers } = await setup(async () => new Response('', { status: 503 }))
    await expect(garage.searchMcp('figma')).rejects.toThrow('주소를 직접')
    const preview = await garage.previewMcp('https://mcp.linear.app/{x}?a=1')
    expect(preview).toMatchObject({ name: 'linear', title: 'mcp.linear.app', warnings: [] })
    await garage.installMcp({ id: preview.id, option: 'remote-0', name: 'linear', values: {} })
    expect((await servers())['linear']).toEqual({ type: 'http', url: 'https://mcp.linear.app/%7Bx%7D?a=1' })
    expect((await garage.previewMcp('http://example.com/mcp')).warnings.join()).toContain('암호화되지 않은')
    await expect(garage.previewMcp('npx something')).rejects.toThrow('https://')
  })

  it('앱이 설치할 수 없는 방식이면 이유를 알린다', async () => {
    const { garage } = await setup()
    await garage.searchMcp('figma')
    await expect(garage.previewMcp('io.odd/figma-odd')).rejects.toThrow('설치할 수 없는 방식')
    expect((await garage.previewMcp('io.old/figma-old')).warnings.join()).toContain('쓰지 말라고')
  })
})
