import { randomUUID } from 'node:crypto'
import { mkdir, open, realpath, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export function errorCode(error: unknown): string | undefined {
  return error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined
}

/**
 * 옆에 임시 파일을 다 쓴 뒤 이름을 바꿔, 도중에 꺼져도 반쯤 쓰인 파일이 남지 않게 한다.
 * `beforeReplace`는 바꾸기 직전에 부르며, 여기서 오류를 던지면 원본은 그대로 남는다.
 */
export async function atomicWrite(path: string, text: string, beforeReplace?: () => Promise<void>): Promise<void> {
  // 링크로 연결된 파일이면 링크를 없애지 않고 실제 파일을 바꾼다.
  const target = await realpath(path).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return path
    throw error
  })
  await mkdir(dirname(target), { recursive: true })
  const temporary = `${target}.${randomUUID()}.tmp`
  try {
    const file = await open(temporary, 'wx')
    try {
      await file.writeFile(text, 'utf8')
      await file.sync()
    } finally {
      await file.close()
    }
    await beforeReplace?.()
    await renameWithRetry(temporary, target)
  } finally {
    await rm(temporary, { force: true })
  }
}

/** Windows에서는 백신 등이 파일을 잠깐 잡고 있으면 이름 바꾸기가 실패한다. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await rename(from, to)
    } catch (error) {
      if (attempt === 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(errorCode(error) ?? '')) throw error
      await sleep(40 * attempt)
    }
  }
}
