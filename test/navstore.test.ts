// #12 ナビゲーションのツリーの状態。
import { describe, it, expect, vi } from 'vitest'
import { createNavStore, driveName, serversOf } from '../src/renderer/navstore'
import type { DriveInfo } from '../src/shared/types'

const C: DriveInfo = { root: 'C:\\', label: 'Windows', kind: 'fixed' }
const E: DriveInfo = { root: 'E:\\', label: '', kind: 'removable' }
const Z: DriveInfo = { root: 'Z:\\', label: '', kind: 'network', remote: '\\\\nas\\share' }

function setup() {
  const api = {
    navDrives: vi.fn(async (): Promise<DriveInfo[] | null> => [C, E]),
    navDistros: vi.fn(async (): Promise<string[] | null> => ['Ubuntu']),
    navSubdirs: vi.fn(async (p: string) => [{ name: 'sub', path: p + 'sub' }]),
    navShares: vi.fn(async (s: string) => [{ name: 'share', path: `\\\\${s}\\share` }]),
  }
  return { api, store: createNavStore(api) }
}
const tick = () => new Promise(r => setTimeout(r))

describe('表示名と接続先', () => {
  it('ボリューム名とドライブ文字を並べ、名前が無ければ種類で補う', () => {
    expect(driveName(C)).toBe('Windows (C:)')
    expect(driveName({ ...C, label: '' })).toBe('ローカル ディスク (C:)')
    expect(driveName(E)).toBe('USB ドライブ (E:)')
    expect(driveName(Z)).toBe('ネットワーク ドライブ (Z:)')
    expect(driveName({ ...E, kind: 'cdrom' })).toBe('CD ドライブ (E:)')
  })

  it('接続先のサーバーは重複を除き、WSL の割り当ては含めない', () => {
    const map = (root: string, remote: string): DriveInfo => ({ ...Z, root, remote })
    expect(serversOf([C, Z, map('Y:\\', '\\\\NAS\\other'), map('X:\\', '\\\\box\\a'), map('W:\\', '\\\\wsl.localhost\\Ubuntu')]))
      .toEqual(['box', 'nas'])
  })
})

describe('createNavStore', () => {
  it('PC は最初から開き、refresh で一覧を持つ', async () => {
    const { store } = setup()
    const changed = vi.fn()
    store.subscribe(changed)
    await store.refresh()
    expect(store.get().open.has('PC')).toBe(true)
    expect(store.get().drives).toEqual([C, E])
    expect(store.get().distros).toEqual(['Ubuntu'])
    expect(changed).toHaveBeenCalled()
  })

  it('開くと子を読み、閉じて開き直すと読み直す', async () => {
    const { api, store } = setup()
    store.toggle('C:\\')
    await tick()
    expect(store.get().children.get('C:\\')).toEqual([{ name: 'sub', path: 'C:\\sub' }])
    store.toggle('C:\\')
    expect(store.get().open.has('C:\\')).toBe(false)
    store.toggle('C:\\')
    await tick()
    expect(api.navSubdirs).toHaveBeenCalledTimes(2)
  })

  it('サーバーは共有を読み、見出しは何も読まない', async () => {
    const { api, store } = setup()
    store.toggle('network')
    store.toggle('linux')
    store.toggle('\\\\nas')
    await tick()
    expect(api.navShares).toHaveBeenCalledWith('nas')
    expect(api.navSubdirs).not.toHaveBeenCalled()
  })

  it('取得に失敗したら直前の一覧を残す', async () => {
    const { api, store } = setup()
    await store.refresh()
    api.navDrives.mockResolvedValueOnce(null)
    api.navDistros.mockRejectedValueOnce(new Error('x'))
    await store.refresh()
    expect(store.get().drives).toEqual([C, E])
    expect(store.get().distros).toEqual(['Ubuntu'])
  })

  it('取り外したドライブは閉じて、読み直さない', async () => {
    const { api, store } = setup()
    await store.refresh()
    store.toggle('C:\\')
    store.toggle('E:\\')
    store.toggle('E:\\sub')
    await tick()
    api.navSubdirs.mockClear()
    api.navDrives.mockResolvedValueOnce([C])
    await store.refresh()
    await tick()
    expect([...store.get().open].sort()).toEqual(['C:\\', 'PC'])
    expect(store.get().children.has('E:\\')).toBe(false)
    expect(api.navSubdirs.mock.calls).toEqual([['C:\\']])
  })

  it('取得中の更新要求は、終了後にもう一度だけ取得する', async () => {
    const { api, store } = setup()
    let release!: (d: DriveInfo[]) => void
    api.navDrives.mockImplementationOnce(() => new Promise(r => { release = r }))
    const first = store.refresh()
    void store.refresh()
    const third = store.refresh()
    release([C])
    await Promise.all([first, third])
    expect(api.navDrives).toHaveBeenCalledTimes(2)
    expect(store.get().drives).toEqual([C, E])
  })

  it('応答を待っている項目は、開閉を繰り返しても重ねて読まない', async () => {
    const { api, store } = setup()
    api.navSubdirs.mockImplementation(() => new Promise(() => {}))
    store.toggle('Z:\\')
    store.toggle('Z:\\')
    store.toggle('Z:\\')
    await tick()
    expect(api.navSubdirs).toHaveBeenCalledTimes(1)
  })
})
