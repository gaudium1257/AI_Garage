import { isDeepStrictEqual } from 'node:util'
import { applyEdits, modify, parse, printParseErrorCode, type ParseError } from 'jsonc-parser'
import { atomicWrite } from './atomic-write'
import { readTextOrNull, type Backups } from './backups'

export type JsonObject = Record<string, unknown>

export interface ConfigChange {
  path: string[]
  /** undefined면 항목을 지운다. */
  value: unknown
}

export class ConfigSyntaxError extends Error {
  constructor(
    readonly file: string,
    readonly line: number,
    readonly column: number,
    detail: string
  ) {
    super(`설정 파일에 문법 오류가 있어 멈췄습니다. ${file} ${line}번째 줄 ${column}번째 글자 (${detail})`)
    this.name = 'ConfigSyntaxError'
  }
}

export const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const BOM = '\uFEFF'

/** Claude Code와 같이 주석과 끝 쉼표를 허용하지 않는다. */
export function parseConfig(file: string, text: string): JsonObject {
  const body = text.startsWith(BOM) ? text.slice(1) : text
  const errors: ParseError[] = []
  const value: unknown = parse(body, errors, { disallowComments: true, allowTrailingComma: false })
  const first = errors[0]
  if (first) {
    const before = body.slice(0, first.offset).split('\n')
    throw new ConfigSyntaxError(file, before.length, before.at(-1)!.length + 1, printParseErrorCode(first.error))
  }
  if (!isObject(value)) throw new ConfigSyntaxError(file, 1, 1, '전체가 { }로 묶여 있어야 합니다')
  return value
}

/** 파일이 없으면 빈 설정으로 본다. */
export async function readConfig(file: string): Promise<JsonObject> {
  const text = await readTextOrNull(file)
  return text === null ? {} : parseConfig(file, text)
}

class ChangedMeanwhile extends Error {}

/**
 * 필요한 항목만 바꾼다. `plan`은 방금 읽은 내용을 받아 바꿀 것을 정하며,
 * 쓰기 직전에 다른 프로그램이 파일을 바꿨으면 새로 읽은 내용으로 다시 불린다.
 */
export async function editConfig(
  file: string,
  backups: Backups,
  plan: (current: JsonObject) => ConfigChange[]
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const before = await readTextOrNull(file)
    const source = before ?? '{}\n'
    const current = parseConfig(file, source)
    const changes = plan(structuredClone(current))
    const next = applyChanges(file, source, current, changes)
    if (next === source) return
    if (before !== null) await backups.save(file, before)
    try {
      await atomicWrite(file, next, async () => {
        if ((await readTextOrNull(file)) !== before) throw new ChangedMeanwhile()
      })
      return
    } catch (error) {
      if (!(error instanceof ChangedMeanwhile)) throw error
      if (attempt === 3) {
        throw new Error('다른 프로그램이 설정 파일을 계속 바꾸고 있어 적용하지 못했습니다. 잠시 뒤 다시 시도하세요.')
      }
    }
  }
}

function applyChanges(file: string, source: string, current: JsonObject, changes: ConfigChange[]): string {
  const bom = source.startsWith(BOM) ? BOM : ''
  let text = source.slice(bom.length)
  const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? '  '
  const formattingOptions = {
    insertSpaces: !indent.startsWith('\t'),
    tabSize: indent.startsWith('\t') ? 1 : indent.length,
    eol: text.includes('\r\n') ? '\r\n' : '\n'
  }
  const expected = structuredClone(current)
  for (const { path, value } of changes) {
    setIn(expected, path, value)
    text = applyEdits(text, modify(text, path, value, { formattingOptions }))
  }
  // 같은 항목이 두 번 적힌 파일처럼 의도와 다르게 바뀌는 경우를 쓰기 전에 걸러 낸다.
  if (!isDeepStrictEqual(parseConfig(file, text), expected)) {
    throw new Error(`설정 파일을 안전하게 고칠 수 없어 멈췄습니다. ${file}`)
  }
  return bom + text
}

function setIn(root: JsonObject, path: string[], value: unknown): void {
  let node = root
  for (const key of path.slice(0, -1)) {
    const child = Object.hasOwn(node, key) ? node[key] : undefined
    if (isObject(child)) {
      node = child
    } else if (child === undefined) {
      if (value === undefined) return
      const created: JsonObject = {}
      node[key] = created
      node = created
    } else {
      throw new Error(`설정 파일의 ${key} 항목이 예상한 형식이 아니라서 멈췄습니다.`)
    }
  }
  const last = path.at(-1)!
  if (value === undefined) delete node[last]
  else node[last] = value
}
