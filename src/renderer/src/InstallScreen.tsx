import { useState, type FormEvent } from 'react'
import type { InstallChoice, InstallPreview, Inspection } from '../../shared/install'
import type { Attempt } from './App'
import { Confirm } from './Confirm'
import { KIND_NAMES, WHEN_APPLIED, formatSize, formatTime } from './view'

type Busy = 'inspect' | 'preview' | 'install' | null

export function InstallScreen({ attempt, refreshItems }: { attempt: Attempt; refreshItems(): Promise<void> }) {
  const [address, setAddress] = useState('')
  const [found, setFound] = useState<Inspection | null>(null)
  const [preview, setPreview] = useState<InstallPreview | null>(null)
  const [command, setCommand] = useState<{ command: string; approval: string } | null>(null)
  const [busy, setBusy] = useState<Busy>(null)

  async function during(what: Busy, work: Parameters<Attempt>[0]) {
    setBusy(what)
    await attempt(work)
    setBusy(null)
  }

  const look = (token: string, choice: InstallChoice) =>
    during('preview', async () => setPreview(await window.garage.previewInstall(token, choice.key)))

  async function inspect(event: FormEvent) {
    event.preventDefault()
    setFound(null)
    setPreview(null)
    await during('inspect', async () => {
      const result = await window.garage.inspect(address)
      setFound(result)
      const [only, ...others] = result.choices
      if (only && others.length === 0) setPreview(await window.garage.previewInstall(result.token, only.key))
    })
  }

  const install = (approval?: string) =>
    during('install', async () => {
      if (!found || !preview) return
      const { choice } = preview
      const result = await window.garage.install(found.token, choice.key, approval)
      if (result.status === 'needs-approval') {
        setCommand(result)
        return
      }
      setPreview(null)
      if (found.choices.length === 1) setFound(null)
      await refreshItems()
      return { text: `${result.name} ${KIND_NAMES[choice.kind]}을 설치했습니다. ${WHEN_APPLIED[choice.kind]}` }
    })

  return (
    <main className="wide">
      <h2>설치</h2>
      <form className="address" onSubmit={inspect}>
        <input
          autoFocus
          aria-label="깃허브 주소"
          placeholder="https://github.com/계정/저장소"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
        <button className="act main" disabled={!address.trim() || busy !== null}>
          {busy === 'inspect' ? '받는 중' : '내용 확인'}
        </button>
      </form>
      <p className="dim">스킬이나 플러그인이 든 깃허브 저장소, 또는 그 안의 폴더 주소를 넣으세요. 확인만으로는 설치되지 않습니다.</p>

      {found && (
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
      )}

      {found && preview ? (
        <Preview
          preview={preview}
          installing={busy === 'install'}
          install={() => void install()}
          back={found.choices.length > 1 ? () => setPreview(null) : undefined}
        />
      ) : (
        found && (
          <ul className="records">
            {found.choices.map((choice) => (
              <li key={choice.key}>
                <span>
                  <b>{choice.name}</b> <span className="dim">{KIND_NAMES[choice.kind]}</span>
                  <span className="dim block clamp">{choice.description}</span>
                </span>
                <button className="act" disabled={busy !== null} onClick={() => void look(found.token, choice)}>
                  {choice.name} 살펴보기
                </button>
              </li>
            ))}
          </ul>
        )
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
    </main>
  )
}

interface PreviewProps {
  preview: InstallPreview
  installing: boolean
  install(): void
  back?(): void
}

function Preview({ preview, installing, install, back }: PreviewProps) {
  const { choice, risks, missing, warnings, conflict } = preview
  return (
    <section className="preview">
      <h2>{choice.name}</h2>
      <p className="description">{choice.description}</p>
      {warnings.map((warning) => (
        <p key={warning} className="problem">
          {warning}
        </p>
      ))}
      <dl>
        <dt>크기</dt>
        <dd>{preview.files > 0 ? `파일 ${preview.files}개, ${formatSize(preview.bytes)}` : '확인하지 못함'}</dd>
        <dt>없는 것 (추정)</dt>
        <dd>{missing.length > 0 ? `${missing.join(', ')}. 없으면 일부 기능이 안 될 수 있습니다.` : '발견되지 않음'}</dd>
      </dl>
      <h3>위험 신호</h3>
      {risks.length === 0 ? (
        <p className="dim">실행되는 파일이 발견되지 않았습니다. 안전하다는 보장은 아닙니다.</p>
      ) : (
        <>
          <p className="dim">아래 파일은 클로드가 쓰거나 자동으로 실행될 수 있습니다. 믿을 수 있는 곳인지 확인하세요.</p>
          {risks.map((risk) => (
            <details key={risk.label} open={risk.names.length <= 8}>
              <summary>
                {risk.label} {risk.names.length}개
              </summary>
              <ul>
                {risk.names.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </details>
          ))}
        </>
      )}
      {conflict && (
        <p className="problem" role="alert">
          {conflict}
        </p>
      )}
      <div className="buttons">
        <button className="act main" disabled={!!conflict || installing} onClick={install}>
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
