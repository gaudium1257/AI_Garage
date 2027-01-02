import { lstat, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Risk } from '../../shared/install'
import { CODEX } from '../../shared/items'
import type { UpdatePreview, UpdateReport, UpdateResult, UpdateStatus } from '../../shared/updates'
import { atomicWrite } from '../safety/atomic-write'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'
import type { CatalogPlugin, ToolModule } from '../tool-module'
import type { Trash } from '../trash'
import { parseAddress, type GitHub } from './github'
import { pluginContent, remoteSource } from './plugin-content'
import { fingerprint, type SkillRecord, type SkillRecords } from './records'
import { filesIn, findSkills, risksOf } from './scan'

type InOrder = <T>(work: () => Promise<T>) => Promise<T>

interface Pending {
  /** 새 내용을 받아 둔 임시 폴더 */
  temporary: string
  /** 스킬이면 새 내용이 든 폴더와 커밋 */
  skill?: { folder: string; record: SkillRecord }
}

const LATEST: UpdateStatus = { state: 'latest' }
const AVAILABLE: UpdateStatus = { state: 'available' }

/** 새 버전이 있는지 확인하고, 바뀔 파일을 보여 준 뒤 업데이트한다. */
export class Updater {
  /** 바뀔 내용을 확인한 것. 여러 개를 확인해 두고 차례로 업데이트할 수 있다. */
  private readonly pending = new Map<string, Pending>()
  /** 여러 개를 이어서 확인할 때 마켓플레이스를 매번 새로 받지 않는다. */
  private plugins: { at: number; list: CatalogPlugin[] } | undefined
  private checking: Promise<UpdateReport> | undefined
  /** 확인하는 동안 사용자가 바꾼 항목. 늦게 온 확인 결과로 덮어쓰지 않는다. */
  private readonly touched = new Set<string>()

  constructor(
    private readonly tool: Pick<ToolModule, 'skillFolder' | 'installSkill' | 'refreshedPlugins' | 'updatePlugin'>,
    private readonly github: GitHub,
    private readonly records: SkillRecords,
    private readonly trash: Trash,
    private readonly file: string,
    private readonly temporary: string,
    private readonly now: () => Date = () => new Date(),
    /** Codex의 스킬을 맡으면 'codex' */
    private readonly side?: 'codex'
  ) {}

  /**
   * 하루에 한 번만 실제로 확인하고, 나머지는 저장해 둔 결과를 돌려준다.
   * 확인은 오래 걸리므로, 저장할 때만 `inOrder`로 다른 작업과 차례를 지킨다.
   */
  async report(force: boolean, inOrder: InOrder): Promise<UpdateReport> {
    const saved = await this.saved()
    if (!force && saved.checkedAt && sameDay(new Date(saved.checkedAt), this.now())) return saved
    this.checking ??= this.check(inOrder).finally(() => (this.checking = undefined))
    return this.checking
  }

  private async check(inOrder: InOrder): Promise<UpdateReport> {
    // 진행 중인 삭제나 설치가 끝난 뒤의 모습에서 시작한다.
    const { records, before } = await inOrder(async () => {
      this.touched.clear()
      return { records: await this.records.all(), before: (await this.saved()).statuses }
    })
    const statuses: Record<string, UpdateStatus> = {}
    const check = async (id: string, work: () => Promise<UpdateStatus>) => {
      try {
        statuses[id] = await work()
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        // 잠깐 연결이 안 됐다고 이미 찾은 업데이트를 숨기지 않는다.
        statuses[id] = before[id]?.state === 'available' ? AVAILABLE : { state: 'unknown', reason }
      }
    }
    for (const [name, record] of Object.entries(records)) {
      await check(`${this.side ? CODEX : ''}skill:${name}`, () => this.checkSkill(record))
    }
    for (const plugin of await this.tool.refreshedPlugins()) {
      await check(`plugin:${plugin.id}`, () => this.checkPlugin(plugin))
    }
    return inOrder(async () => {
      const { statuses: now } = await this.saved()
      for (const id of this.touched) {
        delete statuses[id]
        if (now[id]) statuses[id] = now[id]
      }
      const report = { checkedAt: this.now().toISOString(), statuses }
      await this.save(report)
      return report
    })
  }

  private async checkSkill(record: SkillRecord): Promise<UpdateStatus> {
    if (!record.sha) return AVAILABLE
    const sha = await this.github.commit(record)
    if (sha === record.sha) return LATEST
    if (!record.path) return AVAILABLE
    // 저장소의 다른 곳만 바뀌었으면 업데이트가 아니다.
    const [before, after] = await Promise.all([
      this.github.tree(record, record.sha, record.path),
      this.github.tree(record, sha, record.path)
    ])
    if (after === null) return { state: 'unknown', reason: '저장소에서 이 스킬이 없어졌습니다.' }
    return before === after ? LATEST : AVAILABLE
  }

