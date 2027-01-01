import type { ReactNode } from 'react'
import type { CodexFit, Tool } from '../../shared/install'

interface Props {
  tools: Tool[]
  change(tools: Tool[]): void
  disabled: boolean
  /** Codex가 읽지 못하는 것 */
  codexOff?: boolean
  children?: ReactNode
}

/** Codex가 있는 PC에서 설치할 곳을 고른다. */
export function ToolChoice({ tools, change, disabled, codexOff, children }: Props) {
  const box = (tool: Tool, label: string, off = false) => (
    <label className="check">
      <input
        type="checkbox"
        checked={tools.includes(tool)}
        disabled={disabled || off}
        onChange={(event) => change(event.target.checked ? [...tools, tool] : tools.filter((one) => one !== tool))}
      />
      {label}
    </label>
  )
  return (
    <fieldset>
      <legend>설치할 곳</legend>
      {box('claude', 'Claude Code')}
      {box('codex', 'Codex', codexOff)}
      {children}
    </fieldset>
  )
}

export function CodexReasons({ fit }: { fit: CodexFit }) {
  if (fit.reasons.length === 0) return null
  return (
    <span className="dim block">
      {fit.usable ? 'Codex에서는 일부가 안 될 수 있습니다 (추정). ' : 'Codex에서 쓸 수 없습니다. '}
      {fit.reasons.join('. ').replace(/\.$/, '')}.
    </span>
  )
}
