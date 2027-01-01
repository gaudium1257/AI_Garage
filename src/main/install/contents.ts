import { open } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parse } from 'yaml'
import { isInside, withoutSecrets } from '../claude/plugins'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'

/** 이름과, 펼쳤을 때 보여 줄 내용 */
export type Entry = [name: string, text?: string]

const MAX_FILE = 100_000
const MAX_TOTAL = 3_000_000

/** 글자의 순서를 뒤집거나 보이지 않는 글자. 실제와 다르게 보이게 할 수 있어 드러낸다. */
const HIDDEN = /[\u200B\u202A-\u202E\u2060-\u2069\u{E0000}-\u{E007F}]/gu
const reveal = (text: string) =>
  text.replace(HIDDEN, (one) => `[보이지 않는 글자 U+${one.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`)

/** 한 번에 화면으로 보내는 양을 제한하면서 파일의 글을 읽는다. */
export function textReader(folder: string): (file: string) => Promise<string | undefined> {
  let left = MAX_TOTAL
  return async (file) => {
    if (left <= 0) return '(파일이 많아 여기서는 보여 주지 않습니다. 폴더나 깃허브에서 확인하세요.)'
    const handle = await open(join(folder, file)).catch(() => undefined)
    if (!handle) return undefined
    try {
      const { size } = await handle.stat()
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(Math.min(size, MAX_FILE)), 0, Math.min(size, MAX_FILE), 0)
      const bytes = buffer.subarray(0, bytesRead)
      // 오래된 PowerShell은 UTF-16으로 저장한다.
      const wide = bytes[0] === 0xff && bytes[1] === 0xfe
      if (!wide && bytes.includes(0)) return undefined
      const text = reveal(new TextDecoder(wide ? 'utf-16le' : 'utf-8').decode(bytes))
      left -= text.length
      return size > MAX_FILE ? `(길어서 앞부분만 보여 줍니다. 전체 ${Math.round(size / 1000)}KB)\n\n${text}` : text
    } finally {
      await handle.close()
    }
  }
}

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined ? [] : [value])
const textOf = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)
const wordsOf = (value: unknown): string[] => listOf(value).filter((one) => typeof one === 'string')

/** 훅이 실행되는 때마다 그 명령. 다른 파일을 가리키면 그 파일을 읽는다. */
export async function hookEntries(folder: string, value: unknown): Promise<Entry[]> {
  if (Array.isArray(value)) return (await Promise.all(value.map((one) => hookEntries(folder, one)))).flat()
  if (typeof value === 'string') {
    const path = resolve(folder, value)
    const file = isInside(folder, path) ? await readConfig(path).catch((): JsonObject => ({})) : {}
    const hooks = isObject(file['hooks']) ? file['hooks'] : file
    return Object.keys(hooks).length > 0 ? hookEntries(folder, hooks) : [[value]]
  }
  return isObject(value) ? Object.entries(value).map(([event, groups]) => [event, hookText(groups)]) : []
}

function hookText(groups: unknown): string | undefined {
  const lines = listOf(groups).filter(isObject).flatMap((group) =>
    listOf(group['hooks']).filter(isObject).map((hook) => {
      const command = textOf(hook['command'])
      const url = textOf(hook['url'])
      // 주소와 함께 적힌 headers에는 키가 있을 수 있어 옮기지 않는다.
      const what = command ? [command, ...wordsOf(hook['args'])].join(' ') : url ? withoutSecrets(url) : textOf(hook['prompt'])
      const when = textOf(group['matcher'])
      return `${when ? `[${when}] ` : ''}${what ?? `${textOf(hook['type']) ?? '알 수 없는'} 방식`}`
    })
  )
  return lines.length > 0 ? reveal(lines.join('\n')) : undefined
}

/** 스킬 파일의 머리말에 적힌 훅 */
export async function headerHooks(folder: string, markdown: string): Promise<string | undefined> {
  const header = (markdown.split(/\r?\n---/)[0] ?? '').replace(/^\uFEFF?---\r?\n/, '')
  let data: unknown
  try {
    data = parse(header)
  } catch {
    return reveal(header)
  }
  const entries = await hookEntries(folder, isObject(data) ? data['hooks'] : undefined)
  return entries.map(([event, text]) => (text ? `${event}\n${text}` : event)).join('\n\n') || undefined
}

/** 스킬과 명령어를 불러올 때 바로 실행되는 명령. `!`명령``이나 ```! 로 적는다. */
export function loadCommands(markdown: string): string | undefined {
  const found = [
    ...[...markdown.matchAll(/(?:^|\s)!`([^`]+)`/g)].map((match) => match[1]!),
    ...[...markdown.matchAll(/^```!([\s\S]*?)(?:^```|(?![\s\S]))/gm)].map((match) => match[1]!.trim())
  ]
  return found.length > 0 ? reveal(found.join('\n')) : undefined
}

const SECRET = /key|token|secret|passw|auth|credential|header/i

/** MCP와 백그라운드 프로그램이 실행하는 것. `env`와 `headers`는 읽지 않고, 명령에 든 키도 가린다. */
export function serverText(server: unknown): string | undefined {
  if (!isObject(server)) return undefined
  const url = textOf(server['url'])
  if (url) return withoutSecrets(url)
  const command = textOf(server['command'])
  if (!command) return undefined
  const args = wordsOf(server['args'])
  const shown = args.map((arg, index) => {
    const before = args[index - 1]
    if (before?.startsWith('-') && !before.includes('=') && SECRET.test(before)) return '(가림)'
    const named = /^([^=:\s]+)[=:]/.exec(arg)
    if (named && SECRET.test(named[1]!)) return `${named[1]}=(가림)`
    return /^[a-z][a-z\d+.-]*:\/\//i.test(arg) ? (withoutSecrets(arg) ?? '(가림)') : arg
  })
  return reveal([command, ...shown].join(' '))
}
