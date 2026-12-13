import { describe, it, expect } from 'vitest'
import { clipStillOnOs, cutPathSet } from '../src/renderer/clipsync'

describe('cutPathSet (#8)', () => {
  it('returns the cut paths so the list can fade them', () => {
    expect(cutPathSet({ mode: 'cut', paths: ['C:\\a', 'C:\\b'] })).toEqual(new Set(['C:\\a', 'C:\\b']))
  })
  it('fades nothing for a copy, an empty cut, or no clipboard', () => {
    expect(cutPathSet({ mode: 'copy', paths: ['C:\\a'] })).toBeNull()
    expect(cutPathSet({ mode: 'cut', paths: [] })).toBeNull()
    expect(cutPathSet(null)).toBeNull()
  })
})

describe('clipStillOnOs (#8)', () => {
  const cut = { mode: 'cut' as const, paths: ['C:\\work\\a.txt', 'C:\\work\\b.txt'] }
  it('is true while the OS clipboard still holds the same files with the same effect', () => {
    expect(clipStillOnOs(cut, { cut: true, paths: ['C:\\work\\b.txt', 'C:\\work\\a.txt'] })).toBe(true)
  })
  it('ignores case, as Windows paths do', () => {
    expect(clipStillOnOs(cut, { cut: true, paths: ['c:\\WORK\\a.txt', 'C:\\work\\B.TXT'] })).toBe(true)
  })
  it('is false once another app replaced the clipboard (empty file list)', () => {
    expect(clipStillOnOs(cut, { cut: false, paths: [] })).toBe(false)
  })
  it('is false when the same files are now a copy, or the set differs', () => {
    expect(clipStillOnOs(cut, { cut: false, paths: cut.paths })).toBe(false)
    expect(clipStillOnOs(cut, { cut: true, paths: ['C:\\work\\a.txt'] })).toBe(false)
    expect(clipStillOnOs(cut, { cut: true, paths: ['C:\\work\\a.txt', 'C:\\work\\c.txt'] })).toBe(false)
  })
})
