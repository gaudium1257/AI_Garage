import type { McpField, McpOption } from '../../shared/explore'
import { isObject, type JsonObject } from '../safety/config-file'

/** 설치 방법 하나와, 채운 값으로 Claude Code에 등록할 설정을 만드는 법 */
export interface McpWay {
  option: McpOption
  /** 실행에 필요한 프로그램 */
  program?: string
  build(values: Record<string, string>): JsonObject
}

type Values = Record<string, string>
/** 값이 없으면 빈 글자. 앞은 화면에, 뒤는 설정에 쓴다. */
interface Part {
  shown: string
  fields: McpField[]
  fill(values: Values): string
}

const list = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : [])
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** 레지스트리의 정보에서 이 앱이 설치할 수 있는 방법만 고른다. */
export function waysOf(server: JsonObject): McpWay[] {
  return [
    ...list(server['remotes']).map((remote, index) => remoteWay(`remote-${index}`, remote)),
    ...list(server['packages']).map((pack, index) => programWay(`package-${index}`, pack))
  ].filter((way) => way !== undefined)
}

function remoteWay(key: string, remote: JsonObject): McpWay | undefined {
  const type = remote['type'] === 'streamable-http' ? 'http' : remote['type']
  if ((type !== 'http' && type !== 'sse') || !/^https?:\/\//i.test(text(remote['url']))) return undefined
  const url = partOf('url', '주소', { value: remote['url'], variables: remote['variables'] })
  const headers = named('header', remote['headers'], /^[\w-]+$/)
  if (!headers) return undefined
  return {
    option: { key, kind: 'remote', run: url.shown, fields: [...url.fields, ...headers.flatMap(([, part]) => part.fields)] },
    build: (values) => {
      const address = url.fill(values)
      if (!isWebAddress(address)) throw new Error('MCP의 주소가 올바르지 않습니다. 입력한 값을 확인하세요.')
      const filled = filledOf(headers, values)
      return { type, url: address, ...(filled && { headers: filled }) }
    }
  }
}

/** 이름을 옵션으로 읽게 만드는 `-`로 시작하는 것은 받지 않는다. */
const RUNNERS: Record<string, { program: string; id: RegExp; start(id: string, version: string, env: string[]): string[] }> = {
  npm: {
    program: 'npx',
    id: /^(?:@[\w][\w.-]*\/)?\w[\w.-]*$/,
    start: (id, version) => ['-y', version ? `${id}@${version}` : id]
  },
  pypi: { program: 'uvx', id: /^\w[\w.-]*$/, start: (id, version) => [version ? `${id}@${version}` : id] },
  oci: {
    program: 'docker',
    id: /^\w[\w./:@-]*$/,
    start: (id, version, env) => [
      'run', '-i', '--rm', ...env.flatMap((name) => ['-e', name]), version && !/[:@][^/]*$/.test(id) ? `${id}:${version}` : id
    ]
  }
}

function programWay(key: string, pack: JsonObject): McpWay | undefined {
  const kind = text(pack['registryType'])
  const runner = Object.hasOwn(RUNNERS, kind) ? RUNNERS[kind]! : undefined
  const id = text(pack['identifier'])
  const version = text(pack['version'])
  const transport = isObject(pack['transport']) ? pack['transport']['type'] : undefined
  if (!runner || transport !== 'stdio' || !runner.id.test(id) || !/^[\w.+-]*$/.test(version)) return undefined
  // 다른 곳에서 받는 패키지는 이름이 같아도 내용이 다르다.
  if (!['', 'https://registry.npmjs.org', 'https://pypi.org', 'https://docker.io'].includes(text(pack['registryBaseUrl']).replace(/\/$/, ''))) return undefined
  // 실행 방법을 바꾸는 인자는 뜻을 다 알 수 없어, 앱이 이미 넣는 것만 받는다.
  if (list(pack['runtimeArguments']).some((arg) => !['-y', '--yes', '-i', '--rm', 'run'].includes(text(arg['value']) || text(arg['name'])))) return undefined
  const env = named('env', pack['environmentVariables'], /^[a-z_]\w*$/i)
  if (!env) return undefined
  const args = list(pack['packageArguments']).map((arg, index) => {
    const flag = arg['type'] === 'named' ? text(arg['name']) : ''
    const label = flag || text(arg['valueHint']) || text(arg['name']) || `인자 ${index + 1}`
    return { flag, part: partOf(`arg-${index}`, label, arg) }
  })
  const start = runner.start(id, version, env.map(([name]) => name))
  const constants = env.filter(([, part]) => part.fields.length === 0).map(([name, part]) => `${name}=${part.shown}`)
  const shown = [...constants, runner.program, ...start, ...args.flatMap(({ flag, part }) => [flag, part.shown])]
  return {
    program: runner.program,
    option: {
      key, kind: 'program', run: shown.filter(Boolean).join(' '),
      fields: [...env.flatMap(([, part]) => part.fields), ...args.flatMap(({ part }) => part.fields)]
    },
    build: (values) => {
      const filled = filledOf(env, values)
      const given = args.flatMap(({ flag, part }) => {
        const value = part.fill(values)
        return value ? [flag, value].filter(Boolean) : []
      })
      // 비워 둔 환경 변수는 docker에도 넘기지 않는다.
      const used = runner.start(id, version, Object.keys(filled ?? {}))
      return { type: 'stdio', command: runner.program, args: [...used, ...given], ...(filled && { env: filled }) }
    }
  }
}

/** 이름이 붙은 값들. 쓸 수 없는 이름이 하나라도 있으면 undefined */
function named(prefix: string, value: unknown, allowed: RegExp): [string, Part][] | undefined {
  const inputs = list(value)
  if (inputs.some((input) => !allowed.test(text(input['name'])))) return undefined
  return inputs.map((input) => [text(input['name']), partOf(`${prefix}-${text(input['name'])}`, text(input['name']), input)])
}

function filledOf(parts: [string, Part][], values: Values): Record<string, string> | undefined {
  const filled = parts.map(([name, part]) => [name, part.fill(values)]).filter(([, value]) => value)
  return filled.length > 0 ? (Object.fromEntries(filled) as Record<string, string>) : undefined
}

/** 값이 정해져 있으면 그대로 쓰고, `{변수}`가 있거나 비어 있으면 사용자가 채울 칸으로 만든다. */
function partOf(key: string, label: string, input: JsonObject): Part {
  const template = text(input['value'])
  if (!template) {
    const field = fieldOf(key, label, input)
    return { shown: field.value ?? `<${label}>`, fields: [field], fill: (values) => valueOf(field, values) }
  }
  const variables = isObject(input['variables']) ? input['variables'] : {}
  const names = [...new Set([...template.matchAll(/\{([\w-]+)\}/g)].map((match) => match[1]!))]
  const fields = names.map((name) => {
    const about = isObject(variables[name]) ? variables[name] : {}
    // 설명이 없는 변수는 감싸고 있는 항목의 설명과 비밀 여부를 따른다.
    const more = { description: input['description'], isSecret: input['isSecret'], isRequired: input['isRequired'], ...about }
    return { name, field: fieldOf(`${key}-${name}`, name, more) }
  })
  return {
    shown: names.reduce((shown, name) => shown.replaceAll(`{${name}}`, `<${name}>`), template),
    fields: fields.map(({ field }) => field),
    fill: (values) => {
      const filled = fields.map(({ name, field }) => ({ name, value: valueOf(field, values) }))
      // 하나라도 비어 있으면 반쪽짜리 값이 되므로 통째로 뺀다.
      if (filled.some(({ value }) => !value)) return ''
      const given = new Map(filled.map(({ name, value }) => [name, value]))
      return template.replace(/\{([\w-]+)\}/g, (_, name: string) => given.get(name)!)
    }
  }
}

function fieldOf(key: string, label: string, input: JsonObject): McpField {
  const choices = Array.isArray(input['choices']) ? input['choices'].filter((one) => typeof one === 'string') : []
  const secret = input['isSecret'] === true || /token|secret|password|api_?key|authorization/i.test(label)
  return {
    key,
    label,
    description: text(input['description']),
    required: input['isRequired'] === true,
    secret,
    choices: choices.length > 0 ? choices : undefined,
    value: text(input['default']) || undefined
  }
}

function valueOf(field: McpField, values: Values): string {
  const value = (Object.hasOwn(values, field.key) ? values[field.key]! : (field.value ?? '')).trim()
  if (!value && field.required) throw new Error(`${field.label} 값을 입력하세요.`)
  if (/[\r\n\0]/.test(value)) throw new Error(`${field.label} 값에는 줄바꿈을 넣을 수 없습니다.`)
  if (value && field.choices && !field.choices.includes(value)) throw new Error(`${field.label} 값은 정해진 것 중에서 고르세요.`)
  return value
}

export const isWebAddress = (address: string): boolean =>
  !/\s/.test(address) && URL.canParse(address) && ['http:', 'https:'].includes(new URL(address).protocol)
