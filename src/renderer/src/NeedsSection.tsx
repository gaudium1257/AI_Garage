import { useState } from 'react'
import type { Cli, CliReport, Need } from '../../shared/clis'
import type { Item } from '../../shared/items'
import type { Attempt, Working } from './App'

interface Props {
  item: Item
  needs: Need[]
  setNeeds(needs: CliReport['needs']): void
  clis: Cli[]
  working: Working
  askInstall(cli: Cli): void
  attempt: Attempt
}

/** 스킬에 필요한 프로그램과 MCP. 추정이라 틀릴 수 있어 고칠 수 있게 한다. */
export function NeedsSection({ item, needs, setNeeds, clis, working, askInstall, attempt }: Props) {
  const installable = (need: Need) => (need.kind === 'cli' && need.missing ? clis.find((cli) => cli.command === need.name && !cli.installed && cli.package) : undefined)
  const [name, setName] = useState('')
  const change = (target: string, needed: boolean) =>
    attempt(async () => setNeeds(await window.garage.setNeed(item.id, target, needed)))

  return (
    <section className="needs">
      <h3>필요한 것 (추정)</h3>
      {needs.length === 0 && <p className="dim">발견되지 않았습니다.</p>}
      <ul>
        {needs.map((need) => (
          <li key={`${need.kind} ${need.name}`}>
            <span>
              {need.name} {need.kind === 'mcp' && 'MCP'}{' '}
              {need.missing ? <em>없음</em> : <span className="dim">있음</span>}
              {need.added && <span className="dim">, 직접 추가</span>}
            </span>
            {installable(need) && (
              <button className="link" aria-label={`${need.name} 설치`} disabled={working.has(`cli:${need.name}`)} onClick={() => askInstall(installable(need)!)}>
                {working.get(`cli:${need.name}`) ?? '설치'}
              </button>
            )}
            <button className="link" aria-label={`${need.name} 필요 없음`} onClick={() => void change(need.name, false)}>
              빼기
            </button>
          </li>
        ))}
      </ul>
      <form
        className="address"
        onSubmit={(event) => {
          event.preventDefault()
          void change(name, true).then((done) => done && setName(''))
        }}
      >
        <input aria-label="필요한 프로그램" placeholder="명령어 이름. 예: ffmpeg" value={name} onChange={(event) => setName(event.target.value)} />
        <button className="act" disabled={!name.trim()}>
          추가
        </button>
      </form>
    </section>
  )
}
