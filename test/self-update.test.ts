import { expect, test } from 'vitest'
import { SelfUpdate, type Updater } from '../src/main/self-update'

function fake(change: Partial<Updater> = {}) {
  const done: string[] = []
  const listeners = new Map<string, (value: { percent: number }) => void>()
  const updater: Updater = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    logger: console,
    on: (event: string, listener: (value: { percent: number }) => void) => listeners.set(event, listener),
    checkForUpdates: async () => ({ isUpdateAvailable: true, updateInfo: { version: '0.2.0' } }),
    downloadUpdate: async () => {
      done.push('받기')
      listeners.get('download-progress')!({ percent: 41.7 })
    },
    quitAndInstall: (silent, reopen) => void done.push(`설치 ${silent} ${reopen}`),
    ...change
  }
  return { updater, done, listeners, self: new SelfUpdate(updater) }
}

test('확인만으로는 받거나 설치하지 않는다', async () => {
  const { updater, done, listeners, self } = fake()
  expect(await self.check()).toBe('0.2.0')
  expect(done).toEqual([])
  expect([updater.autoDownload, updater.autoInstallOnAppQuit]).toEqual([false, false])
  expect(listeners.has('error')).toBe(true)
})

test('새 버전이 없으면 설치하지 않는다', async () => {
  for (const answer of [null, { isUpdateAvailable: false, updateInfo: { version: '0.1.1' } }]) {
    const { done, self } = fake({ checkForUpdates: async () => answer })
    expect(await self.check()).toBeNull()
    await expect(self.install()).rejects.toThrow('설치할 새 버전이 없습니다')
    expect(done).toEqual([])
  }
})

test('두 번 눌러도 한 번만 받고, 받은 뒤 다시 열리게 설치한다', async () => {
  const { done, self } = fake()
  await Promise.all([self.install(), self.install()])
  expect(done).toEqual(['받기', '설치 true true'])
  expect(self.progress()).toBe(41)
})

test('받은 파일이 다르거나 받지 못하면 설치하지 않고, 다시 시도할 수 있다', async () => {
  const errors = [Object.assign(new Error('sha512'), { code: 'ERR_CHECKSUM_MISMATCH' }), new Error('net::ERR')]
  const { done, self } = fake({ downloadUpdate: async () => { const error = errors.shift(); if (error) throw error } })
  await expect(self.install()).rejects.toThrow('공개한 것과 달라')
  await expect(self.install()).rejects.toThrow('받지 못했습니다')
  expect(done).toEqual([])
  await self.install()
  expect(done).toEqual(['설치 true true'])
})
