import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type { BackupEntry, HistoryEntry } from '../shared/history'
import type { Found, McpHit, McpPreview, McpRequest, PluginHit, SkillHit } from '../shared/explore'
import type { CodexFit, InstallPreview, InstallResult, Inspection, Risk, Tool } from '../shared/install'
import type { CliAction, CliReport, Package, Running } from '../shared/clis'
import { isCodex, pairsOf, type Inventory, type Item } from '../shared/items'
import type { Preset, PresetPreview } from '../shared/presets'
import type { Choice, Project, ProjectState } from '../shared/projects'
import type { FoundText, Nature, SummaryReport } from '../shared/summary'
import type { TrashEntry } from '../shared/trash'
import type { UpdatePreview, UpdateReport, UpdateResult, UpdateStatus } from '../shared/updates'
import { History, isSuperseded, publicEntry, type PresetBefore } from './history'
import { Clis } from './cli'
import { realPrograms, type Programs } from './cli/programs'
import { codexServerOf, type CodexModule } from './codex'
import { codexFit } from './codex/compat'
import { mcpFinder } from './cli/needs'
import { PluginSearch } from './explore/plugins'
import { McpRegistry } from './explore/registry'
import type { GitHub } from './install/github'
import { Installer } from './install/installer'
import { parsePasted } from './install/pasted'
import { SkillRecords } from './install/records'
import { filesIn, risksOf } from './install/scan'
import { Updater } from './install/updater'
import { Presets } from './presets'
import { Projects } from './projects'
import type { Backups } from './safety/backups'
import { readConfig } from './safety/config-file'
import { Summaries, promptFor } from './summaries'
import { Trash } from './trash'
import { UnexpectedToolResult, type ToolModule } from './tool-module'

/** 화면의 요청을 받아 도구 모듈, 기록, 백업을 묶는 곳 */
export class Garage {
  private readonly history: History
  private readonly records: SkillRecords
  private readonly projects: Projects
  private readonly presets: Presets
  private readonly trash: Trash
  private readonly installer: Installer
  private readonly updater: Updater
  /** Codex에 설치한 스킬의 출처와 업데이트. Claude Code의 것과 따로 바뀐다. */
  private readonly codexRecords: SkillRecords
  private readonly codexUpdater?: Updater
  private readonly plugins: PluginSearch
  private readonly summaries: Summaries
  private readonly clis: Clis
  private queue: Promise<unknown> = Promise.resolve()
  private readOnlyReason: string | undefined
  private shown = new Map<string, Item>()

  constructor(
    private readonly tool: ToolModule,
    private readonly backups: Backups,
    dataFolder: string,
    private readonly github: GitHub,
    private readonly isOnline: () => boolean = () => true,
    private readonly registry = new McpRegistry(() => Promise.reject(new Error('연결 없음'))),
    programs: Programs = realPrograms(dataFolder),
    private readonly codex?: CodexModule
  ) {
    this.clis = new Clis(join(dataFolder, 'needs.json'), join(dataFolder, 'clis.json'), join(dataFolder, 'cli-updates.json'), programs, isOnline)
    this.history = new History(join(dataFolder, 'history.json'))
    this.records = new SkillRecords(join(dataFolder, 'skills.json'))
    this.presets = new Presets(join(dataFolder, 'presets.json'))
    this.projects = new Projects(join(dataFolder, 'projects.json'), () => tool.recordedProjects())
    this.trash = new Trash(join(dataFolder, 'trash'))
    this.summaries = new Summaries(join(dataFolder, 'summaries.json'))
    this.installer = new Installer(tool, github, this.records, join(dataFolder, 'temp', 'install'))
    this.plugins = new PluginSearch(() => tool.availablePlugins())
    this.updater = new Updater(
      tool, github, this.records, this.trash, join(dataFolder, 'updates.json'), join(dataFolder, 'temp', 'update')
    )
    this.codexRecords = new SkillRecords(join(dataFolder, 'codex-skills.json'))
    if (codex) {
      const skillsOnly = {
        skillFolder: (id: string) => codex.skillFolder(id),
        installSkill: (from: string, name: string) => codex.installSkill(from, name),
        refreshedPlugins: async () => [],
        updatePlugin: () => Promise.reject(new Error('Codex의 플러그인은 Codex의 /plugins에서 업데이트하세요.'))
      }
      this.codexUpdater = new Updater(
        skillsOnly, github, this.codexRecords, this.trash, join(dataFolder, 'codex-updates.json'), join(dataFolder, 'temp', 'codex-update'), undefined, 'codex'
      )
    }
  }

