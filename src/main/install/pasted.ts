import { parseAddress, type RepoAddress } from './github'

export interface Pasted {
  address?: RepoAddress
  /** 저장소에서 바로 고를 스킬이나 플러그인의 이름 */
  skill?: string
  plugin?: string
  /** 마켓플레이스 주소 없이 이름만 적혀 있으면 `이름@마켓플레이스` */
  pluginId?: string
}

const NAME = '[\\w.-]+'
const find = (pattern: string, text: string) => new RegExp(pattern, 'i').exec(text)

/** 붙여 넣은 주소나 설치 명령에서 어디의 무엇인지만 읽는다. 명령은 실행하지 않는다. */
export function parsePasted(input: string): Pasted {
  const text = input.trim()
  const skillsSite = find(`(?:^|[\\s/"'(])skills\\.sh/(${NAME})/(${NAME})(?:/(${NAME}))?`, text)
  if (!/\s/.test(text) && !skillsSite) return { address: parseAddress(text) }

  const [, plugin, marketplace] = find(`plugin\\s+install\\s+(${NAME})@(${NAME})`, text) ?? []
  const flagged = find(`(?:--skill|\\s-s)[=\\s]+["']?(${NAME})`, text)?.[1]
  const added = find(`(skills|marketplace)\\s+add\\s+["']?(${NAME}/${NAME})(?:@(${NAME}))?(?=["'\\s;&]|$)`, text)
  if (added) {
    const [, command, repo, after] = added
    return command!.toLowerCase() === 'skills'
      ? { address: parseAddress(repo!), skill: flagged ?? after }
      : { address: { ...parseAddress(repo!), ref: after }, plugin }
  }
  // `git@github.com:계정/저장소` 모양도 있다. 글 속의 주소 뒤에 붙은 문장 부호는 뺀다.
  const link = find('(?:https?://|git@)?(?:www\\.)?github\\.com[/:][^\\s"\'`<>()]+', text)?.[0]
  if (link) return { address: parseAddress(link.replace(/^git@github\.com:/i, 'github.com/').replace(/[.,;:!?]+$/, '')), skill: flagged, plugin }
  if (skillsSite) return { address: parseAddress(`${skillsSite[1]}/${skillsSite[2]}`), skill: flagged ?? skillsSite[3] }
  if (plugin) return { pluginId: `${plugin}@${marketplace}` }
  return { address: parseAddress(text) }
}
