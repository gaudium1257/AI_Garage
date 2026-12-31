import { access, readlink } from 'node:fs/promises'
import { delimiter, join } from 'node:path'

export async function findOnPath(
  name: string,
  extensions = ['.exe', '.cmd', '.bat', '.com'],
  extraFolders: string[] = [],
  usable: (path: string) => Promise<boolean> = async () => true
): Promise<string | undefined> {
  const folders = [...(process.env['PATH'] ?? '').split(delimiter).filter(Boolean), ...extraFolders]
  for (const extension of extensions) {
    for (const folder of folders) {
      const path = join(folder, name + extension)
      if ((await access(path).then(() => true, () => false)) && !(await isStoreLink(path)) && (await usable(path))) return path
    }
  }
  return undefined
}

/** Windows는 Python이 없어도 스토어를 여는 가짜 `python.exe`를 넣어 둔다. */
const isStoreLink = (path: string): Promise<boolean> =>
  readlink(path).then((target) => target.endsWith('AppInstallerPythonRedirector.exe'), () => false)
