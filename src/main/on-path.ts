import { access } from 'node:fs/promises'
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
      if ((await access(path).then(() => true, () => false)) && (await usable(path))) return path
    }
  }
  return undefined
}
