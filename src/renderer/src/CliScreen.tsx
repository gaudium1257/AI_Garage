import { useState, type FormEvent, type ReactNode } from 'react'
import type { Cli, CliAction, CliReport, Manager } from '../../shared/clis'
import type { Item } from '../../shared/items'
import type { Attempt, Working } from './App'
import { CLI_ACTIONS, CLI_DOING } from './view'

interface Props {
  report: CliReport | null
  loading: boolean
  items: Item[]
  /** `packages`가 false면 패키지 목록은 다시 읽지 않는다. */
  refresh(packages?: boolean, checkNow?: boolean): Promise<void>
  attempt: Attempt
  working: Working
  ask(cli: Cli, action: CliAction): void
}

/** 터미널에서 쓰는 프로그램. 켜고 끄는 것이 없어 설치 여부와 쓰는 곳을 보여 준다. */
export function CliScreen({ report, loading, items, refresh, attempt, working, ask }: Props) {
  const drop = (cli: Cli) =>
    attempt(async () => {
      await window.garage.dropCli(cli.command)
      void refresh(false)
      return { text: `${cli.command}: 목록에서 뺐습니다. 프로그램은 그대로 있습니다.` }
    })
  const users = (cli: Cli) =>
    items.filter((item) => report?.needs[item.id]?.some((need) => need.kind === 'cli' && need.name === cli.command)).map((item) => item.name)
  const missing = report?.clis.filter((cli) => !cli.installed && users(cli).length > 0) ?? []
  const rest = report?.clis.filter((cli) => !missing.includes(cli)) ?? []
  const group = (title: string, clis: Cli[], about?: ReactNode) =>
    clis.length > 0 && (
      <>
        <h3>{title}</h3>
        {about}
        <ul className="records">
          {clis.map((cli) => (
            <Row key={cli.command} cli={cli} users={users(cli)} complete={report!.complete} doing={working.get(`cli:${cli.command}`)} ask={ask} drop={drop} />
          ))}
        </ul>
      </>
    )

  return (
    <main className="wide">
      <h2>CLI</h2>
      <p className="dim">클로드가 터미널에서 명령어로 쓰는 프로그램입니다. 켜고 끄는 것은 없습니다.</p>
      <div className="buttons">
        <button className="act" disabled={loading} onClick={() => void refresh(true, true)}>
          {loading ? '확인하는 중' : '새로 고침'}
        </button>
      </div>
      {report?.problems.map((problem) => (
        <p key={problem} className="problem">{problem}</p>
      ))}
      {!report && loading && <p className="empty">이 PC에 설치된 프로그램을 확인하고 있습니다. 몇 초 걸립니다.</p>}
      {group(
        '스킬에 필요한데 없는 것 (추정)',
        missing,
        <p className="dim">스킬 파일의 내용으로 추정했습니다. 필요 없는 것이면 그 스킬의 상세 화면에서 뺄 수 있습니다.</p>
      )}
      {group('주요 개발 도구', rest.filter((cli) => cli.group === 'main'))}
      {group('스킬이 쓰는 다른 프로그램', rest.filter((cli) => cli.group === 'used'))}
      {group('직접 추가한 것', rest.filter((cli) => cli.group === 'added'))}
      <AddForm attempt={attempt} refresh={refresh} />
    </main>
  )
}

function AddForm({ attempt, refresh }: Pick<Props, 'attempt' | 'refresh'>) {
  const [command, setCommand] = useState('')
  const [manager, setManager] = useState<Manager>('winget')
  const [id, setId] = useState('')
  const [busy, setBusy] = useState(false)

  async function add(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    const done = await attempt(async () => {
      await window.garage.addCli(command, { manager, id })
      void refresh(false)
      return { text: `${command.trim()}: 목록에 더했습니다. 설치하려면 설치를 누르세요.` }
    })
    setBusy(false)
    if (!done) return
    setCommand('')
    setId('')
  }

  return (
    <>
      <h3>직접 추가</h3>
      <form className="address" onSubmit={add}>
        <input aria-label="명령어 이름" placeholder="명령어. 예: typst" value={command} onChange={(event) => setCommand(event.target.value)} />
        <select aria-label="설치 방법" value={manager} onChange={(event) => setManager(event.target.value as Manager)}>
          <option>winget</option>
          <option>npm</option>
        </select>
        <input aria-label="패키지 이름" placeholder={manager === 'winget' ? '패키지. 예: Typst.Typst' : '패키지. 예: typescript'} value={id} onChange={(event) => setId(event.target.value)} />
        <button className="act" disabled={busy || !command.trim() || !id.trim()}>
          {busy ? '확인하는 중' : '추가'}
        </button>
      </form>
      <p className="dim">목록에 더하기만 하고 바로 설치하지는 않습니다.</p>
    </>
  )
}

interface RowProps extends Pick<Props, 'ask'> {
  cli: Cli
  /** 이 프로그램에 하고 있는 일 */
  doing?: string
  users: string[]
  complete: boolean
  drop(cli: Cli): void
}

function Row({ cli, users, complete, doing, ask, drop }: RowProps) {
  const label = (action: CliAction) => (doing === CLI_DOING[action] ? doing : CLI_ACTIONS[action])
  const how = cli.managed ? `${cli.package!.manager}으로 설치됨` : !cli.installed ? undefined : complete ? '다른 방법으로 설치됨' : '설치한 방법을 확인하는 중'
  const shown = users.length > 3 ? `${users.slice(0, 3).join(', ')} 외 ${users.length - 3}개` : users.join(', ')
  return (
    <li>
      <span>
        <b>{cli.command}</b> <span className="dim">{cli.installed ? (cli.version ?? '버전 모름') : '없음'}</span>
        {cli.about && <span className="block">{cli.about}</span>}
        <span className="dim facts">
          {cli.latest && <b>새 버전 {cli.latest}</b>}
          {cli.latest && cli.command === 'claude' && <span>업데이트는 Claude Code를 모두 닫고 터미널에서 claude update</span>}
          {how && <span title={cli.path}>{how}</span>}
          {users.length > 0 && <span title={users.join(', ')}>쓰는 스킬: {shown}</span>}
        </span>
      </span>
      <span className="buttons">
        {!cli.installed && cli.package && (
          <button className="act" disabled={!complete || doing !== undefined} aria-label={`${cli.command} 설치`} onClick={() => ask(cli, 'install')}>
            {label('install')}
          </button>
        )}
        {cli.latest && cli.command !== 'claude' && (
          <button className="act" disabled={doing !== undefined} aria-label={`${cli.command} 업데이트`} onClick={() => ask(cli, 'update')}>
            {label('update')}
          </button>
        )}
        {cli.managed && cli.command !== 'claude' && (
          <button className="act danger quiet" disabled={doing !== undefined} aria-label={`${cli.command} 삭제`} onClick={() => ask(cli, 'remove')}>
            {label('remove')}
          </button>
        )}
        {cli.group === 'added' && (
          <button className="act" disabled={doing !== undefined} aria-label={`${cli.command} 목록에서 빼기`} onClick={() => drop(cli)}>
            목록에서 빼기
          </button>
        )}
      </span>
    </li>
  )
}
