import { useState, type FormEvent } from 'react'
import type { McpField, McpPreview } from '../../shared/explore'
import type { Tool } from '../../shared/install'
import type { Attempt, InBackground, Working } from './App'
import { Description } from './Description'
import { ToolChoice } from './ToolChoice'
import { appliedTo } from './view'

interface Props {
  preview: McpPreview
  attempt: Attempt
  working: Working
  inBackground: InBackground
  /** 이 PC에 Codex가 있는지 */
  codex: boolean
  refreshItems(): Promise<void>
  close(): void
}

/** MCP가 무엇을 실행하거나 어디에 연결하는지 보여 주고, 필요한 값을 받아 등록한다. */
export function McpFlow({ preview, attempt, working, inBackground, codex, refreshItems, close }: Props) {
  const [key, setKey] = useState(preview.options[0]!.key)
  const [name, setName] = useState(preview.name)
  const [values, setValues] = useState<Record<string, string>>({})
  const [tools, setTools] = useState<Tool[]>(['claude'])
  const work = `mcp:${preview.id}`
  const busy = working.has(work)
  const option = preview.options.find((one) => one.key === key)!

  async function install(event: FormEvent) {
    event.preventDefault()
    const given = Object.fromEntries(option.fields.map((field) => [field.key, values[field.key] ?? field.value ?? '']))
    await inBackground(name.trim(), [work], '추가하는 중', async () => {
      await window.garage.installMcp({ id: preview.id, option: key, name, values: given, tools })
      close()
      await refreshItems()
      const login = option.kind === 'remote' ? ` 로그인이 필요하면 ${[tools.includes('claude') && 'Claude Code의 /mcp', tools.includes('codex') && `터미널의 codex mcp login ${name.trim()}`].filter(Boolean).join(', ')}에서 하세요.` : ''
      return { text: `${name.trim()} MCP를 추가했습니다. ${appliedTo(tools, 'mcp')}${login}` }
    })
  }

  return (
    <>
      <button className="act back" onClick={close}>
        검색으로 돌아가기
      </button>
      {preview.warnings.map((warning) => (
        <p key={warning} className="problem">{warning}</p>
      ))}
      <form className="preview" onSubmit={install}>
        <h2>{preview.title}</h2>
        {preview.description && (
          <div>
            <Description item={{ kind: 'mcp', name: preview.title, description: preview.description }} attempt={attempt} />
          </div>
        )}
        <dl>
          <dt>종류</dt>
          <dd>MCP</dd>
          {preview.owner && (
            <>
              <dt>등록한 곳</dt>
              <dd>{preview.owner}</dd>
            </>
          )}
          <dt>출처</dt>
          <dd>{preview.source ?? '표시 없음'}</dd>
        </dl>

        {preview.options.length > 1 && (
          <fieldset>
            <legend>설치 방법</legend>
            {preview.options.map((one) => (
              <label key={one.key} className="check">
                <input type="radio" name="option" checked={one.key === key} disabled={busy} onChange={() => setKey(one.key)} />
                <span>{one.kind === 'remote' ? '인터넷 주소에 연결' : '이 PC에서 실행'} <span className="dim">{one.run}</span></span>
              </label>
            ))}
          </fieldset>
        )}

        <h3>{option.kind === 'remote' ? '연결하는 주소' : '이 PC에서 실행하는 명령'}</h3>
        <pre>{option.run}</pre>
        <p className="dim">
          {option.kind === 'remote'
            ? '클로드가 이 MCP를 쓰면 필요한 내용이 이 주소로 전달됩니다. 믿을 수 있는 곳인지 확인하세요.'
            : '새 세션을 열 때마다 이 명령을 실행하고, 처음에는 프로그램을 내려받습니다. 믿을 수 있는 곳인지 확인하세요.'}
        </p>
        {option.missing && <p className="problem">이 PC에 {option.missing}가 없어, 추가해도 실행되지 않습니다. 먼저 설치하세요.</p>}

        <Field
          field={{ key: 'name', label: '이름', description: '목록에 표시할 이름. 영어, 숫자, -, _만 쓸 수 있습니다.', required: true, secret: false }}
          value={name}
          change={setName}
          disabled={busy}
        />
        {option.fields.map((field) => (
          <Field
            key={`${key} ${field.key}`}
            field={field}
            value={values[field.key] ?? field.value ?? ''}
            change={(value) => setValues((now) => ({ ...now, [field.key]: value }))}
            disabled={busy}
          />
        ))}
        {option.fields.some((field) => field.secret) && (
          <p className="dim">입력한 키는 고른 도구의 설정에 저장되고, AI Garage의 화면과 기록에는 남지 않습니다.</p>
        )}
        {codex && <ToolChoice tools={tools} change={setTools} disabled={busy} />}
        <div className="buttons">
          <button className="act main" disabled={busy || tools.length === 0}>
            {busy ? '추가하는 중' : '추가'}
          </button>
        </div>
        {busy && <p className="dim" role="status">기다리지 않아도 됩니다. 검색으로 돌아가 다른 것을 이어서 설치할 수 있습니다.</p>}
      </form>
    </>
  )
}

function Field({ field, value, change, disabled }: { field: McpField; value: string; change(value: string): void; disabled: boolean }) {
  const id = `field-${field.key}`
  const about = field.description ? `${id}-about` : undefined
  return (
    <div className="field">
      <label htmlFor={id}>
        {field.label} <span className="dim">{field.required ? '필수' : '선택'}</span>
      </label>
      {field.choices ? (
        <select id={id} value={value} required={field.required} disabled={disabled} aria-describedby={about} onChange={(event) => change(event.target.value)}>
          <option value="">고르지 않음</option>
          {field.choices.map((choice) => (
            <option key={choice}>{choice}</option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          type={field.secret ? 'password' : 'text'}
          autoComplete="off"
          spellCheck={false}
          value={value}
          required={field.required}
          disabled={disabled}
          aria-describedby={about}
          onChange={(event) => change(event.target.value)}
        />
      )}
      {field.description && <span id={about} className="dim">{field.description}</span>}
    </div>
  )
}
