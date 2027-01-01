/** electron-updater에서 쓰는 부분만. 시험할 때는 가짜로 바꾼다. */
export interface Updater {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  logger: unknown
  on(event: 'error', listener: () => void): unknown
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown
  checkForUpdates(): Promise<{ isUpdateAvailable: boolean; updateInfo: { version: string } } | null>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(silent: boolean, reopen: boolean): void
}

/** 앱 자신의 새 버전. 알리기만 하고, 사용자가 누를 때만 받아서 설치한다. */
export class SelfUpdate {
  private installing: Promise<void> | undefined
  private percent = 0

  constructor(private readonly updater: Updater) {
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    updater.logger = null
    // 듣는 곳이 없으면 오류가 앱을 멈춘다. 이유는 요청한 쪽에 따로 전해진다.
    updater.on('error', () => undefined)
    updater.on('download-progress', ({ percent }) => (this.percent = Math.floor(percent)))
  }

  /** 새 버전의 번호. 없으면 null */
  async check(): Promise<string | null> {
    try {
      const found = await this.updater.checkForUpdates()
      return found?.isUpdateAvailable ? found.updateInfo.version : null
    } catch {
      throw new Error('새 버전을 확인하지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요.')
    }
  }

  /** 받은 정도(0~100) */
  progress(): number {
    return this.percent
  }

  /** 받은 파일이 공개한 것과 같은지 확인한 뒤, 앱을 닫고 설치하고 다시 연다. */
  install(): Promise<void> {
    this.installing ??= this.download().finally(() => (this.installing = undefined))
    return this.installing
  }

  private async download(): Promise<void> {
    this.percent = 0
    if (!(await this.check())) throw new Error('설치할 새 버전이 없습니다.')
    try {
      await this.updater.downloadUpdate()
    } catch (error) {
      const changed = error instanceof Error && 'code' in error && error.code === 'ERR_CHECKSUM_MISMATCH'
      throw new Error(changed ? '받은 파일이 공개한 것과 달라 설치하지 않았습니다.' : '새 버전을 받지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요.')
    }
    this.updater.quitAndInstall(true, true)
  }
}