  list(): Promise<Inventory> {
    return this.inOrder(async () => {
      const inventory = await this.everything()
      const [records, codexRecords] = [await this.records.all(), await this.codexRecords.all()]
      for (const item of inventory.items) {
        const from = isCodex(item.id) ? codexRecords : records
        const record = item.kind === 'skill' && !item.partOf ? from[item.id.replace(/^(codex:)?skill:/, '')] : undefined
        if (record) item.source = `https://github.com/${record.owner}/${record.repo}`
      }
      this.shown = new Map(inventory.items.map((item) => [item.id, item]))
      return inventory
    })
  }

  /** Claude Code의 것 뒤에 Codex의 것을 붙인다. Codex가 없으면 Claude Code의 것만 있다. */
  private async everything(): Promise<Inventory> {
    const [claude, codex] = await Promise.all([this.tool.list(), this.codex?.list()])
    return { codex: Boolean(codex), items: [...claude.items, ...(codex?.items ?? [])], problems: [...claude.problems, ...(codex?.problems ?? [])] }
  }

  /** 항목을 켜고 끄는 도구 */
  private of(itemId: string): Pick<ToolModule, 'setEnabled' | 'restore'> {
    if (!isCodex(itemId)) return this.tool
    return this.needCodex()
  }

  private needCodex(): CodexModule {
    if (!this.codex) throw new Error('Codex를 쓸 수 없습니다.')
    return this.codex
  }

  /** 화면이 보낸 경로나 주소를 그대로 열지 않도록, 마지막으로 보여 준 목록에서 찾는다. */
  shownItem(itemId: string): Item | undefined {
    return this.shown.get(itemId)
  }

  /** 이미 원하는 상태면 null */
  setEnabled(itemId: string, enabled: boolean): Promise<HistoryEntry | null> {
    return this.write(async () => {
      const applied = await this.of(itemId).setEnabled(itemId, enabled)
      if (!applied) return null
      try {
        return await this.history.add({ itemId, action: enabled ? 'enable' : 'disable', ...applied })
      } catch (error) {
        // 기록이 없으면 되돌릴 수 없으므로 바꾸지 않은 것으로 한다.
        await this.of(itemId).restore(itemId, applied.before)
        throw error
      }
    })
  }

  /** 바꾼 항목 하나만 원래 값으로 돌린다. */
  undo(entryId: string): Promise<void> {
    return this.write(async () => {
      const entries = await this.history.all()
      const index = entries.findIndex((entry) => entry.id === entryId)
      const entry = entries[index]
      if (!entry) throw new Error('기록을 찾지 못했습니다.')
      if (entry.before === undefined) throw new Error('되돌릴 수 없는 기록입니다.')
      if (entry.undoneAt) throw new Error('이미 되돌린 기록입니다.')
      if (isSuperseded(entries, index)) {
        throw new Error('이 항목을 나중에 또 바꿨습니다. 최근 기록부터 되돌리세요.')
      }
      if (entry.action === 'preset') {
        const left = await this.rollBack(entry.before as PresetBefore[])
        if (left.length > 0) throw new Error(`일부를 되돌리지 못했습니다: ${left.join(', ')}. 다시 시도하세요.`)
      } else if (entry.project) {
        const { path } = await this.projects.find(entry.project)
        await this.tool.restoreInProject(path, entry.itemId, entry.before)
      } else {
        await this.of(entry.itemId).restore(entry.itemId, entry.before)
      }
      await this.history.markUndone(entryId)
    })
  }

  /** 주소나, 주소가 든 설치 명령을 받는다. */
  async inspect(text: string): Promise<Inspection> {
    const { address, pluginId, ...wanted } = parsePasted(text)
    if (address) return this.installer.inspect(address, wanted)
    const plugin = await this.plugins.find(pluginId!).catch(() => {
      throw new Error(`${pluginId} 플러그인이 어느 저장소에 있는지 알 수 없습니다. 함께 안내된 "marketplace add" 명령이나 깃허브 주소도 붙여 넣으세요.`)
    })
    return this.installer.open(plugin)
  }

