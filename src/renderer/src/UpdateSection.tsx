import { useState, type FormEvent } from 'react'
import type { Item } from '../../shared/items'
import type { UpdatePreview, UpdateStatus } from '../../shared/updates'
import type { Attempt, Working } from './App'
import { Confirm } from './Confirm'
import { CONTENTS_TITLE, Risks } from './Risks'
import { KIND_NAMES, fullName } from './view'

interface Props {
  item: Item
  status?: UpdateStatus
  refreshAll(): Promise<void>
  attempt: Attempt
  working: Working
  updateItems(items: Item[]): Promise<boolean>
}

export function UpdateSection({ item, status, refreshAll, attempt, working, updateItems }: Props) {
  const [preview, setPreview] = useState<UpdatePreview | null>(null)
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const updating = working.has(`update:${item.id}`)

  async function during(work: Parameters<Attempt>[0]) {
    setBusy(true)
    await attempt(work)
    setBusy(false)
  }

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
        disabled={busy || updating}
        onClick={() => void during(async () => setPreview(await window.garage.previewUpdate(item.id)))}
      >
        {updating ? '업데이트하는 중' : busy ? '확인하는 중' : '업데이트'}
      </button>
      {preview && (
        <Confirm
          title={`${fullName(item)} ${KIND_NAMES[item.kind]}을 업데이트할까요?`}
          action="업데이트"
          close={() => setPreview(null)}
          confirm={() => void updateItems([item])}
        >
          <div className="scroll">
            <Changes preview={preview} />
          </div>
        </Confirm>
      )}
    </div>
  )
}

/** 업데이트하면 바뀌는 것 */
export function Changes({ preview }: { preview: UpdatePreview }) {
  return (
    <>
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
    </>
  )
}

function Edited({ files }: { files: string[] | null }) {
  if (files === null) {
    return <p className="problem">직접 고친 파일이 있는지 알 수 없습니다. 고친 것이 있다면 덮어씁니다. 지금 내용은 휴지통에 남습니다.</p>
  }
  if (files.length === 0) return null
  return <p className="problem">직접 고친 파일을 덮어씁니다: {files.join(', ')}. 지금 내용은 휴지통에 남습니다.</p>
}
