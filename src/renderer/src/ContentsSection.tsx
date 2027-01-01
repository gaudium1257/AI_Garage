import { useEffect, useState } from 'react'
import type { Risk } from '../../shared/install'
import { CONTENTS_NOTE, CONTENTS_TITLE, Risks } from './Risks'

/** 설치된 스킬이나 플러그인이 실행할 수 있는 것 */
export function ContentsSection({ itemId }: { itemId: string }) {
  const [risks, setRisks] = useState<Risk[] | null>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    let left = false
    window.garage.contents(itemId).then(
      (found) => !left && setRisks(found),
      () => !left && setProblem('내용을 읽지 못했습니다. 폴더를 열어 확인하세요.')
    )
    return () => void (left = true)
  }, [itemId])

  return (
    <section className="needs">
      <h3>{CONTENTS_TITLE}</h3>
      {problem ? (
        <p className="problem">{problem}</p>
      ) : !risks ? (
        <p className="dim">확인하고 있습니다.</p>
      ) : (
        <>
          <p className="dim">{risks.length === 0 ? '발견되지 않았습니다. 클로드가 다른 명령을 실행할 수는 있습니다.' : CONTENTS_NOTE}</p>
          <Risks risks={risks} folded />
        </>
      )}
    </section>
  )
}
