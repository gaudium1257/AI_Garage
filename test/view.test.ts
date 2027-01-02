import { expect, it } from 'vitest'
import { groupItems, withEnabled } from '../src/renderer/src/view'
import type { Item } from '../src/shared/items'

const item = (id: string, more: Partial<Item> = {}): Item => ({
  id, kind: id.split(':')[0] as Item['kind'], name: id.split(':')[1]!, description: '', enabled: true, ...more
})
const lock = { reason: '', where: '' }
const items = [
  item('skill:locked', { lock }),
  item('skill:sound', { description: '효과음' }),
  item('plugin:figma'),
  item('skill:figma-use', { partOf: 'plugin:figma', lock }),
  item('mcp:figma-server', { partOf: 'plugin:figma', lock, description: '연결' })
]
const names = (...args: [Parameters<typeof groupItems>[1], string]) =>
  groupItems(items, ...args).map((group) => [group.title, ...group.rows.map((row) => row.item.name)])

it('전체에서는 플러그인 안의 것을 묶고, 바꿀 수 없는 것을 맨 아래에 모은다', () => {
  expect(names('all', '')).toEqual([['스킬', 'sound'], ['플러그인', 'figma'], ['보기만 할 수 있는 것', 'locked']])
  expect(groupItems(items, 'all', '')[1]!.rows[0]!.inside).toHaveLength(2)
})

it('종류를 고르면 플러그인 안의 것도 따로 보여 준다', () => {
  expect(names('skill', '')).toEqual([
    ['스킬', 'sound'], ['플러그인에 들어 있는 스킬', 'figma-use'], ['보기만 할 수 있는 것', 'locked']
  ])
  expect(names('mcp', '')).toEqual([['플러그인에 들어 있는 MCP', 'figma-server']])
  const folded = (query: string) => groupItems(items, 'skill', query).filter((group) => group.folded).map((group) => group.title)
  expect(folded('')).toEqual(['플러그인에 들어 있는 스킬'])
  expect(folded('figma')).toEqual([])
})

it('설명으로도 찾고, 플러그인 안에서 찾으면 찾은 것만 펼친다', () => {
  expect(names('all', '효과음')).toEqual([['스킬', 'sound']])
  const [group] = groupItems(items, 'all', '연결')
  expect(group!.rows[0]).toMatchObject({ matchedInside: true, inside: [{ name: 'figma-server' }] })
  expect(names('all', '없는 말')).toEqual([])
})

it('플러그인을 끄면 안의 것도 함께 꺼진다', () => {
  const off = withEnabled(items, 'plugin:figma', false).filter((one) => !one.enabled)
  expect(off.map((one) => one.name)).toEqual(['figma', 'figma-use', 'figma-server'])
})
