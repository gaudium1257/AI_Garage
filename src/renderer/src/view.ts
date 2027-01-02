import type { CliAction, Running } from '../../shared/clis'
import { isCodex, type Item, type ItemKind, type Lock } from '../../shared/items'
import type { Tool } from '../../shared/install'
import type { Choice, ProjectState } from '../../shared/projects'
import type { Summary } from '../../shared/summary'

export type Filter = 'all' | ItemKind

export const KIND_NAMES: Record<ItemKind, string> = { skill: '스킬', plugin: '플러그인', mcp: 'MCP' }

export const CLI_ACTIONS: Record<CliAction, string> = { install: '설치', remove: '삭제', update: '업데이트' }

/** 같은 것은 모아 개수로 보여 준다. */
export function runningNames(running: Running[]): string[] {
  const counts = new Map<string, number>()
  for (const { name, from } of running) {
    const text = `${name}${name === 'mintty' ? ' (Git Bash 창)' : ''}${from && from !== 'explorer' ? ` (${from}에서 실행)` : ''}`
    counts.set(text, (counts.get(text) ?? 0) + 1)
  }
  return [...counts].map(([text, count]) => `${text} ${count}개`)
}

/** 하는 동안 버튼에 보이는 글 */
export const CLI_DOING: Record<CliAction, string> = { install: '설치하는 중', remove: '삭제하는 중', update: '업데이트하는 중' }

/** 앱에서 업데이트할 수 있는 것인지. 출처를 모르는 스킬은 주소를 먼저 연결해야 한다. */
export const canUpdate = (item: Item): boolean =>
  !item.lock && !item.partOf && (item.kind === 'skill' ? !!item.source && !!item.folder : item.kind === 'plugin' && !isCodex(item.id))

/** 받침에 맞춘 조사까지 붙인 이름 */
export const KIND_OBJECTS: Record<ItemKind, string> = { skill: '스킬을', plugin: '플러그인을', mcp: 'MCP를' }

export const CHOICES: Record<Choice, string> = { inherit: 'PC 설정 따름', on: '켜기', off: '끄기' }

/** 기획서 6.2의 적용 시점 안내 */
export const WHEN_APPLIED: Record<ItemKind, string> = {
  skill: '새 세션부터 적용됩니다.',
  plugin: '새 세션부터 적용됩니다. 열린 세션에서는 /reload-plugins를 입력하세요.',
  mcp: '새 세션부터 적용됩니다.'
}

export const whenApplied = (item: Pick<Item, 'id' | 'kind'>): string => (isCodex(item.id) ? 'Codex를 다시 시작하면 적용됩니다.' : WHEN_APPLIED[item.kind])

export const appliedTo = (tools: Tool[], kind: ItemKind): string =>
  [tools.includes('claude') && WHEN_APPLIED[kind], tools.includes('codex') && 'Codex는 다시 시작하면 적용됩니다.'].filter(Boolean).join(' ')

/** 같은 이름이 두 도구에 있을 수 있어 Codex의 것은 표시한다. */
export const fullName = (item: Item): string => (isCodex(item.id) ? `${item.name} (Codex)` : item.name)

export interface Group {
  title: string
  rows: Row[]
  /** 누르기 전에는 제목만 보여 준다. 검색하는 동안에는 찾은 것을 펼친다. */
  folded?: boolean
}

interface Row {
  item: Item
  inside: Item[]
  /** 검색어가 플러그인 안에서 발견되면 찾은 것만 펼쳐 보여 준다. */
  matchedInside: boolean
}

