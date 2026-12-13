import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'

const h = vi.hoisted(() => ({ spawn: vi.fn() }))

vi.mock('node:child_process', () => ({ spawn: h.spawn }))

const { showProperties } = await import('../src/main/properties')

/** 起動した PowerShell の代役。標準入力の内容を控え、出力と終了はテストから起こす。 */
function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill: vi.fn(),
    input: '',
  })
  child.stdin.on('data', (c: Buffer) => { child.input += c.toString('utf8') })
  return child
}

let child: ReturnType<typeof fakeChild>

beforeEach(() => {
  child = fakeChild()
  h.spawn.mockReset()
  h.spawn.mockImplementation(() => child)
})
afterEach(() => { vi.useRealTimers() })

const shown = () => child.stdout.write('shown\r\n')

describe('showProperties', () => {
  it('パスはコマンドに埋め込まず、標準入力で1行に1つ渡す', async () => {
    const paths = ["C:\\a b\\'quote'.txt", 'C:\\日本語\\$(x).txt']
    const done = showProperties(paths)
    shown()
    await done
    expect(child.input).toBe(paths.join('\n'))
    const [exe, args] = h.spawn.mock.calls[0] as [string, string[]]
    expect(exe).toBe('powershell.exe')
    expect(args).toContain('-STA')
    const script = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le')
    expect(script).not.toContain('quote')
    expect(script).not.toContain('日本語\\')
  })

  it('画面が出た時点で true を返し、プロセスは閉じられるまで残す', async () => {
    const done = showProperties(['C:\\a'])
    shown()
    await expect(done).resolves.toBe(true)
    expect(child.kill).not.toHaveBeenCalled()
  })

  it('画面が出ないまま終了したら false', async () => {
    const done = showProperties(['C:\\a'])
    child.emit('close', 1)
    await expect(done).resolves.toBe(false)
  })

  it('PowerShell を起動できなければ false', async () => {
    const done = showProperties(['C:\\a'])
    child.emit('error', new Error('ENOENT'))
    await expect(done).resolves.toBe(false)
  })

  it('いつまでも画面が出なければプロセスを終了して false', async () => {
    vi.useFakeTimers()
    const done = showProperties(['C:\\a'])
    await vi.advanceTimersByTimeAsync(30_000)
    await expect(done).resolves.toBe(false)
    expect(child.kill).toHaveBeenCalled()
  })

  it('画面が出る前に同じ対象をもう一度頼んでも、1つしか開かない', async () => {
    const first = showProperties(['C:\\a', 'C:\\b'])
    const second = showProperties(['C:\\a', 'C:\\b'])
    shown()
    await expect(Promise.all([first, second])).resolves.toEqual([true, true])
    expect(h.spawn).toHaveBeenCalledTimes(1)
  })

  it('画面が出たあとは、同じ対象をもう一度開ける', async () => {
    const first = showProperties(['C:\\a'])
    shown()
    await first
    child = fakeChild()
    const second = showProperties(['C:\\a'])
    shown()
    await second
    expect(h.spawn).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['配列でない', 'C:\\a'],
    ['空', []],
    ['文字列でない', [1]],
    ['相対パス', ['a.txt']],
    ['改行を含む', ['C:\\a\nC:\\b']],
  ])('不正な指定（%s）は起動せずに false', async (_name, paths) => {
    await expect(showProperties(paths)).resolves.toBe(false)
    expect(h.spawn).not.toHaveBeenCalled()
  })
})
