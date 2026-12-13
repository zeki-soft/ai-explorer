// #12 ナビゲーションに出すドライブ・WSL・フォルダーの取得。
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseDrives, parseDistros, listSubdirs } from '../src/main/drives'

describe('parseDrives', () => {
  it('種類とルート、ネットワークの接続先を読む', () => {
    const json = JSON.stringify([
      { DeviceID: 'C:', DriveType: 3, VolumeName: 'Windows', ProviderName: null },
      { DeviceID: 'E:', DriveType: 2, VolumeName: null, ProviderName: null },
      { DeviceID: 'F:', DriveType: 5, VolumeName: '', ProviderName: null },
      { DeviceID: 'Z:', DriveType: 4, VolumeName: 'share', ProviderName: '\\\\nas\\share' },
    ])
    expect(parseDrives(json)).toEqual([
      { root: 'C:\\', label: 'Windows', kind: 'fixed' },
      { root: 'E:\\', label: '', kind: 'removable' },
      { root: 'F:\\', label: '', kind: 'cdrom' },
      { root: 'Z:\\', label: 'share', kind: 'network', remote: '\\\\nas\\share' },
    ])
  })

  it('1台だけのときの単一オブジェクトも読む', () => {
    const json = JSON.stringify({ DeviceID: 'C:', DriveType: 3, VolumeName: 'Windows' })
    expect(parseDrives(json)).toEqual([{ root: 'C:\\', label: 'Windows', kind: 'fixed' }])
  })

  it.each(['', 'not json', 'null', '[]', '[{"DriveType":3}]'])('読めない出力 %j は null', (out) => {
    expect(parseDrives(out)).toBeNull()
  })
})

describe('parseDistros', () => {
  it('reg query の出力からディストリビューション名を読む', () => {
    const out = [
      '',
      'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss\\{047fd670}',
      '    DistributionName    REG_SZ    docker-desktop',
      '',
      'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss\\{ac4c9676}',
      '    DistributionName    REG_SZ    Ubuntu',
      '',
      'End of search: 2 match(es) found.',
    ].join('\r\n')
    expect(parseDistros(out)).toEqual(['docker-desktop', 'Ubuntu'])
  })

  it('何も無ければ空', () => {
    expect(parseDistros('')).toEqual([])
  })
})

describe('listSubdirs', () => {
  let dir = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ce-drives-'))
    for (const n of ['b10', 'b2', 'a', '.git', '$Recycle.Bin']) mkdirSync(join(dir, n))
    writeFileSync(join(dir, 'file.txt'), 'x')
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('フォルダーだけを数値順で返し、ファイルと隠し項目は除く', async () => {
    expect(await listSubdirs(dir)).toEqual(['a', 'b2', 'b10'].map(name => ({ name, path: join(dir, name) })))
  })

  it('読めないパスは空', async () => {
    expect(await listSubdirs(join(dir, 'missing'))).toEqual([])
  })
})
