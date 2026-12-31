import { join, resolve } from 'node:path'
import type { Risk } from '../../shared/install'
import { isInside } from '../claude/plugins'
import { isObject, type JsonObject } from '../safety/config-file'
import { parseAddress, type GitHub, type RepoAddress } from './github'

export interface PluginContent {
  folder?: string
  warning?: string
  risk?: Risk
}

/** 플러그인의 실제 내용이 있는 폴더. 다른 저장소에 있으면 `temporary` 아래에 받는다. */
export async function pluginContent(
  github: GitHub,
  entry: JsonObject,
  marketplaceRoot: string,
  temporary: string
): Promise<PluginContent> {
  const source = entry['source']
  if (typeof source === 'string') {
    const folder = resolve(marketplaceRoot, source)
    return isInside(marketplaceRoot, folder) ? { folder } : { warning: '플러그인의 위치가 저장소 밖을 가리킵니다.' }
  }
  if (isObject(source) && source['source'] === 'command') {
    return { risk: { label: '설치할 때 실행되는 명령', names: [String(source['command'])] } }
  }
  const remote = remoteSource(entry)
  if (remote) {
    const sha = await github.commit(remote)
    const root = join(temporary, sha)
    await github.download(remote, sha, root)
    const folder = resolve(root, remote.path ?? '.')
    if (isInside(root, folder)) return { folder }
  }
  return { warning: '깃허브 밖에서 받아 오는 플러그인이라 내용을 미리 확인하지 못했습니다. 믿을 수 있는 곳인지 직접 확인하세요.' }
}

/** 마켓플레이스와 다른 깃허브 저장소에 있는 플러그인의 주소. `ref`에는 고정된 커밋이 우선한다. */
export function remoteSource(entry: JsonObject): RepoAddress | undefined {
  const source = entry['source']
  if (!isObject(source) || !['github', 'url', 'git-subdir'].includes(String(source['source']))) return undefined
  const where = source['repo'] ?? source['url']
  if (typeof where !== 'string') return undefined
  const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
  try {
    const { owner, repo } = parseAddress(where)
    return { owner, repo, ref: text(source['sha']) ?? text(source['ref']), path: text(source['path']) }
  } catch {
    return undefined
  }
}
