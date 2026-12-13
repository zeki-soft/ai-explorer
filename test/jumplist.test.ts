// #22 タスクバーの右クリックメニューに渡す値の組み立て。
import { describe, it, expect, vi } from 'vitest'
import { appDetails, createTaskUpdater, workspaceTasks, type LaunchTarget } from '../src/main/jumplist'

const packaged: LaunchTarget = {
  execPath: 'C:\\Program Files\\AI Explorer\\AI Explorer.exe',
  appRoot: null,
  iconPath: 'C:\\Program Files\\AI Explorer\\resources\\icon.ico',
}
const dev: LaunchTarget = {
  execPath: 'C:\\my repo\\node_modules\\electron\\dist\\electron.exe',
  appRoot: 'C:\\my repo',
  iconPath: 'C:\\my repo\\img\\icon.ico',
}

describe('appDetails', () => {
  it('names the taskbar button AI Explorer and relaunches the installed exe', () => {
    expect(appDetails('com.example.app', packaged)).toEqual({
      appId: 'com.example.app',
      appIconPath: packaged.iconPath,
      appIconIndex: 0,
      relaunchCommand: '"C:\\Program Files\\AI Explorer\\AI Explorer.exe"',
      relaunchDisplayName: 'AI Explorer',
    })
  })

  it('passes the app path to electron.exe in a dev launch', () => {
    expect(appDetails('com.example.app', dev).relaunchCommand)
      .toBe('"C:\\my repo\\node_modules\\electron\\dist\\electron.exe" "C:\\my repo"')
  })
})

describe('workspaceTasks', () => {
  it('lists workspaces in menu order: pinned first, otherwise as stored', () => {
    const tasks = workspaceTasks(
      [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', pinned: true }, { id: 'c', name: 'C' }],
      packaged,
    )
    expect(tasks.map((t) => t.title)).toEqual(['B', 'A', 'C'])
    expect(tasks[0]).toEqual({
      program: packaged.execPath,
      arguments: '--workspace "b"',
      title: 'B',
      description: 'B',
      iconPath: packaged.iconPath,
      iconIndex: 0,
    })
  })

  it('puts the app path before the flag in a dev launch', () => {
    expect(workspaceTasks([{ id: 'a', name: 'A' }], dev)[0].arguments)
      .toBe('"C:\\my repo" --workspace "a"')
  })

  it('quotes an id so it stays one argument', () => {
    expect(workspaceTasks([{ id: 'x" --open C:\\', name: 'A' }], packaged)[0].arguments)
      .toBe('--workspace "x\\" --open C:\\\\"')
  })

  it('gives a nameless workspace a visible title', () => {
    expect(workspaceTasks([{ id: 'a', name: '' }], packaged)[0].title).toBe('ワークスペース')
  })
})

describe('createTaskUpdater', () => {
  it('writes only when the listed workspaces change', () => {
    const write = vi.fn(() => true)
    const update = createTaskUpdater(packaged, write)
    update([{ id: 'a', name: 'A' }])
    update([{ id: 'a', name: 'A' }])
    expect(write).toHaveBeenCalledTimes(1)
    update([{ id: 'a', name: 'renamed' }])
    update([])
    expect(write).toHaveBeenCalledTimes(3)
  })

  it('retries after a failed write', () => {
    const write = vi.fn(() => false)
    const update = createTaskUpdater(packaged, write)
    update([{ id: 'a', name: 'A' }])
    update([{ id: 'a', name: 'A' }])
    expect(write).toHaveBeenCalledTimes(2)
  })
})
