// KAN-89 ファイルシステムにアクセスするボリューム判定はメイン側に集約する。
import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { driveKey, isWindows, sameDrive } from '../shared/pathutil'

/** KAN-65 デバイス番号を取得する。取得できなければ null。 */
async function devOf(p: string): Promise<number | null> {
  try {
    return (await stat(p)).dev
  } catch {
    return null
  }
}

/** 同じボリューム上で移動できるかを判定する。 */
export async function sameVolume(a: string, b: string): Promise<boolean> {
  if (isWindows) return sameDrive(a, b)
  const [da, db] = await Promise.all([devOf(a), devOf(b)])
  return da !== null && da === db
}

/** Windows はドライブまたは共有、POSIX はマウント先を返す。 */
export async function volumeRootOf(p: string): Promise<string> {
  if (isWindows) {
    const key = driveKey(p)
    return key.startsWith('\\\\') ? key : key.toUpperCase() + '\\'
  }
  // 消えたパスでは存在する祖先までさかのぼる。
  let cur = p
  let dev = await devOf(cur)
  while (dev === null && dirname(cur) !== cur) {
    cur = dirname(cur)
    dev = await devOf(cur)
  }
  if (dev === null) return '/'
  for (;;) {
    const up = dirname(cur)
    if (up === cur || (await devOf(up)) !== dev) return cur
    cur = up
  }
}
