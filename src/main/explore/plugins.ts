import type { Found, PluginHit } from '../../shared/explore'
import { remoteSource } from '../install/plugin-content'
import type { AvailablePlugin } from '../tool-module'

const SHOWN = 50
/** 목록을 읽는 데 몇 초가 걸려 잠시 다시 쓴다. */
const KEEP_MS = 10 * 60_000

/** 등록된 마켓플레이스의 플러그인을 찾는다. */
export class PluginSearch {
  private kept: { at: number; plugins: Promise<AvailablePlugin[]> } | undefined

  constructor(private readonly load: () => Promise<AvailablePlugin[]>) {}

  async search(query: string): Promise<Found<PluginHit>> {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const found = (await this.all())
      .filter((plugin) => words.every((word) => `${plugin.name}\n${plugin.description}`.toLowerCase().includes(word)))
      .map((plugin) => ({ plugin, named: words.some((word) => plugin.name.toLowerCase().includes(word)) }))
      .sort((a, b) => (b.plugin.installs ?? 0) - (a.plugin.installs ?? 0) || Number(b.named) - Number(a.named) || a.plugin.name.localeCompare(b.plugin.name))
    return { total: found.length, hits: found.slice(0, SHOWN).map(({ plugin }) => hitOf(plugin)) }
  }

  async find(id: string): Promise<AvailablePlugin> {
    const plugin = (await this.all()).find((one) => one.id === id)
    if (!plugin) throw new Error('플러그인을 찾지 못했습니다. 다시 검색하세요.')
    return plugin
  }

  forget(): void {
    this.kept = undefined
  }

  private all(): Promise<AvailablePlugin[]> {
    if (!this.kept || Date.now() - this.kept.at > KEEP_MS) {
      const kept = { at: Date.now(), plugins: this.load() }
      this.kept = kept
      // 실패한 결과는 다시 쓰지 않는다.
      kept.plugins.catch(() => {
        if (this.kept === kept) this.kept = undefined
      })
    }
    return this.kept.plugins
  }
}

function hitOf({ id, name, description, marketplace, installs, entry, local }: AvailablePlugin): PluginHit {
  const place = remoteSource(entry) ?? (local && remoteSource({ source: local.source }))
  return { id, name, description, marketplace, installs, repo: place && `${place.owner}/${place.repo}` }
}