  /** 깃허브 전체에서 스킬 저장소를 찾는다. */
  async searchSkills(query: string): Promise<Found<SkillHit>> {
    // 'skill'이 들어간 저장소만 찾아야 관계없는 것이 덜 섞인다.
    return this.github.search(`${query} skill`.trim())
  }

  searchMcp(query: string): Promise<Found<McpHit>> {
    return this.registry.search(query)
  }

  previewMcp(idOrAddress: string): Promise<McpPreview> {
    return this.registry.preview(idOrAddress)
  }

  /** 입력한 값에는 키가 있을 수 있어 이름만 기록한다. */
  installMcp(request: McpRequest): Promise<void> {
    return this.write(async () => {
      const name = request.name.trim()
      const server = this.registry.build(request)
      const tools = request.tools ?? ['claude']
      // 한쪽에만 추가되고 멈추지 않도록, 옮길 수 있는 설정인지 먼저 본다.
      if (tools.includes('codex')) codexServerOf(server)
      if (tools.includes('claude')) {
        await this.tool.installMcp(name, server)
        await this.history.add({ itemId: `mcp:${name}`, kind: 'mcp', name, action: 'install' })
      }
      if (tools.includes('codex')) {
        await this.needCodex().installMcp(name, server).catch((error: unknown) => Promise.reject(tools.includes('claude') ? onlyClaude(error) : error))
        await this.history.add({ itemId: `codex:mcp:${name}`, kind: 'mcp', name, action: 'install' })
      }
    })
  }

  searchPlugins(query: string): Promise<Found<PluginHit>> {
    return this.plugins.search(query)
  }

  async inspectPlugin(id: string): Promise<Inspection> {
    return this.installer.open(await this.plugins.find(id))
  }

  /** 읽기만 하므로 진행 중인 설치를 기다리지 않는다. 이름이 겹치는지는 설치할 때 다시 본다. */
  async previewInstall(token: string, key: string): Promise<InstallPreview> {
    const [claude, codex] = await Promise.all([this.tool.list(), this.codex?.list()])
    const preview = await this.installer.preview(token, key, claude)
    const skill = codex && (await this.installer.skill(token, key))
    if (!skill) return preview
    return { ...preview, codex: { ...(await codexFit(skill.folder, mcpFinder(codex.items))), conflict: codexConflict(skill.name, codex) } }
  }

  /** 설치된 것에 들어 있는 명령과 스크립트 */
  async contents(itemId: string): Promise<Risk[]> {
    const item = this.shown.get(itemId)
    if (!item?.folder || item.kind === 'mcp') throw new Error('내용을 볼 수 있는 폴더가 없습니다. 목록을 새로 고치세요.')
    const { folder } = item
    const files = await filesIn(folder)
    if (item.kind === 'skill') return risksOf(folder, files)
    const manifests = ['.claude-plugin', '.codex-plugin'].map((place) => readConfig(join(folder, place, 'plugin.json')).catch(() => ({})))
    const entry = isCodex(itemId) ? {} : await this.tool.pluginEntry(itemId).catch(() => ({}))
    return risksOf(folder, files, [entry, ...(await Promise.all(manifests))])
  }

  codexFit(itemId: string): Promise<CodexFit> {
    return this.inOrder(async () => {
      const folder = this.shown.get(itemId)?.folder
      if (!folder) throw new Error('스킬을 찾지 못했습니다. 목록을 새로 고치세요.')
      return codexFit(folder, mcpFinder(this.items.filter((item) => isCodex(item.id))))
    })
  }

