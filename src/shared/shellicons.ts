export const SHELL_LOCATIONS = {
  home: '::{F874310E-B6B7-47DC-BC84-B9E6B38F5903}',
  pc: '::{20D04FE0-3AEA-1069-A2D8-08002B30309D}',
  network: '::{F02C1A0D-BE21-4350-88B0-7367FC96EF3C}',
  linux: '::{B2B4A4D1-2754-4140-A2EB-9A76D9D7CDC6}',
} as const

export type ShellLocation = keyof typeof SHELL_LOCATIONS
export type ShellIconRequest =
  | { kind: 'location'; value: ShellLocation }
  | { kind: 'extension' | 'path' | 'overlay'; value: string }

export const SHELL_ICON_BATCH = 32
export const absoluteShellPath = /^(?:[A-Za-z]:\\|\\\\[^\\])/

export const isShellIconPath = (request: ShellIconRequest) => request.kind === 'path' || request.kind === 'overlay'

const individualExtensions = new Set(['.exe', '.lnk', '.ico', '.url', '.scr', '.cpl', '.dll', '.cur', '.ani', '.msc', '.appref-ms'])

export function shellIconRequest(path: string | undefined, directory: boolean, location?: ShellLocation): ShellIconRequest | undefined {
  if (location) return { kind: 'location', value: location }
  if (!path) return undefined
  const normalized = path.replace(/\//g, '\\')
  if (!absoluteShellPath.test(normalized)) return undefined
  const extension = /\.[^.\\]+$/.exec(normalized)?.[0].toLowerCase() ?? ''
  if (directory || individualExtensions.has(extension)) return { kind: 'path', value: normalized }
  return { kind: 'extension', value: extension }
}
