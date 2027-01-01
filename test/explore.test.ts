import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import type { RunClaude } from '../src/main/claude/cli'
import { claudePaths } from '../src/main/claude/paths'
import { Garage } from '../src/main/garage'
import { parsePasted } from '../src/main/install/pasted'
import { Backups } from '../src/main/safety/backups'
import { fakeGitHub, type FakeRepo } from './fake-github'
import { fakeHome } from './fake-home'

const SHA = 'b'.repeat(40)
const skill = '---\nname: x\ndescription: 시험\n---\n본문'
const pinned = { source: 'url', url: 'https://github.com/x/pinned.git', sha: SHA }
const market = (...plugins: object[]) => ({ name: 'm', plugins })

async function setup(repos: Record<string, FakeRepo> = {}, searched?: (url: string) => Response) {
  const root = await fakeHome({
    'settings.json': {},
    'market/.claude-plugin/marketplace.json': market({ name: 'near', source: './near' }, { name: 'pinned', source: pinned }),
    'market/near/hooks/hooks.json': { hooks: { Stop: [] } }
  })
  const known = { m: { source: { source: 'github', repo: 'o/market' }, installLocation: join(root, 'market') } }
  await mkdir(join(root, 'plugins'), { recursive: true })
  await writeFile(join(root, 'plugins/known_marketplaces.json'), JSON.stringify(known))
  const far = (name: string, repo: string) => ({
    pluginId: `${name}@m`, name, marketplaceName: 'm', description: 'Sound tools', source: { source: 'url', url: `https://github.com/${repo}` }
  })
  const available = [
    far('far', 'x/far'), far('gone', 'x/gone'), far('sound', 'x/skills'),
    { pluginId: 'near@m', name: 'near', marketplaceName: 'm', description: 'Sound near', source: './near', installCount: 5 },
    // 답에 적힌 커밋은 실제로 설치되는 것과 다를 수 있다.
    { pluginId: 'pinned@m', name: 'pinned', marketplaceName: 'm', description: '', source: { ...pinned, sha: 'c'.repeat(40) }, installCount: 9 },
    { broken: true }
  ]
  const control = { lists: 0, fail: false }
  const calls: string[] = []
  let installed: string[] = []
  const run: RunClaude = async (args) => {
    const answer = (code: number, value: unknown) => ({ code, stdout: JSON.stringify(value), stderr: '' })
    if (args.includes('--available')) {
      control.lists++
      return control.fail ? answer(1, {}) : answer(0, { installed: [], available })
    }
    if (args[1] === 'list') return answer(0, installed.map((id) => ({ id, scope: 'user', enabled: true })))
    calls.push(args.slice(1).join(' '))
    if (args[1] === 'install') installed = [...installed, args[2]!]
    return answer(0, {})
  }
  const { github, requests } = fakeGitHub({ 'o/market': { files: {} }, ...repos }, searched)
  const backups = new Backups(join(root, 'data/backups'))
  const garage = new Garage(new ClaudeModule(claudePaths(root), run, backups), backups, join(root, 'data'), github)
  return { root, garage, requests, calls, control }
}

