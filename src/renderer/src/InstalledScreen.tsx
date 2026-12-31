import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { Inventory, Item } from '../../shared/items'
import { NATURES, type Summary, type SummaryReport } from '../../shared/summary'
import type { UpdateReport, UpdateStatus } from '../../shared/updates'
import type { Attempt } from './App'
import { Confirm } from './Confirm'
import { UpdateSection } from './UpdateSection'
import { KIND_NAMES, groupItems, habitConflict, stateName, type Filter } from './view'

interface Props {
  filter: Filter
  inventory: Inventory | null
  loading: boolean
  busy: ReadonlySet<string>
  toggle(id: string, enabled: boolean): void
  remove(item: Item, withData: boolean): Promise<boolean>
  updates: UpdateReport
  summaries: SummaryReport | null
  setSummaries(report: SummaryReport): void
  setSummaryMode(on: boolean): void
  refresh(): void
  refreshAll(): Promise<void>
  attempt: Attempt
}

export function InstalledScreen(props: Props) {
  const { filter, inventory, loading, busy, toggle, remove, updates, refresh, refreshAll, attempt } = props
  const { summaries, setSummaries, setSummaryMode } = props
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const search = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const focusSearch = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        search.current?.select()
      }
    }
    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [])

  const items = inventory?.items ?? []
  const groups = useMemo(() => groupItems(items, filter, query, summaries?.items), [items, filter, query, summaries])
  const conflict = habitConflict(items, summaries?.items ?? {})
  const current = items.find((item) => item.id === selected)

  const switchOpen = (id: string) =>
    setOpened((now) => (now.has(id) ? new Set([...now].filter((other) => other !== id)) : new Set(now).add(id)))

  return (
    <>
      <main>
        <div className="bar">
          <input
            ref={search}
            type="search"
            placeholder="이름이나 설명으로 검색"
            aria-label="검색"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button className="act" onClick={refresh} disabled={loading}>
            {loading ? '읽는 중' : '새로 고침'}
          </button>
        </div>
        <div className="list" onKeyDown={moveBetweenRows}>
          {inventory?.problems.map((problem) => (
            <p key={problem.kind} className="problem" role="alert">
              {KIND_NAMES[problem.kind]} 목록을 읽지 못했습니다. {problem.message}
            </p>
          ))}
          {summaries?.mode === 'ask' && summaries.waiting > 0 && (
            <div className="problem">
              <p>
                스킬과 플러그인 {summaries.waiting}개의 설명을 한국어 한 줄로 요약할까요? 설명을 PC의 Claude Code로 보내며, 클로드 사용량이 듭니다.
              </p>
              <div className="buttons">
                <button className="act main" onClick={() => setSummaryMode(true)}>
                  시작
                </button>
                <button className="act" onClick={() => setSummaryMode(false)}>
                  나중에
                </button>
              </div>
            </div>
          )}
          {summaries?.mode === 'on' && summaries.waiting > 0 && (
            <p className="dim" role="status">
              요약하는 중입니다. 남은 것 {summaries.waiting}개.
            </p>
          )}
          {conflict.length > 0 && (
            <p className="problem">
              습관 교정이 {conflict.length}개 켜져 있어 서로 충돌할 수 있습니다: {conflict.join(', ')}
            </p>
          )}
          {!inventory && loading && <p className="empty">설치된 것을 읽고 있습니다.</p>}
          {inventory && groups.length === 0 && (
            <p className="empty">
              {query ? `"${query}"에 맞는 항목이 없습니다. 다른 이름으로 검색해 보세요.` : '설치된 것이 없습니다.'}
            </p>
          )}
          {groups.map((group) => (
            <section key={group.title}>
              <h2>{group.title}</h2>
              {group.rows.map(({ item, inside, matchedInside }) => {
                const open = matchedInside || opened.has(item.id)
                return (
                  <div key={item.id}>
                    <Row
                      item={item}
                      summary={summaries?.items[item.id]?.text}
                      selected={item.id === selected}
                      busy={busy.has(item.id)}
                      badge={updates.statuses[item.id]?.state === 'available' ? '업데이트 있음' : undefined}
                      select={setSelected}
                      toggle={toggle}
                    >
                      {inside.length > 0 && (
                        <button
                          className="link"
                          aria-expanded={open}
                          aria-label={`${item.name}에 들어 있는 것 ${inside.length}개`}
                          disabled={matchedInside}
                          onClick={() => switchOpen(item.id)}
                        >
                          {matchedInside ? `${inside.length}개 찾음` : open ? '접기' : `${inside.length}개 보기`}
                        </button>
                      )}
                    </Row>
                    {open && (
                      <div className="inside">
                        {inside.map((child) => (
                          <Row
                            key={child.id}
                            item={child}
                            selected={child.id === selected}
                            busy={false}
                            select={setSelected}
                            toggle={toggle}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </section>
          ))}
        </div>
      </main>
      <aside aria-label="상세">
        {current ? (
          <Detail
            key={current.id}
            item={current}
            items={items}
            status={updates.statuses[current.id]}
            summary={summaries?.items[current.id]}
            setSummaries={setSummaries}
            remove={remove}
            refreshAll={refreshAll}
            attempt={attempt}
          />
        ) : (
          <p className="dim">항목을 고르면 자세한 내용이 여기에 나옵니다.</p>
        )}
      </aside>
    </>
  )
}

interface RowProps {
  item: Item
  selected: boolean
  busy: boolean
  summary?: string
  badge?: string
  select(id: string): void
  toggle(id: string, enabled: boolean): void
  children?: React.ReactNode
}

function Row({ item, selected, busy, summary, badge, select, toggle, children }: RowProps) {
  return (
    <div className={`row${item.enabled ? '' : ' off'}${selected ? ' selected' : ''}`}>
      <button className="pick" aria-pressed={selected} onClick={() => select(item.id)}>
        <b>{item.name}</b>
        {badge && <em>{badge}</em>}
        {(summary ?? item.description) && <span>{summary ?? item.description}</span>}
      </button>
      {children || <i />}
      {item.lock ? (
        <span className="dim locked" title={`${item.lock.reason} 바꿀 수 있는 곳: ${item.lock.where}`}>
          {item.partOf ? '' : `${stateName(item.enabled)} (잠김)`}
        </span>
      ) : (
        <button
          className="switch"
          role="switch"
          aria-checked={item.enabled}
          aria-label={item.name}
          aria-busy={busy}
          onClick={() => toggle(item.id, !item.enabled)}
        >
          {busy ? '적용 중' : stateName(item.enabled)}
        </button>
      )}
    </div>
  )
}

interface DetailProps extends Pick<Props, 'remove' | 'attempt' | 'refreshAll' | 'setSummaries'> {
  summary?: Summary
  status?: UpdateStatus
  item: Item
  items: Item[]
}

function Detail({ item, items, status, summary, setSummaries, remove, refreshAll, attempt }: DetailProps) {
  const [asking, setAsking] = useState(false)
  const [withData, setWithData] = useState(false)
  const [removing, setRemoving] = useState(false)
  const inside = items.filter((other) => other.partOf === item.id)
  const link = item.source?.startsWith('https://')
  return (
    <>
      <div>
        <h2>{item.name}</h2>
        <p className="dim">
          {KIND_NAMES[item.kind]}, {stateName(item.enabled)}
        </p>
      </div>
      {summary?.text && <p>{summary.text}</p>}
      {item.note && <p className="problem">{item.note}</p>}
      {item.lock && (
        <p>
          {item.lock.reason} 바꿀 수 있는 곳: <b>{item.lock.where}</b>
        </p>
      )}
      <dl>
        {!item.partOf && item.kind !== 'mcp' && (
          <>
            <dt>
              <label htmlFor="nature">성격</label>
            </dt>
            <dd>
              <select
                id="nature"
                value={summary?.nature ?? ''}
                onChange={(event) => {
                  const nature = NATURES.find((one) => one === event.target.value)
                  void attempt(async () => setSummaries(await window.garage.setNature(item.id, nature)))
                }}
              >
                <option value="">{summary?.fixed ? '자동으로 정하기' : '정하지 않음'}</option>
                {NATURES.map((nature) => (
                  <option key={nature}>{nature}</option>
                ))}
              </select>
            </dd>
          </>
        )}
        {!item.partOf && (
          <>
            <dt>출처</dt>
            <dd>
              {link ? (
                <button className="link" onClick={() => attempt(() => window.garage.openItemSource(item.id))}>
                  {item.source}
                </button>
              ) : (
                (item.source ?? '출처 모름')
              )}
            </dd>
          </>
        )}
        {item.version && (
          <>
            <dt>버전</dt>
            <dd>{item.version}</dd>
          </>
        )}
        {item.folder && (
          <>
            <dt>폴더</dt>
            <dd>{item.folder}</dd>
          </>
        )}
        {inside.length > 0 && (
          <>
            <dt>들어 있는 것</dt>
            <dd>{inside.map((other) => other.name).join(', ')}</dd>
          </>
        )}
      </dl>
      {item.folder && (
        <div className="buttons">
          <button className="act" onClick={() => attempt(() => window.garage.openItemFolder(item.id))}>
            폴더 열기
          </button>
          {!item.lock && (
            <button className="act danger" disabled={removing} onClick={() => setAsking(true)}>
              {removing ? '삭제하는 중' : '삭제'}
            </button>
          )}
        </div>
      )}
      {!item.lock && <UpdateSection item={item} status={status} refreshAll={refreshAll} attempt={attempt} />}
      {asking && (
        <Confirm
          title={`${item.name} ${KIND_NAMES[item.kind]}을 삭제할까요?`}
          action="삭제"
          danger
          close={() => setAsking(false)}
          confirm={() => {
            setRemoving(true)
            void remove(item, withData).then(() => setRemoving(false))
          }}
        >
          {item.kind === 'skill' ? (
            <p>스킬 폴더를 휴지통으로 옮깁니다. 기록 화면의 휴지통에서 복구할 수 있습니다.</p>
          ) : (
            <>
              <p>
                {inside.length > 0 && `안에 든 ${inside.length}개도 함께 사라집니다: ${inside.map((other) => other.name).join(', ')}. `}
                휴지통에 남지 않으며, 다시 쓰려면 새로 설치해야 합니다.
              </p>
              <label className="check">
                <input type="checkbox" checked={withData} onChange={(event) => setWithData(event.target.checked)} />
                플러그인이 저장한 데이터도 삭제 (되돌릴 수 없음)
              </label>
            </>
          )}
        </Confirm>
      )}
      {item.description && <p className="description">{item.description}</p>}
    </>
  )
}

/** 위아래 화살표로 항목 사이를 옮겨 다닌다. */
function moveBetweenRows(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const row = (event.target as HTMLElement).closest('.row')
  if (!row) return
  const picks = [...event.currentTarget.querySelectorAll<HTMLElement>('.pick')]
  const index = picks.indexOf(row.querySelector<HTMLElement>('.pick')!)
  event.preventDefault()
  picks[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
}
