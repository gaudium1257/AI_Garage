import type { ReactNode } from 'react'
import type { Cli, CliReport } from '../../shared/clis'
import type { Item } from '../../shared/items'

interface Props {
  report: CliReport | null
  loading: boolean
  items: Item[]
  refresh(): void
}

/** 터미널에서 쓰는 프로그램. 켜고 끄는 것이 없어 설치 여부와 쓰는 곳을 보여 준다. */
export function CliScreen({ report, loading, items, refresh }: Props) {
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
            <Row key={cli.command} cli={cli} users={users(cli)} complete={report!.complete} />
          ))}
        </ul>
      </>
    )

  return (
    <main className="wide">
      <h2>CLI</h2>
      <p className="dim">클로드가 터미널에서 명령어로 쓰는 프로그램입니다. 켜고 끄는 것은 없습니다.</p>
      <div className="buttons">
        <button className="act" disabled={loading} onClick={refresh}>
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
    </main>
  )
}

function Row({ cli, users, complete }: { cli: Cli; users: string[]; complete: boolean }) {
  const how = cli.managed ? `${cli.package!.manager}으로 설치됨` : !cli.installed ? undefined : complete ? '다른 방법으로 설치됨' : '설치한 방법을 확인하는 중'
  const shown = users.length > 3 ? `${users.slice(0, 3).join(', ')} 외 ${users.length - 3}개` : users.join(', ')
  return (
    <li>
      <span>
        <b>{cli.command}</b> <span className="dim">{cli.installed ? (cli.version ?? '버전 모름') : '없음'}</span>
        {cli.about && <span className="block">{cli.about}</span>}
        <span className="dim facts">
          {how && <span title={cli.path}>{how}</span>}
          {users.length > 0 && <span title={users.join(', ')}>쓰는 스킬: {shown}</span>}
        </span>
      </span>
    </li>
  )
}
