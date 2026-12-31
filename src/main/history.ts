import { randomUUID } from 'node:crypto'
import { rename } from 'node:fs/promises'
import type { HistoryAction, HistoryEntry } from '../shared/history'
import { atomicWrite } from './safety/atomic-write'
import { readTextOrNull } from './safety/backups'
import { isObject } from './safety/config-file'

export interface StoredEntry extends Omit<HistoryEntry, 'undoable' | 'superseded'> {
  /** 없으면 되돌릴 수 없는 기록 */
  before?: unknown
}

/** 언제 무엇을 바꿨는지. 최신 것이 앞에 온다. */
export class History {
  constructor(private readonly file: string) {}

  async all(): Promise<StoredEntry[]> {
    const text = await readTextOrNull(this.file)
    if (text === null) return []
    try {
      const list: unknown = JSON.parse(text)
      if (Array.isArray(list) && list.every(isEntry)) return list
    } catch {
      // 아래에서 옆으로 치운다.
    }
    // 기록이 망가졌다고 켜고 끄기까지 막지는 않는다. 원본은 지우지 않고 남긴다.
    await rename(this.file, `${this.file}.broken-${Date.now()}`)
    return []
  }

  async add(entry: {
    itemId: string
    kind: HistoryEntry['kind']
    name: string
    action: HistoryAction
    project?: string
    before?: unknown
  }): Promise<HistoryEntry> {
    const stored: StoredEntry = { id: randomUUID(), at: new Date().toISOString(), ...entry }
    await this.write([stored, ...(await this.all())])
    return publicEntry(stored)
  }

  async markUndone(id: string): Promise<void> {
    const undoneAt = new Date().toISOString()
    await this.write((await this.all()).map((entry) => (entry.id === id ? { ...entry, undoneAt } : entry)))
  }

  private write(entries: StoredEntry[]): Promise<void> {
    return atomicWrite(this.file, JSON.stringify(entries, null, 2) + '\n')
  }
}

/** 프리셋으로 바꾼 것들의 원래 값. 바꾼 순서대로 적는다. */
export interface PresetBefore {
  id: string
  name: string
  before: unknown
}

/** 이 기록이 바꾼 항목들 */
const itemsOf = (entry: StoredEntry): string[] =>
  entry.action === 'preset' ? (entry.before as PresetBefore[]).map((one) => one.id) : [entry.itemId]

export function publicEntry({ before, ...entry }: StoredEntry, superseded = false): HistoryEntry {
  return { ...entry, undoable: before !== undefined, superseded }
}

/** 같은 항목을 그 뒤에 또 바꿨는지. 오래된 기록으로 최근 선택을 덮어쓰지 않게 한다. */
export function isSuperseded(entries: StoredEntry[], index: number): boolean {
  const entry = entries[index]!
  if (entry.before === undefined) return false
  const items = new Set(itemsOf(entry))
  return entries
    .slice(0, index)
    .some((later) => later.before !== undefined && !later.undoneAt && later.project === entry.project && itemsOf(later).some((id) => items.has(id)))
}

const isEntry = (value: unknown): value is StoredEntry =>
  isObject(value) &&
  ['id', 'at', 'itemId', 'kind', 'name', 'action'].every((key) => typeof value[key] === 'string') &&
  (value['action'] !== 'preset' || Array.isArray(value['before']))
