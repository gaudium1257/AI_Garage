import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodexPaths } from '../src/main/codex/paths'
import { CodexRefusal, type WithCodex } from '../src/main/codex/server'
import type { JsonObject } from '../src/main/safety/config-file'

interface Config {
  mcp_servers?: Record<string, JsonObject>
  plugins?: Record<string, JsonObject>
  off?: string[]
}

export const codexPathsIn = (root: string): CodexPaths => ({
  settings: join(root, 'codex/config.toml'), skills: join(root, 'agents/skills'), oldSkills: join(root, 'codex/skills'), plugins: join(root, 'codex/plugins/cache')
})

/** 실제 `codex app-server` 0.180.0에서 확인한 대로 답한다. 설정은 TOML 대신 JSON으로 적는다. */
export function fakeCodex(root: string) {
  const paths = codexPathsIn(root)
  const control = { installed: true, ignore: false, linked: [] as string[] }
  const read = async () => JSON.parse(await readFile(paths.settings, 'utf8')) as Config
  const save = (config: Config) => writeFile(paths.settings, JSON.stringify(config))
  const withCodex: WithCodex = async (work) => {
    if (!control.installed) return null
    return work(async (method, params = {}) => {
      const config = await read().catch(() => {
        throw new CodexRefusal()
      })
      if (method === 'skills/list') {
        const skills: JsonObject[] = [{ name: 'imagegen', description: '', scope: 'system', enabled: true, pluginId: null, path: join(root, 'codex/skills/.system/imagegen/SKILL.md') }]
        const errors: JsonObject[] = []
        const files = [...(await Promise.all([paths.skills, paths.oldSkills].map(async (folder) => (await readdir(folder).catch((): string[] => [])).map((name) => join(folder, name))))).flat(), ...control.linked]
        for (const folder of files) {
          const path = join(folder, 'SKILL.md')
          const description = /^description: (.+)$/m.exec(await readFile(path, 'utf8'))?.[1]
          if (description) skills.push({ name: 'x', description, scope: 'user', pluginId: null, path, enabled: !config.off?.includes(path) })
          else errors.push({ path, message: 'missing field `description`' })
        }
        return { data: [{ cwd: '', skills, errors }] }
      }
      if (method === 'config/read') return { layers: [{ name: { type: 'system' }, config: {} }, { name: { type: 'user', profile: null }, config }] }
      if (method === 'plugin/installed') {
        const plugins = Object.entries(config.plugins ?? {}).map(([id, { enabled }]) => ({ id, name: id.split('@')[0], installed: true, enabled, localVersion: '1.0.0', interface: null }))
        return { marketplaces: [{ name: 'm', plugins }] }
      }
      if (control.ignore) return {}
      if (method === 'skills/config/write') {
        const others = (config.off ?? []).filter((path) => path !== params['path'])
        await save({ ...config, off: params['enabled'] ? others : [...others, String(params['path'])] })
      } else if (method === 'plugin/uninstall') {
        delete config.plugins![String(params['pluginId'])]
        await save(config)
      } else {
        const [, group, name, rest] = /^(\w+)\."([^"]+)"(\.enabled)?$/.exec(String(params['keyPath']))!
        const all = (config[group as 'plugins'] ??= {})
        if (rest) params['value'] === null ? delete all[name!]!['enabled'] : (all[name!]!['enabled'] = params['value'])
        else params['value'] === null ? delete all[name!] : (all[name!] = params['value'] as JsonObject)
        await save(config)
      }
      return {}
    })
  }
  return { paths, control, withCodex, config: read, reset: () => rm(join(root, 'codex'), { recursive: true }).then(() => mkdir(join(root, 'codex'))) }
}
