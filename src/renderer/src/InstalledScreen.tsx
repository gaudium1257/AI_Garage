import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { Cli, CliReport, Need } from '../../shared/clis'
import { isCodex, pairsOf, type Inventory, type Item } from '../../shared/items'
import type { Choice, Project, ProjectState } from '../../shared/projects'
import type { CodexFit } from '../../shared/install'
import { NATURES, type Summary, type SummaryReport } from '../../shared/summary'
import type { UpdateReport, UpdateStatus } from '../../shared/updates'
import type { Attempt, Working } from './App'
import { Confirm } from './Confirm'
import { ContentsSection } from './ContentsSection'
import { NeedsSection } from './NeedsSection'
import { CodexReasons } from './ToolChoice'
import { UpdateAll } from './UpdateAll'
import { UpdateSection } from './UpdateSection'
import { CHOICES, KIND_NAMES, KIND_OBJECTS, canUpdate, duplicatesOf, fullName, groupItems, habitConflict, itemsInProject, stateName, type Filter } from './view'

interface Props {
  filter: Filter
  inventory: Inventory | null
  loading: boolean
  busy: ReadonlySet<string>
  toggle(id: string, enabled: boolean): void
  remove(item: Item, withData: boolean): Promise<boolean>
  copy(item: Item): Promise<boolean>
  updates: UpdateReport
  summaries: SummaryReport | null
  setSummaries(report: SummaryReport): void
  setSummaryMode(on: boolean): void
  /** 아직 읽지 못했으면 없다. */
  needs?: CliReport['needs']
  setNeeds(needs: CliReport['needs']): void
  clis: Cli[]
  /** Claude Code가 있는지 아직 모른다. */
  checkingClaude: boolean
  working: Working
  updateItems(items: Item[]): Promise<boolean>
  askInstall(cli: Cli): void
  projects: Project[]
  project: ProjectState | null
  chooseScope(path: string | null): void
  choose(item: Item, choice: Choice): void
  refresh(): void
  refreshAll(): Promise<void>
  attempt: Attempt
}

const MISSING = '빠진 것 있음'

