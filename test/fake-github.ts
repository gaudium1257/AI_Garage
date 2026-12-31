import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { create } from 'tar'
import { GitHub } from '../src/main/install/github'
import { fakeHome } from './fake-home'

export interface FakeRepo {
  files: Record<string, string | object>
  links?: Record<string, string>
  sha?: string
  /** 예전 커밋의 파일 */
  old?: Record<string, Record<string, string | object>>
}

/** 인터넷 대신 메모리의 저장소로 답하는 깃허브. 답을 바꾸려면 `repos`를 고친다. */
export function fakeGitHub(repos: Record<string, FakeRepo>, searched = (_url: string) => Response.json({ total_count: 0, items: [] })): { github: GitHub; requests: string[] } {
  const requests: string[] = []
  const shaOf = (name: string) => repos[name]!.sha ?? 'a'.repeat(40)
  const github = new GitHub(async (url) => {
    requests.push(url)
    if (url.includes('/search/')) return searched(url)
    const name = /(?:repos|codeload\.github\.com|raw\.githubusercontent\.com)\/([^/]+\/[^/]+)/.exec(url)?.[1] ?? ''
    const repo = repos[name]
    if (!repo) return new Response('', { status: 404 })
    if (url.includes('/commits/')) return new Response(shaOf(name))
    if (url.includes('/git/trees/')) {
      const [sha = '', path = ''] = decodeURIComponent(url.split('/git/trees/')[1]!).split(':')
      const files = sha === shaOf(name) ? repo.files : (repo.old?.[sha] ?? {})
      const inside = Object.entries(files).filter(([file]) => file.startsWith(`${path}/`))
      return inside.length > 0 ? Response.json({ sha: JSON.stringify(inside) }) : new Response('', { status: 404 })
    }
    if (url.includes('raw.githubusercontent.com')) {
      const file = repo.files[url.split('/').slice(6).join('/')]
      return file === undefined ? new Response('', { status: 404 }) : Response.json(file)
    }
    if (!url.includes('codeload')) {
      return Response.json({
        full_name: name, stargazers_count: 12, pushed_at: '2026-12-01T00:00:00Z', license: { spdx_id: 'MIT' }
      })
    }
    const root = await fakeHome()
    for (const [path, content] of Object.entries(repo.files)) {
      const target = join(root, 'top', path)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, typeof content === 'string' ? content : JSON.stringify(content))
    }
    for (const [path, target] of Object.entries(repo.links ?? {})) {
      await symlink(target, join(root, 'top', path), 'junction')
    }
    await create({ cwd: root, file: join(root, 'out.tgz'), gzip: true }, ['top'])
    return new Response(await readFile(join(root, 'out.tgz')))
  })
  return { github, requests }
}
