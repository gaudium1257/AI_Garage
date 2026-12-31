import { useEffect, useState } from 'react'
import type { Attempt } from './App'
import { Confirm } from './Confirm'

export function SettingsScreen({ attempt }: { attempt: Attempt }) {
  const [version, setVersion] = useState('')
  const [asking, setAsking] = useState(false)
  useEffect(() => void window.garage.appVersion().then(setVersion), [])
  return (
    <main className="wide">
      <h2>설정</h2>
      <ul className="records">
        <li>
          <span>
            <b>백업 폴더</b>
            <span className="dim block">설정 파일을 바꾸기 전에 저장해 둔 곳입니다.</span>
          </span>
          <button className="act" onClick={() => setAsking(true)}>
            백업 폴더 열기
          </button>
        </li>
        <li>
          <span>
            <b>커넥터</b>
            <span className="dim block">claude.ai 계정에서 관리합니다. 브라우저로 관리 페이지를 엽니다.</span>
          </span>
          <button className="act" onClick={() => attempt(() => window.garage.openConnectorPage())}>
            관리 페이지 열기
          </button>
        </li>
        <li>
          <span>
            <b>버전</b>
          </span>
          <span className="dim">{version}</span>
        </li>
      </ul>
      {asking && (
        <Confirm
          title="백업 폴더를 열까요?"
          action="열기"
          close={() => setAsking(false)}
          confirm={() => void attempt(() => window.garage.openBackupFolder())}
        >
          <p>백업에는 설정 파일의 내용이 그대로 들어 있어 API 키가 있을 수 있습니다. 다른 사람에게 보내지 마세요.</p>
        </Confirm>
      )}
    </main>
  )
}