export function InstalledScreen(props: Props) {
  const { filter, inventory, loading, busy, toggle, remove, updates, refresh, refreshAll, attempt } = props
  const { summaries, setSummaries, setSummaryMode, projects, project, chooseScope, choose } = props
  const [query, setQuery] = useState('')
  const [picked, setSelected] = useState<string | null>(null)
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

  const items = useMemo(() => {
    const all = inventory?.items ?? []
    return project ? itemsInProject(all, project) : all
  }, [inventory, project])
  /** 스위치 대신 보여 줄 선택지. PC 전체 범위에서는 없다. */
  const pickerOf = (item: Item) =>
    project && !item.lock && !ownServer(item) ? <ScopePicker item={item} project={project} pc={inventory!.items} busy={busy.has(item.id)} choose={choose} /> : undefined
  /** 프로젝트에만 있는 MCP는 따를 PC 설정이 없어 스위치로 켜고 끈다. */
  const switchItem = (id: string, enabled: boolean) => {
    const own = project?.servers.find((item) => item.id === id)
    if (own) choose(own, enabled ? 'on' : 'off')
    else toggle(id, enabled)
  }
  const ownServer = (item: Item) => project?.servers.some((one) => one.id === item.id)
  /** 두 도구에 모두 있는 것은 Claude Code의 줄에 묶고, Codex의 스위치는 상세에 둔다. */
  const pairs = useMemo(() => pairsOf(items), [items])
  const groups = useMemo(() => {
    const paired = new Set([...pairs.values()].map((item) => item.id))
    return groupItems(items.filter((item) => !paired.has(item.id) && !paired.has(item.partOf ?? '')), filter, query, summaries?.items)
  }, [items, pairs, filter, query, summaries])
  const codexBadge = (item: Item) => {
    const pair = pairs.get(item.id)
    return pair ? `Codex ${stateName(pair.enabled)}` : isCodex(item.id) && 'Codex만'
  }
  const conflict = habitConflict(items, summaries?.items ?? {})
  /** 플러그인은 안에 든 스킬에 필요한 것까지 본다. */
  const lacks = (item: Item, inside: Item[] = []) =>
    [item, ...inside].some((one) => props.needs?.[one.id]?.some((need) => need.missing)) && MISSING
  /** 없을 때만 있다. 없으면 이 앱으로 할 수 있는 일이 거의 없어 먼저 안내한다. */
  const noClaude = props.clis.find((cli) => cli.command === 'claude' && !cli.installed)
  /** 다른 종류로 옮겨 목록에 없으면 상세도 비운다. 돌아오면 다시 보인다. */
  /** 고른 Codex의 줄이 Claude Code의 줄과 합쳐져도 상세를 닫지 않는다. */
  const selected = [...pairs].find(([, pair]) => pair.id === picked)?.[0] ?? picked
  const current = groups.flatMap((group) => group.rows.flatMap((row) => [row.item, ...row.inside])).find((item) => item.id === selected)

  /** 고른 종류에서 한 번에 업데이트할 수 있는 것 */
  const updatable = project || query ? [] : items.filter((item) => (filter === 'all' || item.kind === filter) && canUpdate(item) && updates.statuses[item.id]?.state === 'available')

  const switchOpen = (id: string) =>
    setOpened((now) => (now.has(id) ? new Set([...now].filter((other) => other !== id)) : new Set(now).add(id)))

  return (
    <>
      <main>
        <div className="bar">
          <input
            ref={search}
            type="search"
            placeholder="이름, 설명 검색"
            aria-label="검색"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <label className="scope">
            범위
            <select value={project?.path ?? ''} onChange={(event) => chooseScope(event.target.value || null)}>
              <option value="">PC 전체</option>
              {projects
                .filter((one) => !one.hidden || one.path === project?.path)
                .map((one, _index, shown) => (
                  <option key={one.path} value={one.path} title={one.path}>
                    {shown.filter((other) => other.name === one.name).length > 1 ? `${one.name} (${one.path})` : one.name}
                  </option>
                ))}
            </select>
          </label>
          <button className="act" onClick={refresh} disabled={loading}>
            {loading ? '읽는 중' : '새로 고침'}
          </button>
        </div>
        <div className="list" onKeyDown={moveBetweenRows}>
          {project && (
            <div className="problem scope-now" role="status">
              <p>
                <b>{project.name}</b> 프로젝트에만 적용합니다. 다른 프로젝트와 PC 전체 설정은 바뀌지 않습니다.
              </p>
              {project.exposed && (
                <p>
                  이 프로젝트의 git이 개인 설정 파일을 제외하지 않아 함께 올라갈 수 있습니다. .gitignore에
                  .claude/settings.local.json을 추가하세요.
                </p>
              )}
            </div>
          )}
          {noClaude && (
            <div className="problem" role="status">
              <p>
                <b>이 PC에 Claude Code가 없습니다.</b> AI Garage는 Claude Code의 스킬, 플러그인, MCP를 관리하는 앱이라 먼저 설치해야 합니다.
              </p>
              <p>설치한 뒤에는 터미널에서 claude를 한 번 실행해 로그인하세요.</p>
              <div className="buttons">
                <button className="act main" disabled={props.working.has('cli:claude')} onClick={() => props.askInstall(noClaude)}>
                  {props.working.get('cli:claude') ?? 'Claude Code 설치'}
                </button>
                <button className="act" onClick={refresh} disabled={loading}>
                  이미 설치했으면 다시 확인
                </button>
              </div>
            </div>
          )}
          {!noClaude && !props.checkingClaude && inventory?.problems.filter((problem) => !problem.tool).map((problem) => (
            <p key={problem.kind} className="problem" role="alert">
              {KIND_NAMES[problem.kind]} 목록을 읽지 못했습니다. {problem.message}
            </p>
          ))}
          {[...new Set(inventory?.problems.filter((problem) => problem.tool).map((problem) => problem.message))].map((message) => (
            <p key={message} className="problem" role="alert">
              Codex의 목록을 읽지 못했습니다. {message}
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
          {updatable.length > 1 && <UpdateAll items={updatable} working={props.working} updateItems={props.updateItems} />}
          {conflict.length > 0 && (
            <p className="problem">
              습관 교정이 {conflict.length}개 켜져 있어 서로 충돌할 수 있습니다: {conflict.join(', ')}
            </p>
          )}
          {(inventory ? props.checkingClaude && groups.length === 0 : loading) && <p className="empty">설치된 것을 읽고 있습니다.</p>}
          {inventory && groups.length === 0 && (query || (!noClaude && !props.checkingClaude)) && (
            <p className="empty">
              {query ? `"${query}"에 맞는 항목이 없습니다. 다른 이름으로 검색해 보세요.` : '설치된 것이 없습니다. 탐색에서 찾아 설치할 수 있습니다.'}
            </p>
          )}
          {groups.map((group) => (
            <section key={group.title}>
              {group.folded ? (
                <h2>
                  <button className="fold" aria-expanded={opened.has(group.title)} onClick={() => switchOpen(group.title)}>
                    {group.title}
                    <span className="link">{opened.has(group.title) ? '접기' : `${group.rows.length}개 보기`}</span>
                  </button>
                </h2>
              ) : (
                <h2>{group.title}</h2>
              )}
              {(!group.folded || opened.has(group.title)) && group.rows.map(({ item, inside, matchedInside }) => {
                const open = matchedInside || opened.has(item.id)
                return (
                  <div key={item.id}>
                    <Row
                      item={item}
                      summary={summaries?.items[item.id]?.text}
                      selected={item.id === selected}
                      busy={busy.has(item.id)}
                      badges={[[item.id, pairs.get(item.id)?.id ?? ''].some((id) => updates.statuses[id]?.state === 'available') && '업데이트 있음', lacks(item, inside), codexBadge(item), item.sameAs && '중복'].filter((one) => typeof one === 'string')}
                      select={setSelected}
                      toggle={switchItem}
                      picker={pickerOf(item)}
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
                            badges={[lacks(child), child.sameAs && '중복'].filter((one) => typeof one === 'string')}
                            select={setSelected}
                            toggle={switchItem}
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
            pair={pairs.get(current.id)}
            pairBusy={busy.has(pairs.get(current.id)?.id ?? '')}
            toggle={switchItem}
            items={items}
            status={updates.statuses[current.id]}
            pairStatus={updates.statuses[pairs.get(current.id)?.id ?? '']}
            hasCodex={inventory?.codex ?? false}
            copy={props.copy}
            summary={summaries?.items[current.id]}
            setSummaries={setSummaries}
            needs={props.needs && (props.needs[current.id] ?? [])}
            setNeeds={props.setNeeds}
            clis={props.clis}
            working={props.working}
            updateItems={props.updateItems}
            askInstall={props.askInstall}
            project={project}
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
  badges?: string[]
  select(id: string): void
  toggle(id: string, enabled: boolean): void
  picker?: React.ReactNode
  children?: React.ReactNode
}

function Row({ item, selected, busy, summary, badges, select, toggle, picker, children }: RowProps) {
  return (
    <div className={`row${item.enabled ? '' : ' off'}${selected ? ' selected' : ''}`} data-kind={item.kind}>
      <button className="pick" aria-pressed={selected} onClick={() => select(item.id)}>
        <b>{item.name}</b>
        {badges?.map((badge) => <em key={badge} className={badge === MISSING ? 'warn' : undefined}>{badge}</em>)}
        {(summary ?? item.description) && <span>{summary ?? item.description}</span>}
      </button>
      {children || <i />}
      {picker ? (
        picker
      ) : item.lock ? (
        <span className="dim locked" title={`${item.lock.reason} 바꿀 수 있는 곳: ${item.lock.where}`}>
          {item.partOf ? '' : `${stateName(item.enabled)} (잠김)`}
        </span>
      ) : (
        <Switch item={item} busy={busy} toggle={toggle} />
      )}
    </div>
  )
}

function Switch({ item, busy, toggle }: Pick<RowProps, 'item' | 'busy' | 'toggle'>) {
  return (
    <button
      className="switch"
      role="switch"
      aria-checked={item.enabled}
      aria-label={fullName(item)}
      aria-busy={busy}
      onClick={() => toggle(item.id, !item.enabled)}
    >
      {busy ? '적용 중' : stateName(item.enabled)}
    </button>
  )
}

interface DetailProps extends Pick<Props, 'toggle' | 'copy' | 'remove' | 'attempt' | 'refreshAll' | 'setSummaries' | 'setNeeds' | 'clis' | 'working' | 'updateItems' | 'askInstall' | 'project'> {
  needs?: Need[]
  summary?: Summary
  status?: UpdateStatus
  item: Item
  /** Codex에도 있는 같은 것 */
  pair?: Item
  pairBusy: boolean
  pairStatus?: UpdateStatus
  hasCodex: boolean
  items: Item[]
}

function Detail({ item, pair, pairBusy, pairStatus, hasCodex, toggle, copy, items, status, summary, setSummaries, needs, setNeeds, clis, working, updateItems, askInstall, project, remove, refreshAll, attempt }: DetailProps) {
  const [asking, setAsking] = useState<Item | null>(null)
  const [withData, setWithData] = useState(false)
  const [removing, setRemoving] = useState(false)
  const codex = isCodex(item.id)
  /** 다른 도구에 복사할 수 있는 스킬 */
  const copyable = hasCodex && !pair && !project && item.kind === 'skill' && !item.partOf && !item.lock && item.folder !== undefined
  const [copying, setCopying] = useState(false)
  const [fit, setFit] = useState<CodexFit | null>(null)
  const checksFit = hasCodex && !codex && item.kind === 'skill' && !item.partOf && !item.lock
  useEffect(() => {
    let left = false
    // 참고로 보여 주는 것이라 읽지 못하면 그냥 비워 둔다.
    if (checksFit) void window.garage.codexFit(item.id).then((found) => !left && setFit(found), () => undefined)
    return () => void (left = true)
  }, [item.id, checksFit])
  const inside = items.filter((other) => other.partOf === item.id)
  const lost = asking ? items.filter((other) => other.partOf === asking.id) : []
  const duplicates = duplicatesOf(item, items)
  const link = item.kind !== 'mcp' && item.source?.startsWith('https://')
  return (
    <>
      <div>
        <h2>{item.name}</h2>
        <p className="dim kind" data-kind={item.kind}>
          {codex && 'Codex '}{KIND_NAMES[item.kind]}, {project && `${project.name}에서 `}
          {stateName(item.enabled)}
        </p>
      </div>
      {summary?.text && <p>{summary.text}</p>}
      {item.description && <Original text={item.description} dim={Boolean(summary?.text)} />}
      {item.note && <p className="problem">{item.note}</p>}
      {item.lock && (
        <p>
          {item.lock.reason} 바꿀 수 있는 곳: <b>{item.lock.where}</b>
        </p>
      )}
      <dl>
        {pair && (
          <>
            <dt>Codex</dt>
            <dd>
              {pair.lock ? (
                `${stateName(pair.enabled)} (잠김). ${pair.lock.reason} 바꿀 수 있는 곳: ${pair.lock.where}`
              ) : (
                <span className="buttons" data-kind={pair.kind}>
                  <Switch item={pair} busy={pairBusy} toggle={toggle} />
                  {(pair.folder || pair.kind === 'mcp') && (
                    <button className="link" disabled={removing} onClick={() => setAsking(pair)}>
                      Codex에서 삭제
                    </button>
                  )}
                </span>
              )}
              {pair.note && <span className="dim block">{pair.note}</span>}
              {fit && <CodexReasons fit={fit} />}
            </dd>
          </>
        )}
        {copyable && (
          <>
            <dt>{codex ? 'Claude' : 'Codex'}</dt>
            <dd>
              없음{' '}
              {(codex || fit?.usable) && (
                <button
                  className="link"
                  disabled={copying}
                  onClick={() => {
                    setCopying(true)
                    void copy(item).then(() => setCopying(false))
                  }}
                >
                  {copying ? '추가하는 중' : `${codex ? 'Claude Code' : 'Codex'}에도 추가`}
                </button>
              )}
              {fit && <CodexReasons fit={fit} />}
            </dd>
          </>
        )}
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
        {duplicates.length > 0 && (
          <>
            <dt>중복</dt>
            <dd>같은 것이 다른 곳에도 있습니다: {duplicates.join(', ')}</dd>
          </>
        )}
        {inside.length > 0 && (
          <>
            <dt>들어 있는 것</dt>
            <dd>{inside.map((other) => other.name).join(', ')}</dd>
          </>
        )}
      </dl>
      {item.kind === 'skill' && needs && <NeedsSection item={item} needs={needs} setNeeds={setNeeds} clis={clis} working={working} askInstall={askInstall} attempt={attempt} />}
      {item.folder && item.kind !== 'mcp' && <ContentsSection itemId={item.id} />}
      {(item.folder || (item.kind === 'mcp' && !item.lock && !project)) && (
        <div className="buttons">
          {item.folder && (
            <button className="act" onClick={() => attempt(() => window.garage.openItemFolder(item.id))}>
              폴더 열기
            </button>
          )}
          {!item.lock && !project && (
            <button className="act danger" disabled={removing} onClick={() => setAsking(item)}>
              {removing ? '삭제하는 중' : '삭제'}
            </button>
          )}
        </div>
      )}
      {!item.lock && !project && (codex ? item.kind === 'skill' && item.folder : item.kind !== 'mcp') && <UpdateSection item={item} status={status} refreshAll={refreshAll} working={working} updateItems={updateItems} attempt={attempt} />}
      {pair?.source && pairStatus?.state === 'available' && !project && pair.kind === 'skill' && (
        <>
          <h3>Codex에 설치한 것</h3>
          <UpdateSection item={pair} status={pairStatus} refreshAll={refreshAll} working={working} updateItems={updateItems} attempt={attempt} />
        </>
      )}
      {asking && (
        <Confirm
          title={`${fullName(asking)} ${KIND_OBJECTS[asking.kind]} 삭제할까요?`}
          action="삭제"
          danger
          close={() => setAsking(null)}
          confirm={() => {
            setRemoving(true)
            void remove(asking, withData).then(() => setRemoving(false))
          }}
        >
          {asking.kind === 'skill' ? (
            <p>스킬 폴더를 휴지통으로 옮깁니다. 기록 화면의 휴지통에서 복구할 수 있습니다.</p>
          ) : asking.kind === 'mcp' ? (
            <p>
              설정을 암호화해 휴지통에 보관하고 {isCodex(asking.id) ? 'Codex' : 'Claude Code'}에서 제거합니다. 기록 화면의 휴지통에서 복구할 수 있습니다.
              {asking.mayNeedLogin && ' 복구한 뒤 로그인을 새로 해야 할 수 있습니다.'}
            </p>
          ) : (
            <>
              <p>
                {lost.length > 0 && `안에 든 ${lost.length}개도 함께 사라집니다: ${lost.map((other) => other.name).join(', ')}. `}
                휴지통에 남지 않으며, 다시 쓰려면 새로 설치해야 합니다.
              </p>
              {!isCodex(asking.id) && <label className="check">
                <input type="checkbox" checked={withData} onChange={(event) => setWithData(event.target.checked)} />
                플러그인이 저장한 데이터도 삭제 (되돌릴 수 없음)
              </label>}
            </>
          )}
        </Confirm>
      )}
    </>
  )
}

/** 원문이 길면 아래의 설정과 버튼을 밀어내지 않게 접어 둔다. */
function Original({ text, dim }: { text: string; dim: boolean }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 180 || text.split('\n').length > 5
  return (
    <div>
      <p className={`description${long && !open ? ' folded' : ''}${dim ? ' dim' : ''}`}>{text}</p>
      {long && (
        <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? '접기' : '모두 보기'}
        </button>
      )}
    </div>
  )
}

interface ScopePickerProps extends Pick<Props, 'choose'> {
  item: Item
  project: ProjectState
  /** PC 전체 설정 그대로의 목록 */
  pc: Item[]
  busy: boolean
}

function ScopePicker({ item, project, pc, busy, choose }: ScopePickerProps) {
  const shared = project.shared[item.id]
  const inherited = shared ? shared === 'on' : pc.find((other) => other.id === item.id)?.enabled
  return (
    <select
      className="picker"
      aria-label={`${project.name}에서 ${item.name}`}
      aria-busy={busy}
      disabled={busy}
      value={project.choices[item.id] ?? 'inherit'}
      onChange={(event) => choose(item, event.target.value as Choice)}
    >
      <option value="inherit">
        {shared ? '팀 설정 따름' : CHOICES.inherit} ({stateName(inherited ?? true)})
      </option>
      <option value="on">{CHOICES.on}</option>
      <option value="off">{CHOICES.off}</option>
    </select>
  )
}

/** 위아래 화살표로 항목 사이를 옮겨 다닌다. */
function moveBetweenRows(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  // 선택 상자에서는 화살표가 값을 바꾸는 데 쓰인다.
  if (event.target instanceof HTMLSelectElement) return
  const row = (event.target as HTMLElement).closest('.row')
  if (!row) return
  const picks = [...event.currentTarget.querySelectorAll<HTMLElement>('.pick')]
  const index = picks.indexOf(row.querySelector<HTMLElement>('.pick')!)
  event.preventDefault()
  picks[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
}
