import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { ClaudeModule } from '../src/main/claude'
import { claudeRunner } from '../src/main/claude/cli'
import { McpShelf } from '../src/main/claude/mcp-shelf'
import { claudePaths } from '../src/main/claude/paths'
import { Garage } from '../src/main/garage'
import type { GitHub } from '../src/main/install/github'
import { Backups } from '../src/main/safety/backups'
import { fakeHome } from './fake-home'
import { fakeCipher } from './fake-mcp'

const skill = '---\nname: inner\ndescription: 시험\n---\n본문'

/** 설치된 Claude Code를 임시 설정 폴더로 실행한다. 로그인 정보를 넘기지 않아 사용량이 들지 않는다. */
export async function realClaude(github: GitHub) {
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
  const ok = async (args: string[]) => {
    const { code, stdout, stderr } = await run(args)
    expect(code, stderr || stdout).toBe(0)
  }
  await ok(['plugin', 'marketplace', 'add', join(root, 'market').replaceAll('\\', '/')])
  await ok(['plugin', 'install', 'sample@garage-test'])

  const backups = new Backups(join(root, 'data', 'backups'))
  const garage = new Garage(new ClaudeModule(claudePaths(config), run, backups, new McpShelf(join(root, 'data/mcp.json'), fakeCipher)), backups, join(root, 'data'), github)
  /** 새 세션이 시작될 때 Claude Code가 알려 주는 정보 */
  const session = async (args = ['-p'], folder = work) => {
    const { stdout } = await claudeRunner(folder)([...args, '--output-format', 'stream-json', '--verbose'], 'hi')
    const first = stdout.split('\n').find((line) => line.includes('"subtype":"init"'))!
    return JSON.parse(first) as { skills: string[]; tools: string[]; mcp_servers: unknown[] }
  }
  return { root, config, garage, session, run }
}
