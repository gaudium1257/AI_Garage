import { access } from 'node:fs/promises'
import { delimiter, join } from 'node:path'

export async function findOnPath(
  name: string,
  extensions = ['.exe', '.cmd', '.bat', '.com'],
  extraFolders: string[] = []
): Promise<string | undefined> {
  const folders = [...(process.env['PATH'] ?? '').split(delimiter).filter(Boolean), ...extraFolders]
  for (const extension of extensions) {
    for (const folder of folders) {
      const path = join(folder, name + extension)
      if (await access(path).then(() => true, () => false)) return path
    }
  }
  return undefined
}