  /** 한 도구에만 있는 스킬을 다른 도구에도 복사한다. 그 뒤로는 서로 따로다. */
  copySkill(itemId: string): Promise<void> {
    return this.write(async () => {
      const codex = this.needCodex()
      const toClaude = isCodex(itemId)
      const { name: key, folder } = await (toClaude ? codex : this.tool).skillFolder(itemId)
      const name = key.split('/').at(-1)!
      const conflict = toClaude ? undefined : codexConflict(name, await codex.list())
      if (conflict) throw new Error(conflict)
      // 링크로 연결된 스킬이면 링크가 아니라 내용을 복사한다.
      const from = await realpath(folder)
      await (toClaude ? this.tool.installSkill(from, name) : this.addToCodex(from, name))
      const [mine, other] = toClaude ? [this.codexRecords, this.records] : [this.records, this.codexRecords]
      await other.set(name, (await mine.all())[key])
      await this.history.add({ itemId: `${toClaude ? '' : 'codex:'}skill:${name}`, kind: 'skill', name, action: 'install' })
    })
  }

  /** 예전에 끈 채로 삭제한 스킬이면 그 설정이 남아 있으므로, 새로 넣을 때는 켠다. */
  private async addToCodex(folder: string, name: string): Promise<void> {
    const codex = this.needCodex()
    await codex.installSkill(folder, name)
    await codex.setEnabled(`codex:skill:${name}`, true)
  }

  private async installToCodex(token: string, key: string): Promise<void> {
    const { name, folder, record } = (await this.installer.skill(token, key))!
    await this.addToCodex(folder, name)
    await this.codexRecords.set(name, record)
    await this.codexUpdater?.setStatus(`codex:skill:${name}`, undefined)
    await this.history.add({ itemId: `codex:skill:${name}`, kind: 'skill', name, action: 'install' })
  }

  /** 차례를 기다리는 동안 다른 것을 살펴봐도 된다. */
  async install(token: string, key: string, approval?: string, tools?: Tool[]): Promise<InstallResult> {
    // 허락을 물은 것은 답이 올 때까지 이미 남겨 두었다.
    if (approval === undefined) this.installer.keep(token)
    let asking = false
    try {
      const result = await this.installInOrder(token, key, approval, tools)
      asking = result.status === 'needs-approval'
      return result
    } finally {
      if (!asking) await this.installer.release(token)
    }
  }

  private installInOrder(token: string, key: string, approval?: string, tools: Tool[] = ['claude']): Promise<InstallResult> {
    return this.write(async () => {
      if (tools.includes('codex')) {
        const skill = await this.installer.skill(token, key)
        if (!skill) throw new Error('Codex에는 스킬만 설치할 수 있습니다. 플러그인은 Codex의 /plugins에서 설치하세요.')
        const conflict = codexConflict(skill.name, await this.needCodex().list())
        if (conflict) throw new Error(conflict)
        if (!tools.includes('claude')) {
          await this.installToCodex(token, key)
          return { status: 'installed', name: skill.name }
        }
      }
      const result = await this.installer.install(token, key, await this.tool.list(), approval).catch((error: unknown) => {
        // 마켓플레이스 정보가 바뀌어 멈췄을 수 있으니 다음 검색에서는 새로 읽는다.
        this.plugins.forget()
        throw error
      })
      if (result.status === 'installed') {
        const kind = key.startsWith('plugin:') ? 'plugin' : 'skill'
        const itemId = kind === 'plugin' ? key : `skill:${result.name}`
        await this.updater.setStatus(itemId, undefined)
        await this.history.add({ itemId, kind, name: result.name, action: 'install' })
        if (tools.includes('codex')) await this.installToCodex(token, key).catch((error: unknown) => Promise.reject(onlyClaude(error)))
      }
      return result
    })
  }

  /** 스킬과 MCP는 휴지통에 보관하고, 플러그인은 공식 명령으로 지운다. */
  remove(itemId: string, withData: boolean): Promise<void> {
    return this.write(async () => {
      if (isCodex(itemId)) return this.removeFromCodex(itemId)
      await this.updater.setStatus(itemId, undefined)
      if (itemId.startsWith('plugin:')) {
        const name = await this.tool.removePlugin(itemId, withData)
        await this.history.add({ itemId, kind: 'plugin', name: this.nameOf(itemId, name), action: 'remove' })
        return
      }
      if (itemId.startsWith('mcp:')) {
        const name = await this.tool.removeMcp(itemId)
        await this.history.add({ itemId, kind: 'mcp', name, action: 'remove' })
        return
      }
      const { name, folder } = await this.tool.skillFolder(itemId)
      await this.trash.put(folder, name, (await this.records.all())[name])
      await this.records.set(name, undefined)
      await this.history.add({ itemId, kind: 'skill', name, action: 'remove' })
    })
  }