  /** Claude Code가 버전을 정하는 순서(플러그인 파일, 목록의 version, 커밋)를 그대로 따른다. */
  private async checkPlugin({ version, entry, marketplace }: CatalogPlugin): Promise<UpdateStatus> {
    if (!entry || !marketplace) return { state: 'unknown', reason: '마켓플레이스에서 정보를 찾지 못했습니다.' }
    const none: UpdateStatus = { state: 'unknown', reason: '비교할 버전 정보가 없습니다.' }
    if (!version || version === 'unknown') return none
    const remote = remoteSource(entry)
    let manifest: JsonObject
    let commit: () => Promise<string>
    if (typeof entry['source'] === 'string') {
      const folder = resolve(marketplace.root, entry['source'])
      manifest = await readConfig(join(folder, '.claude-plugin', 'plugin.json')).catch(() => ({}))
      const home = remoteSource({ source: marketplace.source })
      if (!home && !manifest['version'] && !entry['version']) return none
      commit = () => this.github.commit(home!)
    } else if (remote) {
      manifest = await this.github.json(remote, '.claude-plugin/plugin.json')
      commit = () => this.github.commit(remote)
    } else {
      return none
    }
    const declared = manifest['version'] ?? entry['version']
    if (typeof declared === 'string') return declared === version ? LATEST : AVAILABLE
    return version.startsWith((await commit()).slice(0, 12)) ? LATEST : AVAILABLE
  }

  /** 출처를 모르는 스킬에 깃허브 주소를 연결한다. */
  async link(itemId: string, input: string): Promise<UpdateStatus> {
    const { name, folder } = await this.tool.skillFolder(itemId)
    if ((await lstat(folder)).isSymbolicLink()) {
      throw new Error('다른 폴더에 연결된 스킬입니다. 원본이 있는 곳에서 업데이트하세요.')
    }
    await this.forget(itemId)
    const address = parseAddress(input)
    const [repo, sha] = await Promise.all([this.github.info(address), this.github.commit(address)])
    return this.inTemporary(async (temporary) => {
      const root = join(temporary, 'repo')
      await this.github.download(address, sha, root)
      const start = resolve(root, address.path ?? '.')
      const found = await findSkills(start, address.path?.split('/').at(-1) ?? repo.repo).catch(() => [])
      const match = found.find((skill) => skill.name === name.split('/').at(-1)) ?? (found.length === 1 ? found[0] : undefined)
      if (!match) throw new Error(`이 주소에서 ${name} 스킬을 찾지 못했습니다. 스킬이 든 폴더의 주소를 넣어 주세요.`)
      const files = await fingerprint(folder)
      const same = isSame(compare(files, await fingerprint(match.folder)))
      const path = [address.path, match.path].filter(Boolean).join('/')
      await this.records.set(name, { owner: repo.owner, repo: repo.repo, ref: address.ref, path, sha: same ? sha : '', files })
      const status = same ? LATEST : AVAILABLE
      await this.setStatus(itemId, status)
      return status
    })
  }

  async preview(itemId: string): Promise<UpdatePreview> {
    await this.forget(itemId)
    await mkdir(this.temporary, { recursive: true })
    const temporary = await mkdtemp(join(this.temporary, 'update-'))
    this.pending.set(itemId, { temporary })
    try {
      return await (itemId.startsWith('plugin:') ? this.previewPlugin(itemId, temporary) : this.previewSkill(itemId, temporary))
    } catch (error) {
      // 확인하지 못한 것은 업데이트할 수 없다.
      await this.forget(itemId)
      throw error
    }
  }

  private async previewSkill(itemId: string, temporary: string): Promise<UpdatePreview> {
    const { name, folder } = await this.tool.skillFolder(itemId)
    const record = (await this.records.all())[name]
    if (!record) throw new Error('출처를 모르는 스킬입니다. 깃허브 주소를 먼저 연결하세요.')
    const sha = await this.github.commit(record)
    const root = join(temporary, 'repo')
    await this.github.download(record, sha, root)
    const next = resolve(root, record.path)
    const files = await filesIn(next).catch((): string[] => [])
    if (!files.includes('SKILL.md')) throw new Error('저장소에서 이 스킬이 없어졌습니다.')
    const [now, after] = await Promise.all([fingerprint(folder), fingerprint(next)])
    const edits = compare(record.files, now)
    this.pending.set(itemId, { temporary, skill: { folder: next, record: { ...record, sha, files: after } } })
    const risks = await risksOf(next, files)
    return {
      ...compare(now, after),
      edited: record.sha ? [...edits.added, ...edits.changed, ...edits.removed].sort() : null,
      risks,
      newRisks: hasNew(risks, await risksOf(folder, await filesIn(folder)))
    }
  }

