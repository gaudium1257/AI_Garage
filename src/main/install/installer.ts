import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { InstallChoice, InstallPreview, InstallResult, Inspection, RepoInfo } from '../../shared/install'
import type { Inventory } from '../../shared/items'
import { skillsOf } from '../claude/plugins'
import { mcpFinder } from '../cli/needs'
import { findOnPath } from '../on-path'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'
import type { AvailablePlugin, ToolModule } from '../tool-module'
import type { GitHub, RepoAddress } from './github'
import type { Pasted } from './pasted'
import { pluginContent, remoteSource } from './plugin-content'
import { fingerprint, type SkillRecord, type SkillRecords } from './records'
import { filesIn, findSkills, mentionedTools, risksOf, sizeOf, type FoundSkill } from './scan'

interface PluginChoice {
  entry: JsonObject
  marketplace: string
}

interface Session {
  token: string
  /** 새로 받은 것을 두는 임시 폴더 */
  folder: string
  root: string
  /** 주소로 받았을 때만 있다. 등록된 마켓플레이스에서 고른 것이면 없다. */
  from?: { address: RepoAddress; repo: RepoInfo; sha: string }
  skippedLinks: string[]
  choices: InstallChoice[]
  skills: Map<string, FoundSkill>
  plugins: Map<string, PluginChoice>
}

/** 깃허브 주소의 내용을 임시 폴더에 받아 보여 주고, 고른 것을 설치한다. */
export class Installer {
  private session: Session | undefined
  /** 설치가 끝나지 않아 다른 것을 살펴봐도 남겨 두는 것과, 그 안에서 설치 중인 개수 */
  private readonly kept = new Map<string, { session: Session; count: number }>()

  constructor(
    private readonly tool: ToolModule,
    private readonly github: GitHub,
    private readonly records: SkillRecords,
    /** 이 앱만 쓰는 임시 폴더. 비울 때 폴더째 지운다. */
    private readonly temporary: string
  ) {}

  /** 이름을 함께 넘기면 그것을 바로 살펴보게 한다. */
  async inspect(address: RepoAddress, wanted: Pick<Pasted, 'skill' | 'plugin'> = {}): Promise<Inspection> {
    const [repo, sha] = await Promise.all([this.github.info(address), this.github.commit(address)])
    await mkdir(this.temporary, { recursive: true })
    const folder = await mkdtemp(join(this.temporary, 'repo-'))
    try {
      const root = join(folder, 'repo')
      const skippedLinks = await this.github.download(address, sha, root)
      const session: Session = {
        token: randomUUID(), folder, root, from: { address, repo, sha }, skippedLinks,
        choices: [], skills: new Map(), plugins: new Map()
      }
      // 폴더 주소나 스킬 이름을 넣었으면 플러그인이 아니라 스킬을 원하는 것이다.
      if (address.path || wanted.skill || !(await addPlugins(session))) await addSkills(session, address, repo)
      if (session.choices.length === 0) {
        throw new Error('이 주소에는 설치할 수 있는 스킬(SKILL.md)이나 플러그인 목록이 없습니다.')
      }
      await this.replace(session)
      return { token: session.token, repo, choices: session.choices, ...pickOf(session.choices, wanted) }
    } catch (error) {
      await rm(folder, { recursive: true, force: true })
      throw error
    }
  }

  /** 마켓플레이스에서 고른 플러그인을 연다. 이름만으로 설치할 수 없는 것은 그 저장소를 받아 찾는다. */
  async open(plugin: AvailablePlugin): Promise<Inspection> {
    const place = remoteSource(plugin.entry) ?? (plugin.local && remoteSource({ source: plugin.local.source }))
    if (!plugin.local) {
      if (!place) throw new Error('이 플러그인은 앱에서 설치할 수 없습니다. Claude Code의 /plugin에서 찾아보세요.')
      return this.inspect({ owner: place.owner, repo: place.repo }, { plugin: plugin.name })
    }
    await mkdir(this.temporary, { recursive: true })
    const key = `plugin:${plugin.id}`
    const choice: InstallChoice = { key, kind: 'plugin', name: plugin.name, description: plugin.description }
    const session: Session = {
      token: randomUUID(), folder: await mkdtemp(join(this.temporary, 'repo-')), root: plugin.local.root, skippedLinks: [],
      choices: [choice], skills: new Map(), plugins: new Map([[key, { entry: plugin.entry, marketplace: plugin.marketplace }]])
    }
    await this.replace(session)
    const repo = place && (await this.github.info(place).catch(() => undefined))
    return { token: session.token, repo, choices: session.choices, pick: key }
  }