describe('플러그인 탐색', () => {
  it('설치 수, 이름 일치 순서로 보여 주고 모든 단어가 든 것만 찾는다', async () => {
    const { garage, control } = await setup()
    const all = await garage.searchPlugins(' ')
    expect(all.total).toBe(5)
    expect(all.hits.map((hit) => hit.name)).toEqual(['pinned', 'near', 'far', 'gone', 'sound'])
    expect(all.hits[1]).toMatchObject({ installs: 5, repo: 'o/market' })
    expect((await garage.searchPlugins('SOUND')).hits.map((hit) => hit.name)).toEqual(['near', 'sound', 'far', 'gone'])
    expect(await garage.searchPlugins('sound 없음')).toEqual({ total: 0, hits: [] })
    expect(control.lists).toBe(1)
  })

  it('목록을 읽지 못하면 알리고, 다음 검색에서 다시 읽는다', async () => {
    const { garage, control } = await setup()
    control.fail = true
    await expect(garage.searchPlugins('')).rejects.toThrow('돌려주지 않았습니다')
    control.fail = false
    expect((await garage.searchPlugins('')).total).toBe(5)
  })

  it('이 PC의 목록에 있는 것은 마켓플레이스를 새로 받지 않고 그대로 설치한다', async () => {
    const { garage, root, calls } = await setup()
    await garage.searchPlugins('')
    const found = await garage.inspectPlugin('near@m')
    expect(found).toMatchObject({ pick: 'plugin:near@m', repo: { url: 'https://github.com/o/market' } })
    const preview = await garage.previewInstall(found.token, found.pick!)
    expect(preview.risks.map((risk) => risk.names)).toEqual([['Stop']])
    expect(await garage.install(found.token, found.pick!)).toEqual({ status: 'installed', name: 'near' })
    expect(calls).toEqual(['install near@m --scope user --json'])
    expect(await garage.listHistory()).toMatchObject([{ itemId: 'plugin:near@m', action: 'install' }])
    // 다음 것을 열거나 앱을 닫아도 마켓플레이스 폴더는 지우지 않는다.
    await garage.inspectPlugin('near@m')
    await garage.dispose()
    expect(await readdir(join(root, 'market'))).toContain('near')
  })

  it('미리보기는 실제로 설치되는 커밋의 내용을 보여 준다', async () => {
    const { garage, requests } = await setup({ 'x/pinned': { files: { 'bin/tool': '' }, sha: SHA } })
    const { token, pick } = await garage.inspectPlugin('pinned@m')
    expect((await garage.previewInstall(token, pick!)).risks).toMatchObject([{ label: '실행 파일', names: ['bin/tool'] }])
    expect(requests).toContain(`https://codeload.github.com/x/pinned/tar.gz/${SHA}`)
  })

  it('살펴본 뒤에 목록이 바뀌면 설치하지 않고, 다시 검색하면 새 내용을 읽는다', async () => {
    const { garage, root, calls, control } = await setup()
    const { token, pick } = await garage.inspectPlugin('near@m')
    await writeFile(join(root, 'market/.claude-plugin/marketplace.json'), JSON.stringify(market({ name: 'near', source: './other' })))
    await expect(garage.install(token, pick!)).rejects.toThrow('다시 검색')
    expect(calls).toEqual([])
    await garage.searchPlugins('')
    expect(control.lists).toBe(2)
  })

  it('이름으로 설치할 수 없는 것은 그 저장소에서 찾고, 없으면 알려 준다', async () => {
    const { garage, calls } = await setup({
      'x/far': { files: { '.claude-plugin/marketplace.json': { name: 'own', plugins: [{ name: 'other', source: './' }, { name: 'far', source: './' }] } } },
      'x/skills': { files: { 'skills/a/SKILL.md': skill, 'skills/b/SKILL.md': skill } }
    })
    const far = await garage.inspectPlugin('far@m')
    expect(far.pick).toBe('plugin:far@own')
    expect(far.note).toBeUndefined()
    await garage.install(far.token, far.pick!)
    expect(calls).toEqual(['marketplace add x/far --json', 'install far@own --scope user --json'])
    const skills = await garage.inspectPlugin('sound@m')
    expect(skills.pick).toBeUndefined()
    expect(skills.note).toContain('스킬만')
    await expect(garage.inspectPlugin('gone@m')).rejects.toThrow('찾지 못했습니다')
    await expect(garage.inspectPlugin('없음@m')).rejects.toThrow('다시 검색')
  })

  it('설치 전에 설정 파일을 백업한다', async () => {
    const { garage, root } = await setup()
    const { token, pick } = await garage.inspectPlugin('near@m')
    await garage.install(token, pick!)
    expect(await garage.listBackups()).toMatchObject([{ original: false }, { original: true }])
    expect(await readFile(join(root, 'settings.json'), 'utf8')).toBe('{}\n')
  })
})

