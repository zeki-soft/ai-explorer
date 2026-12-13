import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({ clipboard: { clear: vi.fn() } }))

const { parseReadOutput, writeInput, WRITE_SCRIPT, READ_SCRIPT } = await import('../src/main/fileclip')

describe('parseReadOutput', () => {
  it('ファイル一覧と切り取りかどうかを読み取る', () => {
    expect(parseReadOutput('{"paths":["C:\\\\a.txt","C:\\\\b"],"cut":true}')).toEqual({ paths: ['C:\\a.txt', 'C:\\b'], cut: true })
  })
  it('1件だけのときに文字列で返っても一覧として扱う', () => {
    expect(parseReadOutput('{"paths":"C:\\\\a.txt","cut":false}')).toEqual({ paths: ['C:\\a.txt'], cut: false })
  })
  it('ファイルがなければ空の一覧', () => {
    expect(parseReadOutput('{"paths":[],"cut":false}')).toEqual({ paths: [], cut: false })
  })
  it('形式が違えば null', () => {
    expect(parseReadOutput('')).toBeNull()
    expect(parseReadOutput('not json')).toBeNull()
    expect(parseReadOutput('{"paths":[1],"cut":false}')).toBeNull()
  })
})

describe('writeInput', () => {
  it('1行目に操作、2行目以降にパスを並べる', () => {
    expect(writeInput(['C:\\a', 'C:\\日本語.txt'], true)).toBe('cut\nC:\\a\nC:\\日本語.txt')
    expect(writeInput(['C:\\a'], false)).toBe('copy\nC:\\a')
  })
})

describe('scripts', () => {
  it('エクスプローラーが読む形式（ファイル一覧と Preferred DropEffect）を使う', () => {
    expect(WRITE_SCRIPT).toContain('SetFileDropList')
    expect(WRITE_SCRIPT).toContain('Preferred DropEffect')
    expect(READ_SCRIPT).toContain('DataFormats]::FileDrop')
    expect(READ_SCRIPT).toContain('Preferred DropEffect')
  })
  it('パスはスクリプトに埋め込まず標準入力で渡す', () => {
    expect(WRITE_SCRIPT).toContain('[Console]::In.ReadToEnd()')
    expect(WRITE_SCRIPT).not.toContain('${')
  })
})
