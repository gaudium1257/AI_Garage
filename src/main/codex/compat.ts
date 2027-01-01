import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodexFit } from '../../shared/install'
import { readSkill } from '../claude/skill-files'
import { mentionedTools } from '../install/scan'

/** 지우면 하는 일이 달라지는 Claude Code 전용 설정 */
const SETTINGS = ['hooks', 'context', 'agent', 'disable-model-invocation']
const TOOLS = ['AskUserQuestion', 'TodoWrite', 'ExitPlanMode', 'NotebookEdit', 'SlashCommand']

/** Claude Code용으로 쓴 스킬을 Codex에서도 쓸 수 있는지 글을 보고 추정한다. 틀릴 수 있어 이유를 함께 준다. */
export async function codexFit(folder: string, knownMcp: (name: string) => boolean): Promise<CodexFit> {
  const text = await readFile(join(folder, 'SKILL.md'), 'utf8').catch(() => '')
  const skill = await readSkill(folder, '')
  if (!skill?.description) return { usable: false, reasons: ['SKILL.md 맨 위에 description이 없어 Codex가 읽지 못합니다.'] }
  const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''
  const body = text.slice(header.length)
  const named = (label: string, names: string[]) => (names.length > 0 ? [`${label}: ${[...new Set(names)].join(', ')}`] : [])
  return {
    usable: true,
    reasons: [
      ...named('Claude Code 전용 설정이 있습니다', SETTINGS.filter((key) => new RegExp(`^${key}:`, 'm').test(header))),
      ...named('Claude Code 전용 도구를 씁니다', TOOLS.filter((tool) => new RegExp(`\\b${tool}\\b`).test(body))),
      ...named('Claude Code가 채워 주는 값을 씁니다', body.match(/\$ARGUMENTS\b|\$\{CLAUDE_\w+\}/g) ?? []),
      ...(/(^|\s)!`[^`]+`/.test(body) || /^```!/m.test(body) ? ['불러올 때 명령을 실행하는 표시가 있습니다'] : []),
      ...(/(~|\$HOME|%USERPROFILE%)[\\/]\.claude\b/i.test(body) ? ['Claude Code의 폴더(~/.claude)를 씁니다'] : []),
      ...named('Codex에 등록되지 않은 MCP를 씁니다', mentionedTools(text).mcp.filter((name) => !knownMcp(name)))
    ]
  }
}