  private async replace(session: Session): Promise<void> {
    const previous = this.session
    this.session = session
    if (previous && !this.kept.has(previous.token)) await rm(previous.folder, { recursive: true, force: true })
  }

  /** 설치를 누른 것은 차례를 기다리는 동안 지우지 않는다. */
  keep(token: string): void {
    this.kept.set(token, { session: this.current(token), count: (this.kept.get(token)?.count ?? 0) + 1 })
  }

  async release(token: string): Promise<void> {
    const kept = this.kept.get(token)
    if (!kept || --kept.count > 0) return
    this.kept.delete(token)
    const { session } = kept
    if (session !== this.session) await rm(session.folder, { recursive: true, force: true })
  }

  async preview(token: string, key: string, inventory: Inventory): Promise<InstallPreview> {
    const session = this.current(token)
    const choice = choiceOf(session, key)
    return choice.kind === 'skill'
      ? this.previewSkill(session, choice, inventory)
      : this.previewPlugin(session, choice, inventory)
  }

  async install(token: string, key: string, inventory: Inventory, approval?: string): Promise<InstallResult> {
    const session = this.current(token)
    const choice = choiceOf(session, key)
    const conflict = conflictOf(choice, inventory)
    if (conflict) throw new Error(conflict)
    if (choice.kind === 'plugin') {
      const { marketplace, entry } = session.plugins.get(key)!
      const command = session.from
        ? await this.tool.installPlugin(sourceOf(session.from), marketplace, choice.name, approval)
        : await this.tool.installAvailable(marketplace, choice.name, entry, approval)
      return command ? { status: 'needs-approval', ...command } : { status: 'installed', name: choice.name }
    }
    const { folder, record } = (await this.skill(token, key))!
    // 기록을 먼저 남긴다. 설치에 실패하면 지운다.
    await this.records.set(choice.name, record)
    try {
      await this.tool.installSkill(folder, choice.name)
    } catch (error) {
      await this.records.set(choice.name, undefined)
      throw error
    }
    return { status: 'installed', name: choice.name }
  }

  /** 받아 둔 스킬과 그 출처. 플러그인이면 없다. */
  async skill(token: string, key: string): Promise<{ name: string; folder: string; record: SkillRecord } | undefined> {
    const session = this.current(token)
    const skill = session.skills.get(key)
    if (!skill || !session.from) return undefined
    const { address, repo: { owner, repo }, sha } = session.from
    return {
      name: choiceOf(session, key).name, folder: skill.folder,
      record: { owner, repo, ref: address.ref, path: skill.path, sha, files: await fingerprint(skill.folder) }
    }
  }

  /** 받아 둔 임시 파일을 지운다. */
  async dispose(): Promise<void> {
    this.session = undefined
    this.kept.clear()
    await rm(this.temporary, { recursive: true, force: true })
  }

  private current(token: string): Session {
    const session = this.session?.token === token ? this.session : this.kept.get(token)?.session
    if (!session) throw new Error('받아 둔 내용이 없습니다. 주소를 다시 확인하세요.')
    return session
  }

  private async previewSkill(session: Session, choice: InstallChoice, inventory: Inventory): Promise<InstallPreview> {
    const skill = session.skills.get(choice.key)!
    const files = await filesIn(skill.folder)
    const inside = session.skippedLinks.filter((link) => !skill.path || link.startsWith(`${skill.path}/`))
    return {
      choice,
      files: files.length,
      bytes: await sizeOf(skill.folder, files),
      risks: await risksOf(skill.folder, files),
      missing: await missingIn([join(skill.folder, 'SKILL.md')], inventory),
      warnings: [
        ...(skill.problem ? [skill.problem] : []),
        ...(inside.length > 0 ? [`다른 파일을 가리키는 링크는 설치하지 않습니다: ${inside.join(', ')}`] : [])
      ],
      conflict: conflictOf(choice, inventory)
    }
  }

  private async previewPlugin(session: Session, choice: InstallChoice, inventory: Inventory): Promise<InstallPreview> {
    const { entry } = session.plugins.get(choice.key)!
    const conflict = conflictOf(choice, inventory)
    const { folder, warning, risk } = await pluginContent(this.github, entry, session.root, session.folder)
    const risks = risk ? [risk] : []
    if (!folder) return { choice, files: 0, bytes: 0, risks, missing: [], warnings: warning ? [warning] : [], conflict }
    const files = await filesIn(folder)
    const manifest = await readConfig(join(folder, '.claude-plugin', 'plugin.json')).catch((): JsonObject => ({}))
    const skills = await skillsOf(folder, choice.name, manifest, entry)
    return {
      choice,
      files: files.length,
      bytes: await sizeOf(folder, files),
      risks: [...risks, ...(await risksOf(folder, files, [entry, manifest]))],
      missing: await missingIn(skills.map((skill) => join(skill.folder, 'SKILL.md')), inventory),
      warnings: warning ? [warning] : [],
      conflict
    }
  }
}

