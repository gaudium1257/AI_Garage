import { runningKey, type Cli, type CliAction, type CliReport, type Need, type Package, type Running } from '../../shared/clis'
import type { Item } from '../../shared/items'
import { KNOWN, knownCli, mainName } from './catalog'
import { change, checkPackage, installedPackages, isNewer, type InstalledPackage } from './managers'
import { checkCommand, Needs } from './needs'
import { atomicWrite } from '../safety/atomic-write'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'
import type { Programs } from './programs'

const DAY = 24 * 60 * 60 * 1000

type Listed = Awaited<ReturnType<typeof installedPackages>>

/** 터미널 프로그램의 목록. AI 도구의 설정과는 관계없다. */
export class Clis {
  private readonly needs: Needs
  /** 설치하거나 지우거나 업데이트하는 중인 패키지 */
  private readonly changing = new Set<string>()
  /** npm은 여러 개를 한꺼번에 바꾸면 서로 망가뜨릴 수 있어, node를 바꾸는 일까지 한 줄로 세운다. */
  private npmLine: Promise<unknown> = Promise.resolve()
  /** 마지막으로 읽은 패키지 목록. 설치하거나 지우면 버린다. */
  private listed?: Listed
  private listing?: Promise<Listed>

  constructor(
    needsFile: string,
    /** 직접 추가한 것의 목록 */
    private readonly file: string,
    /** npm에 새 버전을 물은 때와 답 */
    private readonly updatesFile: string,
    private readonly programs: Programs,
    private readonly isOnline: () => boolean
  ) {
    this.needs = new Needs(needsFile, programs)
  }

  needsOf(items: Item[]): Promise<Record<string, Need[]>> {
    return this.needs.of(items)
  }

  /** `quick`이면 몇 초 걸리는 `winget`과 `npm`에 새로 묻지 않고, 읽어 둔 것이 있으면 쓴다. */
  async report(items: Item[], quick: boolean, checkNow = false): Promise<CliReport> {
    const [needs, listed] = await Promise.all([this.needs.of(items), quick ? this.listed : this.readPackages(checkNow)])
    const { packages, problems } = listed ?? { packages: [], problems: [] }
    const used = Object.values(needs).flat().filter((need) => need.kind === 'cli').map((need) => need.name)
    const added = await this.added()
    const names = [...new Set([...KNOWN.filter((one) => one.main).map((one) => one.command), ...Object.keys(added), ...used.sort()])]
    return { clis: await Promise.all(names.map((name) => this.look(name, packages, added[name]))), needs, problems, complete: listed !== undefined }
  }

  /** 겹쳐 물으면 한 번만 읽는다. */
  private readPackages(checkNow = false): Promise<Listed> {
    const listing = (!checkNow && this.listing) || this.listPackages(checkNow)
    this.listing = listing
    return listing.then((listed) => {
      // 읽는 사이에 무언가를 설치하거나 지웠으면 남겨 두지 않는다.
      if (this.listing === listing) {
        this.listed = listed
        this.listing = undefined
      }
      return listed
    })
  }

  private async listPackages(checkNow: boolean): Promise<Listed> {
    const listed = await installedPackages(this.programs)
    // 앱이 다루는 것만 묻는다. 다른 패키지의 이름은 밖으로 보내지 않는다.
    const known = new Set([...KNOWN.flatMap((one) => one.packages), ...Object.values(await this.added())].filter((one) => one.manager === 'npm').map((one) => one.id))
    const latest = await this.latestNpm(listed.packages.filter((one) => one.manager === 'npm' && known.has(one.id)).map((one) => one.id), checkNow)
    const packages = listed.packages.map((one) => {
      const version = one.manager === 'npm' ? latest[one.id] : undefined
      return version && isNewer(version, one.version) ? { ...one, latest: version } : one
    })
    return { ...listed, packages }
  }

  /** npm 저장소에는 하루에 한 번만 묻는다. 묻지 못한 것은 전에 받은 답을 쓴다. */
  private async latestNpm(ids: string[], checkNow: boolean): Promise<Record<string, string>> {
    const saved = await readConfig(this.updatesFile).catch((): JsonObject => ({}))
    const known = isObject(saved['npm']) ? (saved['npm'] as Record<string, string>) : {}
    const age = Date.now() - Date.parse(String(saved['at']))
    const fresh = !checkNow && age >= 0 && age < DAY
    const wanted = ids.filter((id) => !fresh || !Object.hasOwn(known, id))
    if (wanted.length === 0 || !this.isOnline()) return known
    const answers = await Promise.all(wanted.map(async (id) => [id, await this.programs.latest(id).catch(() => undefined)] as const))
    const npm = { ...known, ...(Object.fromEntries(answers.filter(([, version]) => version)) as Record<string, string>) }
    await atomicWrite(this.updatesFile, JSON.stringify({ at: fresh ? saved['at'] : new Date().toISOString(), npm }, null, 2) + '\n').catch(() => undefined)
    return npm
  }

