import { randomUUID } from 'node:crypto'
import type { Inventory, Item } from '../shared/items'
import type { Preset } from '../shared/presets'
import { atomicWrite } from './safety/atomic-write'
import { isObject, readConfig } from './safety/config-file'

interface Saved {
  id: string
  name: string
  savedAt: string
  items: Record<string, { name: string; enabled: boolean }>
}

export interface PresetPlan {
  enable: Item[]
  disable: Item[]
  added: string[]
  missing: string[]
}

/** PC 전체의 스킬과 플러그인을 켜고 끈 조합 */
export class Presets {
  constructor(private readonly file: string) {}

  async list(): Promise<Preset[]> {
    return (await this.all()).map(({ id, name, savedAt, items }) => {
      const on = Object.values(items).filter((item) => item.enabled).length
      return { id, name, savedAt, on, off: Object.keys(items).length - on }
    })
  }

  async save(input: string, inventory: Inventory): Promise<void> {
    const name = input.trim().slice(0, 60)
    if (!name) throw new Error('프리셋 이름을 넣어 주세요.')
    const all = await this.all()
    if (all.some((preset) => preset.name.toLowerCase() === name.toLowerCase())) {
      throw new Error('이름이 같은 프리셋이 있습니다. 다른 이름을 쓰거나 기존 것을 먼저 삭제하세요.')
    }
    const items = Object.fromEntries(
      switchable(inventory).map((item) => [item.id, { name: item.name, enabled: item.enabled }])
    )
    await this.write([...all, { id: randomUUID(), name, savedAt: new Date().toISOString(), items }])
  }

  async remove(id: string): Promise<void> {
    await this.get(id)
    await this.write((await this.all()).filter((preset) => preset.id !== id))
  }

  async plan(id: string, inventory: Inventory): Promise<PresetPlan & { name: string }> {
    const { name, items } = await this.get(id)
    const now = switchable(inventory)
    const wanted = (item: Item) => (Object.hasOwn(items, item.id) ? items[item.id]!.enabled : undefined)
    const ids = new Set(now.map((item) => item.id))
    return {
      name,
      enable: now.filter((item) => wanted(item) === true && !item.enabled),
      disable: now.filter((item) => wanted(item) === false && item.enabled),
      added: now.filter((item) => wanted(item) === undefined).map((item) => item.name),
      missing: Object.entries(items).filter(([itemId]) => !ids.has(itemId)).map(([, item]) => item.name)
    }
  }

  private async get(id: string): Promise<Saved> {
    const preset = (await this.all()).find((one) => one.id === id)
    if (!preset) throw new Error('프리셋을 찾지 못했습니다.')
    return preset
  }

  /** 망가진 파일은 덮어쓰지 않도록 오류를 그대로 알린다. */
  private async all(): Promise<Saved[]> {
    const { presets } = await readConfig(this.file)
    return Array.isArray(presets) ? presets.filter(isSaved) : []
  }

  private write(presets: Saved[]): Promise<void> {
    return atomicWrite(this.file, JSON.stringify({ presets }, null, 2) + '\n')
  }
}

const isSaved = (value: unknown): value is Saved =>
  isObject(value) &&
  ['id', 'name', 'savedAt'].every((key) => typeof value[key] === 'string') &&
  isObject(value['items']) &&
  Object.values(value['items']).every(
    (item) => isObject(item) && typeof item['name'] === 'string' && typeof item['enabled'] === 'boolean'
  )

/** 스위치가 있는 스킬과 플러그인. 목록을 다 읽지 못했으면 없는 것으로 오해하지 않도록 멈춘다. */
function switchable(inventory: Inventory): Item[] {
  const problem = inventory.problems.find((one) => one.kind !== 'mcp')
  if (problem) throw new Error(`설치된 목록을 다 읽지 못해 프리셋을 쓸 수 없습니다. ${problem.message}`)
  return inventory.items.filter((item) => item.kind !== 'mcp' && !item.partOf && !item.lock)
}
