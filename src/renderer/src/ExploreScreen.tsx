import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import type { Found, PluginHit, SkillHit } from '../../shared/explore'
import type { Inspection } from '../../shared/install'
import type { Attempt } from './App'
import { InstallFlow } from './InstallFlow'
import { formatDate } from './view'

const TABS = { skill: '스킬', plugin: '플러그인', address: '주소로 설치' }
type Tab = keyof typeof TABS

interface Props {
  attempt: Attempt
  refreshItems(): Promise<void>
  /** 이미 설치된 것들의 id와 출처 주소. 모두 소문자 */
  installed: ReadonlySet<string>
}

export function ExploreScreen({ attempt, refreshItems, installed }: Props) {
  const [tab, setTab] = useState<Tab>('skill')
  const [pluginSeen, setPluginSeen] = useState(false)
  const [open, setOpen] = useState<Inspection | null>(null)
  /** 내용을 받고 있는 것 */
  const [opening, setOpening] = useState<string | null>(null)

  async function inspect(what: string, work: () => Promise<Inspection>) {
    setOpening(what)
    await attempt(async () => setOpen(await work()))
    setOpening(null)
  }

  return (
    <main className="wide">
      <h2>탐색</h2>
      {open && (
        <InstallFlow key={open.token} found={open} attempt={attempt} refreshItems={refreshItems} close={() => setOpen(null)} />
      )}
      {/* 살펴보고 돌아왔을 때 검색 결과가 남아 있도록 숨기기만 한다. */}
      <div hidden={open !== null}>
        <div className="tabs" role="group" aria-label="찾을 곳">
          {(Object.keys(TABS) as Tab[]).map((name) => (
            <button key={name} aria-pressed={tab === name} disabled={opening !== null} onClick={() => {
                setTab(name)
                if (name === 'plugin') setPluginSeen(true)
              }}>
              {TABS[name]}
            </button>
          ))}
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
      <p className="dim">{about}</p>
      <p className="dim found" role="status">
        {searching
          ? '찾고 있습니다.'
          : found &&
            (found.hits.length < found.total
              ? `${found.total.toLocaleString('ko-KR')}개 중 ${found.hits.length}개를 보여 줍니다. 검색어를 더 넣으면 좁혀집니다.`
              : found.total === 0 ? '찾은 것이 없습니다.' : `${found.total}개를 찾았습니다.`)}
      </p>
      <ul className="records">{found?.hits.map((hit) => children(hit, found.hits))}</ul>
    </>
  )
}

interface HitProps {
  name: string
  description: string
  facts: ReactNode[]
  warning?: string
  installed?: boolean
  busy: boolean
  disabled: boolean
  look(): void
}

function Hit({ name, description, facts, warning, installed, busy, disabled, look }: HitProps) {
  return (
    <li>
      <span>
        <b>{name}</b> {installed && <span className="dim">설치됨</span>}
        <span className="block clamp">{description}</span>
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