  private async removeFromCodex(itemId: string): Promise<void> {
    const codex = this.needCodex()
    const kind = itemId.split(':')[1]
    if (kind === 'plugin' || kind === 'mcp') {
      const name = kind === 'plugin' ? await codex.removePlugin(itemId) : await codex.removeMcp(itemId)
      await this.history.add({ itemId, kind, name: this.nameOf(itemId, name), action: 'remove' })
      return
    }
    const { name, folder } = await codex.skillFolder(itemId)
    for (const item of (await this.tool.list()).items) {
      if (item.folder && (await sameFolder(item.folder, folder))) {
        throw new Error('Claude Code의 스킬이 이 폴더를 함께 쓰고 있습니다. 삭제하면 그쪽도 망가지므로, Claude Code의 스킬을 먼저 삭제하세요.')
      }
    }
    await this.codexUpdater?.setStatus(itemId, undefined)
    await this.trash.put(folder, name, (await this.codexRecords.all())[name], false, 'codex')
    await this.codexRecords.set(name, undefined)
    await this.history.add({ itemId, kind: 'skill', name: this.nameOf(itemId, name), action: 'remove' })
  }

  /** 인터넷이 없으면 확인하지 않고 저장해 둔 결과를 돌려준다. 확인하는 동안에도 스위치는 쓸 수 있다. */
  updates(force: boolean): Promise<UpdateReport> {
    if (this.isOnline()) return this.allUpdates((updater) => updater.report(force, (work) => this.inOrder(work)))
    if (force) return Promise.reject(new Error('인터넷에 연결되어 있지 않아 확인하지 못했습니다.'))
    return this.allUpdates((updater) => updater.saved())
  }

  private async allUpdates(ask: (updater: Updater) => Promise<UpdateReport>): Promise<UpdateReport> {
    const [claude, codex] = await Promise.all([ask(this.updater), this.codexUpdater && ask(this.codexUpdater)])
    return { ...claude, statuses: { ...claude.statuses, ...codex?.statuses } }
  }

  private updaterOf(itemId: string): Updater {
    if (!isCodex(itemId)) return this.updater
    if (!this.codexUpdater) throw new Error('Codex를 쓸 수 없습니다.')
    return this.codexUpdater
  }

  linkSource(itemId: string, address: string): Promise<UpdateStatus> {
    return this.write(() => this.updaterOf(itemId).link(itemId, address))
  }

  previewUpdate(itemId: string): Promise<UpdatePreview> {
    return this.inOrder(() => this.updaterOf(itemId).preview(itemId))
  }

  update(itemId: string, approval?: string): Promise<UpdateResult> {
    return this.write(async () => {
      const result = await this.updaterOf(itemId).apply(itemId, approval)
      if (result.status === 'updated') {
        const kind = itemId.startsWith('plugin:') ? 'plugin' : 'skill'
        await this.history.add({ itemId, kind, name: this.nameOf(itemId, itemId.slice(itemId.lastIndexOf(`${kind}:`) + kind.length + 1)), action: 'update' })
      }
      return result
    })
  }

  listSummaries(): Promise<SummaryReport> {
    return this.inOrder(() => this.summaries.report(this.toSummarize))
  }

  setSummaryMode(on: boolean): Promise<SummaryReport> {
    return this.inOrder(async () => {
      await this.summaries.setMode(on ? 'on' : 'off')
      return this.summaries.report(this.toSummarize)
    })
  }

  /** 한 묶음만 요약한다. 오래 걸리므로 묻는 동안 다른 작업을 막지 않는다. */
  async summarizeNext(): Promise<SummaryReport> {
    const batch = await this.inOrder(() => this.summaries.nextBatch(this.toSummarize))
    if (batch.length > 0) {
      const answer = await this.tool.ask(promptFor(batch))
      await this.inOrder(() => this.summaries.save(batch, answer))
    }
    return this.listSummaries()
  }

