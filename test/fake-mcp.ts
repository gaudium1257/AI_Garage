import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RunClaude } from '../src/main/claude/cli'
import type { Cipher } from '../src/main/claude/mcp-shelf'

/** 글자를 알아볼 수 없게만 바꾼다. */
export const fakeCipher: Cipher = {
  encrypt: (text) => Buffer.from(text).toString('base64'),
  decrypt: (text) => Buffer.from(text, 'base64').toString()
}

/** `claude mcp` 명령처럼 `.claude.json`을 바꾼다. */
export function fakeMcp(root: string) {
  const control = { version: '2.1.346 (Claude Code)', remove: 'ok', add: 'ok' }
  const calls: { args: string[]; input?: string }[] = []
  const file = join(root, '.claude.json')
  const read = async () => JSON.parse(await readFile(file, 'utf8')) as { mcpServers: Record<string, object> }
  const servers = async () => (await read()).mcpServers
  const run: RunClaude = async (args, input) => {
    const answer = (code: number, stdout = '', stderr = '') => ({ code, stdout, stderr })
    if (args[0] === '--version') return answer(0, control.version)
    if (args[0] !== 'mcp') return answer(0, '[]')
    calls.push({ args, input })
    const state = await read()
    const [, action, name = ''] = args
    const how = action === 'remove' ? control.remove : control.add
    if (how === 'fail') return answer(1, '', `실패 ${input}`)
    if (how === 'session') return answer(1, '', 'refused inside a Claude Code session')
    if (how === 'ignore') return answer(0)
    if (action === 'remove') delete state.mcpServers[name]
    else state.mcpServers[name] = how === 'change' ? { type: 'stdio', command: 'other', args: [] } : normal(JSON.parse(input!) as object)
    await writeFile(file, JSON.stringify(state))
    return answer(0)
  }
  return { control, calls, servers, run }
}

/** 실제 명령이 등록하면서 바꿔 적는 것 */
const normal = (server: { type?: string; command?: string; args?: string[] }) => ({
  ...server,
  ...(server.type === 'streamable-http' && { type: 'http' }),
  ...(server.command && { args: server.args ?? [] })
})
