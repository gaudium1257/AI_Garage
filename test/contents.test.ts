import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import { claudePaths } from '../src/main/claude/paths'
import { Garage } from '../src/main/garage'
import { loadCommands, serverText } from '../src/main/install/contents'
import { filesIn, risksOf } from '../src/main/install/scan'
import { Backups } from '../src/main/safety/backups'
import { fakeGitHub } from './fake-github'
import { fakeHome } from './fake-home'

const look = async (root: string, declared: Record<string, unknown>[] = []) =>
  Object.fromEntries((await risksOf(root, await filesIn(root), declared)).map((risk) => [risk.label.split(' ')[0], Object.fromEntries(risk.names.map((name, index) => [name, risk.texts![index]]))]))
const hook = (command: string, matcher?: string) => [{ matcher, hooks: [{ type: 'command', command }] }]

it('훅은 어디에 적혀 있든 실제 명령을 보여 준다', async () => {
  const root = await fakeHome({
    'hooks/hooks.json': { hooks: { PreToolUse: hook('node a.js', 'Bash') } },
    'more.json': { hooks: { Stop: hook('b.sh') } },
    'SKILL.md': '---\nname: x\nhooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: ./c.sh\n---\n본문'
  })
  const declared = [{ hooks: './more.json' }, { hooks: { PreToolUse: hook('d'), Start: [{ hooks: [{ type: 'http', url: 'https://u:p@x.com/h?key=s3cret', headers: { A: 's3cret' } }] }] } }, { hooks: '../밖.json' }]
  const found = await look(root, declared)
  expect(found['훅']).toEqual({ PreToolUse: '[Bash] node a.js\nd', Stop: 'b.sh', Start: 'https://x.com/h', '../밖.json': null, 'SKILL.md': 'Stop\n./c.sh' })
  expect(JSON.stringify(found)).not.toContain('s3cret')
})

it('불러올 때 실행되는 명령을 모두 찾는다', () => {
  expect(loadCommands('상태: !`git status`\n```!\nrm x\ny\n```\n예: `!a` 끝')).toBe('git status\nrm x\ny')
  expect(loadCommands('```!\n닫지 않음')).toBe('닫지 않음')
  expect(loadCommands('없음')).toBeUndefined()
})

it('MCP의 명령은 보여 주되 키는 가린다', () => {
  const args = ['-y', 'pkg', '--api-key', 's3cret', '--token=s3cret', 'API_KEY=s3cret', '--header', 'Authorization: Bearer s3cret', 'https://x.com/mcp?k=s3cret']
  const text = serverText({ command: 'npx', args, env: { A: 's3cret' } })
  expect(text).toBe('npx -y pkg --api-key (가림) --token=(가림) API_KEY=(가림) --header (가림) https://x.com/mcp')
  expect(serverText({ url: 'https://x.com/mcp?key=s3cret', headers: { A: 's3cret' } })).toBe('https://x.com/mcp')
})

it('스크립트의 내용을 보여 주고, 숨은 글자를 드러내고, 읽을 수 없는 것과 긴 것은 알린다', async () => {
  const root = await fakeHome({ 'a.py': 'x = "\u202Ecba"', 'run': '#!/bin/sh\nls', 'LICENSE': 'MIT', 'long.js': 'a'.repeat(150_000), 'bin/tool': 'echo', 'b.exe': 'MZ' })
  await writeFile(join(root, 'raw.js'), Buffer.from([1, 0, 2]))
  await writeFile(join(root, 'wide.ps1'), Buffer.from('\uFEFF쓰기', 'utf16le'))
  const found = await look(root)
  expect(found['실행']).toEqual({ 'b.exe': null, 'bin/tool': 'echo' })
  expect(Object.keys(found['스크립트']!)).toEqual(['a.py', 'long.js', 'raw.js', 'run', 'wide.ps1'])
  expect(found['스크립트']).toMatchObject({ 'a.py': 'x = "[보이지 않는 글자 U+202E]cba"', 'raw.js': '(글자로 읽을 수 없는 파일입니다.)', run: '#!/bin/sh\nls', 'wide.ps1': '쓰기' })
  expect(found['스크립트']!['long.js']).toMatch(/^\(길어서 앞부분만 보여 줍니다. 전체 150KB\)/)
  expect(found['스크립트']!['long.js']!.length).toBeLessThan(100_100)
})

it('설치된 스킬과 플러그인의 내용을 보여 주고, 목록에 없는 것은 읽지 않는다', async () => {
  const root = await fakeHome({
    'settings.json': {},
    'skills/s/SKILL.md': '---\nname: s\ndescription: 시험\n---\n',
    'skills/s/run.py': 'print(1)',
    'p/.claude-plugin/plugin.json': { name: 'p', hooks: { Stop: hook('one') } },
    'market/.claude-plugin/marketplace.json': { name: 'm', plugins: [{ name: 'p', source: './', hooks: { Stop: hook('two') } }] }
  })
  const paths = { ...claudePaths(root), marketplaces: join(root, 'markets.json') }
  await writeFile(paths.marketplaces, JSON.stringify({ m: { installLocation: join(root, 'market') } }))
  const stdout = JSON.stringify([{ id: 'p@m', scope: 'user', enabled: true, installPath: join(root, 'p') }])
  const backups = new Backups(join(root, 'data/backups'))
  const garage = new Garage(new ClaudeModule(paths, async () => ({ code: 0, stdout, stderr: '' }), backups), backups, join(root, 'data'), fakeGitHub({}).github)
  await expect(garage.contents('skill:s')).rejects.toThrow('목록을 새로 고치세요')
  await garage.list()
  expect(await garage.contents('skill:s')).toMatchObject([{ label: '스크립트', names: ['run.py'], texts: ['print(1)'] }])
  expect((await garage.contents('plugin:p@m'))[0]).toMatchObject({ names: ['Stop'], texts: ['two\none'] })
  await expect(garage.contents('skill:../../x')).rejects.toThrow()
})
