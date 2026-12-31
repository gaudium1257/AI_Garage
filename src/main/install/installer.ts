import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { InstallChoice, InstallPreview, InstallResult, Inspection, RepoInfo, Risk } from '../../shared/install'
import type { Inventory } from '../../shared/items'
import { isInside, skillsOf } from '../claude/plugins'
import { findOnPath } from '../on-path'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'
import type { ToolModule } from '../tool-module'
import { parseAddress, type GitHub, type RepoAddress } from './github'
import { fingerprint, type SkillRecords } from './records'
import { filesIn, findSkills, mentionedTools, risksOf, sizeOf, type FoundSkill } from './scan'

interface PluginChoice {
  entry: JsonObject
  marketplace: string
}

interface Session {
  token: string
  folder: string
  root: string
  address: RepoAddress
  repo: RepoInfo
  sha: string
  skippedLinks: string[]
  choices: InstallChoice[]
  skills: Map<string, FoundSkill>
  plugins: Map<string, PluginChoice>
}

/** 깃허브 주소의 내용을 임시 폴더에 받아 보여 주고, 고른 것을 설치한다. */
export class Installer {
  private session: Session | undefined

  constructor(
    private readonly tool: ToolModule,
    private readonly github: GitHub,
    private readonly records: SkillRecords,
    /** 이 앱만 쓰는 임시 폴더. 비울 때 폴더째 지운다. */
    private readonly temporary: string
  ) {}

  async inspect(input: string): Promise<Inspection> {
    const address = parseAddress(input)
    const [repo, sha] = await Promise.all([this.github.info(address), this.github.commit(address)])
    await mkdir(this.temporary, { recursive: true })
    const folder = await mkdtemp(join(this.temporary, 'repo-'))
    try {
      const root = join(folder, 'repo')
      const skippedLinks = await this.github.download(address, sha, root)
      const session: Session = {
        token: randomUUID(), folder, root, address, repo, sha, skippedLinks,
        choices: [], skills: new Map(), plugins: new Map()
      }
      // 폴더 주소를 넣었으면 그 폴더의 스킬을 원하는 것이다.
      if (address.path || !(await addPlugins(session))) await addSkills(session)
      if (session.choices.length === 0) {
        throw new Error('이 주소에는 설치할 수 있는 스킬(SKILL.md)이나 플러그인 목록이 없습니다.')
      }
      const previous = this.session?.folder
      this.session = session
      if (previous) await rm(previous, { recursive: true, force: true })
      return { token: session.token, repo, choices: session.choices }
    } catch (error) {
      await rm(folder, { recursive: true, force: true })
      throw error
    }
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
      const { owner, repo } = session.repo
      const source = `${owner}/${repo}${session.address.ref ? `@${session.address.ref}` : ''}`
      const command = await this.tool.installPlugin(source, session.plugins.get(key)!.marketplace, choice.name, approval)
      return command ? { status: 'needs-approval', ...command } : { status: 'installed', name: choice.name }
    }
    const skill = session.skills.get(key)!
    const { owner, repo } = session.repo
    // 기록을 먼저 남긴다. 설치에 실패하면 지운다.
    await this.records.set(choice.name, {
      owner, repo, ref: session.address.ref, path: skill.path, sha: session.sha, files: await fingerprint(skill.folder)
    })
    try {
      await this.tool.installSkill(skill.folder, choice.name)
    } catch (error) {
      await this.records.set(choice.name, undefined)
      throw error
    }
    return { status: 'installed', name: choice.name }
  }

  /** 받아 둔 임시 파일을 지운다. */
  async dispose(): Promise<void> {
    this.session = undefined
    await rm(this.temporary, { recursive: true, force: true })
  }

  private current(token: string): Session {
    if (this.session?.token !== token) throw new Error('받아 둔 내용이 없습니다. 주소를 다시 확인하세요.')
    return this.session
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
    const { folder, warning, risk } = await this.pluginFolder(session, entry)
    const risks: Risk[] = risk ? [risk] : []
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

  /** 플러그인의 실제 내용이 있는 폴더. 다른 저장소에 있으면 그것도 임시 폴더에 받는다. */
  private async pluginFolder(
    session: Session,
    entry: JsonObject
  ): Promise<{ folder?: string; warning?: string; risk?: Risk }> {
    const source = entry['source']
    if (typeof source === 'string') {
      const folder = resolve(session.root, source)
      return isInside(session.root, folder) ? { folder } : { warning: '플러그인의 위치가 저장소 밖을 가리킵니다.' }
    }
    if (isObject(source)) {
      if (source['source'] === 'command') {
        return { risk: { label: '설치할 때 실행되는 명령', names: [String(source['command'])] } }
      }
      const where = source['repo'] ?? source['url']
      if (['github', 'url', 'git-subdir'].includes(String(source['source'])) && typeof where === 'string') {
        const address = tryParse(where)
        if (address) {
          const pinned = source['sha'] ?? source['ref']
          const sha = await this.github.commit({ ...address, ref: typeof pinned === 'string' ? pinned : undefined })
          const root = join(session.folder, sha)
          await this.github.download(address, sha, root)
          const folder = resolve(root, typeof source['path'] === 'string' ? source['path'] : '.')
          if (isInside(root, folder)) return { folder }
        }
      }
    }
    return { warning: '깃허브 밖에서 받아 오는 플러그인이라 내용을 미리 확인하지 못했습니다. 믿을 수 있는 곳인지 직접 확인하세요.' }
  }
}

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

async function addSkills(session: Session): Promise<void> {
  const start = resolve(session.root, session.address.path ?? '.')
  const name = session.address.path?.split('/').at(-1) ?? session.repo.repo
  const found = await findSkills(start, name).catch(() => [])
  for (const skill of found) {
    const path = [session.address.path, skill.path].filter(Boolean).join('/')
    const key = `skill:${path}`
    session.choices.push({ key, kind: 'skill', name: skill.name, description: skill.description })
    session.skills.set(key, { ...skill, path })
  }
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
  const servers = new Set(inventory.items.filter((item) => item.kind === 'mcp').map((item) => normal(item.name)))
  // 플러그인의 MCP는 `plugin_플러그인_서버`처럼 적힌다.
  const known = (name: string) => [...servers].some((server) => normal(name).endsWith(server))
  return [...missing, ...mcp.filter((name) => !known(name)).map((name) => `${name} (MCP)`)]
}

const normal = (name: string): string => name.toLowerCase().replace(/[^a-z\d]/g, '_')

function tryParse(where: string): RepoAddress | undefined {
  try {
    return parseAddress(where)
  } catch {
    return undefined
  }
}
