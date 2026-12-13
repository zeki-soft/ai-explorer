import { rename as fsRename, mkdir as fsMkdirp, writeFile, cp, rm, readdir, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { uniqueName, winBasename, winDirname } from '../shared/pathutil'

async function dirNames(dir: string): Promise<string[]> {
  try { return await readdir(dir) } catch { return [] }
}

function errno(code: string, message: string): NodeJS.ErrnoException {
  const err: NodeJS.ErrnoException = new Error(message)
  err.code = code
  return err
}

/** リンク切れでも上書きを防ぐため lstat を使う。 */
const exists = (p: string) => lstat(p).then(() => true, () => false)

const samePath = (a: string, b: string) =>
  a.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase() ===
  b.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()

/** . と .. は join で解決され書き込み先が変わるため拒否する。 */
function destName(src: string): string {
  const name = winBasename(src)
  if (name === '.' || name === '..') throw errno('EINVAL', `Invalid source path: ${src}`)
  return name
}

/** Windows の rename は既存項目を置換するため先に確認する。大文字小文字だけの変更は許可する。 */
export async function rename(from: string, to: string): Promise<void> {
  if (!samePath(from, to) && await exists(to)) throw errno('EEXIST', `Already exists: ${to}`)
  await fsRename(from, to)
}

export async function mkdir(path: string): Promise<string> {
  const dir = winDirname(path)
  const name = winBasename(path)
  const finalName = uniqueName(await dirNames(dir), name)
  const finalPath = join(dir, finalName)
  await fsMkdirp(finalPath)
  return finalPath
}

export async function newFile(path: string): Promise<string> {
  const dir = winDirname(path)
  const finalName = uniqueName(await dirNames(dir), winBasename(path))
  const finalPath = join(dir, finalName)
  await writeFile(finalPath, '', { flag: 'wx' })
  return finalPath
}

/** 同一ボリュームの移動と同様に、コピーでも可能な限りファイル属性を維持する。 */
const CP = { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true } as const

export async function copy(src: string, destDir: string): Promise<string> {
  const finalName = uniqueName(await dirNames(destDir), destName(src))
  const finalPath = join(destDir, finalName)
  await cp(src, finalPath, CP)
  return finalPath
}

export async function move(src: string, destDir: string): Promise<string> {
  const finalName = uniqueName(await dirNames(destDir), destName(src))
  const finalPath = join(destDir, finalName)
  try {
    await fsRename(src, finalPath)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
      await cp(src, finalPath, CP)
      await rm(src, { recursive: true, force: true })
    } else {
      throw err
    }
  }
  return finalPath
}