  private async previewPlugin(itemId: string, temporary: string): Promise<UpdatePreview> {
    const plugin = (await this.recentPlugins()).find((one) => `plugin:${one.id}` === itemId)
    if (!plugin?.entry || !plugin.marketplace) throw new Error('마켓플레이스에서 정보를 찾지 못했습니다.')
    const { folder, warning, risk } = await pluginContent(this.github, plugin.entry, plugin.marketplace.root, temporary)
    if (!folder) return { added: [], changed: [], removed: [], edited: [], risks: risk ? [risk] : [{ label: warning!, names: [] }], newRisks: true }
    const manifest = await readConfig(join(folder, '.claude-plugin', 'plugin.json')).catch((): JsonObject => ({}))
    const [now, after] = await Promise.all([fingerprint(plugin.installPath), fingerprint(folder)])
    // Claude Code가 설치하면서 만든 표시는 비교하지 않는다.
    const own = Object.fromEntries(Object.entries(now).filter(([file]) => !/^\.(in_use|orphaned_at)/.test(file)))
    const risks = await risksOf(folder, await filesIn(folder), [plugin.entry, manifest])
    const old = await readConfig(join(plugin.installPath, '.claude-plugin', 'plugin.json')).catch((): JsonObject => ({}))
    return {
      ...compare(own, after),
      edited: [],
      risks,
      newRisks: hasNew(risks, await risksOf(plugin.installPath, Object.keys(own), [plugin.entry, old]))
    }
  }

  private async recentPlugins(): Promise<CatalogPlugin[]> {
    if (!this.plugins || Date.now() - this.plugins.at > 60_000) this.plugins = { list: await this.tool.refreshedPlugins(), at: Date.now() }
    return this.plugins.list
  }

  /** 미리 본 내용으로 업데이트한다. */
  async apply(itemId: string, approval?: string): Promise<UpdateResult> {
    const pending = this.pending.get(itemId)
    if (!pending) throw new Error('바뀔 내용을 먼저 확인하세요.')
    if (pending.skill) {
      const { name, folder } = await this.tool.skillFolder(itemId)
      const records = await this.records.all()
      const old = await this.trash.put(folder, name, records[name], true, this.side)
      try {
        await this.tool.installSkill(pending.skill.folder, name)
      } catch (error) {
        await this.trash.restore(old, folder)
        throw error
      }
      await this.records.set(name, pending.skill.record)
    } else {
      const result = await this.tool.updatePlugin(itemId, approval)
      if (typeof result === 'object') return { status: 'needs-approval', ...result }
      if (!result) {
        await this.setStatus(itemId, LATEST)
        throw new Error('Claude Code가 이미 최신 버전이라고 답해 바꾼 것이 없습니다.')
      }
    }
    await this.forget(itemId)
    await this.setStatus(itemId, LATEST)
    return { status: 'updated' }
  }

  /** 새로 설치하거나 지운 항목의 예전 결과를 버린다. */
  async setStatus(itemId: string, status: UpdateStatus | undefined): Promise<void> {
    this.touched.add(itemId)
    this.plugins = undefined
    const { statuses, ...rest } = await this.saved()
    const { [itemId]: _old, ...others } = statuses
    await this.save({ ...rest, statuses: status ? { ...others, [itemId]: status } : others })
  }

  /** 확인만 하고 업데이트하지 않은 것을 버린다. */
  private async forget(itemId: string): Promise<void> {
    const pending = this.pending.get(itemId)
    this.pending.delete(itemId)
    if (pending) await rm(this.pending.size > 0 ? pending.temporary : this.temporary, { recursive: true, force: true })
  }

  async dispose(): Promise<void> {
    this.pending.clear()
    await rm(this.temporary, { recursive: true, force: true })
  }

  private async inTemporary<T>(work: (folder: string) => Promise<T>): Promise<T> {
    await mkdir(this.temporary, { recursive: true })
    const folder = await mkdtemp(join(this.temporary, 'link-'))
    try {
      return await work(folder)
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }

  async saved(): Promise<UpdateReport> {
    const data = await readConfig(this.file).catch((): JsonObject => ({}))
    return {
      checkedAt: typeof data['checkedAt'] === 'string' ? data['checkedAt'] : undefined,
      statuses: isObject(data['statuses']) ? (data['statuses'] as Record<string, UpdateStatus>) : {}
    }
  }

  private save(report: UpdateReport): Promise<void> {
    return atomicWrite(this.file, JSON.stringify(report, null, 2) + '\n')
  }
}

const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString()

type Files = Record<string, string>

function compare(before: Files, after: Files): { added: string[]; changed: string[]; removed: string[] } {
  return {
    added: Object.keys(after).filter((file) => !Object.hasOwn(before, file)),
    changed: Object.keys(after).filter((file) => Object.hasOwn(before, file) && before[file] !== after[file]),
    removed: Object.keys(before).filter((file) => !Object.hasOwn(after, file))
  }
}

/** 이름이나 내용이 지금 것에 없는 것이 하나라도 있는지 */
function hasNew(after: Risk[], before: Risk[]): boolean {
  const keys = (risks: Risk[]) => risks.flatMap((risk) => risk.names.map((name, index) => JSON.stringify([risk.label, name, risk.texts?.[index] ?? null])))
  const known = new Set(keys(before))
  return keys(after).some((key) => !known.has(key))
}

const isSame = ({ added, changed, removed }: ReturnType<typeof compare>): boolean =>
  added.length + changed.length + removed.length === 0