  setNeed(itemId: string, name: string, needed: boolean): Promise<void> {
    return this.needs.set(itemId, needed ? mainName(checkCommand(name)) : name, needed)
  }

  /**
   * 사용자가 확인한 패키지(`shown`)를 설치하거나 지우거나 업데이트하고, 명령어가 생겼는지 본다. 돌려주는 글은 더 알려 줄 것.
   * 여러 개를 함께 할 수 있다. winget은 내려받기를 함께 하고, 설치는 스스로 차례를 지킨다.
   */
  async change(command: string, action: CliAction, shown: Package): Promise<string> {
    const key = `${shown.manager}:${shown.id}`
    if (this.changing.has(key)) throw new Error(`${command}은(는) 이미 설치하거나 삭제하는 중입니다. 끝난 뒤에 다시 누르세요.`)
    this.changing.add(key)
    try {
      // 이미 있는 것을 바꾸려면 어떻게 설치했는지 알아야 하지만, 설치할 때는 명령어가 없는 것만 보면 된다.
      const { packages } = action !== 'install' ? (this.listed ?? (await this.readPackages())) : { packages: [] }
      const extra = (await this.added())[command]
      const now = await this.look(command, packages, extra)
      if (action === 'install' && now.installed) throw new Error(`${command}은(는) 이미 설치되어 있습니다. 목록을 새로 고치세요.`)
      if (action !== 'install' && command === 'claude') {
        throw new Error('AI Garage가 설정을 바꿀 때 쓰는 프로그램이라 여기서 바꾸지 않습니다. 업데이트는 Claude Code를 모두 닫고 터미널에서 claude update로 하세요.')
      }
      if (!now.package || (action !== 'install' && !now.managed)) {
        throw new Error(action === 'install' ? `${command}의 설치 방법을 모릅니다. 직접 추가에서 패키지 이름을 알려 주세요.` : 'winget이나 npm으로 설치한 것이 아니라서 앱에서 바꿀 수 없습니다.')
      }
      if (action === 'update' && !now.latest) throw new Error('새 버전이 없습니다. 목록을 새로 고치세요.')
      if (now.package.manager !== shown.manager || now.package.id !== shown.id) {
        throw new Error('확인한 뒤에 설치 방법이 바뀌었습니다. 목록을 새로 고치고 다시 누르세요.')
      }
      const target = now.package
      const work = () => change(this.programs, action, target)
      try {
        await (target.manager === 'npm' || command === 'node' ? this.inNpmLine(work) : work())
      } catch (error) {
        const blockers = action === 'update' ? await this.blockers(command).catch(() => []) : []
        if (blockers.length === 0) throw error
        const names = [...new Set(blockers.map((one) => one.name))].join(', ')
        throw new Error(`업데이트하는 사이에 ${command}을 쓰는 프로그램(${names})이 켜져 업데이트하지 못했을 수 있습니다. 클로드의 작업이 끝난 뒤에 다시 누르세요. ${(error as Error).message}`)
      } finally {
        this.listed = this.listing = undefined
      }
      await this.programs.refresh()
      const path = await this.programs.find(command)
      if (action === 'install') return path ? '' : 'PC를 다시 시작하면 명령어를 쓸 수 있습니다.'
      if (action === 'update') return ''
      return path ? '다른 방법으로 설치한 것이 남아 있어 명령어는 계속 쓸 수 있습니다.' : ''
    } finally {
      this.changing.delete(key)
    }
  }

  /** git은 쓰고 있는 프로그램이 하나라도 있으면 설치 파일이 업데이트를 취소한다. */
  async blockers(command: string): Promise<Running[]> {
    const path = command === 'git' ? await this.programs.find(command) : undefined
    return path ? this.programs.usingGit(path) : []
  }

