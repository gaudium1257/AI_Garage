import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { closeAll, usingGit } from '../src/main/cli/in-use'
import { runningNames } from '../src/renderer/src/view'

const REAL = join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'usr', 'bin')

// 실제로 쓰고 있는 git은 건드리지 않고, 임시 폴더에 복사한 것만 켜고 닫는다.
it.skipIf(!existsSync(join(REAL, 'msys-2.0.dll')))('git의 파일을 쓰는 프로그램만 찾고, 시작한 때까지 같은 것만 닫는다', { timeout: 90_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'garage-git-'))
  const bin = join(root, 'usr', 'bin')
  mkdirSync(bin, { recursive: true })
  for (const name of ['bash.exe', 'sleep.exe', 'msys-2.0.dll']) copyFileSync(join(REAL, name), join(bin, name))
  const git = join(root, 'cmd', 'git.exe')
  const child = spawn(join(bin, 'bash.exe'), ['--norc', '-c', 'echo ok; ./sleep.exe 80; ./sleep.exe 80'], { cwd: bin })
  const ended = new Promise((resolve) => child.on('exit', resolve))
  try {
    await new Promise((resolve, reject) => {
      child.stdout.once('data', resolve)
      child.on('error', reject)
      child.on('exit', () => reject(new Error('bash가 켜지지 않음')))
    })
    await new Promise((resolve) => setTimeout(resolve, 1000))
    const found = await usingGit(git)
    expect(found.find((one) => one.id === child.pid)).toMatchObject({ name: 'bash', from: 'node' })
    expect(found.some((one) => one.name === 'sleep')).toBe(true)
    expect(found.every((one) => ['bash', 'sleep'].includes(one.name))).toBe(true)

    await closeAll(found.map((one) => ({ ...one, started: '1' })))
    expect(child.exitCode ?? child.signalCode).toBeNull()
    await closeAll(found)
    await ended
    expect(await usingGit(git)).toEqual([])
  } finally {
    await closeAll(await usingGit(git))
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})

it('git 폴더를 찾지 못하면 막는 것이 없다고 본다', async () => {
  expect(await usingGit(join(tmpdir(), 'garage-none', 'cmd', 'git.exe'))).toEqual([])
})

it('같은 프로그램은 모아서 보여 준다', () => {
  const one = (id: number, name: string, from?: string) => ({ id, name, started: '1', from })
  expect(runningNames([one(1, 'bash', 'claude'), one(2, 'bash', 'claude'), one(3, 'bash'), one(4, 'mintty', 'explorer')])).toEqual([
    'bash (claude에서 실행) 2개', 'bash 1개', 'mintty (Git Bash 창) 1개'
  ])
})
