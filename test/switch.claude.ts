import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import { claudeRunner } from '../src/main/claude/cli'
import { claudePaths } from '../src/main/claude/paths'
import { Garage } from '../src/main/garage'
import { GitHub } from '../src/main/install/github'
import { Backups } from '../src/main/safety/backups'
import { fakeHome } from './fake-home'

// Claude Code가 업데이트된 뒤에도 앱이 기대하는 동작이 그대로인지 확인한다.
it('끈 스킬과 플러그인이 새 세션에서 사라지고, 되돌리면 설정 값이 처음과 같다', async () => {
  const skill = '---\nname: inner\ndescription: 시험\n---\n본문'
  const root = await fakeHome({
    'config/settings.json': { model: 'sonnet' },
    'config/skills/folder-name/SKILL.md': skill,
    'market/.claude-plugin/marketplace.json': {
      name: 'garage-test', owner: { name: 'test' }, plugins: [{ name: 'sample', source: './sample' }]
    },
    'market/sample/.claude-plugin/plugin.json': { name: 'sample', version: '1.0.0' },
    'market/sample/skills/inside/SKILL.md': skill
  })
  const config = join(root, 'config')
  vi.stubEnv('CLAUDE_CONFIG_DIR', config)
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']) vi.stubEnv(key, undefined)
  const work = join(root, 'work')
  await mkdir(work)
  const run = claudeRunner(work)
  const ok = async (args: string[]) => expect(await run(args)).toMatchObject({ code: 0 })
  await ok(['plugin', 'marketplace', 'add', join(root, 'market').replaceAll('\\', '/')])
  await ok(['plugin', 'install', 'sample@garage-test'])

  const backups = new Backups(join(root, 'data', 'backups'))
  const garage = new Garage(new ClaudeModule(claudePaths(config), run, backups), backups, join(root, 'data'), new GitHub(fetch))
  const settings = async () => JSON.parse(await readFile(join(config, 'settings.json'), 'utf8')) as unknown
  const sessionSkills = async () => {
    const { stdout } = await run(['-p', 'hi', '--output-format', 'stream-json', '--verbose'])
    const first = stdout.split('\n').find((line) => line.includes('"subtype":"init"'))!
    const { skills } = JSON.parse(first) as { skills: string[] }
    return skills.filter((name) => /folder-name|inside/.test(name)).sort()
  }

  const before = await settings()
  expect(await sessionSkills()).toEqual(['folder-name', 'sample:inside'])
  const first = await garage.setEnabled('skill:folder-name', false)
  const second = await garage.setEnabled('plugin:sample@garage-test', false)
  expect(await sessionSkills()).toEqual([])
  const { items, problems } = await garage.list()
  expect(problems).toEqual([])
  expect(items.filter((item) => /folder-name|sample/.test(item.id)).every((item) => !item.enabled)).toBe(true)

  await garage.undo(second!.id)
  await garage.undo(first!.id)
  expect(await settings()).toEqual(before)
  expect(await sessionSkills()).toEqual(['folder-name', 'sample:inside'])
})
