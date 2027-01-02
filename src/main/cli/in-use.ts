import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { runningKey, type Running } from '../../shared/clis'
import { isObject } from '../safety/config-file'

/** 설치 파일이 쓰는 중인지 확인하는 것과 같은 파일 */
const LOCKED = ['usr\\bin\\msys-2.0.dll', ...['mingw64', 'clangarm64', 'mingw32'].flatMap((one) => ['tcl86.dll', 'tk86.dll', 'zlib1.dll'].map((name) => `${one}\\bin\\${name}`))]

/**
 * git 폴더에서 실행했거나 그 파일을 불러 쓰는 프로그램을 찾는다. 모든 프로그램이 부른 파일을 하나씩 보면 몇 초가 걸려 Windows(Restart Manager)에 묻는다.
 * `from`은 그것을 실행한, git이 아닌 프로그램. 탐색기는 설치 파일이 스스로 처리한다.
 */
const FIND = `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;using System.Collections.Generic;using System.ComponentModel;using System.Runtime.InteropServices;using System.Text;
public static class InUse {
  [StructLayout(LayoutKind.Sequential)] struct Unique { public int Id; public System.Runtime.InteropServices.ComTypes.FILETIME Start; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Info { public Unique Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=256)] public string App; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=64)] public string Service;
    public int Type; public uint Status; public uint Session; [MarshalAs(UnmanagedType.Bool)] public bool Restartable; }
  [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)] static extern int RmStartSession(out uint session, int flags, StringBuilder key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint session);
  [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)] static extern int RmRegisterResources(uint session, uint files, string[] names, uint apps, IntPtr a, uint services, IntPtr s);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint session, out uint needed, ref uint count, [In, Out] Info[] list, ref uint reasons);
  public static int[] Of(string[] files) {
    uint session; int code = RmStartSession(out session, 0, new StringBuilder(64));
    if (code != 0) throw new Win32Exception(code);
    try {
      code = RmRegisterResources(session, (uint)files.Length, files, 0, IntPtr.Zero, 0, IntPtr.Zero);
      if (code != 0) throw new Win32Exception(code);
      uint needed = 0, count = 0, reasons = 0; Info[] list = null;
      for (int i = 0; i < 10; i++) {
        code = RmGetList(session, out needed, ref count, list, ref reasons);
        if (code != 234) break;
        count = needed + 8; list = new Info[count];
      }
      if (code != 0) throw new Win32Exception(code);
      var ids = new List<int>();
      for (int i = 0; i < count; i++) ids.Add(list[i].Process.Id);
      return ids.ToArray();
    } finally { RmEndSession(session); }
  }
}
'@
$roots=$env:GARAGE_FOLDERS.Split('|')
$using=@([InUse]::Of($env:GARAGE_FILES.Split('|')))
$all=@{}
foreach($c in Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CreationDate,ExecutablePath){$all[[int]$c.ProcessId]=$c}
$found=@{}
foreach($c in $all.Values){
  $hit=$using -contains [int]$c.ProcessId
  foreach($r in $roots){if($c.ExecutablePath -and $c.ExecutablePath.StartsWith($r+'\\','OrdinalIgnoreCase')){$hit=$true}}
  if($hit -and $c.Name -ne 'explorer.exe'){$found[[int]$c.ProcessId]=$c}
}
$list=@(foreach($one in $found.Values){
  $p=Get-Process -Id $one.ProcessId -ErrorAction SilentlyContinue
  if(-not $p){continue}
  $from=$null;$now=$one
  while($now){
    $up=$all[[int]$now.ParentProcessId]
    if(-not $up -or $up.CreationDate -gt $now.CreationDate -or $up.ProcessId -eq $now.ProcessId){break}
    if(-not $found.ContainsKey([int]$up.ProcessId)){$from=$up.Name;break}
    $now=$up
  }
  $started=''
  try{$started=$p.StartTime.ToUniversalTime().Ticks.ToString()}catch{}
  @{id=$p.Id;name=$p.Name;started=$started;from=$from}
})
ConvertTo-Json -InputObject $list -Compress`

/** 번호는 다시 쓰일 수 있어 시작한 때까지 같은 것만 닫는다. 닫힌 명령의 다음 명령이 실행되지 않게 먼저 켜진 것부터 닫는다. */
const CLOSE = `
$ErrorActionPreference='SilentlyContinue'
$list=@(foreach($one in $env:GARAGE_RUNNING.Split(',')){
  $id,$started=$one.Split(':')
  $p=Get-Process -Id $id
  if($p -and $p.StartTime.ToUniversalTime().Ticks.ToString() -eq $started){$p}
}) | Sort-Object StartTime
foreach($p in $list){$p.Kill()}
foreach($p in $list){[void]$p.WaitForExit(5000)}`

const powershell = (script: string, env: Record<string, string>): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 60_000, env: { ...process.env, ...env } },
      (error, stdout) => (error ? reject(error) : resolve(stdout))
    )
  })

/** `git.exe`의 위치에서 git이 설치된 폴더를 찾는다. */
function gitFolder(path: string): string | undefined {
  let folder = dirname(path)
  for (let i = 0; i < 3; i++) {
    folder = dirname(folder)
    if (existsSync(join(folder, 'usr', 'bin', 'msys-2.0.dll'))) return folder
  }
  return undefined
}

/** git의 파일을 쓰고 있어 업데이트를 막는 프로그램 */
export async function usingGit(path: string): Promise<Running[]> {
  const folder = gitFolder(path)
  if (!folder) return []
  const folders = [...new Set([folder, await realpath(folder)])]
  const files = LOCKED.map((file) => join(folder, file)).filter((file) => existsSync(file))
  const found: unknown = JSON.parse(await powershell(FIND, { GARAGE_FOLDERS: folders.join('|'), GARAGE_FILES: files.join('|') }))
  if (!Array.isArray(found)) throw new Error('실행 중인 프로그램을 읽지 못했습니다.')
  return found.flatMap((one) =>
    isObject(one) && typeof one['id'] === 'number' && typeof one['name'] === 'string' && typeof one['started'] === 'string'
      ? [{ id: one['id'], name: one['name'], started: one['started'], from: typeof one['from'] === 'string' ? one['from'].replace(/\.exe$/i, '') : undefined }]
      : []
  )
}

export async function closeAll(running: Running[]): Promise<void> {
  if (running.length > 0) await powershell(CLOSE, { GARAGE_RUNNING: running.map(runningKey).join(',') })
}
