import type { BackupEntry, HistoryEntry } from './history'
import type { CliAction, CliReport, Running, Package } from './clis'
import type { Found, McpHit, McpPreview, McpRequest, PluginHit, SkillHit } from './explore'
import type { CodexFit, InstallPreview, InstallResult, Inspection, Risk, Tool } from './install'
import type { Inventory } from './items'
import type { Preset, PresetPreview } from './presets'
import type { Choice, Project, ProjectState } from './projects'
import type { FoundText, Nature, SummaryReport } from './summary'
import type { TrashEntry } from './trash'
import type { UpdatePreview, UpdateReport, UpdateResult, UpdateStatus } from './updates'

/** 화면이 본체에 보낼 수 있는 요청 전부. 여기에 없는 것은 화면에서 할 수 없다. */
/** 브라우저로 여는 정해진 페이지 */
export type Page = 'connectors' | 'guide' | 'report' | 'sponsor'

export interface GarageApi {
  appVersion(): Promise<string>
  /** 이 앱의 새 버전 번호. 없으면 null */
  checkApp(): Promise<string | null>
  /** 새 버전을 받아 확인한 뒤, 앱을 닫고 설치하고 다시 연다. */
  updateApp(): Promise<void>
  /** 새 버전을 받은 정도(0~100) */
  appProgress(): Promise<number>
  list(): Promise<Inventory>
  setEnabled(itemId: string, enabled: boolean): Promise<HistoryEntry | null>
  undo(entryId: string): Promise<void>
  /** 깃허브 주소나 설치 명령을 받아, 그 저장소를 임시 폴더에 받고 설치할 수 있는 것을 찾는다. */
  inspect(text: string): Promise<Inspection>
  /** 깃허브 전체에서 찾는다. 검색어가 없으면 인기 있는 스킬을 보여 준다. */
  searchSkills(query: string): Promise<Found<SkillHit>>
  /** 공식 MCP 레지스트리에서 이름으로 찾는다. */
  searchMcp(query: string): Promise<Found<McpHit>>
  /** 검색 결과의 id나 MCP 주소를 받는다. 아직 등록하지 않는다. */
  previewMcp(idOrAddress: string): Promise<McpPreview>
  installMcp(request: McpRequest): Promise<void>
  /** 등록된 마켓플레이스에서 찾는다. 검색어가 없으면 많이 설치한 순서로 보여 준다. */
  searchPlugins(query: string): Promise<Found<PluginHit>>
  /** 검색에서 고른 플러그인의 내용을 확인한다. */
  inspectPlugin(id: string): Promise<Inspection>
  previewInstall(token: string, key: string): Promise<InstallPreview>
  /** `tools`는 스킬을 설치할 도구. 없으면 Claude Code */
  install(token: string, key: string, approval?: string, tools?: Tool[]): Promise<InstallResult>
  /** 설치된 스킬이나 플러그인에 들어 있는 명령과 스크립트 */
  contents(itemId: string): Promise<Risk[]>
  /** 이 스킬을 Codex에서 쓸 수 있을지 추정한다. */
  codexFit(itemId: string): Promise<CodexFit>
  /** 한 도구에만 있는 스킬을 다른 도구에도 복사한다. */
  copySkill(itemId: string): Promise<void>
  /** `force`가 아니면 하루에 한 번만 실제로 확인한다. */
  updates(force: boolean): Promise<UpdateReport>
  /** 출처를 모르는 스킬에 깃허브 주소를 연결한다. */
  linkSource(itemId: string, address: string): Promise<UpdateStatus>
  previewUpdate(itemId: string): Promise<UpdatePreview>
  /** 마지막으로 `previewUpdate`한 내용으로 업데이트한다. */
  update(itemId: string, approval?: string): Promise<UpdateResult>
  listSummaries(): Promise<SummaryReport>
  setSummaryMode(on: boolean): Promise<SummaryReport>
  /** 한 묶음을 요약한다. 클로드 사용량이 든다. */
  summarizeNext(): Promise<SummaryReport>
  /** 탐색에서 고른 것 하나를 한국어로 요약한다. 클로드 사용량이 든다. */
  summarizeFound(item: FoundText): Promise<string>
  /** `undefined`면 자동으로 정한 성격으로 돌아간다. */
  setNature(itemId: string, nature: Nature | undefined): Promise<SummaryReport>
  /** `withData`는 플러그인의 저장 데이터까지 지울지. 스킬은 휴지통으로 간다. */
  remove(itemId: string, withData: boolean): Promise<void>
  /** 설치된 CLI와, 스킬마다 필요한 것. `quick`이면 설치한 방법은 확인하지 않고 빨리 답한다.
   *  `checkNow`면 하루가 지나지 않았어도 새 버전을 확인한다. */
  listClis(quick: boolean, checkNow: boolean): Promise<CliReport>
  /** 사용자가 확인한 패키지를 `winget`이나 `npm`으로 설치하거나 지우거나 업데이트한다. 몇 분 걸릴 수 있다. 돌려주는 글은 더 알려 줄 것 */
  changeCli(command: string, action: CliAction, shown: Package): Promise<string>
  /** 쓰고 있어 업데이트를 막는 프로그램. 닫지는 않는다. */
  cliBlockers(command: string): Promise<Running[]>
  /** 사용자가 확인한 것(`shown`)만 닫는다. 확인하지 않은 것이 있으면 아무것도 닫지 않고 지금의 목록을 돌려준다. */
  closeCliBlockers(command: string, shown: string[]): Promise<Running[]>
  /** 목록에 더하기만 하고 설치하지 않는다. */
  addCli(command: string, target: Package): Promise<void>
  /** 직접 추가한 것을 목록에서 뺀다. 프로그램은 지우지 않는다. */
  dropCli(command: string): Promise<void>
  /** 스킬에 필요한 것의 추정을 고친다. */
  setNeed(itemId: string, name: string, needed: boolean): Promise<CliReport['needs']>
  listTrash(): Promise<TrashEntry[]>
  restoreTrash(trashId: string): Promise<void>
  eraseTrash(trashIds: string[]): Promise<void>
  listHistory(): Promise<HistoryEntry[]>
  listBackups(): Promise<BackupEntry[]>
  restoreBackup(backupId: string, project?: string, tool?: 'codex'): Promise<void>
  listPresets(): Promise<Preset[]>
  /** PC 전체의 지금 상태를 저장한다. */
  savePreset(name: string): Promise<Preset[]>
  removePreset(id: string): Promise<Preset[]>
  previewPreset(id: string): Promise<PresetPreview>
  applyPreset(id: string): Promise<HistoryEntry | null>
  listProjects(): Promise<Project[]>
  /** 폴더를 고르는 창을 띄운다. 취소하면 null */
  addProject(): Promise<Project[] | null>
  setProjectHidden(path: string, hidden: boolean): Promise<Project[]>
  projectState(path: string): Promise<ProjectState>
  setInProject(path: string, itemId: string, choice: Choice): Promise<HistoryEntry | null>
  openItemFolder(itemId: string): Promise<void>
  openBackupFolder(): Promise<void>
  /** 항목의 출처를 기본 브라우저로 연다. */
  openItemSource(itemId: string): Promise<void>
  openPage(page: Page): Promise<void>
}

/** 오류 문구가 전달 과정에서 바뀌지 않도록 결과로 감싸 보낸다. */
export type Reply = { ok: true; value: unknown } | { ok: false; message: string }