  /** 탐색 결과 하나를 요약한다. 자동 요약을 꺼 두었어도 직접 누른 것이라 묻는다. */
  summarizeFound(item: FoundText): Promise<string> {
    return this.summaries.ofFound(item, (prompt) => this.tool.ask(prompt))
  }

  setNature(itemId: string, nature: Nature | undefined): Promise<SummaryReport> {
    return this.inOrder(async () => {
      if (!this.shown.has(itemId)) throw new Error('항목을 찾지 못했습니다. 목록을 새로 고치세요.')
      await this.summaries.choose(itemId, nature)
      return this.summaries.report(this.toSummarize)
    })
  }

  private get items(): Item[] {
    return [...this.shown.values()]
  }

  /** 두 도구에 모두 있는 것은 한 번만 요약한다. */
  private get toSummarize(): Item[] {
    const twice = new Set([...pairsOf(this.items).values()].map((item) => item.id))
    return this.items.filter((item) => !twice.has(item.id))
  }

  /** 받아 둔 임시 파일을 지운다. */
  async dispose(): Promise<void> {
    await Promise.all([this.installer.dispose(), this.updater.dispose(), this.codexUpdater?.dispose()])
  }

  /** 몇 초 걸리므로 다른 작업을 막지 않는다. 마지막으로 보여 준 목록을 기준으로 한다. */
  listClis(quick = false, checkNow = false): Promise<CliReport> {
    return this.clis.report(this.items, quick, checkNow)
  }

  /** 몇 분 걸릴 수 있어 다른 작업을 막지 않는다. 돌려주는 글은 더 알려 줄 것 */
  async changeCli(command: string, action: CliAction, shown: Package): Promise<string> {
    const note = await this.clis.change(command, action, shown)
    await this.inOrder(() => this.history.add({ itemId: `cli:${command}`, kind: 'cli', name: command, action }))
    return note
  }

  cliBlockers(command: string): Promise<Running[]> {
    return this.clis.blockers(command)
  }

  closeCliBlockers(command: string, shown: string[]): Promise<Running[]> {
    return this.clis.closeBlockers(command, shown)
  }

  addCli(command: string, target: Package): Promise<void> {
    return this.clis.add(command, target)
  }

  dropCli(command: string): Promise<void> {
    return this.clis.drop(command)
  }

  /** 스킬에 필요한 것의 추정을 고친다. */
  setNeed(itemId: string, name: string, needed: boolean): Promise<CliReport['needs']> {
    return this.inOrder(async () => {
      if (!this.shown.has(itemId)) throw new Error('항목을 찾지 못했습니다. 목록을 새로 고치세요.')
      await this.clis.setNeed(itemId, name, needed)
      return this.clis.needsOf(this.items)
    })
  }

  listTrash(): Promise<TrashEntry[]> {
    return this.inOrder(async () =>
      [...(await this.trash.list()), ...(await this.tool.mcpTrash()), ...((await this.codex?.mcpTrash()) ?? [])].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
    )
  }

  restoreTrash(trashId: string): Promise<void> {
    return this.write(async () => {
      const mcp = await this.tool.restoreMcp(trashId)
      if (mcp !== null) {
        await this.history.add({ itemId: `mcp:${mcp}`, kind: 'mcp', name: mcp, action: 'restore' })
        return
      }
      const fromCodex = await this.codex?.restoreMcp(trashId)
      if (fromCodex) {
        await this.history.add({ itemId: `codex:mcp:${fromCodex}`, kind: 'mcp', name: fromCodex, action: 'restore' })
        return
      }
      const { name, tool } = await this.trash.meta(trashId)
      if (tool === 'codex') {
        const record = await this.trash.restore(trashId, this.needCodex().skillPlace(name))
        if (record) await this.codexRecords.set(name, record)
        await this.codexUpdater?.setStatus(`codex:skill:${name}`, undefined)
        await this.history.add({ itemId: `codex:skill:${name}`, kind: 'skill', name: name.split('/').at(-1)!, action: 'restore' })
        return
      }
      const record = await this.trash.restore(trashId, this.tool.skillPlace(name))
      if (record) await this.records.set(name, record)
      await this.updater.setStatus(`skill:${name}`, undefined)
      await this.history.add({ itemId: `skill:${name}`, kind: 'skill', name, action: 'restore' })
    })
  }

