// #9: ファイル一覧の列幅。幅の計算と、settings.json への保存を確かめる。
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, existsSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MIN_COLUMN_WIDTHS, freezeWidths, resizeColumn, columnVars } from '../src/shared/columns'

const dirBox = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => dirBox.dir } }))
const { getSettings, setSettings } = await import('../src/main/settings')

beforeAll(() => { dirBox.dir = mkdtempSync(join(tmpdir(), `ce-columns-${process.pid}-`)) })
afterAll(() => { rmSync(dirBox.dir, { recursive: true, force: true }) })
const file = () => join(dirBox.dir, 'settings.json')
beforeEach(() => { if (existsSync(file())) unlinkSync(file()) })

const widths = { name: 300, modified: 152, type: 150, size: 96 }

describe('freezeWidths', () => {
  it('takes the on-screen width of every visible column', () => {
    expect(freezeWidths(undefined, { name: 412.4, modified: 152, type: 170, size: 96 }))
      .toEqual({ name: 412, modified: 152, type: 170, size: 96 })
  })

  it('keeps the saved width of a column hidden by a narrow pane, or the default', () => {
    expect(freezeWidths(widths, { name: 200, modified: 0, type: 0, size: 90 }))
      .toEqual({ name: 200, modified: 152, type: 150, size: 90 })
    expect(freezeWidths(undefined, { name: 200 })).toEqual({ name: 200, modified: 152, type: 150, size: 96 })
  })
})

describe('resizeColumn', () => {
  it('changes only the dragged column', () => {
    expect(resizeColumn(widths, 'modified', 201.6)).toEqual({ ...widths, modified: 202 })
  })

  it('never goes below the minimum, so a column cannot disappear', () => {
    for (const k of ['name', 'modified', 'type', 'size'] as const) {
      expect(resizeColumn(widths, k, -50)[k]).toBe(MIN_COLUMN_WIDTHS[k])
      expect(MIN_COLUMN_WIDTHS[k]).toBeGreaterThanOrEqual(40)
    }
  })
})

describe('columnVars', () => {
  it('leaves the stylesheet defaults alone until a column has been resized', () => {
    expect(columnVars(undefined)).toEqual({})
  })

  it('names one CSS variable per column', () => {
    expect(columnVars(widths)).toEqual({
      '--col-name': '300px', '--col-modified': '152px', '--col-type': '150px', '--col-size': '96px',
    })
  })
})

describe('Settings.columnWidths', () => {
  it('is absent on a fresh profile', () => {
    expect(getSettings().columnWidths).toBeUndefined()
  })

  it('survives a restart', () => {
    setSettings({ columnWidths: widths })
    expect(getSettings().columnWidths).toEqual(widths)
  })

  it('keeps a resized status column while viewing a folder without it', () => {
    const withStatus = resizeColumn(freezeWidths(widths, { status: 80 }), 'status', 101)
    setSettings({ columnWidths: withStatus })
    const restored = freezeWidths(getSettings().columnWidths, { status: 0 })
    expect(restored).toEqual({ ...widths, status: 101 })
    expect(columnVars(restored)['--col-status']).toBe('101px')
  })

  it('repairs hand-edited values and drops unusable ones', () => {
    writeFileSync(file(), JSON.stringify({ columnWidths: { name: 1, modified: 1e9, type: 150, size: 96 } }))
    expect(getSettings().columnWidths).toEqual({ name: MIN_COLUMN_WIDTHS.name, modified: 4000, type: 150, size: 96 })
    for (const bad of ['wide', null, [], { name: 300 }, { ...widths, size: 'x' }]) {
      writeFileSync(file(), JSON.stringify({ columnWidths: bad }))
      expect(getSettings().columnWidths).toBeUndefined()
    }
  })
})
