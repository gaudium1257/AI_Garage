import type { Manager } from '../../shared/clis'
import { isObject } from '../safety/config-file'
import type { Programs } from './programs'

export interface InstalledPackage {
  manager: Manager
  id: string
  version: string
}

/** `winget`의 출력은 Windows 언어마다 달라, 제목은 읽지 않고 패키지 이름과 버전의 모양으로 찾는다. */
export function parseWinget(text: string): InstalledPackage[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const found = /\s([\w+-]+(?:\.[\w+-]+)+)\s+((?:[<>] )?\d\S*)(?:\s|$)/.exec(line)
    return found ? [{ manager: 'winget' as const, id: found[1]!, version: found[2]! }] : []
  })
}

export function parseNpm(text: string): InstalledPackage[] {
  const data: unknown = JSON.parse(text)
  const all = isObject(data) && isObject(data['dependencies']) ? data['dependencies'] : {}
  return Object.entries(all).flatMap(([id, one]) =>
    isObject(one) && typeof one['version'] === 'string' ? [{ manager: 'npm' as const, id, version: one['version'] }] : []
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
