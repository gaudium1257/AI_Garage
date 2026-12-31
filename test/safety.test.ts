import { writeFileSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Backups } from '../src/main/safety/backups'
import { ConfigSyntaxError, editConfig, readConfig } from '../src/main/safety/config-file'
import { fakeHome } from './fake-home'

const off = (name: string) => () => [{ path: ['skillOverrides', name], value: 'off' }]

async function setup(text?: string) {
  const root = await fakeHome(text === undefined ? {} : { 'settings.json': text })
  const file = join(root, 'settings.json')
  const backups = new Backups(join(root, 'backups'))
  return { root, file, backups, read: () => readFile(file, 'utf8') }
}

describe('editConfig', () => {
  it('바꾸는 항목 외의 내용, 순서, 들여쓰기, 줄바꿈을 유지한다', async () => {
    const text = '{\r\n    "z": [1,  2],\r\n    "skillOverrides": {\r\n        "a": "on"\r\n    },\r\n    "b": true\r\n}\r\n'
    const { file, backups, read } = await setup(text)
    await editConfig(file, backups, off('a'))
    expect(await read()).toBe(text.replace('"on"', '"off"'))
    await editConfig(file, backups, off('new'))
    const result = await read()
    expect(result).toContain('"z": [1,  2]')
    expect(result.replaceAll('\r\n', '')).not.toContain('\n')
    expect(Object.keys(JSON.parse(result))).toEqual(['z', 'skillOverrides', 'b'])
  })

  it('파일이 없으면 만들고, BOM이 있으면 유지한다', async () => {
    const empty = await setup()
    await editConfig(empty.file, empty.backups, off('a'))
    expect(await readConfig(empty.file)).toEqual({ skillOverrides: { a: 'off' } })

    const bom = await setup('\uFEFF{"a": 1}')
    await editConfig(bom.file, bom.backups, off('a'))
    const result = await bom.read()
    expect(result.startsWith('\uFEFF{')).toBe(true)
    expect(JSON.parse(result.slice(1))).toEqual({ a: 1, skillOverrides: { a: 'off' } })
  })

  it('점이나 특수문자가 든 이름도 한 항목으로 다룬다', async () => {
    const { file, backups } = await setup('{}')
    await editConfig(file, backups, off('my.skill/한글 "x"'))
    expect(await readConfig(file)).toEqual({ skillOverrides: { 'my.skill/한글 "x"': 'off' } })
  })

  it.each([
    ['끝 쉼표', '{\n  "a": 1,\n}'],
    ['주석', '{\n  // 메모\n  "a": 1\n}'],
    ['잘린 파일', '{\n  "a": '],
    ['빈 파일', ''],
    ['배열', '[]']
  ])('망가진 파일(%s)은 건드리지 않는다', async (_name, text) => {
    const { file, backups, read } = await setup(text)
    await expect(editConfig(file, backups, off('a'))).rejects.toBeInstanceOf(ConfigSyntaxError)
    expect(await read()).toBe(text)
  })

  it('문법 오류의 위치를 알려 준다', async () => {
    const { file } = await setup('{\n  "a": 1,\n  oops\n}')
    await expect(readConfig(file)).rejects.toMatchObject({ line: 3, column: 3 })
  })

  it.each([
    ['같은 항목이 두 번 있음', '{"skillOverrides": {"a": "on"}, "skillOverrides": {"a": "on"}}'],
    ['예상과 다른 형식', '{"skillOverrides": "x"}']
  ])('안전하게 고칠 수 없으면(%s) 쓰지 않는다', async (_name, text) => {
    const { file, backups, read } = await setup(text)
    await expect(editConfig(file, backups, off('a'))).rejects.toThrow('멈췄습니다')
    expect(await read()).toBe(text)
  })

  it('읽은 뒤 다른 프로그램이 바꾸면 그 변경을 살리고 다시 적용한다', async () => {
    const { file, backups } = await setup('{"model": "old"}')
    let calls = 0
    await editConfig(file, backups, () => {
      if (++calls === 1) writeFileSync(file, '{"model": "new"}')
      return off('a')()
    })
    expect(calls).toBe(2)
    expect(await readConfig(file)).toEqual({ model: 'new', skillOverrides: { a: 'off' } })
  })

  it('계속 바뀌면 포기하고 다른 프로그램의 내용을 남긴다', async () => {
    const { root, file, backups, read } = await setup('{"n": 0}')
    let n = 0
    await expect(
      editConfig(file, backups, () => {
        writeFileSync(file, `{"n": ${++n}}`)
        return off('a')()
      })
    ).rejects.toThrow('계속 바꾸고')
    expect(await read()).toBe('{"n": 3}')
    expect((await readdir(root)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('바뀌는 것이 없으면 쓰지도 백업하지도 않는다', async () => {
    const { file, backups } = await setup('{"skillOverrides":{"a":"off"}}')
    await editConfig(file, backups, off('a'))
    expect(await backups.list(file)).toEqual([])
  })
})

describe('Backups', () => {
  it('최초 원본 1개와 최근 10개만 남긴다', async () => {
    const { file, backups } = await setup('{"n":0}')
    for (let n = 1; n <= 15; n++) await editConfig(file, backups, () => [{ path: ['n'], value: n }])
    const list = await backups.list(file)
    expect(list).toHaveLength(11)
    expect(list.at(-1)).toMatchObject({ original: true })
    expect(await backups.read(file, 'original')).toBe('{"n":0}')
    expect(await backups.read(file, list[0]!.id)).toBe('{"n":14}')
    expect(await backups.read(file, list[9]!.id)).toBe('{"n":5}')
  })

  it('파일 전체를 되돌리고, 되돌리기 직전 상태도 남긴다', async () => {
    const { file, backups, read } = await setup('{"n":0}')
    await editConfig(file, backups, () => [{ path: ['n'], value: 1 }])
    await writeFile(file, '망가짐')
    await backups.restore(file, 'original')
    expect(await read()).toBe('{"n":0}')
    expect(await backups.read(file, (await backups.list(file))[0]!.id)).toBe('망가짐')
  })

  it('백업 폴더 밖을 가리키는 이름은 거절한다', async () => {
    const { file, backups } = await setup('{}')
    await expect(backups.read(file, '../settings')).rejects.toThrow('잘못된 백업 이름')
  })
})
