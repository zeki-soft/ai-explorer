import { rename, mkdir, readdir, readFile, writeFile, cp, rm, access } from 'node:fs/promises'
import { constants, readFileSync, writeFileSync, type Dirent } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { app, shell } from 'electron'
import type { TrashRecord, TrashWarn } from '../shared/types'
import { uniqueName, winBasename, winDirname } from '../shared/pathutil'
import { volumeRootOf } from './volume'

/** 基本は改名で移動し、ボリュームをまたぐ場合はコピー後に元を削除する。 */
async function move(from: string, to: string): Promise<void> {
  try {
    await rename(from, to)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
    await cp(from, to, { recursive: true, preserveTimestamps: true })
    await rm(from, { recursive: true, force: true })
  }
}

// 一時保管は項目ごとに UUID のディレクトリを作り、中身だけをごみ箱へ移す。
const manifestOf = (bucket: string) => bucket + '.json'
const bucketOf = (staged: string) => winDirname(staged)

async function readManifest(bucket: string): Promise<TrashRecord | null> {
  try {
    return JSON.parse(await readFile(manifestOf(bucket), 'utf8')) as TrashRecord
  } catch {
    return null // 旧形式または管理情報の書き込み失敗
  }
}

/** 項目の復元またはごみ箱への移動が済んだ場合だけ空の保管先と管理情報を削除する。 */
async function discard(bucket: string): Promise<void> {
  await rm(bucket, { recursive: true, force: true })
  await rm(manifestOf(bucket), { force: true })
}

// テスト用に保管先を明示できるようにする。
export async function stageInto(trashRoot: string, paths: string[]): Promise<TrashRecord[]> {
  const records: TrashRecord[] = []
  for (const original of paths) {
    const bucket = join(trashRoot, randomUUID())
    await mkdir(bucket, { recursive: true })
    const name = winBasename(original)
    const staged = join(bucket, name)
    await move(original, staged)
    const record = { original, staged, name }
    // 再起動後も元の場所が分かるようディスクに記録する。
    try { await writeFile(manifestOf(bucket), JSON.stringify(record), 'utf8') } catch { /* 記録できなくても保管先自体は再走査で見つかる。 */ }
    records.push(record)
  }
  return records
}

