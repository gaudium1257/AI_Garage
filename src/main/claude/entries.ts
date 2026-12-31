import type { Backups } from '../safety/backups'
import { editConfig, isObject, type JsonObject } from '../safety/config-file'

/** 묶음(예: `skillOverrides`)이 원래 없었는지까지 기억해 되돌렸을 때 설정 값이 처음과 같게 한다. */
export interface EntryBefore {
  hadOverrides: boolean
  value?: unknown
}

const beforeOf = (settings: JsonObject, section: string, name: string): EntryBefore => {
  const entries = settings[section]
  if (!isObject(entries)) return { hadOverrides: false }
  return { hadOverrides: true, value: Object.hasOwn(entries, name) ? entries[name] : undefined }
}

/** 값을 지울 때, 그 결과 비게 되는 묶음도 함께 지울지 정한다. */
function removal(settings: JsonObject, section: string, name: string, keepEmpty: boolean) {
  const entries = settings[section]
  if (!isObject(entries) || !Object.hasOwn(entries, name)) return []
  const alone = Object.keys(entries).length === 1
  return [{ path: alone && !keepEmpty ? [section] : [section, name], value: undefined }]
}

/**
 * 설정 파일의 묶음 안에서 항목 하나만 바꾼다.
 * `decide`는 지금 값을 받아 새 값을 정한다. `undefined`면 항목을 지우고, null이면 그대로 둔다.
 */
export async function setEntry(
  file: string,
  backups: Backups,
  section: string,
  name: string,
  decide: (now: unknown) => { value: unknown } | null
): Promise<EntryBefore | null> {
  let before: EntryBefore | null = null
  await editConfig(file, backups, (settings) => {
    const now = beforeOf(settings, section, name)
    const next = decide(now.value)
    before = next ? now : null
    if (!next) return []
    return next.value === undefined
      ? removal(settings, section, name, false)
      : [{ path: [section, name], value: next.value }]
  })
  return before
}

export async function restoreEntry(
  file: string,
  backups: Backups,
  section: string,
  name: string,
  before: unknown
): Promise<void> {
  if (!isObject(before)) throw new Error('기록에 원래 값이 없어 되돌릴 수 없습니다.')
  await editConfig(file, backups, (settings) =>
    before['value'] === undefined
      ? removal(settings, section, name, before['hadOverrides'] === true)
      : [{ path: [section, name], value: before['value'] }]
  )
}