describe('붙여 넣은 글', () => {
  const at = (repo: string, more: object = {}) => ({ address: { owner: 'o', repo, ...more } })
  it.each([
    ['o/r', at('r')],
    ['npx skills add o/r -g', at('r')],
    ['npx skills add o/r --skill a-b -a claude-code', { ...at('r'), skill: 'a-b' }],
    ['npx skills add o/r@a-b', { ...at('r'), skill: 'a-b' }],
    ['npx skills add https://github.com/o/r --skill a', { ...at('r'), skill: 'a' }],
    ['https://skills.sh/o/r/a-b', { ...at('r'), skill: 'a-b' }],
    ['skills.sh/o/r', at('r')],
    ['git clone https://github.com/o/r.git ~/.claude/skills/r', at('r')],
    ['git clone git@github.com:o/r.git', at('r')],
    ['유용한 스킬! (https://github.com/o/r).', at('r')],
    ['여기서 받으세요: github.com/o/r, 꼭 써 보세요', at('r')],
    ['/plugin marketplace add o/r\n/plugin install p@m', { ...at('r'), plugin: 'p' }],
    ['claude plugin marketplace add o/r && claude plugin install p@m', { ...at('r'), plugin: 'p' }],
    ['/plugin marketplace add o/r@v2', at('r', { ref: 'v2' })],
    ['/plugin install p@m', { pluginId: 'p@m' }]
  ])('%s', (text, expected) => expect(parsePasted(text)).toEqual(expected))

  it.each(['스킬 좀 찾아 줘', 'npx skills add ./local', 'o/r;calc', 'https://example.com/o/r x', ''])('%s 거절', (text) =>
    expect(() => parsePasted(text)).toThrow()
  )
})

describe('스킬 탐색', () => {
  const item = (name: string, more = {}) => ({ full_name: name, description: null, stargazers_count: 3, pushed_at: '2026-12-01T00:00:00Z', ...more })

  it('검색어에 skill을 붙여 별 순서로 묻고, 찾은 저장소를 살펴본다', async () => {
    const { garage, requests } = await setup(
      { 'x/tool': { files: { 'skills/a/SKILL.md': skill, 'skills/b/SKILL.md': skill } } },
      () => Response.json({ total_count: 70, items: [item('x/tool', { description: '<b>설명</b>' }), item('y/tool')] })
    )
    const { hits, total } = await garage.searchSkills('발표 자료')
    expect(total).toBe(70)
    expect(hits).toMatchObject([
      { owner: 'x', repo: 'tool', stars: 3, url: 'https://github.com/x/tool', description: '<b>설명</b>' },
      { owner: 'y', description: '' }
    ])
    const asked = new URL(requests.at(-1)!)
    expect(asked.searchParams.get('q')).toBe('발표 자료 skill')
    expect(asked.searchParams.get('sort')).toBe('stars')
    await garage.searchSkills('')
    expect(new URL(requests.at(-1)!).searchParams.get('q')).toBe('skill')
    expect((await garage.inspect('x/tool')).choices).toHaveLength(2)
  })

  it('깃허브가 검색어를 거절하면 주소가 아니라 검색어 탓이라고 알린다', async () => {
    const { garage } = await setup({}, () => new Response('', { status: 422 }))
    await expect(garage.searchSkills('AND OR')).rejects.toThrow('검색어')
  })

  it('명령에 적힌 스킬을 바로 고르고, 없으면 알려 준다. 플러그인 목록이 있어도 스킬을 찾는다', async () => {
    const files = { '.claude-plugin/marketplace.json': market({ name: 'p', source: './' }), 'skills/a/SKILL.md': skill, 'skills/b/SKILL.md': skill }
    const { garage, root } = await setup({ 'o/r': { files } })
    const found = await garage.inspect('npx skills add o/r --skill B')
    expect(found.pick).toBe('skill:skills/b')
    await garage.install(found.token, found.pick!)
    expect(await readdir(join(root, 'skills'))).toEqual(['b'])
    const other = await garage.inspect('npx skills add o/r --skill c')
    expect(other.pick).toBeUndefined()
    expect(other.note).toContain('이름이 c인 스킬이 없습니다')
    expect((await garage.inspect('/plugin marketplace add o/r\n/plugin install p@m')).pick).toBe('plugin:p@m')
  })

  it('플러그인 이름만 적혀 있으면 등록된 마켓플레이스에서 찾는다', async () => {
    const { garage } = await setup()
    expect((await garage.inspect('/plugin install near@m')).pick).toBe('plugin:near@m')
    await expect(garage.inspect('/plugin install near@other')).rejects.toThrow('marketplace add')
  })
})
