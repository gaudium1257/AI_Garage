import { useEffect, useState } from 'react'
import type { InstallPreview, Inspection, Tool } from '../../shared/install'
import type { Attempt } from './App'
import { Confirm } from './Confirm'
import { Description } from './Description'
import { CONTENTS_NOTE, CONTENTS_TITLE, Risks } from './Risks'
import { CodexReasons, ToolChoice } from './ToolChoice'
import { KIND_NAMES, appliedTo, formatSize, formatTime } from './view'

interface Props {
  found: Inspection
  attempt: Attempt
  refreshItems(): Promise<void>
  close(): void
}

/** 받아 둔 내용을 보여 주고, 확인을 받아 설치한다. */
export function InstallFlow({ found, attempt, refreshItems, close }: Props) {
  const [preview, setPreview] = useState<InstallPreview | null>(null)
  const [command, setCommand] = useState<{ command: string; approval: string } | null>(null)
  const [tools, setTools] = useState<Tool[]>(['claude'])
  const [busy, setBusy] = useState<'preview' | 'install' | null>(null)

  async function during(what: 'preview' | 'install', work: Parameters<Attempt>[0]) {
    setBusy(what)
    await attempt(work)
    setBusy(null)
  }

  const look = (key: string) =>
    during('preview', async () => {
      setTools(['claude'])
      setPreview(await window.garage.previewInstall(found.token, key))
    })

  useEffect(() => {
    if (found.pick) void look(found.pick)
  }, [])

  const install = (approval?: string) =>
    during('install', async () => {
      if (!preview) return
      const { choice } = preview
      const result = await window.garage.install(found.token, choice.key, approval, tools)
      if (result.status === 'needs-approval') {
        setCommand(result)
        return
      }
      setPreview(null)
      if (found.choices.length === 1) close()
      await refreshItems()
      return { text: `${result.name} ${KIND_NAMES[choice.kind]}을 설치했습니다. ${appliedTo(tools, choice.kind)}` }
    })

  return (
    <>
      <button className="act back" disabled={busy !== null} onClick={close}>
        검색으로 돌아가기
      </button>
      {found.note && <p className="problem">{found.note}</p>}
      {found.repo ? (
        <dl className="repo">
          <dt>출처</dt>
          <dd>{found.repo.url}</dd>
          <dt>계정</dt>
          <dd>{found.repo.owner}</dd>
          <dt>별</dt>
          <dd>{found.repo.stars.toLocaleString('ko-KR')}개</dd>
          <dt>마지막 업데이트</dt>
          <dd>{formatTime(found.repo.updatedAt)}</dd>
          <dt>라이선스</dt>
          <dd>{found.repo.license ?? '표시 없음'}</dd>
        </dl>
      ) : (
        <p className="problem">깃허브에서 출처 정보를 받지 못했습니다. 믿을 수 있는 곳인지 직접 확인하세요.</p>
      )}

      {preview ? (
        <Preview
          preview={preview}
          attempt={attempt}
          tools={tools}
          setTools={setTools}
          installing={busy === 'install'}
          install={() => void install()}
          back={found.choices.length > 1 ? () => setPreview(null) : undefined}
        />
      ) : busy === 'preview' ? (
        <p className="dim" role="status">내용을 확인하고 있습니다.</p>
      ) : (
        <ul className="records">
          {found.choices.map((choice) => (
            <li key={choice.key}>
              <span>
                <b>{choice.name}</b> <span className="dim">{KIND_NAMES[choice.kind]}</span>
                <Description item={choice} attempt={attempt} short />
              </span>
              <button className="act" disabled={busy !== null} onClick={() => void look(choice.key)}>
                {choice.name} 살펴보기
              </button>
            </li>
          ))}
        </ul>
      )}

      {command && (
        <Confirm
          title="이 명령을 실행해도 될까요?"
          action="실행하고 설치"
          danger
          close={() => setCommand(null)}
          confirm={() => void install(command.approval)}
        >
          <p>이 플러그인은 설치할 때 아래 명령을 이 PC에서 실행합니다. 무엇을 하는 명령인지 모르면 취소하세요.</p>
          <pre>{command.command}</pre>
        </Confirm>
      )}
    </>
  )
}

interface PreviewProps {
  preview: InstallPreview
  attempt: Attempt
  tools: Tool[]
  setTools(tools: Tool[]): void
  installing: boolean
  install(): void
  back?(): void
}

function Preview({ preview, attempt, tools, setTools, installing, install, back }: PreviewProps) {
  const { choice, risks, missing, warnings, codex } = preview
  const conflicts = [tools.includes('claude') && preview.conflict, tools.includes('codex') && codex?.conflict].filter((one) => typeof one === 'string')
  return (
    <section className="preview">
      <h2>{choice.name}</h2>
      <div>
        <Description item={choice} attempt={attempt} />
      </div>
      {warnings.map((warning) => (
        <p key={warning} className="problem">
          {warning}
        </p>
      ))}
      <dl>
        <dt>종류</dt>
        <dd>{KIND_NAMES[choice.kind]}</dd>
        <dt>크기</dt>
        <dd>{preview.files > 0 ? `파일 ${preview.files}개, ${formatSize(preview.bytes)}` : '확인하지 못함'}</dd>
        <dt>없는 것 (추정)</dt>
        <dd>{missing.length > 0 ? `${missing.join(', ')}. 없으면 일부 기능이 안 될 수 있습니다.` : '발견되지 않음'}</dd>
      </dl>
      <h3>{CONTENTS_TITLE}</h3>
      {risks.length === 0 ? (
        <p className="dim">발견되지 않았습니다. 클로드가 다른 명령을 실행할 수 있어 안전하다는 보장은 아닙니다.</p>
      ) : (
        <>
          <p className="dim">{CONTENTS_NOTE} 이름을 누르면 내용이 보입니다. 믿을 수 있는 곳인지 확인하세요.</p>
          <Risks risks={risks} />
        </>
      )}
      {codex && (
        <ToolChoice tools={tools} change={setTools} disabled={installing} codexOff={!codex.usable}>
          {codex.reasons.length > 0 && <CodexReasons fit={codex} />}
        </ToolChoice>
      )}
      {conflicts.map((conflict) => (
        <p key={conflict} className="problem" role="alert">
          {conflict}
        </p>
      ))}
      <div className="buttons">
        <button className="act main" disabled={conflicts.length > 0 || tools.length === 0 || installing} onClick={install}>
          {installing ? '설치하는 중' : '설치'}
        </button>
        {back && (
          <button className="act" disabled={installing} onClick={back}>
            목록으로
          </button>
        )}
      </div>
    </section>
  )
}
