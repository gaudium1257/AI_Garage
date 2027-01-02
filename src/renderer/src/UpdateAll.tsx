import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { Item } from '../../shared/items'
import type { UpdatePreview } from '../../shared/updates'
import type { Working } from './App'
import { Confirm } from './Confirm'
import { Changes } from './UpdateSection'
import { KIND_NAMES, fullName } from './view'

interface Props {
  /** 새 버전이 있는 것 */
  items: Item[]
  working: Working
  updateItems(items: Item[]): Promise<boolean>
}

interface Checked {
  item: Item
  preview?: UpdatePreview
  /** 바뀔 내용을 확인하지 못한 이유 */
  problem?: string
}

/** 모르고 덮어쓰거나 새 명령을 들이지 않게, 이런 것은 직접 골라야 업데이트한다. */
const needsLook = ({ edited, newRisks }: UpdatePreview): boolean => edited === null || edited.length > 0 || newRisks

/** 바뀌는 내용을 한 번에 확인하고 여러 개를 업데이트한다. */
export function UpdateAll({ items, working, updateItems }: Props) {
  /** 확인을 마친 개수. 확인하는 중이 아니면 null */
  const [checking, setChecking] = useState<number | null>(null)
  const [checked, setChecked] = useState<Checked[] | null>(null)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const updating = items.some((item) => working.has(`update:${item.id}`))

  async function check() {
    const found: Checked[] = []
    for (const item of items) {
      setChecking(found.length)
      found.push(
        await window.garage.previewUpdate(item.id).then(
          (preview) => ({ item, preview }),
          (error: unknown) => ({ item, problem: error instanceof Error ? error.message : String(error) })
        )
      )
    }
    setChecking(null)
    setChosen(new Set(found.flatMap(({ item, preview }) => (preview && !needsLook(preview) ? [item.id] : []))))
    setChecked(found)
  }

  return (
    <div className="problem" role="status">
      <p>업데이트할 수 있는 것이 {items.length}개 있습니다.</p>
      <div className="buttons">
        <button className="act main" disabled={checking !== null || updating} onClick={() => void check()}>
          {updating ? '업데이트하는 중' : checking !== null ? `확인하는 중 (${checking}/${items.length})` : '모두 업데이트'}
        </button>
      </div>
      {/* 목록 안에 두면 목록의 제목 모양이 창에도 적용된다. */}
      {checked && createPortal(
        <Confirm
          title={`${chosen.size}개를 업데이트할까요?`}
          action="업데이트"
          disabled={chosen.size === 0}
          close={() => setChecked(null)}
          confirm={() => void updateItems(checked.flatMap(({ item }) => (chosen.has(item.id) ? [item] : [])))}
        >
          <p>직접 고친 것과 새 명령이나 스크립트가 생긴 것은 골라 두지 않았습니다. 내용을 보고 직접 고르세요.</p>
          <ul className="scroll choices">
            {checked.map(({ item, preview, problem }) => (
              <li key={item.id}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={chosen.has(item.id)}
                    disabled={!preview}
                    onChange={(event) => {
                      const on = event.target.checked
                      setChosen((now) => new Set(on ? [...now, item.id] : [...now].filter((id) => id !== item.id)))
                    }}
                  />
                  <span>
                    <b>{fullName(item)}</b> <span className="dim">{KIND_NAMES[item.kind]}</span>
                  </span>
                </label>
                {problem && <p className="problem">확인하지 못했습니다. {problem}</p>}
                {preview && (
                  <>
                    {preview.newRisks && <p className="problem">지금 것에는 없던 명령이나 스크립트가 있습니다.</p>}
                    {(preview.edited === null || preview.edited.length > 0) && <p className="problem">직접 고친 파일을 덮어쓸 수 있습니다.</p>}
                    <details>
                      <summary>바뀌는 내용</summary>
                      <Changes preview={preview} />
                    </details>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Confirm>,
        document.body
      )}
    </div>
  )
}
