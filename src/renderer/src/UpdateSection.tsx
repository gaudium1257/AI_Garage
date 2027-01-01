import { useState, type FormEvent } from 'react'
import type { Item } from '../../shared/items'
import type { UpdatePreview, UpdateStatus } from '../../shared/updates'
import type { Attempt } from './App'
import { Confirm } from './Confirm'
import { CONTENTS_TITLE, Risks } from './Risks'
import { KIND_NAMES, fullName, whenApplied } from './view'

interface Props {
  item: Item
  status?: UpdateStatus
  refreshAll(): Promise<void>
  attempt: Attempt
}

export function UpdateSection({ item, status, refreshAll, attempt }: Props) {
  const [preview, setPreview] = useState<UpdatePreview | null>(null)
  const [command, setCommand] = useState<{ command: string; approval: string } | null>(null)
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)

  async function during(work: Parameters<Attempt>[0]) {
    setBusy(true)
    await attempt(work)
    setBusy(false)
  }

  const update = (approval?: string) =>
    during(async () => {
      const result = await window.garage.update(item.id, approval)
      if (result.status === 'needs-approval') {
        setCommand(result)
        return
      }
      await refreshAll()
      const old = item.kind === 'skill' ? ' 이전 버전은 휴지통에 있습니다.' : ''
      return { text: `${fullName(item)}: 업데이트했습니다.${old} ${whenApplied(item)}` }
    })

  function link(event: FormEvent) {
    event.preventDefault()
    void during(async () => {
      const { state } = await window.garage.linkSource(item.id, address)
      await refreshAll()
      return { text: state === 'latest' ? '출처를 연결했습니다. 최신 버전입니다.' : '출처를 연결했습니다. 저장소의 내용과 다릅니다.' }
    })
  }

  if (item.kind === 'skill' && !item.source) {
    return (
      <form className="link-source" onSubmit={link}>
        <label htmlFor="source-address">깃허브 주소를 연결하면 업데이트를 알려 줍니다.</label>
        <input
          id="source-address"
          placeholder="https://github.com/계정/저장소"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
        <button className="act" disabled={!address.trim() || busy}>
          {busy ? '확인하는 중' : '출처 연결'}
        </button>
      </form>
    )
  }
  if (!status) return null
  if (status.state === 'unknown') return <p className="dim">업데이트 확인 불가. {status.reason}</p>
  if (status.state === 'latest') return <p className="dim">최신 버전입니다.</p>
  return (
    <div className="buttons">
      <button
        className="act main"
        disabled={busy}
        onClick={() => void during(async () => setPreview(await window.garage.previewUpdate(item.id)))}
      >
        {busy ? '처리하는 중' : '업데이트'}
      </button>
      {preview && (
        <Confirm
          title={`${fullName(item)} ${KIND_NAMES[item.kind]}을 업데이트할까요?`}
          action="업데이트"
          close={() => setPreview(null)}
          confirm={() => void update()}
        >
          <div className="scroll">
            <Edited files={preview.edited} />
            <Risks
              risks={[
                { label: '바뀌는 파일', names: preview.changed },
                { label: '새로 생기는 파일', names: preview.added },
                { label: '없어지는 파일', names: preview.removed }
              ].filter((group) => group.names.length > 0)}
            />
            {preview.changed.length + preview.added.length + preview.removed.length === 0 && (
              <p>바뀌는 파일을 찾지 못했습니다.</p>
            )}
            {preview.risks.length > 0 && <h3>새 버전에 {CONTENTS_TITLE}</h3>}
            <Risks risks={preview.risks} />
          </div>
        </Confirm>
      )}
      {command && (
        <Confirm
          title="이 명령을 실행해도 될까요?"
          action="실행하고 업데이트"
          danger
          close={() => setCommand(null)}
          confirm={() => void update(command.approval)}
        >
          <p>업데이트하면 아래 명령을 이 PC에서 실행합니다. 무엇을 하는 명령인지 모르면 취소하세요.</p>
          <pre>{command.command}</pre>
        </Confirm>
      )}
    </div>
  )
}

function Edited({ files }: { files: string[] | null }) {
  if (files === null) {
    return <p className="problem">직접 고친 파일이 있는지 알 수 없습니다. 고친 것이 있다면 덮어씁니다. 지금 내용은 휴지통에 남습니다.</p>
  }
  if (files.length === 0) return null
  return <p className="problem">직접 고친 파일을 덮어씁니다: {files.join(', ')}. 지금 내용은 휴지통에 남습니다.</p>
}