  /** 완전히 지운다. 화면에서 확인을 받은 뒤에만 부른다. */
  eraseTrash(trashIds: string[]): Promise<void> {
    return this.write(async () => {
      for (const id of trashIds) {
        if (!(await this.tool.eraseMcp(id)) && !(await this.codex?.eraseMcp(id))) await this.trash.erase(id)
      }
    })
  }

  listHistory(): Promise<HistoryEntry[]> {
    return this.inOrder(async () => {
      const entries = await this.history.all()
      return entries.map((entry, index) => publicEntry(entry, isSuperseded(entries, index)))
    })
  }

  listBackups(): Promise<BackupEntry[]> {
    return this.inOrder(async () => {
      const projects = await this.projects.list()
      const lists = await Promise.all(
        projects.map(async ({ path }) =>
          (await this.backups.list(this.tool.projectSettingsFile(path))).map((backup) => ({ ...backup, project: path }))
        )
      )
      const codex = this.codex ? await this.backups.list(this.codex.settingsFile) : []
      return [...(await this.backups.list(this.tool.settingsFile)), ...codex.map((backup) => ({ ...backup, tool: 'codex' as const })), ...lists.flat()]
    })
  }

  /** 설정 파일 전체를 되돌린다. 이후의 다른 변경도 사라진다. */
  restoreBackup(backupId: string, project?: string, tool?: 'codex'): Promise<void> {
    return this.write(async () => {
      const file = tool === 'codex' ? this.needCodex().settingsFile : project
        ? this.tool.projectSettingsFile((await this.projects.find(project)).path)
        : this.tool.settingsFile
      await this.backups.restore(file, backupId)
    })
  }

  listPresets(): Promise<Preset[]> {
    return this.inOrder(() => this.presets.list())
  }

  savePreset(name: string): Promise<Preset[]> {
    return this.inOrder(async () => {
      await this.presets.save(name, await this.everything())
      return this.presets.list()
    })
  }

  removePreset(id: string): Promise<Preset[]> {
    return this.inOrder(async () => {
      await this.presets.remove(id)
      return this.presets.list()
    })
  }

  previewPreset(id: string): Promise<PresetPreview> {
    return this.inOrder(async () => {
      const { enable, disable, added, missing } = await this.presets.plan(id, await this.everything())
      const names = (items: Item[]) => items.map(labelOf)
      return { enable: names(enable), disable: names(disable), mayNeedLogin: names(disable.filter((item) => item.mayNeedLogin)), added, missing }
    })
  }

  /** 하나라도 실패하면 이미 바꾼 것을 원래대로 돌린다. 바꿀 것이 없으면 null */
  applyPreset(id: string): Promise<HistoryEntry | null> {
    return this.write(async () => {
      const { name, enable, disable } = await this.presets.plan(id, await this.everything())
      const done: PresetBefore[] = []
      try {
        await this.switchAll([...enable.map((item) => ({ item, enabled: true })), ...disable.map((item) => ({ item, enabled: false }))], done)
        if (done.length === 0) return null
        return await this.history.add({ itemId: `preset:${id}`, kind: 'preset', name, action: 'preset', before: done })
      } catch (error) {
        const left = await this.rollBack(done)
        const reason = error instanceof Error ? error.message : String(error)
        const result = left.length > 0 ? `되돌리지 못한 것: ${left.join(', ')}.` : '바꾼 것은 모두 원래대로 돌렸습니다.'
        const Kind = error instanceof UnexpectedToolResult ? UnexpectedToolResult : Error
        throw new Kind(`프리셋을 불러오지 못했습니다. ${result} 이유: ${reason}`)
      }
    })
  }

