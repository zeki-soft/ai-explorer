import { describe, it, expect } from 'vitest'
import { emptySelection, applyClick } from '../src/renderer/selection'
import { applyKeyMove, isNavKey, nextTypeAhead, typeAheadMatch } from '../src/renderer/listnav'

const arr = (s: { indices: Set<number> }) => [...s.indices].sort((a, b) => a - b)

describe('isNavKey', () => {
  it('一覧の移動キーだけを受け付ける', () => {
    for (const k of ['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']) expect(isNavKey(k)).toBe(true)
    for (const k of ['ArrowLeft', 'Enter', 'a', 'Tab']) expect(isNavKey(k)).toBe(false)
  })
})

describe('applyKeyMove', () => {
  const at = (i: number) => applyClick(emptySelection(), i, { ctrl: false, shift: false })

  it('何も選ばれていなければ先頭を選ぶ（End は末尾）', () => {
    expect(arr(applyKeyMove(emptySelection(), 'ArrowDown', 5, 3, false))).toEqual([0])
    expect(arr(applyKeyMove(emptySelection(), 'ArrowUp', 5, 3, false))).toEqual([0])
    expect(arr(applyKeyMove(emptySelection(), 'End', 5, 3, false))).toEqual([4])
  })

  it('上下で1行ずつ移動し、端で止まる', () => {
    expect(arr(applyKeyMove(at(2), 'ArrowDown', 5, 3, false))).toEqual([3])
    expect(arr(applyKeyMove(at(2), 'ArrowUp', 5, 3, false))).toEqual([1])
    expect(arr(applyKeyMove(at(4), 'ArrowDown', 5, 3, false))).toEqual([4])
    expect(arr(applyKeyMove(at(0), 'ArrowUp', 5, 3, false))).toEqual([0])
  })

  it('Home / End と PageUp / PageDown', () => {
    expect(arr(applyKeyMove(at(2), 'Home', 10, 3, false))).toEqual([0])
    expect(arr(applyKeyMove(at(2), 'End', 10, 3, false))).toEqual([9])
    expect(arr(applyKeyMove(at(2), 'PageDown', 10, 3, false))).toEqual([5])
    expect(arr(applyKeyMove(at(8), 'PageDown', 10, 3, false))).toEqual([9])
    expect(arr(applyKeyMove(at(5), 'PageUp', 10, 3, false))).toEqual([2])
    expect(arr(applyKeyMove(at(1), 'PageUp', 10, 3, false))).toEqual([0])
  })

  it('移動先を次の移動の起点にする', () => {
    const s = applyKeyMove(at(2), 'ArrowDown', 5, 3, false)
    expect(s.focus).toBe(3)
    expect(arr(applyKeyMove(s, 'ArrowDown', 5, 3, false))).toEqual([4])
  })

  it('Shift 付きは起点から範囲選択し、逆方向に戻ると範囲が縮む', () => {
    let s = applyKeyMove(at(2), 'ArrowDown', 10, 3, true)
    s = applyKeyMove(s, 'ArrowDown', 10, 3, true)
    expect(arr(s)).toEqual([2, 3, 4])
    s = applyKeyMove(s, 'ArrowUp', 10, 3, true)
    expect(arr(s)).toEqual([2, 3])
    s = applyKeyMove(s, 'ArrowUp', 10, 3, true)
    s = applyKeyMove(s, 'ArrowUp', 10, 3, true)
    expect(arr(s)).toEqual([1, 2])
    expect(arr(applyKeyMove(at(2), 'End', 5, 3, true))).toEqual([2, 3, 4])
  })

  it('Ctrl+クリックで選んだ項目を起点にする', () => {
    let s = applyClick(at(1), 6, { ctrl: true, shift: false })
    s = applyKeyMove(s, 'ArrowDown', 10, 3, false)
    expect(arr(s)).toEqual([7])
  })

  it('空の一覧では選択を変えない', () => {
    const s = emptySelection()
    expect(applyKeyMove(s, 'ArrowDown', 0, 3, false)).toBe(s)
  })

  it('一覧が縮んで起点が範囲外になっても範囲内に収める', () => {
    expect(arr(applyKeyMove(at(9), 'ArrowUp', 3, 3, false))).toEqual([2])
  })
})

describe('nextTypeAhead', () => {
  it('間を空けずに入力すると文字をつなげる', () => {
    let t = nextTypeAhead(null, 'v', 1000)
    t = nextTypeAhead(t, 'i', 1300)
    expect(t.buffer).toBe('vi')
  })
  it('一定時間が過ぎると新しく始める', () => {
    let t = nextTypeAhead(null, 'v', 1000)
    t = nextTypeAhead(t, 'z', 3000)
    expect(t.buffer).toBe('z')
  })
})

describe('typeAheadMatch', () => {
  const names = ['DVDFab', 'e-tax', 'Visual Studio 2019', 'Visual Studio 2022', 'WindowsPowerShell', 'zekisoft', 'Zoom']

  it('入力した文字で始まる項目へ移動する（大文字小文字を区別しない）', () => {
    expect(typeAheadMatch(names, null, 'd')).toBe(0)
    expect(typeAheadMatch(names, null, 'W')).toBe(4)
  })
  it('1文字の入力は現在の項目の次から探し、末尾から先頭へ戻る', () => {
    expect(typeAheadMatch(names, 2, 'v')).toBe(3)
    expect(typeAheadMatch(names, 3, 'v')).toBe(2)
    expect(typeAheadMatch(names, 5, 'z')).toBe(6)
    expect(typeAheadMatch(names, 6, 'z')).toBe(5)
  })
  it('同じ文字を続けて打つと、その文字で始まる項目を順に巡る', () => {
    expect(typeAheadMatch(names, 5, 'zz')).toBe(6)
  })
  it('複数文字の入力は現在の項目も候補に含め、続けて打っても位置が変わらない', () => {
    expect(typeAheadMatch(names, 2, 'vis')).toBe(2)
    expect(typeAheadMatch(names, 2, 'visual studio 2022')).toBe(3)
    expect(typeAheadMatch(names, null, 'zo')).toBe(6)
  })
  it('一致する項目がなければ null', () => {
    expect(typeAheadMatch(names, 0, 'q')).toBeNull()
    expect(typeAheadMatch([], null, 'a')).toBeNull()
  })
})
