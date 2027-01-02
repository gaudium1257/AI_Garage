import { useEffect, useState } from 'react'
import type { Project } from '../../shared/projects'
import type { SummaryReport } from '../../shared/summary'
import type { UpdateReport } from '../../shared/updates'
import type { Attempt } from './App'
import { Confirm } from './Confirm'
import { formatTime, stateName } from './view'

interface Props {
  attempt: Attempt
  updates: UpdateReport
  setUpdates(report: UpdateReport): void
  summaries: SummaryReport | null
  setSummaryMode(on: boolean): void
  projects: Project[]
  setProjects(projects: Project[]): void
  appUpdate: string | null
  appProgress: number | null
  checkApp(): Promise<unknown>
  askUpdateApp(): void
}

export function SettingsScreen({ attempt, updates, setUpdates, summaries, setSummaryMode, projects, setProjects, appUpdate, appProgress, checkApp, askUpdateApp }: Props) {
  const [checking, setChecking] = useState(false)
  const [version, setVersion] = useState('')
  const [checkingApp, setCheckingApp] = useState(false)
  const [asking, setAsking] = useState(false)
  useEffect(() => void window.garage.appVersion().then(setVersion), [])
  return (
    <main className="wide">
      <h2>설정</h2>
      <ul className="records">
        <li>
          <span>
            <b>설치한 것의 업데이트</b>
            <span className="dim block">
              스킬과 플러그인의 새 버전을 하루에 한 번 확인합니다. 마지막 확인: {updates.checkedAt ? formatTime(updates.checkedAt) : '아직 없음'}
            </span>
          </span>
          <button
            className="act"
            disabled={checking}
            onClick={async () => {
              setChecking(true)
              await attempt(async () => {
                const report = await window.garage.updates(true)
                setUpdates(report)
                const count = Object.values(report.statuses).filter((one) => one.state === 'available').length
                return { text: count > 0 ? `업데이트할 수 있는 것이 ${count}개 있습니다.` : '새 업데이트가 없습니다.' }
              })
              setChecking(false)
            }}
          >
            {checking ? '확인하는 중' : '지금 확인'}
          </button>
        </li>
        <li>
          <span>
            <b>한국어 자동 요약</b>
            <span className="dim block">
              스킬과 플러그인의 설명을 PC의 Claude Code로 보내 한 줄로 줄입니다. 클로드 사용량이 들고, 새로 생기거나 바뀐 것만 요약합니다.
              {summaries?.mode === 'on' && summaries.waiting > 0 && ` 남은 것 ${summaries.waiting}개.`}
            </span>
          </span>
          <button
            className="switch"
            role="switch"
            aria-checked={summaries?.mode === 'on'}
            aria-label="한국어 자동 요약"
            onClick={() => setSummaryMode(summaries?.mode !== 'on')}
          >
            {stateName(summaries?.mode === 'on')}
          </button>
        </li>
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
          <button className="act" onClick={() => attempt(() => window.garage.openPage('connectors'))}>
            관리 페이지 열기
          </button>
        </li>
        <li>
          <span>
            <b>도움말</b>
            <span className="dim block">브라우저로 엽니다. 신고할 때 API 키나 개인 정보가 들어가지 않게 확인하세요.</span>
          </span>
          <span className="buttons">
            <button className="act" onClick={() => attempt(() => window.garage.openPage('guide'))}>
              사용 설명서
            </button>
            <button className="act" onClick={() => attempt(() => window.garage.openPage('report'))}>
              문제 신고
            </button>
          </span>
        </li>
        <li>
          <span>
            <b>후원</b>
            <span className="dim block">모든 기능이 무료입니다. 후원은 앱을 계속 고치고 새 버전을 내는 데 힘이 됩니다. 브라우저로 GitHub를 엽니다.</span>
          </span>
          <button className="act" onClick={() => attempt(() => window.garage.openPage('sponsor'))}>
            후원하기
          </button>
        </li>
        <li>
          <span>
            <b>AI Garage 버전</b>
            <span className="dim block">
              지금 {version}. {appUpdate ? `${appUpdate} 버전이 나왔습니다.` : '앱을 열 때 새 버전을 확인합니다.'}
            </span>
          </span>
          {appProgress !== null ? (
            <button className="act" disabled>
              {appProgress < 100 ? `받는 중 ${appProgress}%` : '설치하는 중'}
            </button>
          ) : appUpdate ? (
            <button className="act main" onClick={askUpdateApp}>
              업데이트
            </button>
          ) : (
            <button
              className="act"
              disabled={checkingApp}
              onClick={async () => {
                setCheckingApp(true)
                await checkApp()
                setCheckingApp(false)
              }}
            >
              {checkingApp ? '확인하는 중' : '새 버전 확인'}
            </button>
          )}
        </li>
      </ul>
      <h2>프로젝트</h2>
      <p className="dim">
        Claude Code를 열었던 폴더입니다. 숨기면 범위를 고르는 목록에서만 빠지고, 폴더와 설정은 그대로입니다.
      </p>
      <ul className="records">
        {projects.map((project) => (
          <li key={project.path}>
            <span>
              <b>{project.name}</b>
              <span className="dim block">{project.path}</span>
            </span>
            <button
              className="act"
              onClick={() =>
                void attempt(async () => setProjects(await window.garage.setProjectHidden(project.path, !project.hidden)))
              }
            >
              {project.hidden ? '다시 보이기' : '숨기기'}
            </button>
          </li>
        ))}
      </ul>
      <button
        className="act add"
        onClick={() =>
          void attempt(async () => {
            const list = await window.garage.addProject()
            if (list) setProjects(list)
          })
        }
      >
        폴더 추가
      </button>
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