  /** 서로 필요한 플러그인은 순서가 맞아야 바뀌므로, 실패한 것은 나머지를 바꾼 뒤 다시 해 본다. */
  private async switchAll(targets: { item: Item; enabled: boolean }[], done: PresetBefore[]): Promise<void> {
    for (let left = targets; left.length > 0; ) {
      const failed: typeof targets = []
      let reason: unknown
      for (const target of left) {
        try {
          const applied = await this.of(target.item.id).setEnabled(target.item.id, target.enabled)
          if (applied) done.push({ id: target.item.id, name: labelOf(target.item), before: applied.before })
        } catch (error) {
          if (error instanceof UnexpectedToolResult) throw error
          failed.push(target)
          reason = new Error(`${labelOf(target.item)}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      if (failed.length === left.length) throw reason
      left = failed
    }
  }

  /** 바꾼 반대 순서로 되돌리고, 되돌리지 못한 것의 이름을 돌려준다. */
  private async rollBack(done: PresetBefore[]): Promise<string[]> {
    const left: string[] = []
    for (const { id, name, before } of [...done].reverse()) {
      await this.of(id).restore(id, before).catch(() => left.push(name))
    }
    return left
  }

  listProjects(): Promise<Project[]> {
    return this.inOrder(() => this.projects.list())
  }

  addProject(path: string): Promise<Project[]> {
    return this.inOrder(async () => {
      this.tool.projectSettingsFile(path)
      await this.projects.add(path)
      return this.projects.list()
    })
  }

  setProjectHidden(path: string, hidden: boolean): Promise<Project[]> {
    return this.inOrder(async () => {
      await this.projects.setHidden((await this.projects.find(path)).path, hidden)
      return this.projects.list()
    })
  }

  projectState(path: string): Promise<ProjectState> {
    return this.inOrder(async () => {
      const project = await this.projects.find(path)
      return { path: project.path, name: project.name, ...(await this.tool.projectState(project.path)) }
    })
  }

  /** 한 프로젝트에서만 바꾼다. 이미 고른 값이면 null */
  setInProject(path: string, itemId: string, choice: Choice): Promise<HistoryEntry | null> {
    return this.write(async () => {
      const project = (await this.projects.find(path)).path
      const applied = await this.tool.setInProject(project, itemId, choice)
      if (!applied) return null
      const action = choice === 'on' ? 'enable' : choice === 'off' ? 'disable' : 'inherit'
      try {
        return await this.history.add({ itemId, action, project, ...applied })
      } catch (error) {
        await this.tool.restoreInProject(project, itemId, applied.before)
        throw error
      }
    })
  }

  /** 목록에 보이던 이름으로 기록한다. */
  private nameOf(itemId: string, fallback: string): string {
    return this.shown.get(itemId)?.name ?? fallback
  }

  private write<T>(work: () => Promise<T>): Promise<T> {
    return this.inOrder(async () => {
      if (this.readOnlyReason) throw new Error(`${this.readOnlyReason} 안전을 위해 지금은 보기만 할 수 있습니다.`)
      try {
        return await work()
      } catch (error) {
        if (error instanceof UnexpectedToolResult) this.readOnlyReason = error.message
        throw error
      }
    })
  }

  /** 스위치를 빠르게 여러 번 눌러도 하나씩 차례로 처리한다. */
  private inOrder<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work)
    this.queue = result.catch(() => undefined)
    return result
  }
}

const onlyClaude = (error: unknown): Error =>
  new Error(`Claude Code에는 넣었지만 Codex에는 넣지 못했습니다. ${error instanceof Error ? error.message : String(error)}`)

/** Codex에 같은 이름의 스킬이 있으면 그 이유 */
function codexConflict(name: string, codex: Inventory | null): string | undefined {
  if (!codex) return '이 PC에 Codex가 없습니다.'
  if (codex.problems.some((problem) => problem.kind === 'skill')) return 'Codex의 목록을 읽지 못해 이름이 겹치는지 확인할 수 없습니다.'
  const exists = codex.items.some((item) => item.kind === 'skill' && !item.partOf && item.name.toLowerCase() === name.toLowerCase())
  return exists ? '이름이 같은 스킬이 Codex에 이미 있습니다. 기존 것을 먼저 삭제하세요.' : undefined
}

/** 같은 이름이 두 도구에 있을 수 있어 Codex의 것은 표시한다. */
const labelOf = (item: Item): string => (isCodex(item.id) ? `${item.name} (Codex)` : item.name)

const sameFolder = async (a: string, b: string): Promise<boolean> => {
  const [one, other] = await Promise.all([a, b].map((path) => realpath(path).catch(() => path)))
  return one!.toLowerCase() === other!.toLowerCase()
}
