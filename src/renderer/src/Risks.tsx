import { useState } from 'react'
import type { Risk } from '../../shared/install'

export const CONTENTS_TITLE = '들어 있는 명령과 스크립트'
export const CONTENTS_NOTE = '클로드가 쓰거나 자동으로 실행될 수 있습니다. 여기에 없는 명령도 클로드가 실행할 수 있습니다.'

/** `folded`면 저절로 실행되는 것만 펼쳐 둔다. */
export function Risks({ risks, folded }: { risks: Risk[]; folded?: boolean }) {
  return risks.map((risk) =>
    risk.names.length === 0 ? (
      <p key={risk.label}>{risk.label}</p>
    ) : (
      <details key={risk.label} open={risk.names.length <= 8 && (!folded || risk.auto)}>
        <summary>
          {risk.label} {risk.names.length}개
        </summary>
        <ul className={risk.texts && 'contents'}>
          {risk.names.map((name, index) => (
            <li key={name}>
              <Content name={name} text={risk.texts?.[index]} open={risk.auto} />
            </li>
          ))}
        </ul>
      </details>
    )
  )
}

function Content({ name, text, open }: { name: string; text?: string | null; open?: boolean }) {
  const [shown, setShown] = useState(open ?? false)
  if (!text) return name
  return (
    <details open={open} onToggle={(event) => setShown(event.currentTarget.open)}>
      <summary>{name}</summary>
      {shown && (
        <pre tabIndex={0} aria-label={`${name} 내용`}>
          {text}
        </pre>
      )}
    </details>
  )
}
