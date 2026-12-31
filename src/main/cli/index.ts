import type { Cli, CliReport, Need } from '../../shared/clis'
import type { Item } from '../../shared/items'
import { KNOWN, knownCli, mainName } from './catalog'
import { installedPackages, type InstalledPackage } from './managers'
import { checkCommand, Needs } from './needs'
import type { Programs } from './programs'

/** 터미널 프로그램의 목록. AI 도구의 설정과는 관계없다. */
export class Clis {
  private readonly needs: Needs

  constructor(
    file: string,
    private readonly programs: Programs
  ) {
    this.needs = new Needs(file, programs)
  }

  needsOf(items: Item[]): Promise<Record<string, Need[]>> {
    return this.needs.of(items)
  }

  /** `quick`이면 몇 초 걸리는 `winget`과 `npm`을 묻지 않는다. */
  async report(items: Item[], quick: boolean): Promise<CliReport> {
    const [needs, { packages, problems }] = await Promise.all([this.needs.of(items), quick ? { packages: [], problems: [] } : installedPackages(this.programs)])
    const used = Object.values(needs).flat().filter((need) => need.kind === 'cli').map((need) => need.name)
    const names = [...new Set([...KNOWN.filter((one) => one.main).map((one) => one.command), ...used.sort()])]
    return { clis: await Promise.all(names.map((name) => this.look(name, packages))), needs, problems, complete: !quick }
  }

  setNeed(itemId: string, name: string, needed: boolean): Promise<void> {
    return this.needs.set(itemId, needed ? mainName(checkCommand(name)) : name, needed)
  }

  private async look(command: string, packages: InstalledPackage[]): Promise<Cli> {
    const known = knownCli(command)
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
      group: known?.main ? 'main' : 'used',
      installed,
      version: version ?? own?.version,
      path,
      package: own ? { manager: own.manager, id: own.id } : installed ? undefined : known?.packages[0],
      managed: own !== undefined
    }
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
