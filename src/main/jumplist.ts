/** #22 タスクバーの右クリックメニュー（ジャンプリスト）に渡す値を組み立てる。 */
import type { AppDetailsOptions, Task } from 'electron'
import { orderSpaces } from '../shared/spaceorder'
import type { Space } from '../shared/types'

export type LaunchTarget = {
  execPath: string
  /** 開発起動で electron.exe に渡すアプリのフォルダー。インストール版は null。 */
  appRoot: string | null
  iconPath: string
}

type Listed = Pick<Space, 'id' | 'name' | 'pinned'>

/** Windows のコマンドライン規則で、値を必ず1つの引数にする。 */
const quote = (v: string) => `"${v.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`

const appArgs = (t: LaunchTarget) => (t.appRoot === null ? [] : [quote(t.appRoot)])

/** 指定しないと開発起動では electron.exe の名前とアイコンが表示される。 */
export function appDetails(appId: string, t: LaunchTarget): AppDetailsOptions {
  return {
    appId,
    appIconPath: t.iconPath,
    appIconIndex: 0,
    // ピン留めした項目はこのコマンドで起動する。表示名と両方指定しないと無視される。
    relaunchCommand: [quote(t.execPath), ...appArgs(t)].join(' '),
    relaunchDisplayName: 'AI Explorer',
  }
}

export function workspaceTasks(spaces: readonly Listed[], t: LaunchTarget): Task[] {
  return orderSpaces(spaces).map((s) => {
    const title = s.name || 'ワークスペース'
    return {
      program: t.execPath,
      arguments: [...appArgs(t), '--workspace', quote(s.id)].join(' '),
      title,
      description: title,
      iconPath: t.iconPath,
      iconIndex: 0,
    }
  })
}

/** ワークスペースは頻繁に保存されるため、一覧が変わったときだけ書き込む。 */
export function createTaskUpdater(
  t: LaunchTarget,
  write: (tasks: Task[]) => boolean,
): (spaces: readonly Listed[]) => void {
  let written = ''
  return (spaces) => {
    const tasks = workspaceTasks(spaces, t)
    const next = JSON.stringify(tasks)
    if (next === written) return
    // 失敗したときは次の保存でもう一度試す。
    if (write(tasks)) written = next
  }
}
