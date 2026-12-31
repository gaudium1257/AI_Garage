import { useEffect, useState, type FormEvent } from 'react'
import type { Preset, PresetPreview } from '../../shared/presets'
import type { Attempt } from './App'
import { Confirm } from './Confirm'
import { Risks as NameLists } from './Risks'
import { formatTime } from './view'

interface Props {
  attempt: Attempt
  refreshItems(): Promise<void>
}

export function PresetScreen({ attempt, refreshItems }: Props) {
  const [presets, setPresets] = useState<Preset[] | null>(null)
  const [name, setName] = useState('')
  /** 진행 중인 일. 'save'이거나 프리셋의 id */
  const [busy, setBusy] = useState<string | null>(null)
  const [loading, setLoading] = useState<{ preset: Preset; preview: PresetPreview } | null>(null)
  const [removing, setRemoving] = useState<Preset | null>(null)

  useEffect(() => void attempt(async () => setPresets(await window.garage.listPresets())), [attempt])

  async function during(what: string, work: Parameters<Attempt>[0]) {
    setBusy(what)
    await attempt(work)
    setBusy(null)
  }

  function save(event: FormEvent) {
    event.preventDefault()
    void during('save', async () => {
      setPresets(await window.garage.savePreset(name))
      setName('')
      return { text: `지금 상태를 ${name.trim()} 프리셋으로 저장했습니다.` }
    })
  }

  const apply = (preset: Preset) =>
    during(preset.id, async () => {
      try {
        const entry = await window.garage.applyPreset(preset.id)
        return {
          text: `${preset.name} 프리셋을 불러왔습니다. 새 세션부터 적용됩니다. 열린 세션에서 플러그인을 바로 바꾸려면 /reload-plugins를 입력하세요.`,
          undoId: entry?.id
        }
      } finally {
        await refreshItems()
      }
    })

  return (
    <main className="wide">
      <h2>프리셋</h2>
      <p className="dim">PC 전체에서 켜고 끈 스킬, 플러그인, MCP의 조합을 저장해 두고 한 번에 바꿉니다. 프로젝트별 설정은 들어가지 않습니다.</p>
      <form className="address preset-form" onSubmit={save}>
        <input
          aria-label="프리셋 이름"
          placeholder="프리셋 이름. 예: 게임 개발"
          maxLength={60}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button className="act main" disabled={!name.trim() || busy !== null}>
          {busy === 'save' ? '저장하는 중' : '지금 상태 저장'}
        </button>
      </form>
      {presets?.length === 0 && <p className="empty">저장한 프리셋이 없습니다. 이름을 넣고 지금 상태를 저장해 보세요.</p>}
      <ul className="records">
        {presets?.map((preset) => (
          <li key={preset.id}>
            <span>
              <b>{preset.name}</b>
              <span className="dim block">
                켜짐 {preset.on}개, 꺼짐 {preset.off}개. {formatTime(preset.savedAt)} 저장
              </span>
            </span>
            <span className="buttons">
              <button
                className="act"
                disabled={busy !== null}
                onClick={() =>
                  void during(preset.id, async () => {
                    setLoading({ preset, preview: await window.garage.previewPreset(preset.id) })
                  })
                }
              >
                {busy === preset.id ? '처리하는 중' : '불러오기'}
              </button>
              <button className="act danger" disabled={busy !== null} onClick={() => setRemoving(preset)}>
                삭제
              </button>
            </span>
          </li>
        ))}
      </ul>
      {loading && (
        <Preview
          preset={loading.preset}
          preview={loading.preview}
          close={() => setLoading(null)}
          apply={() => void apply(loading.preset)}
        />
      )}
      {removing && (
        <Confirm
          title={`${removing.name} 프리셋을 삭제할까요?`}
          action="삭제"
          danger
          close={() => setRemoving(null)}
          confirm={() => void during(removing.id, async () => setPresets(await window.garage.removePreset(removing.id)))}
        >
          <p>저장한 조합만 사라지고, 설치한 것은 그대로입니다. 되돌릴 수 없습니다.</p>
        </Confirm>
      )}
    </main>
  )
}

interface PreviewProps {
  preset: Preset
  preview: PresetPreview
  close(): void
  apply(): void
}

function Preview({ preset, preview, close, apply }: PreviewProps) {
  const same = preview.enable.length + preview.disable.length === 0
  const lists = [
    { label: '켜질 것', names: preview.enable },
    { label: '꺼질 것', names: preview.disable },
    { label: '저장한 뒤에 설치해서 그대로 둘 것', names: preview.added },
    { label: '지금 없어서 건너뛸 것', names: preview.missing }
  ].filter((list) => list.names.length > 0)
  return (
    <Confirm
      title={same ? `${preset.name} 프리셋과 지금 상태가 같습니다` : `${preset.name} 프리셋을 불러올까요?`}
      action={same ? '확인' : '불러오기'}
      close={close}
      confirm={same ? () => undefined : apply}
    >
      <div className="scroll">
        {same && <p>바뀔 것이 없습니다.</p>}
        <NameLists risks={lists} />
        {preview.mayNeedLogin.length > 0 && (
          <p>끈 뒤 다시 켤 때 로그인을 새로 해야 할 수 있는 MCP: {preview.mayNeedLogin.join(', ')}</p>
        )}
      </div>
    </Confirm>
  )
}
