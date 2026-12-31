import { argumentsOf, type CliAction, type Manager, type Package } from '../../shared/clis'
import type { CliResult } from '../run-program'
import { isObject } from '../safety/config-file'
import type { Programs } from './programs'

export interface InstalledPackage {
  manager: Manager
  id: string
  version: string
  /** 새 버전이 있으면 그 버전 */
  latest?: string
}

/** `winget`의 출력은 Windows 언어마다 달라, 제목은 읽지 않고 패키지 이름과 버전의 모양으로 찾는다. */
export function parseWinget(text: string): InstalledPackage[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const found = /\s([\w+-]+(?:\.[\w+-]+)+)\s+((?:[<>] )?\d\S*)(?: \([^)]*\))?(?:\s+(\d\S*))?(?:\s|$)/.exec(line)
    return found ? [{ manager: 'winget' as const, id: found[1]!, version: found[2]!, latest: found[3] }] : []
  })
}

export function parseNpm(text: string): InstalledPackage[] {
  const data: unknown = JSON.parse(text)
  const all = isObject(data) && isObject(data['dependencies']) ? data['dependencies'] : {}
  return Object.entries(all).flatMap(([id, one]) =>
    isObject(one) && typeof one['version'] === 'string' ? [{ manager: 'npm' as const, id, version: one['version'] }] : []
  )
}

/** npm으로 설치한 것 가운데 새 버전이 나온 것. 인터넷에 묻는다. */
export async function outdatedNpm(programs: Programs): Promise<Record<string, string>> {
  const path = await programs.find('npm')
  if (!path) return {}
  // 새 버전이 있으면 1로 끝난다.
  const { stdout } = await programs.run(path, ['outdated', '--global', '--json'], 2)
  const data: unknown = JSON.parse(stdout.trim() || '{}')
  if (!isObject(data) || isObject(data['error'])) throw new Error('npm에서 새 버전을 확인하지 못했습니다.')
  return Object.fromEntries(
    Object.entries(data).flatMap(([id, one]) => (isObject(one) && typeof one['latest'] === 'string' && one['latest'] !== one['current'] ? [[id, one['latest']]] : []))
  )
}

/** 설치된 패키지 전부. 한쪽을 읽지 못해도 다른 쪽은 돌려준다. */
export async function installedPackages(programs: Programs): Promise<{ packages: InstalledPackage[]; problems: string[] }> {
  const problems: string[] = []
  const read = async (manager: Manager, args: string[], parse: (text: string) => InstalledPackage[]) => {
    const path = await programs.find(manager)
    if (!path) return []
    try {
      const result = await programs.run(path, args, 2)
      // npm은 관계없는 패키지에 문제가 있어도 1로 끝나므로, 읽을 수 있으면 쓴다.
      if (result.code === 0 || manager === 'npm') return parse(result.stdout)
    } catch {
      // 아래에서 알린다.
    }
    problems.push(`${manager} 목록을 읽지 못해, ${manager}으로 설치한 것을 알 수 없습니다.`)
    return []
  }
  const lists = await Promise.all([
    read('winget', ['list', '--source', 'winget', '--accept-source-agreements', '--disable-interactivity'], parseWinget),
    read('npm', ['ls', '--global', '--depth', '0', '--json'], parseNpm)
  ])
  return { packages: lists.flat(), problems }
}

const PACKAGE_IDS: Record<Manager, RegExp> = {
  winget: /^[\w+-]+(\.[\w+-]+)+$/,
  npm: /^(@[a-z\d][\w.-]*\/)?[a-z\d][\w.-]*$/i
}
const HOW_TO_GET: Record<Manager, string> = {
  winget: "Microsoft Store에서 '앱 설치 관리자'를 설치하세요.",
  npm: 'node를 먼저 설치하세요.'
}

async function pathOf(programs: Programs, manager: Manager): Promise<string> {
  const path = await programs.find(manager)
  if (!path) throw new Error(`이 PC에 ${manager}이 없습니다. ${HOW_TO_GET[manager]}`)
  return path
}

/** 직접 추가하는 패키지가 실제로 있는지 확인한다. 설치하지는 않는다. */
export async function checkPackage(programs: Programs, { manager, id }: Package): Promise<void> {
  if (!PACKAGE_IDS[manager].test(id)) {
    throw new Error(`${manager} 패키지 이름이 올바르지 않습니다. 예: ${manager === 'winget' ? 'Gyan.FFmpeg' : 'typescript'}`)
  }
  const args = manager === 'winget' ? ['show', '--id', id, '--exact', '--source', 'winget', '--accept-source-agreements', '--disable-interactivity'] : ['view', id, 'name']
  const result = await programs.run(await pathOf(programs, manager), args)
  if (result.code !== 0) throw new Error(`${manager}에서 ${id} 패키지를 찾지 못했습니다. 이름의 대소문자까지 확인하세요.`)
}

/** 관리자 권한이 필요하면 Windows가 직접 묻는다. 내려받는 시간이 있어 오래 기다린다. */
export async function change(programs: Programs, action: CliAction, target: Package): Promise<void> {
  const result = await programs.run(await pathOf(programs, target.manager), argumentsOf(action, target), 30)
  if (result.code === 0) return
  const reason = reasonOf(target.manager, result)
  throw new Error(`${target.manager}이 ${{ install: '설치하지', remove: '삭제하지', update: '업데이트하지' }[action]} 못했습니다.${reason && ` ${target.manager}의 답: ${reason}`}`)
}

function reasonOf(manager: Manager, { stdout, stderr }: CliResult): string {
  // winget은 마지막 줄에, npm은 `npm error`로 시작하는 줄에 이유를 적는다.
  const lines = (manager === 'npm' ? stderr : stdout).split(/[\r\n]+/).map((line) => line.trim())
  const reason = manager === 'npm'
    ? lines.map((line) => /^npm error (?!code |A complete log)(.+)/.exec(line)?.[1]).find(Boolean)
    : lines.findLast((line) => /\p{L}{2}/u.test(line))
  return (reason ?? '').slice(0, 200)
}
