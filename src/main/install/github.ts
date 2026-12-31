import { createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import { extract } from 'tar'
import type { Found, SkillHit } from '../../shared/explore'
import type { RepoInfo } from '../../shared/install'
import { isObject, type JsonObject } from '../safety/config-file'

export interface RepoAddress {
  owner: string
  repo: string
  ref?: string
  /** 저장소 안의 폴더 */
  path?: string
}

const MB = 1024 * 1024
const MAX_DOWNLOAD = 100 * MB
const LIMITS = { files: 20_000, bytes: 400 * MB }

/** `owner/repo`와 깃허브 주소를 받는다. 폴더 화면의 주소(`/tree/브랜치/폴더`)도 된다. */
export function parseAddress(input: string): RepoAddress {
  const text = input.trim().replace(/^git\+/, '')
  const rest = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i.exec(text)?.[1] ?? text
  const [owner = '', name = '', view, ref, ...folders] = rest
    .replace(/[?#].*$/, '')
    .split('/')
    .filter(Boolean)
    .map((part) => decode(part))
  const repo = name.replace(/\.git$/, '')
  if (!/^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(owner) || !/^[\w.-]+$/.test(repo) || /^\.+$/.test(repo)) {
    throw new Error('깃허브 저장소 주소를 넣어 주세요. 예: https://github.com/계정/저장소')
  }
  if (view !== 'tree' && view !== 'blob') return { owner, repo }
  if (!ref || !/^[\w.-]+$/.test(ref) || folders.includes('..')) throw new Error('주소의 브랜치나 폴더 이름을 읽지 못했습니다.')
  if (view === 'blob') folders.pop()
  return { owner, repo, ref, path: folders.join('/') || undefined }
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

function infoOf(data: JsonObject, owner = '', repo = ''): RepoInfo {
  const license = isObject(data['license']) ? data['license']['spdx_id'] : undefined
  const [realOwner = '', realRepo = ''] = String(data['full_name'] ?? '').split('/')
  const names = { owner: realOwner || owner, repo: realRepo || repo }
  return {
    ...names,
    url: `https://github.com/${names.owner}/${names.repo}`,
    stars: Number(data['stargazers_count'] ?? 0),
    updatedAt: String(data['pushed_at'] ?? ''),
    license: typeof license === 'string' && license !== 'NOASSERTION' ? license : undefined
  }
}

class NotFoundError extends Error {}

export class GitHub {
  constructor(private readonly fetch: (url: string, init?: RequestInit) => Promise<Response>) {}

  async info({ owner, repo }: RepoAddress): Promise<RepoInfo> {
    const data: unknown = await (await this.request(`https://api.github.com/repos/${owner}/${repo}`)).json()
    if (!isObject(data)) throw new Error('깃허브의 답이 예상과 다릅니다.')
    // 이름이 바뀐 저장소는 새 이름으로 답한다.
    return infoOf(data, owner, repo)
  }

  /** 저장소를 별이 많은 순서로 찾는다. 로그인하지 않으면 1분에 10번까지 된다. */
  async search(query: string): Promise<Found<SkillHit>> {
    const url = `https://api.github.com/search/repositories?${new URLSearchParams({ q: query, sort: 'stars', per_page: '30' })}`
    const response = await this.request(url).catch((error: unknown) => {
      throw error instanceof NotFoundError ? new Error('깃허브가 검색어를 이해하지 못했습니다. 짧은 단어로 다시 검색하세요.') : error
    })
    const data: unknown = await response.json()
    if (!isObject(data) || !Array.isArray(data['items'])) throw new Error('깃허브의 답이 예상과 다릅니다.')
    const hits = data['items'].filter(isObject).map((item) => ({
      ...infoOf(item),
      description: typeof item['description'] === 'string' ? item['description'] : ''
    }))
    return { hits, total: Number(data['total_count'] ?? hits.length) }
  }

  /** 미리 본 내용과 설치할 내용이 같도록 브랜치 대신 커밋 하나로 고정한다. */
  async commit({ owner, repo, ref = 'HEAD' }: RepoAddress): Promise<string> {
    const url = `https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(ref)}`
    const sha = (await (await this.request(url, 'application/vnd.github.sha')).text()).trim()
    if (!/^[\da-f]{40}$/.test(sha)) throw new Error('깃허브의 답이 예상과 다릅니다.')
    return sha
  }

  /** 저장소 안 폴더의 내용을 나타내는 지문. 폴더가 없으면 null */
  async tree({ owner, repo }: RepoAddress, sha: string, path: string): Promise<string | null> {
    const name = encodeURIComponent(`${sha}:${path}`)
    try {
      const data: unknown = await (await this.request(`https://api.github.com/repos/${owner}/${repo}/git/trees/${name}`)).json()
      return isObject(data) && typeof data['sha'] === 'string' ? data['sha'] : null
    } catch (error) {
      if (error instanceof NotFoundError) return null
      throw error
    }
  }

  /** 저장소의 JSON 파일 하나를 읽는다. 없거나 읽을 수 없으면 빈 값 */
  async json({ owner, repo, ref = 'HEAD', path }: RepoAddress, file: string): Promise<JsonObject> {
    const place = [path, file].filter(Boolean).join('/').split('/').map(encodeURIComponent).join('/')
    try {
      const url = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${place}`
      const data: unknown = await (await this.request(url)).json()
      return isObject(data) ? data : {}
    } catch (error) {
      if (error instanceof NotFoundError || error instanceof SyntaxError) return {}
      throw error
    }
  }

  /** 받은 파일은 풀기만 하고 아무것도 실행하지 않는다. 설치하지 않은 링크의 이름을 돌려준다. */
  async download({ owner, repo }: RepoAddress, sha: string, folder: string, limits: Partial<typeof LIMITS> = {}): Promise<string[]> {
    const max = { ...LIMITS, ...limits }
    const response = await this.request(`https://codeload.github.com/${owner}/${repo}/tar.gz/${sha}`)
    if (!response.body) throw new Error('깃허브에서 파일을 받지 못했습니다.')
    await mkdir(folder, { recursive: true })
    const archive = join(folder, '..', `${sha}.tar.gz`)
    try {
      let received = 0
      const limit = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          received += chunk.length
          done(received > MAX_DOWNLOAD ? tooBig() : null, chunk)
        }
      })
      await pipeline(Readable.fromWeb(response.body as ReadableStream), limit, createWriteStream(archive))

      const skipped: string[] = []
      let bytes = 0
      let files = 0
      await extract({
        file: archive,
        cwd: folder,
        strip: 1,
        // 링크는 폴더 밖을 가리킬 수 있어 풀지 않는다.
        filter: (path, entry) => {
          const type = 'type' in entry ? entry.type : undefined
          if (type === 'SymbolicLink' || type === 'Link') {
            skipped.push(path.split('/').slice(1).join('/'))
            return false
          }
          bytes += entry.size ?? 0
          files++
          return files <= max.files && bytes <= max.bytes
        }
      })
      if (files > max.files || bytes > max.bytes) throw tooBig()
      return skipped
    } finally {
      await rm(archive, { force: true })
    }
  }

  private async request(url: string, accept = 'application/vnd.github+json'): Promise<Response> {
    let response: Response
    try {
      response = await this.fetch(url, {
        headers: { Accept: accept, 'User-Agent': 'AI-Garage' },
        signal: AbortSignal.timeout(120_000)
      })
    } catch {
      throw new Error('깃허브에 연결하지 못했습니다. 인터넷 연결을 확인하세요.')
    }
    if (response.ok) return response
    if (response.status === 404 || response.status === 422) {
      throw new NotFoundError('저장소나 브랜치를 찾지 못했습니다. 주소를 확인하세요. 비공개 저장소는 지원하지 않습니다.')
    }
    if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0') {
      const reset = Number(response.headers.get('x-ratelimit-reset'))
      const when = reset ? `${new Date(reset * 1000).toLocaleTimeString('ko-KR', { timeStyle: 'short' })} 이후에` : '잠시 뒤'
      throw new Error(`깃허브 요청 한도를 넘었습니다. ${when} 다시 시도하세요.`)
    }
    throw new Error(`깃허브가 요청을 처리하지 못했습니다. (${response.status})`)
  }
}

const tooBig = () => new Error('저장소가 너무 커서 받지 않았습니다.')
