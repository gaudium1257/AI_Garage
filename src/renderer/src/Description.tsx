import { useState } from 'react'
import type { FoundText } from '../../shared/summary'
import type { Attempt } from './App'

interface Props {
  item: FoundText
  attempt: Attempt
  /** 목록에서는 원문을 두 줄까지만 보여 준다. */
  short?: boolean
}

/** 외부에서 받은 설명. 누르면 한국어로 요약해 원문 위에 보여 준다. */
export function Description({ item, attempt, short }: Props) {
  const [summary, setSummary] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!item.description) return null

  async function summarize() {
    setBusy(true)
    await attempt(async () => setSummary(await window.garage.summarizeFound(item)))
    setBusy(false)
  }

  return (
    <>
      {summary && <span className="block" role="status">{summary}</span>}
      <span className={`block ${short ? 'clamp' : 'description'} ${summary ? 'dim' : ''}`}>{item.description}</span>
      {!summary && (
        <button type="button" className="link" disabled={busy} title="설명을 PC의 Claude Code로 보내 요약합니다." aria-label={`${item.name} 한국어 요약, 클로드 사용량이 듦`} onClick={() => void summarize()}>
          {busy ? '요약하는 중' : '한국어 요약 (클로드 사용량이 듦)'}
        </button>
      )}
    </>
  )
}