export async function restore(records: TrashRecord[]): Promise<void> {
  for (const r of records) {
    const dir = winDirname(r.original)
    let names: string[] = []
    try {
      names = await readdir(dir)
    } catch (err) {
      // 存在しない場合だけ空とみなす。同名の別項目を誤って消さないようにする。
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    await move(r.staged, join(dir, uniqueName(names, r.name)))
    await discard(bucketOf(r.staged))
  }
}

// KAN-89 Electron から利用する非同期処理。

// 削除元と同じボリュームのルートに保管先を作る。
const rootsIndex = () => join(app.getPath('userData'), 'trash-roots.json')

function knownRoots(): string[] {
  try {
    const v: unknown = JSON.parse(readFileSync(rootsIndex(), 'utf8'))
    return Array.isArray(v) ? (v as string[]) : []
  } catch {
    return []
  }
}

function rememberRoot(root: string): string {
  const roots = knownRoots()
  if (!roots.includes(root)) {
    try { writeFileSync(rootsIndex(), JSON.stringify([...roots, root])) } catch { /* 失敗しても続行する。 */ }
  }
  return root
}

// KAN-89 POSIX のボリューム判定には非同期の属性取得が必要。
async function trashRootFor(p: string): Promise<string> {
  try {
    const root = await volumeRootOf(p)
    await access(root, constants.W_OK)
    return rememberRoot(join(root, '.claude-explorer-trash'))
  } catch {
    // ルートに書けない場合は userData を使う。ボリュームが変わる場合もある。
    return rememberRoot(join(app.getPath('userData'), 'trash'))
  }
}

// 一時保管中の項目を登録し、復元時やごみ箱への移動時に解除する。
const live: TrashRecord[] = []

export async function trashItems(paths: string[]): Promise<TrashRecord[]> {
  const out: TrashRecord[] = []
  try {
    for (const p of paths) out.push(...await stageInto(await trashRootFor(p), [p]))
  } catch (err) {
    // 一括削除が失敗したら処理済みの分を戻す。復元できない分は登録に残す。
    const stuck: TrashRecord[] = []
    for (const r of out) {
      try { await restore([r]) } catch { stuck.push(r) }
    }
    live.push(...stuck)
    throw err
  }
  live.push(...out)
  return out
}

// IPC 経由では複製されるためオブジェクトではなく一意の保管パスで照合する。
function untrack(records: TrashRecord[]): void {
  const staged = new Set(records.map((r) => r.staged))
  for (let i = live.length - 1; i >= 0; i--) {
    if (staged.has(live[i].staged)) live.splice(i, 1)
  }
}

// KAN-32 後で再試行できるよう記録を保持し、警告は失敗した処理単位でまとめる。
let pendingTrashWarn: TrashWarn | null = null

/** KAN-89 一時保管からごみ箱へ移せなかった項目を利用者向けに集約する。 */
async function describeStuck(stuck: TrashRecord[]): Promise<TrashWarn | null> {
  if (!stuck.length) return null
  const volumes = new Set(await Promise.all(stuck.map((r) => volumeRootOf(r.original))))
  return { count: stuck.length, volume: volumes.size === 1 ? [...volumes][0] : null }
}

/** レンダラーの準備ができたら保留中の警告を一度だけ取り出す。 */
export function takePendingTrashWarn(): TrashWarn | null {
  const w = pendingTrashWarn
  pendingTrashWarn = null
  return w
}

/** ごみ箱への移動に失敗した項目は返し、一時保管に残す。 */
export async function flush(records: TrashRecord[]): Promise<TrashRecord[]> {
  const stuck: TrashRecord[] = []
  const done: TrashRecord[] = []
  for (const r of records) {
    try {
      await shell.trashItem(r.staged)
    } catch {
      stuck.push(r)
      continue
    }
    done.push(r)
    // 移動後の管理情報の削除失敗は次回整理し、移動失敗とは区別する。
    await discard(bucketOf(r.staged)).catch(() => {})
  }
  untrack(done)
  pendingTrashWarn = await describeStuck(stuck)
  if (stuck.length) {
    console.warn(
      `[trash] ${stuck.length} item(s) could not reach the Recycle Bin and are still staged; the next startup sweep retries them:`,
      stuck.map((r) => r.staged),
    )
  }
  return stuck
}

export async function flushAll(): Promise<TrashRecord[]> { return flush([...live]) }

async function listDir(dir: string): Promise<string[]> {
  try { return await readdir(dir) } catch { return [] }
}

async function listDirents(dir: string): Promise<Dirent[]> {
  try { return await readdir(dir, { withFileTypes: true }) } catch { return [] }
}

/** 起動時に前回の一時保管を整理する。今回の取り消し対象は含めない。 */
export async function sweep(roots: string[] = knownRoots()): Promise<string[]> {
  const recovered: string[] = []
  // 起動時に残った失敗を利用者に通知する。
  const stuck: TrashRecord[] = []
  for (const root of roots) {
    for (const entry of await listDirents(root)) {
      if (!entry.isDirectory()) continue // 管理ファイルは discard で対にして処理する。
      const bucket = join(root, entry.name)
      const items = await listDir(bucket)
      const rec = await readManifest(bucket)
      let ok = true
      for (const item of items) {
        try { await shell.trashItem(join(bucket, item)) } catch { ok = false }
      }
      if (!ok) {
        // 管理情報のない旧形式でも保管先からボリュームを推定できる。
        if (items.length) stuck.push(rec ?? { original: bucket, staged: bucket, name: entry.name })
        continue // 次回再試行できるよう保管したままにする。
      }
      await discard(bucket).catch(() => {}) // 1件の失敗で全体を中止しない。
      if (items.length) recovered.push(rec?.original ?? bucket)
    }
  }
  if (recovered.length) {
    console.log(`[trash] swept ${recovered.length} orphaned item(s) to the Recycle Bin:`, recovered)
  }
  pendingTrashWarn = await describeStuck(stuck)
  return recovered
}

// 復元した項目を登録から外す。
export async function restoreAndUntrack(records: TrashRecord[]): Promise<void> {
  await restore(records)
  untrack(records)
}
