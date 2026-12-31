import { expect, it } from 'vitest'
import { endpointOf, markDuplicates, type Found } from '../src/main/claude/duplicates'
import { duplicatesOf } from '../src/renderer/src/view'

const found = (id: string, more: Partial<Found> = {}): Found => ({
  id, kind: id.split(':')[0] as Found['kind'], name: id.split(':').at(-1)!, description: '', enabled: true, ...more
})

it('이름이 같은 스킬과, 이름이나 주소가 같은 MCP를 서로 이어 준다', () => {
  const items = markDuplicates([
    found('plugin:p@m', { name: 'p' }),
    found('skill:pdf'),
    found('skill:inside', { name: 'p:PDF', partOf: 'plugin:p@m' }),
    found('skill:alone'),
    found('mcp:figma', { endpoint: 'https://example.com/mcp?key=secret' }),
    found('mcp:other', { partOf: 'plugin:p@m', endpoint: 'https://example.com/mcp?key=secret' }),
    found('mcp:pdf'),
    found('mcp:x', { endpoint: undefined }),
    found('mcp:y', { endpoint: undefined })
  ])
  expect(Object.fromEntries(items.filter((item) => item.sameAs).map((item) => [item.id, item.sameAs]))).toEqual({
    'skill:pdf': ['skill:inside'], 'skill:inside': ['skill:pdf'], 'mcp:figma': ['mcp:other'], 'mcp:other': ['mcp:figma']
  })
  expect(JSON.stringify(items)).not.toContain('secret')
  expect(duplicatesOf(items[1]!, items)).toEqual(['p:PDF (플러그인 p, 켜짐)'])
  expect(duplicatesOf(items[5]!, items)).toEqual(['figma (직접 등록한 MCP, 켜짐)'])
})

it('한 플러그인을 여러 범위에 설치한 것은 중복으로 보지 않는다', () => {
  const items = markDuplicates([
    found('mcp:a', { name: 's', partOf: 'plugin:p@m' }), found('mcp:b', { name: 's', partOf: 'plugin:p@m#project' })
  ])
  expect(items.every((item) => !item.sameAs)).toBe(true)
})

it('Claude Code와 같은 기준으로 주소를 비교한다', () => {
  const same = ['https://Example.com/mcp', 'HTTPS://example.com:443/mcp/'].map((url) => endpointOf({ url }))
  expect(same[0]).toBe(same[1])
  expect(endpointOf({ url: 'https://example.com/mcp?a=1' })).not.toBe(same[0])
  expect(endpointOf({ command: 'x' })).toBe(endpointOf({ command: 'x', args: [] }))
  expect(endpointOf({ command: 'x', args: ['1'] })).not.toBe(endpointOf({ command: 'x' }))
  expect(endpointOf({})).toBeUndefined()
})