/** 플러그인에 든 항목은 그 플러그인 아래에 묶고, 종류를 골랐을 때는 따로 모아 보여 준다. */
export function groupItems(items: Item[], filter: Filter, query: string, summaries: Record<string, Summary> = {}): Group[] {
  const words = query.trim().toLowerCase()
  const matches = (item: Item) => !words || `${item.name}\n${summaries[item.id]?.text ?? ''}\n${item.description}`.toLowerCase().includes(words)
  const row = (item: Item): Row => {
    const all = items.filter((candidate) => candidate.partOf === item.id)
    const found = words ? all.filter(matches) : []
    return { item, inside: found.length > 0 ? found : all, matchedInside: found.length > 0 }
  }
  const groups: Group[] = []
  const locked: Row[] = []
  for (const kind of Object.keys(KIND_NAMES) as ItemKind[]) {
    if (filter !== 'all' && filter !== kind) continue
    const ofKind = items.filter((item) => item.kind === kind)
    const rows = ofKind
      .filter((item) => !item.partOf)
      .map(row)
      .filter(({ item, matchedInside }) => matches(item) || matchedInside)
    groups.push({ title: KIND_NAMES[kind], rows: rows.filter(({ item }) => !item.lock) })
    locked.push(...rows.filter(({ item }) => item.lock))
    if (filter === kind) {
      const inside = ofKind.filter((item) => item.partOf && matches(item))
      groups.push({
        title: `플러그인에 들어 있는 ${KIND_NAMES[kind]}`,
        rows: inside.map((item) => ({ item, inside: [], matchedInside: false })),
        folded: !words
      })
    }
  }
  // 바꿀 수 없는 것이 많아도 바꿀 수 있는 것을 밀어내지 않게 맨 아래에 모은다.
  groups.push({ title: '보기만 할 수 있는 것', rows: locked })
  return groups.filter((group) => group.rows.length > 0)
}

/** 스위치 하나를 바꾼 결과. 플러그인이면 그 안의 항목도 함께 바뀐다. */
export function withEnabled(items: Item[], id: string, enabled: boolean): Item[] {
  return items.map((item) => (item.id === id || item.partOf === id ? { ...item, enabled } : item))
}

/** 태도를 바꾸는 것이 둘 이상 켜져 있으면 서로 충돌할 수 있다. */
export function habitConflict(items: Item[], summaries: Record<string, Summary>): string[] {
  const names = items
    .filter((item) => item.enabled && !item.partOf && summaries[item.id]?.nature === '습관 교정')
    .map((item) => item.name)
  return names.length > 1 ? names : []
}

const PC_WIDE_MCP: Lock = {
  reason: 'PC 전체에 등록한 MCP는 여기서 프로젝트별로 끌 수 없습니다.',
  where: '이 프로젝트에서 연 Claude Code의 /mcp'
}

const PC_WIDE_CODEX: Lock = {
  reason: 'Codex의 항목은 프로젝트별로 바꿀 수 없습니다.',
  where: '위쪽 범위의 PC 전체'
}

/** 이 프로젝트에서 실제로 켜지는지로 바꾼 목록. 프로젝트 설정이 PC 설정보다 우선한다. */
export function itemsInProject(items: Item[], project: ProjectState): Item[] {
  const enabledOf = (item: Item) => {
    const value = item.lock || item.kind === 'mcp' || isCodex(item.id) ? undefined : (project.choices[item.id] ?? project.shared[item.id])
    return value ? value === 'on' : item.enabled
  }
  const parents = new Map(items.map((item) => [item.id, enabledOf(item)]))
  const inherited = items.map((item) => ({
    ...item,
    lock: isCodex(item.id) ? (item.lock ?? PC_WIDE_CODEX) : item.kind === 'mcp' && !item.partOf ? PC_WIDE_MCP : item.lock,
    enabled: item.partOf ? (parents.get(item.partOf) ?? item.enabled) : enabledOf(item)
  }))
  return [...inherited, ...project.servers]
}

/** 같은 것이 있는 다른 곳들 */
export function duplicatesOf(item: Item, items: Item[]): string[] {
  return items.filter((other) => item.sameAs?.includes(other.id)).map((other) => {
    const plugin = other.partOf && items.find((one) => one.id === other.partOf)
    const where = plugin ? `플러그인 ${plugin.name}` : other.kind === 'mcp' ? '직접 등록한 MCP' : other.lock ? 'claude.ai에서 동기화' : '직접 설치한 스킬'
    return `${other.name} (${where}, ${stateName(other.enabled)})`
  })
}

export const folderName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

export const stateName = (enabled: boolean): string => (enabled ? '켜짐' : '꺼짐')

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })
}

export const formatClock = (iso: string): string => new Date(iso).toLocaleTimeString('ko-KR', { timeStyle: 'short' })

export const formatDate = (iso: string): string => new Date(iso).toLocaleDateString('ko-KR', { dateStyle: 'medium' })

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}바이트`
  const kb = bytes / 1024
  return kb < 1024 ? `${Math.round(kb)}KB` : `${(kb / 1024).toFixed(1)}MB`
}
