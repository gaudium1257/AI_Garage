// 설치 파일을 새 PC에서 설치하고, 열고, 지워 본다. 이 PC에 흔적이 남으므로 CI에서만 실행한다.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

if (!process.env.CI) throw new Error('CI에서만 실행합니다.')

const folder = join(process.env.LOCALAPPDATA, 'Programs', 'AI Garage')
const app = join(folder, 'AI Garage.exe')
const data = join(process.env.APPDATA, 'AI Garage')

async function until(what, check, seconds = 60) {
  for (let i = 0; i < seconds * 2; i++) {
    const found = await check()
    if (found) return found
    await wait(500)
  }
  throw new Error(`${seconds}초 안에 되지 않음: ${what}`)
}

function run(path, args) {
  const { status, error } = spawnSync(path, args, { stdio: 'inherit', timeout: 180_000 })
  if (error || status !== 0) throw error ?? new Error(`${path}: 종료 코드 ${status}`)
}

const setup = readdirSync('release').find((name) => name.endsWith('.exe') && name.includes('Setup'))
if (spawnSync('where', ['claude']).status === 0) throw new Error('Claude Code가 없는 PC에서 시험해야 합니다.')
run(join('release', setup), ['/S'])
await until('설치', () => existsSync(app))
console.log('설치됨')

const child = spawn(app, ['--remote-debugging-port=9333'], { stdio: 'ignore' })
const page = await until('창 열기', async () => {
  const pages = await fetch('http://127.0.0.1:9333/json').then((answer) => answer.json(), () => [])
  return pages.find((one) => one.type === 'page')
})
const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve, reject) => ((socket.onopen = resolve), (socket.onerror = reject)))
let last = 0
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = ++last
    const listen = ({ data }) => {
      const answer = JSON.parse(data)
      if (answer.id !== id) return
      socket.removeEventListener('message', listen)
      resolve(answer.result)
    }
    socket.addEventListener('message', listen)
    socket.send(JSON.stringify({ id, method, params }))
  })
const read = async (expression) => (await ask('Runtime.evaluate', { expression, returnByValue: true })).result.value ?? ''

// 안내보다 먼저 다른 글이 잠깐이라도 보이면 안 되므로, 나올 때까지 본 글을 모두 확인한다.
const guide = "[...document.querySelectorAll('button')].some((one) => one.innerText === 'Claude Code 설치')"
await until('Claude Code 설치 안내', async () => {
  if ((await read("document.body?.innerText ?? ''")).includes('읽지 못했습니다')) throw new Error('안내 대신 오류가 보임')
  return read(guide)
})
const { data: picture } = await ask('Page.captureScreenshot', { format: 'png' })
writeFileSync(join('release', 'first-run.png'), Buffer.from(picture, 'base64'))
console.log('Claude Code가 없는 PC의 첫 화면 확인')

const closed = new Promise((resolve) => child.once('exit', resolve))
void ask('Browser.close')
await Promise.race([closed, wait(20_000).then(() => Promise.reject(new Error('앱이 닫히지 않음')))])
console.log('창을 닫으면 완전히 종료됨')

run(join(folder, 'Uninstall AI Garage.exe'), ['/S'])
await until('삭제', () => !existsSync(app))
if (!existsSync(data)) throw new Error('꺼 둔 MCP가 들어 있는 앱의 자료까지 지워짐')
console.log('삭제됨. 앱의 자료는 남음')
process.exit(0)
