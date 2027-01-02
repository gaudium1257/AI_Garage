import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { GlassMark } from './Glass'
import type { Found, McpHit, McpPreview, PluginHit, SkillHit } from '../../shared/explore'
import type { Inspection } from '../../shared/install'
import type { ItemKind } from '../../shared/items'
import type { Approve, Attempt, InBackground, Working } from './App'
import { Description } from './Description'
import { InstallFlow } from './InstallFlow'
import { McpFlow } from './McpFlow'
import { formatDate } from './view'

const TABS = { skill: '스킬', plugin: '플러그인', mcp: 'MCP', address: '주소로 설치' }
type Tab = keyof typeof TABS

interface Props {
  attempt: Attempt
  working: Working
  inBackground: InBackground
  approve: Approve
  refreshItems(): Promise<void>
  /** 이미 설치된 것들의 id와 출처 주소. 모두 소문자 */
  installed: ReadonlySet<string>
  /** 이 PC에 Codex가 있는지 */
  codex: boolean
}

export function ExploreScreen({ attempt, working, inBackground, approve, refreshItems, installed, codex }: Props) {
  const [tab, setTab] = useState<Tab>('skill')
  const [pluginSeen, setPluginSeen] = useState(false)
  const [open, setOpen] = useState<Inspection | null>(null)
  const [mcp, setMcp] = useState<McpPreview | null>(null)
  /** 내용을 받고 있는 것 */
  const [opening, setOpening] = useState<string | null>(null)

  const main = useRef<HTMLElement>(null)
  /** 살펴보기 전에 보던 자리 */
  const scrolled = useRef(0)
  const looking = open !== null || mcp !== null
  useLayoutEffect(() => {
    if (main.current) main.current.scrollTop = looking ? 0 : scrolled.current
  }, [looking])

  async function during(what: string, work: () => Promise<() => void>) {
    setOpening(what)
    await attempt(async () => {
      const open = await work()
      scrolled.current = main.current?.scrollTop ?? 0
      open()
    })
    setOpening(null)
  }
  const inspect: PartProps['inspect'] = (what, work) => during(what, async () => {
    const found = await work()
    return () => setOpen(found)
  })
  const lookMcp = (id: string) => during(id, async () => {
    const preview = await window.garage.previewMcp(id)
    return () => setMcp(preview)
  })

  return (
    <main ref={main} className="wide">
      <h2>탐색</h2>
      {open && (
        <InstallFlow key={open.token} found={open} attempt={attempt} working={working} inBackground={inBackground} approve={approve} refreshItems={refreshItems} close={() => setOpen((now) => (now === open ? null : now))} />
      )}
      {mcp && <McpFlow key={mcp.id} codex={codex} preview={mcp} attempt={attempt} working={working} inBackground={inBackground} refreshItems={refreshItems} close={() => setMcp((now) => (now === mcp ? null : now))} />}
      {/* 살펴보고 돌아왔을 때 검색 결과가 남아 있도록 숨기기만 한다. */}
      <div hidden={looking}>
        <div className="tabs" role="group" aria-label="찾을 곳">
          {(Object.keys(TABS) as Tab[]).map((name) => (
            <button key={name} aria-pressed={tab === name} disabled={opening !== null} onClick={() => {
                setTab(name)
                if (name === 'plugin') setPluginSeen(true)
              }}>
              {TABS[name]}
            </button>
          ))}
          <GlassMark at={tab} />
        </div>
        <div hidden={tab !== 'skill'}>
          <SkillSearch attempt={attempt} installed={installed} opening={opening} inspect={inspect} />
        </div>
        {/* 목록을 읽는 데 몇 초 걸리므로 탭을 처음 열 때 시작한다. */}
        {pluginSeen && (
          <div hidden={tab !== 'plugin'}>
            <PluginSearch attempt={attempt} installed={installed} opening={opening} inspect={inspect} />
          </div>
        )}
        <div hidden={tab !== 'mcp'}>
          <McpSearch attempt={attempt} opening={opening} look={lookMcp} />
        </div>
        <div hidden={tab !== 'address'}>
          <AddressForm opening={opening} inspect={inspect} />
        </div>
      </div>
    </main>
  )
}

