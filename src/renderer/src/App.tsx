import { useCallback, useEffect, useRef, useState } from 'react'
import { argumentsOf, type Cli, type CliAction, type CliReport } from '../../shared/clis'
import { isCodex, pairsOf, type Inventory, type Item } from '../../shared/items'
import type { Choice, Project, ProjectState } from '../../shared/projects'
import type { SummaryReport } from '../../shared/summary'
import type { UpdateReport } from '../../shared/updates'
import { CliScreen } from './CliScreen'
import { Confirm } from './Confirm'
import { ExploreScreen } from './ExploreScreen'
import { DiscLens, GlassMark } from './Glass'
import { HistoryScreen } from './HistoryScreen'
import { InstalledScreen } from './InstalledScreen'
import { PresetScreen } from './PresetScreen'
import { SettingsScreen } from './SettingsScreen'
import { CHOICES, CLI_ACTIONS, CLI_DOING, KIND_NAMES, KIND_OBJECTS, WHEN_APPLIED, fullName, stateName, whenApplied, withEnabled, type Filter } from './view'

type Screen = Filter | 'cli' | 'explore' | 'presets' | 'history' | 'settings'

export interface Notice {
  text: string
  error?: boolean
  undoId?: string
  /** 이 앱의 새 버전을 알리는 글 */
  appUpdate?: boolean
  /** 뒤에서 하던 일의 결과. 잇따라 끝나면 모아서 보여 준다. */
  background?: boolean
}

/** 뒤에서 하는 일마다 버튼에 보일 글. 화면을 옮겨도 남는다. */
export type Working = ReadonlyMap<string, string>
/** `name`은 결과를 모아 보여 줄 때 무엇이 실패했는지 알리는 이름 */
export type InBackground = (name: string, keys: string[], doing: string, work: () => Promise<Notice | void>) => Promise<boolean>

interface Approval {
  id: string
  action: string
  about: string
  command: string
  answer(allowed: boolean): void
}
export type Approve = (question: Omit<Approval, 'id' | 'answer'>) => Promise<boolean>

const CLI_RESULTS: Record<CliAction, string> = {
  install: '설치했습니다. 새 세션과 새 터미널부터 쓸 수 있습니다.',
  remove: '삭제했습니다.',
  update: '업데이트했습니다.'
}

const READ_SKILL_NOTICE = 'readSkillNoticeShown'

