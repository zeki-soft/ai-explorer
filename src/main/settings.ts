import { app } from 'electron'
import { join } from 'node:path'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import {
  AGENT_FREE_SESSION_CHOICES, DEFAULT_AGENT_FREE_SESSIONS, type Settings,
} from '../shared/types'
import { normalizeColumnWidths } from '../shared/columns'

const DEFAULTS: Settings = {
  ideCommand: 'code',
  mode: 'explorer',
  groupWithSource: true,
  // KAN-42 既存設定に項目がない場合も既定で有効にする。
  agentControl: true,
  agentFreeSessions: DEFAULT_AGENT_FREE_SESSIONS,
  // KAN-77 通知関連は初期状態ですべて無効。未設定は未確認とみなす。
  notifySound: false,
  notifyDesktop: false,
  autoSwitchOnInput: false,
}
const file = () => join(app.getPath('userData'), 'settings.json')

/** KAN-64 手動編集された上限値も保存前に正規化する。 */
// KAN-77 通知の不正な設定値も読み込み時に修正する。
const bool = (v: unknown, def: boolean): boolean => (typeof v === 'boolean' ? v : def)

function normalize(s: Settings): Settings {
  const n = (AGENT_FREE_SESSION_CHOICES as readonly number[]).includes(s.agentFreeSessions)
    ? s.agentFreeSessions
    : DEFAULT_AGENT_FREE_SESSIONS
  const spaceKeybinds = normalizeSpaceKeybinds(s.spaceKeybinds)
  const notifySound = bool(s.notifySound, DEFAULTS.notifySound)
  const notifyDesktop = bool(s.notifyDesktop, DEFAULTS.notifyDesktop)
  const autoSwitchOnInput = bool(s.autoSwitchOnInput, DEFAULTS.autoSwitchOnInput)
  const columnWidths = normalizeColumnWidths(s.columnWidths)
  // ショートカットの内容が変わらない場合は不要な更新を避ける。
  return (
    n === s.agentFreeSessions && spaceKeybinds === s.spaceKeybinds &&
    notifySound === s.notifySound && notifyDesktop === s.notifyDesktop &&
    autoSwitchOnInput === s.autoSwitchOnInput && s.columnWidths === undefined
  )
    ? s
    : { ...s, agentFreeSessions: n, spaceKeybinds, notifySound, notifyDesktop, autoSwitchOnInput, columnWidths }
}

type ModsLike = { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean }
type KeyBindingLike = { mods: ModsLike; key: string }
type SpaceKeybindsLike = NonNullable<Settings['spaceKeybinds']>

function isMods(v: unknown): v is ModsLike {
  if (typeof v !== 'object' || v === null) return false
  const o = v as Record<string, unknown>
  // KAN-64 通常の文字入力を妨げないよう修飾キーを必須とする。
  const hasAModifier = !!o.ctrl || !!o.shift || !!o.alt || !!o.meta
  return (
    hasAModifier &&
    (o.ctrl === undefined || typeof o.ctrl === 'boolean') &&
    (o.shift === undefined || typeof o.shift === 'boolean') &&
    (o.alt === undefined || typeof o.alt === 'boolean') &&
    (o.meta === undefined || typeof o.meta === 'boolean')
  )
}

function isKeyBinding(v: unknown): v is KeyBindingLike {
  if (typeof v !== 'object' || v === null) return false
  const o = v as Record<string, unknown>
  return isMods(o.mods) && typeof o.key === 'string' && o.key.length > 0
}

const modsSignature = (m: ModsLike): string => `${!!m.ctrl}|${!!m.shift}|${!!m.alt}|${!!m.meta}`

/** KAN-83 不正なキー設定は未設定時と同じ既定値に戻す。 */
function normalizeSpaceKeybinds(raw: unknown): Settings['spaceKeybinds'] {
  if (typeof raw !== 'object' || raw === null) return undefined
  const o = raw as Record<string, unknown>
  const out: SpaceKeybindsLike = {}
  if (isMods(o.switchUnpinned)) out.switchUnpinned = o.switchUnpinned
  if (isMods(o.switchPinned)) out.switchPinned = o.switchPinned
  if (isKeyBinding(o.cycleNext)) out.cycleNext = o.cycleNext
  if (isKeyBinding(o.cyclePrev)) out.cyclePrev = o.cyclePrev

  // 競合は決められた優先順で解消する。
  if (
    out.switchUnpinned && out.switchPinned &&
    modsSignature(out.switchUnpinned) === modsSignature(out.switchPinned)
  ) delete out.switchPinned
  if (
    out.cycleNext && out.cyclePrev &&
    modsSignature(out.cycleNext.mods) === modsSignature(out.cyclePrev.mods) &&
    out.cycleNext.key === out.cyclePrev.key
  ) delete out.cyclePrev

  return Object.keys(out).length ? out : undefined
}

export function getSettings(): Settings {
  try {
    if (!existsSync(file())) return { ...DEFAULTS }
    return normalize({ ...DEFAULTS, ...JSON.parse(readFileSync(file(), 'utf8')) })
  } catch {
    return { ...DEFAULTS }
  }
}

export function setSettings(patch: Partial<Settings>): Settings {
  const merged = normalize({ ...getSettings(), ...patch })
  writeFileSync(file(), JSON.stringify(merged, null, 2), 'utf8')
  return merged
}