interface PartProps {
  opening: string | null
  inspect(what: string, work: () => Promise<Inspection>): Promise<void>
}

function SkillSearch({ attempt, installed, opening, inspect }: PartProps & Pick<Props, 'attempt' | 'installed'>) {
  return (
    <Search<SkillHit>
      attempt={attempt}
      label="스킬 검색"
      placeholder="이름이나 하는 일. 예: superpowers, ppt"
      about="깃허브 전체에서 별이 많은 순서로 찾습니다. 비워 두고 검색하면 인기 있는 스킬이 나옵니다. 누구나 올릴 수 있으니 설치 전에 계정과 위험 신호를 확인하세요."
      search={window.garage.searchSkills}
    >
      {(hit, hits) => {
        const address = `${hit.owner}/${hit.repo}`
        const twins = hits.filter((other) => other.repo.toLowerCase() === hit.repo.toLowerCase()).length > 1
        return (
          <Hit
            key={address}
            attempt={attempt}
            kind="skill"
            name={hit.repo}
            description={hit.description}
            facts={[
              <b key="owner">계정 {hit.owner}</b>,
              `별 ${hit.stars.toLocaleString('ko-KR')}개`,
              `마지막 업데이트 ${formatDate(hit.updatedAt)}`
            ]}
            warning={twins ? '이름이 같은 저장소가 있습니다. 계정을 확인하세요.' : undefined}
            installed={installed.has(hit.url.toLowerCase())}
            busy={opening === address}
            disabled={opening !== null}
            look={() => void inspect(address, () => window.garage.inspect(address))}
          />
        )
      }}
    </Search>
  )
}

function PluginSearch({ attempt, installed, opening, inspect }: PartProps & Pick<Props, 'attempt' | 'installed'>) {
  return (
    <Search<PluginHit>
      attempt={attempt}
      label="플러그인 검색"
      placeholder="이름이나 설명. 예: figma"
      about="Claude Code에 등록된 마켓플레이스에서 찾습니다. 설명이 대부분 영어라 영어로 검색해야 잘 나옵니다."
      search={window.garage.searchPlugins}
      startNow
    >
      {(hit) => (
        <Hit
          key={hit.id}
          attempt={attempt}
          kind="plugin"
          name={hit.name}
          description={hit.description}
          facts={[hit.repo && `깃허브 ${hit.repo}`, hit.installs !== undefined && `설치 ${hit.installs.toLocaleString('ko-KR')}회`]}
          installed={installed.has(`plugin:${hit.id}`.toLowerCase())}
          busy={opening === hit.id}
          disabled={opening !== null}
          look={() => void inspect(hit.id, () => window.garage.inspectPlugin(hit.id))}
        />
      )}
    </Search>
  )
}

function McpSearch({ attempt, opening, look }: { attempt: Attempt; opening: string | null; look(id: string): Promise<void> }) {
  const [address, setAddress] = useState('')
  return (
    <>
      <Search<McpHit>
        attempt={attempt}
        label="MCP 검색"
        placeholder="이름 세 글자 이상. 예: figma, notion"
        about="공식 MCP 레지스트리에서 이름으로 찾습니다. 등록한 곳의 주인만 확인된 것이고, 안전한지 검사한 목록은 아닙니다."
        search={window.garage.searchMcp}
      >
        {(hit) => (
          <Hit
            key={hit.id}
            attempt={attempt}
            kind="mcp"
            name={hit.title}
            description={hit.description}
            facts={[<b key="owner">등록한 곳 {hit.owner}</b>, hit.deprecated && '사용 중단됨']}
            busy={opening === hit.id}
            disabled={opening !== null}
            look={() => void look(hit.id)}
          />
        )}
      </Search>
      <h3>주소로 추가</h3>
      <form
        className="address"
        onSubmit={(event) => {
          event.preventDefault()
          void look(address.trim())
        }}
      >
        <input aria-label="MCP 주소" placeholder="https://example.com/mcp" value={address} onChange={(event) => setAddress(event.target.value)} />
        <button className="act" disabled={!address.trim() || opening !== null}>
          살펴보기
        </button>
      </form>
      <p className="dim">검색에 없는 MCP는 만든 곳이 알려 준 인터넷 주소를 넣으세요.</p>
    </>
  )
}