export function App() {
  const [screen, setScreen] = useState<Screen>('all')
  const [inventory, setInventory] = useState<Inventory | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [updates, setUpdates] = useState<UpdateReport>({ statuses: {} })
  const [summaries, setSummaries] = useState<SummaryReport | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  /** 고른 프로젝트. null이면 PC 전체. 앱을 열 때마다 PC 전체로 시작한다. */
  const [project, setProject] = useState<ProjectState | null>(null)
  /** 끄기 전에 로그인 안내를 확인받는 MCP */
  const [turningOff, setTurningOff] = useState<Item | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)

  const [clis, setClis] = useState<CliReport | null>(null)
  const [readingClis, setReadingClis] = useState(false)
  const lastCliRead = useRef(0)
  /** 확인을 받는 중인 설치나 삭제 */
  const [askingCli, setAskingCli] = useState<{ cli: Cli; action: CliAction } | null>(null)
  const [working, setWorking] = useState<Working>(new Map())
  /** 실행해도 되는지 묻고 있는 명령. 맨 앞의 것부터 보여 준다. */
  const [approvals, setApprovals] = useState<Approval[]>([])

  /** 이 앱의 새 버전 번호 */
  const [appUpdate, setAppUpdate] = useState<string | null>(null)
  const [askingApp, setAskingApp] = useState(false)
  /** 새 버전을 받은 정도. 받는 중이 아니면 null */
  const [appProgress, setAppProgress] = useState<number | null>(null)

  /** 몇 초 걸리므로 목록을 먼저 보여 준 뒤에 읽는다. 겹치면 마지막 것만 쓴다. */
  const refreshClis = useCallback(async (packages = true, checkNow = false) => {
    const turn = ++lastCliRead.current
    setReadingClis(true)
    try {
      const show = (report: CliReport) => turn === lastCliRead.current && setClis((now) => (now?.complete && !report.complete ? now : report))
      // 바로 알 수 있는 것부터 보여 준다.
      const quick = window.garage.listClis(true, false)
      const full = packages ? window.garage.listClis(false, checkNow) : undefined
      const first = await quick
      show(first)
      if (full || !first.complete) show(await (full ?? window.garage.listClis(false, false)))
    } catch (error) {
      setNotice({ text: `CLI 목록을 읽지 못했습니다. ${messageOf(error)}`, error: true })
    } finally {
      if (turn === lastCliRead.current) setReadingClis(false)
    }
  }, [])

  const summarizing = useRef(false)

  /** 켜져 있으면 새로 생기거나 바뀐 것만 요약한다. */
  const summarize = useCallback(async () => {
    if (summarizing.current) return
    summarizing.current = true
    try {
      let report = await window.garage.listSummaries()
      setSummaries(report)
      while (report.mode === 'on' && report.waiting > 0) {
        report = await window.garage.summarizeNext()
        setSummaries(report)
      }
    } catch (error) {
      setNotice({ text: `요약하지 못해 원문을 보여 줍니다. ${messageOf(error)}`, error: true })
    } finally {
      summarizing.current = false
    }
  }, [])

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      setInventory(await window.garage.list())
      void summarize()
      void refreshClis()
    } catch (error) {
      setNotice({ text: messageOf(error), error: true })
    } finally {
      setLoading(false)
    }
  }, [summarize, refreshClis])

  useEffect(() => {
    // 목록을 먼저 보여 준 뒤에 확인한다. 실패해도 방해하지 않는다.
    void refresh().then(async () => setUpdates(await window.garage.updates(false).catch(() => ({ statuses: {} }))))
  }, [refresh])

  const refreshAll = useCallback(async () => {
    await refresh()
    // 업데이트를 확인하는 중이면 오래 걸리므로 기다리지 않는다.
    void window.garage.updates(false).then(setUpdates, () => undefined)
  }, [refresh])

  useEffect(() => {
    // 실패해도 방해하지 않는다. 설정에서 직접 확인할 수 있다.
    void window.garage.checkApp().then(
      (version) => {
        setAppUpdate(version)
        if (version) setNotice((now) => now ?? { text: `AI Garage ${version} 버전이 나왔습니다.`, appUpdate: true })
      },
      () => undefined
    )
  }, [])

  useEffect(() => void window.garage.listProjects().then(setProjects, () => undefined), [])

  /** 실패하면 이유를 보여 주고 false를 돌려준다. */
  const attempt = useCallback(async (work: () => Promise<Notice | null | void>): Promise<boolean> => {
    try {
      const result = await work()
      if (result) setNotice(result)
      return true
    } catch (error) {
      setNotice({ text: messageOf(error), error: true })
      return false
    }
  }, [])

  const setSummaryMode = (on: boolean) =>
    attempt(async () => {
      setSummaries(await window.garage.setSummaryMode(on))
      void summarize()
      if (!on) return { text: '원문을 그대로 보여 줍니다. 설정에서 언제든 켤 수 있습니다.' }
    })

  const chooseScope = (path: string | null) =>
    attempt(async () => setProject(path === null ? null : await window.garage.projectState(path)))

  async function choose(item: Item, choice: Choice) {
    if (!project || busy.has(item.id)) return
    setBusy((now) => new Set(now).add(item.id))
    await attempt(async () => {
      const entry = await window.garage.setInProject(project.path, item.id, choice)
      const next = await window.garage.projectState(project.path)
      // 기다리는 동안 범위를 바꿨으면 그대로 둔다.
      setProject((now) => (now?.path === next.path ? next : now))
      return { text: `${project.name}에서 ${item.name}: ${CHOICES[choice]}. ${WHEN_APPLIED[item.kind]}`, undoId: entry?.id }
    })
    setBusy((now) => new Set([...now].filter((other) => other !== item.id)))
  }

  function askToggle(id: string, enabled: boolean) {
    const item = inventory?.items.find((candidate) => candidate.id === id)
    if (item?.mayNeedLogin && !enabled && !busy.has(id)) setTurningOff(item)
    else void toggle(id, enabled)
  }

  async function toggle(id: string, enabled: boolean) {
    const item = inventory?.items.find((candidate) => candidate.id === id)
    if (!item || busy.has(id)) return
    const show = (value: boolean) =>
      setInventory((now) => now && { ...now, items: withEnabled(now.items, id, value) })
    setBusy((now) => new Set(now).add(id))
    show(enabled)
    const done = await attempt(async () => {
      const entry = await window.garage.setEnabled(id, enabled)
      let text = `${fullName(item)}: ${stateName(enabled)}. ${whenApplied(item)}`
      if (item.kind === 'skill' && !isCodex(id) && !enabled && !localStorage.getItem(READ_SKILL_NOTICE)) {
        localStorage.setItem(READ_SKILL_NOTICE, '1')
        text += ' 클로드가 이미 읽은 스킬은 그 대화에 내용이 남습니다.'
      }
      return { text, undoId: entry?.id }
    })
    if (!done) show(!enabled)
    setBusy((now) => new Set([...now].filter((other) => other !== id)))
  }

  const remove = (item: Item, withData: boolean) =>
    attempt(async () => {
      await window.garage.remove(item.id, withData)
      await refreshAll()
      const where = item.kind !== 'plugin' ? ' 기록의 휴지통에서 복구할 수 있습니다.' : ''
      return { text: `${fullName(item)} ${KIND_OBJECTS[item.kind]} 삭제했습니다.${where} ${whenApplied(item)}` }
    })

  /** 한 도구에만 있는 스킬을 다른 도구에도 복사한다. */
  const copy = (item: Item) =>
    attempt(async () => {
      await window.garage.copySkill(item.id)
      await refreshAll()
      const other = { ...item, id: isCodex(item.id) ? 'skill:' : 'codex:' }
      return { text: `${item.name} 스킬을 ${isCodex(item.id) ? 'Claude Code' : 'Codex'}에도 추가했습니다. ${whenApplied(other)}` }
    })

  /** 기다리지 않고 다른 일을 할 수 있게 뒤에서 한다. */
  const inBackground: InBackground = async (name, keys, doing, work) => {
    if (appProgress !== null) {
      setNotice({ text: 'AI Garage를 업데이트하는 중입니다. 앱이 다시 열린 뒤에 하세요.', error: true })
      return false
    }
    // 먼저 끝난 것의 결과나 읽지 않은 오류를 덮어쓰지 않는다.
    const report = ({ text, error }: Notice) =>
      setNotice((now) => (now && (now.background || now.error) ? { text: `${now.text}\n${text}`, error: now.error || error, background: true } : { text, error, background: true }))
    setWorking((now) => new Map([...now, ...keys.map((key) => [key, doing] as const)]))
    try {
      const result = await work()
      if (result) report(result)
      return true
    } catch (error) {
      report({ text: `${name}: ${messageOf(error)}`, error: true })
      return false
    } finally {
      setWorking((now) => new Map([...now].filter(([key]) => !keys.includes(key))))
    }
  }

  const approve: Approve = (question) => new Promise((answer) => setApprovals((now) => [...now, { ...question, id: crypto.randomUUID(), answer }]))

  /** 하나가 실패해도 나머지는 계속한다. */
  const updateItems = (items: Item[]) =>
    inBackground('업데이트', items.map((item) => `update:${item.id}`), '업데이트하는 중', async () => {
      const done: Item[] = []
      const failed: string[] = []
      for (const item of items) {
        try {
          let result = await window.garage.update(item.id)
          if (result.status === 'needs-approval') {
            const about = `${fullName(item)} 플러그인을 업데이트하면 아래 명령을 이 PC에서 실행합니다.`
            if (!(await approve({ action: '실행하고 업데이트', about, command: result.command }))) continue
            result = await window.garage.update(item.id, result.approval)
            if (result.status === 'needs-approval') throw new Error('실행할 명령이 그사이 바뀌었습니다. 다시 확인하세요.')
          }
          done.push(item)
        } catch (error) {
          failed.push(`${fullName(item)}: 업데이트하지 못했습니다. ${messageOf(error)}`)
        }
      }
      if (done.length > 0) await refreshAll()
      const old = done.some((item) => item.kind === 'skill') ? ' 스킬의 이전 버전은 휴지통에 있습니다.' : ''
      const what = done.length === 1 ? `${fullName(done[0]!)}: 업데이트했습니다.` : `${done.length}개를 업데이트했습니다.`
      const text = done.length > 0 ? `${what}${old} ${[...new Set(done.map(whenApplied))].join(' ')}` : ''
      if (text || failed.length > 0) return { text: [text, ...failed].filter(Boolean).join('\n'), error: failed.length > 0 }
    })

  async function changeCli({ command, package: shown }: Cli, action: CliAction) {
    await inBackground(command, [`cli:${command}`], CLI_DOING[action], async () => {
      const note = await window.garage.changeCli(command, action, shown!)
      return { text: `${command}: ${CLI_RESULTS[action]} ${note}`.trim() }
    })
    // Claude Code가 생기면 플러그인도 읽을 수 있다.
    void (command === 'claude' ? refreshAll() : refreshClis())
  }

  const checkApp = () =>
    attempt(async () => {
      const version = await window.garage.checkApp()
      setAppUpdate(version)
      return { text: version ? `AI Garage ${version} 버전이 나왔습니다.` : '최신 버전을 쓰고 있습니다.', appUpdate: version !== null }
    })

  async function updateApp() {
    if (working.size > 0) return setNotice({ text: '진행 중인 설치나 업데이트가 끝난 뒤에 하세요.', error: true })
    setNotice(null)
    // 받은 정도가 설정에 나온다.
    setScreen('settings')
    setAppProgress(0)
    const timer = setInterval(() => void window.garage.appProgress().then(setAppProgress, () => undefined), 500)
    await attempt(async () => {
      await window.garage.updateApp()
      // 곧 앱이 닫힌다. 백신 등이 설치 파일을 막으면 닫히지 않는다.
      await new Promise((resolve) => setTimeout(resolve, 30_000))
      throw new Error('설치를 시작하지 못했습니다. 백신이 막았는지 확인하거나, 소개 페이지에서 설치 파일을 받아 여세요.')
    })
    clearInterval(timer)
    setAppProgress(null)
  }

  /** 파일이 바뀌었을 수 있으니 고른 프로젝트를 다시 읽는다. */
  const reloadProject = async () => {
    if (project) setProject(await window.garage.projectState(project.path))
  }
  const refreshView = async () => {
    await refresh()
    await attempt(reloadProject)
  }

  async function undo(entryId: string) {
    setNotice(null)
    await attempt(async () => {
      await window.garage.undo(entryId)
      await refresh()
      await reloadProject()
      return { text: '원래대로 되돌렸습니다. 새 세션부터 적용됩니다.' }
    })
  }

  /** 두 도구에 모두 있는 것은 하나로 센다. */
  const twice = new Set([...pairsOf(inventory?.items ?? []).values()].map((item) => item.id))
  const count = (filter: Filter) =>
    inventory?.items.filter((item) => !twice.has(item.id) && (filter === 'all' || item.kind === filter)).length ?? ''
  const menu = (name: Screen, label: string, extra?: { child?: boolean; count?: number | string }) => (
    <button
      className={extra?.child ? 'child' : undefined}
      data-kind={extra?.child ? name : undefined}
      aria-current={screen === name ? 'page' : undefined}
      onClick={() => {
        setScreen(name)
        // 앞 화면의 오류가 남아 있으면 새 화면의 것으로 보인다.
        setNotice((now) => (now?.error ? null : now))
      }}
    >
      <span>{label}</span>
      {extra && <span className="dim">{extra.count}</span>}
    </button>
  )

  return (
    <div className="app">
      <DiscLens />
      <nav aria-label="메뉴">
        <h1 className={loading ? 'reading' : undefined}>
          AI Garage
          <span className="glass disc" aria-hidden="true" />
        </h1>
        {menu('all', '설치됨', { count: count('all') })}
        {(['skill', 'plugin', 'mcp'] as const).map((kind) => (
          <span key={kind} className="contents">
            {menu(kind, KIND_NAMES[kind], { child: true, count: count(kind) })}
          </span>
        ))}
        <span className="contents">{menu('cli', 'CLI', { child: true, count: clis?.clis.filter((cli) => cli.installed).length ?? '' })}</span>
        <hr />
        {menu('explore', '탐색')}
        {menu('presets', '프리셋')}
        {menu('history', '기록')}
        {menu('settings', '설정', appUpdate ? { count: '새 버전' } : undefined)}
        <GlassMark at={screen} />
      </nav>
      {screen === 'history' ? (
        <HistoryScreen undo={undo} attempt={attempt} refreshItems={refreshView} />
      ) : screen === 'explore' ? (
        <ExploreScreen codex={inventory?.codex ?? false} attempt={attempt} working={working} inBackground={inBackground} approve={approve} refreshItems={refreshAll} installed={new Set(inventory?.items.flatMap((item) => [item.id, item.source ?? '']).map((text) => text.toLowerCase()))} />
      ) : screen === 'presets' ? (
        <PresetScreen attempt={attempt} refreshItems={refreshView} />
      ) : screen === 'cli' ? (
        <CliScreen report={clis} loading={readingClis} items={inventory?.items ?? []} refresh={refreshClis} attempt={attempt} working={working} ask={(cli, action) => setAskingCli({ cli, action })} />
      ) : screen === 'settings' ? (
        <SettingsScreen attempt={attempt} updates={updates} setUpdates={setUpdates} summaries={summaries} setSummaryMode={setSummaryMode} projects={projects} setProjects={setProjects} appUpdate={appUpdate} appProgress={appProgress} checkApp={checkApp} askUpdateApp={() => setAskingApp(true)} />
      ) : (
        <InstalledScreen
          filter={screen}
          inventory={inventory}
          loading={loading}
          busy={busy}
          toggle={askToggle}
          remove={remove}
          copy={copy}
          updates={updates}
          summaries={summaries}
          setSummaries={setSummaries}
          setSummaryMode={setSummaryMode}
          refreshAll={refreshAll}
          refresh={() => void refreshView()}
          needs={clis?.needs}
          clis={clis?.clis ?? []}
          checkingClaude={clis === null && readingClis}
          working={working}
          updateItems={updateItems}
          askInstall={(cli) => setAskingCli({ cli, action: 'install' })}
          setNeeds={(needs) => {
            setClis((now) => now && { ...now, needs })
            void refreshClis(false)
          }}
          projects={projects}
          project={project}
          chooseScope={chooseScope}
          choose={choose}
          attempt={attempt}
        />
      )}
      {turningOff && (
        <Confirm
          title={`${turningOff.name} MCP를 끌까요?`}
          action="끄기"
          close={() => setTurningOff(null)}
          confirm={() => void toggle(turningOff.id, false)}
        >
          <p>설정은 암호화해 보관하고, 켜면 그대로 다시 등록합니다. 로그인이 필요한 MCP면 다시 켠 뒤 로그인을 새로 해야 할 수 있습니다.</p>
        </Confirm>
      )}
      {askingCli && (
        <Confirm
          title={`${askingCli.cli.command}: ${CLI_ACTIONS[askingCli.action]}할까요?`}
          action={CLI_ACTIONS[askingCli.action]}
          danger={askingCli.action === 'remove'}
          close={() => setAskingCli(null)}
          confirm={() => void changeCli(askingCli.cli, askingCli.action)}
        >
          <p>이 PC에서 아래 명령을 실행합니다. Windows가 관리자 권한을 물으면 직접 허락해야 합니다.</p>
          <pre>{[askingCli.cli.package!.manager, ...argumentsOf(askingCli.action, askingCli.cli.package!)].join(' ')}</pre>
          <p>
            {askingCli.action === 'remove'
              ? `휴지통에 남지 않으며, 다시 쓰려면 새로 설치해야 합니다.${askingCli.cli.command === 'node' ? ' npm으로 설치한 프로그램도 함께 쓸 수 없게 됩니다.' : ''}`
              : askingCli.cli.package!.manager === 'winget'
                ? `${askingCli.action === 'update' ? '그 프로그램을 쓰는 창은 먼저 닫으세요. ' : ''}진행하면 그 프로그램의 사용 조건에 동의하는 것입니다. 크기에 따라 몇 분 걸릴 수 있습니다.`
                : 'npm 패키지는 설치하면서 프로그램을 실행할 수 있습니다. 믿을 수 있는 것인지 확인하세요.'}
          </p>
        </Confirm>
      )}
      {approvals[0] && (
        <Confirm
          key={approvals[0].id}
          title="이 명령을 실행해도 될까요?"
          action={approvals[0].action}
          danger
          close={() => {
            const [{ answer }] = approvals as [Approval]
            setApprovals((now) => now.slice(1))
            // 허락할 때도 창을 먼저 닫으므로, 그 답이 앞서도록 나중에 답한다.
            queueMicrotask(() => answer(false))
          }}
          confirm={() => approvals[0]!.answer(true)}
        >
          <p>{approvals[0].about} 무엇을 하는 명령인지 모르면 취소하세요.</p>
          <pre>{approvals[0].command}</pre>
        </Confirm>
      )}
      {askingApp && (
        <Confirm title={`AI Garage를 ${appUpdate} 버전으로 업데이트할까요?`} action="업데이트" close={() => setAskingApp(false)} confirm={() => void updateApp()}>
          <p>깃허브에서 설치 파일을 받은 뒤, 앱을 닫고 설치하고 다시 엽니다. 설정과 기록은 그대로 남습니다.</p>
        </Confirm>
      )}
      {notice && <Toast notice={notice} close={() => setNotice(null)} undo={undo} updateApp={() => setAskingApp(true)} />}
    </div>
  )
}

function Toast({ notice, close, undo, updateApp }: { notice: Notice; close: () => void; undo: (id: string) => void; updateApp: () => void }) {
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    // 오류는 읽고 직접 닫을 때까지 남긴다.
    if (notice.error) return
    const timer = setTimeout(() => closeRef.current(), 10_000)
    return () => clearTimeout(timer)
  }, [notice])
  return (
    <div className={notice.error ? 'toast error' : 'toast'} role={notice.error ? 'alert' : 'status'}>
      <span>{notice.text}</span>
      {notice.undoId && <button onClick={() => undo(notice.undoId!)}>되돌리기</button>}
      {notice.appUpdate && (
        <button
          onClick={() => {
            close()
            updateApp()
          }}
        >
          업데이트
        </button>
      )}
      <button onClick={close}>닫기</button>
    </div>
  )
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export type Attempt = (work: () => Promise<Notice | null | void>) => Promise<boolean>