const sourceOf = ({ address, repo }: NonNullable<Session['from']>): string =>
  `${repo.owner}/${repo.repo}${address.ref ? `@${address.ref}` : ''}`

async function addPlugins(session: Session): Promise<boolean> {
  const catalog = await readConfig(join(session.root, '.claude-plugin', 'marketplace.json')).catch(() => null)
  const marketplace = catalog?.['name']
  const plugins: unknown[] = Array.isArray(catalog?.['plugins']) ? catalog['plugins'] : []
  if (typeof marketplace !== 'string') return false
  for (const entry of plugins) {
    if (!isObject(entry) || typeof entry['name'] !== 'string') continue
    const key = `plugin:${entry['name']}@${marketplace}`
    const description = typeof entry['description'] === 'string' ? entry['description'] : ''
    session.choices.push({ key, kind: 'plugin', name: entry['name'], description })
    session.plugins.set(key, { entry, marketplace })
  }
  return session.choices.length > 0
}

async function addSkills(session: Session, address: RepoAddress, repo: RepoInfo): Promise<void> {
  const start = resolve(session.root, address.path ?? '.')
  const name = address.path?.split('/').at(-1) ?? repo.repo
  const found = await findSkills(start, name).catch(() => [])
  for (const skill of found) {
    const path = [address.path, skill.path].filter(Boolean).join('/')
    const key = `skill:${path}`
    session.choices.push({ key, kind: 'skill', name: skill.name, description: skill.description })
    session.skills.set(key, { ...skill, path })
  }
}

/** 찾던 이름이 있으면 그것을, 없으면 하나뿐인 것을 고른다. */
function pickOf(choices: InstallChoice[], { skill, plugin }: Pick<Pasted, 'skill' | 'plugin'>): Pick<Inspection, 'pick' | 'note'> {
  const [kind, name] = skill ? (['skill', skill] as const) : (['plugin', plugin] as const)
  if (name) {
    const same = choices.find((choice) => choice.kind === kind && choice.name.toLowerCase() === name.toLowerCase())
    if (same) return { pick: same.key }
    const what = kind === 'skill' || choices.some((choice) => choice.kind === kind)
      ? '아래에서 설치할 것을 고르세요.'
      : '플러그인 목록이 없는 저장소라 스킬만 설치할 수 있습니다.'
    return { note: `저장소에 이름이 ${name}인 ${kind === 'skill' ? '스킬' : '플러그인'}이 없습니다. ${what}` }
  }
  return { pick: choices.length === 1 ? choices[0]!.key : undefined }
}

function choiceOf(session: Session, key: string): InstallChoice {
  const choice = session.choices.find((one) => one.key === key)
  if (!choice) throw new Error('고른 항목을 찾지 못했습니다.')
  return choice
}

/** 이름이 같은 것이 있으면 설치하지 않는다. Windows의 폴더 이름은 대소문자를 구분하지 않는다. */
function conflictOf(choice: InstallChoice, inventory: Inventory): string | undefined {
  if (inventory.problems.some((problem) => problem.kind === choice.kind)) {
    return '설치된 목록을 읽지 못해 이름이 겹치는지 확인할 수 없습니다.'
  }
  const same = (id: string) => id.toLowerCase() === choice.name.toLowerCase()
  const exists = inventory.items.some((item) =>
    choice.kind === 'skill'
      ? item.id.startsWith('skill:') && !item.partOf && same(item.id.slice('skill:'.length))
      : item.id.split('#')[0]!.toLowerCase() === choice.key.toLowerCase()
  )
  const kind = choice.kind === 'skill' ? '스킬' : '플러그인'
  return exists ? `이름이 같은 ${kind}이 이미 설치되어 있습니다. 기존 것을 먼저 삭제하세요.` : undefined
}

async function missingIn(files: string[], inventory: Inventory): Promise<string[]> {
  const texts = await Promise.all(files.map((file) => readFile(file, 'utf8').catch(() => '')))
  const { cli, mcp } = mentionedTools(texts.join('\n'))
  const missing: string[] = []
  for (const name of cli) if (!(await findOnPath(name))) missing.push(name)
  const known = mcpFinder(inventory.items)
  return [...missing, ...mcp.filter((name) => !known(name)).map((name) => `${name} (MCP)`)]
}