function AddressForm({ opening, inspect }: PartProps) {
  const [address, setAddress] = useState('')
  return (
    <>
      <form
        className="address"
        onSubmit={(event) => {
          event.preventDefault()
          void inspect('address', () => window.garage.inspect(address))
        }}
      >
        <textarea
          rows={3}
          aria-label="깃허브 주소나 설치 명령"
          placeholder={'https://github.com/계정/저장소\nnpx skills add 계정/저장소'}
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            if (address.trim() && opening === null) event.currentTarget.form?.requestSubmit()
          }}
        />
        <button className="act main" disabled={!address.trim() || opening !== null}>
          {opening === 'address' ? '받는 중' : '내용 확인'}
        </button>
      </form>
      <p className="dim">깃허브나 skills.sh 주소, 또는 소개 글에 적힌 설치 명령을 그대로 붙여 넣으세요. 어느 저장소인지만 읽고 명령은 실행하지 않습니다. 확인만으로는 설치되지 않습니다.</p>
    </>
  )
}

interface SearchProps<T> {
  attempt: Attempt
  label: string
  placeholder: string
  about: string
  search(query: string): Promise<Found<T>>
  /** 검색어 없이도 결과를 보여 준다. */
  startNow?: boolean
  children(hit: T, hits: T[]): ReactNode
}

function Search<T>({ attempt, label, placeholder, about, search, startNow, children }: SearchProps<T>) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Found<T> | null>(null)
  const [searching, setSearching] = useState(false)

  async function run(words: string) {
    setSearching(true)
    await attempt(async () => setFound(await search(words)))
    setSearching(false)
  }

  useEffect(() => {
    if (startNow) void run('')
  }, [])

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(query)
  }

  return (
    <>
      <form className="address" onSubmit={submit}>
        <input aria-label={label} placeholder={placeholder} value={query} onChange={(event) => setQuery(event.target.value)} />
        <button className="act main" disabled={searching}>
          {searching ? '찾는 중' : '검색'}
        </button>
      </form>
      {!searching && !found?.hits.length && <p className="dim">{about}</p>}
      <p className="dim" role="status">
        {searching
          ? '찾고 있습니다.'
          : found &&
            (found.more
              ? `처음 ${found.hits.length}개를 보여 줍니다. 더 자세한 이름으로 찾으면 좁혀집니다.`
              : found.hits.length < found.total
              ? `${found.total.toLocaleString('ko-KR')}개 중 ${found.hits.length}개를 보여 줍니다. 검색어를 더 넣으면 좁혀집니다.`
              : found.total === 0 ? '찾은 것이 없습니다.' : `${found.total}개를 찾았습니다.`)}
      </p>
      <ul className="records">{found?.hits.map((hit) => children(hit, found.hits))}</ul>
    </>
  )
}

interface HitProps {
  attempt: Attempt
  kind: ItemKind
  name: string
  description: string
  facts: ReactNode[]
  warning?: string
  installed?: boolean
  busy: boolean
  disabled: boolean
  look(): void
}

function Hit({ attempt, kind, name, description, facts, warning, installed, busy, disabled, look }: HitProps) {
  return (
    <li>
      <span>
        <b>{name}</b> {installed && <span className="dim">설치됨</span>}
        <Description item={{ kind, name, description }} attempt={attempt} short />
        <span className="dim facts">
          {facts.filter(Boolean).map((fact, index) => (
            <span key={index}>{fact}</span>
          ))}
        </span>
        {warning && <span className="dim block">{warning}</span>}
      </span>
      <button className="act" disabled={disabled} aria-label={`${name} 살펴보기`} onClick={look}>
        {busy ? '받는 중' : '살펴보기'}
      </button>
    </li>
  )
}