  /** 사용자가 확인한 것만 닫는다. 확인하지 않은 것이 있으면 아무것도 닫지 않고 지금의 목록을 돌려준다. */
  async closeBlockers(command: string, shown: string[]): Promise<Running[]> {
    const known = new Set(shown)
    const now = await this.blockers(command).catch((error: unknown) => {
      // 확인 창에서도 읽지 못했으면 직접 닫았다고 보고 진행한다. 쓰고 있으면 설치 파일이 막는다.
      if (shown.length === 0) return []
      throw error
    })
    if (now.length === 0 || now.some((one) => !known.has(runningKey(one)))) return now
    await this.programs.close(now)
    const left = await this.blockers(command)
    const stuck = left.filter((one) => known.has(runningKey(one)))
    if (stuck.length > 0) throw new Error(`${[...new Set(stuck.map((one) => one.name))].join(', ')}을(를) 닫지 못했습니다. 직접 닫은 뒤에 다시 누르세요.`)
    return left
  }

  private inNpmLine(work: () => Promise<void>): Promise<void> {
    const result = this.npmLine.then(work)
    this.npmLine = result.catch(() => undefined)
    return result
  }

  /** 목록에 없는 프로그램을 더한다. 설치하지는 않는다. */
  async add(name: string, target: Package): Promise<void> {
    const command = checkCommand(name)
    if (knownCli(command)) throw new Error(`${mainName(command)}은(는) 이미 목록에 있는 프로그램입니다.`)
    const wanted = { manager: target.manager, id: target.id.trim() }
    await checkPackage(this.programs, wanted)
    await this.save({ ...(await this.added()), [command]: wanted })
  }

  /** 직접 추가한 것을 목록에서 뺀다. 프로그램은 지우지 않는다. */
  async drop(command: string): Promise<void> {
    const { [command]: _dropped, ...rest } = await this.added()
    await this.save(rest)
  }

  private save(added: Record<string, Package>): Promise<void> {
    return atomicWrite(this.file, JSON.stringify(added, null, 2) + '\n')
  }

  private async added(): Promise<Record<string, Package>> {
    const data = await readConfig(this.file).catch((): JsonObject => ({}))
    return Object.fromEntries(
      Object.entries(data).flatMap(([command, one]) =>
        isObject(one) && (one['manager'] === 'winget' || one['manager'] === 'npm') && typeof one['id'] === 'string'
          ? [[command, { manager: one['manager'], id: one['id'] }]]
          : []
      )
    )
  }

  private async look(command: string, packages: InstalledPackage[], added?: Package): Promise<Cli> {
    const known = knownCli(command) ?? (added && { command, about: '', packages: [added], installedAs: undefined, main: false, version: null })
    const path = await this.programs.find(command)
    // 아는 프로그램만 실행한다. 모르는 것은 버전을 묻는 인자를 받지 않고 창을 열 수도 있다.
    const version = path && known && known.version !== null ? await this.versionOf(path, known.version ?? '--version') : undefined
    const candidates = packages.filter(
      (one) => known?.packages.some((other) => other.manager === one.manager && other.id === one.id) || (one.manager === 'winget' && known?.installedAs?.test(one.id))
    )
    // 같은 프로그램이 둘이면 명령어로 실행되는 쪽만 관리한다. 버전이 다르면 다른 설치본이다.
    const own = candidates.find((one) => !version || sameVersion(one.version, version))
    const installed = path !== undefined || own !== undefined
    return {
      command,
      about: known?.about ?? '',
      group: known?.main ? 'main' : added ? 'added' : 'used',
      installed,
      version: version ?? own?.version,
      path,
      package: own ? { manager: own.manager, id: own.id } : installed ? undefined : await this.installable(known?.packages ?? []),
      managed: own !== undefined,
      latest: own?.latest
    }
  }

  /** 이 PC에 있는 것으로 설치할 수 있는 방법을 먼저 고른다. */
  private async installable(packages: Package[]): Promise<Package | undefined> {
    for (const one of packages) if (await this.programs.find(one.manager)) return one
    return packages[0]
  }

  private async versionOf(path: string, argument: string): Promise<string | undefined> {
    const result = await this.programs.run(path, [argument]).catch(() => undefined)
    // java는 버전을 오류 쪽으로 내보낸다.
    return result?.code === 0 ? /\d+(?:\.\d+)+[\w.+-]*/.exec(result.stdout || result.stderr)?.[0] : undefined
  }
}

/** 같은 버전도 뒷자리는 다르게 적는 일이 많아 앞의 두 자리만 본다. */
function sameVersion(a: string, b: string): boolean {
  const start = (version: string) => (version.match(/\d+/g) ?? []).slice(0, 2).join('.')
  return start(a) === start(b)
}
