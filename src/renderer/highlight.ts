import type { HighlighterCore } from 'shiki/core'
import { winBasename } from '../shared/pathutil'

/** 閲覧用の構文強調。初期バンドルを抑えるため Shiki と文法は遅延読み込みする。 */

/** 言語 ID ごとに文法を個別に読み込む。 */
const LANGS = {
  tsx: () => import('@shikijs/langs/tsx'),
  python: () => import('@shikijs/langs/python'),
  sql: () => import('@shikijs/langs/sql'),
  rust: () => import('@shikijs/langs/rust'),
  go: () => import('@shikijs/langs/go'),
  java: () => import('@shikijs/langs/java'),
  diff: () => import('@shikijs/langs/diff'),
  javascript: () => import('@shikijs/langs/javascript'),
  json: () => import('@shikijs/langs/json'),
  css: () => import('@shikijs/langs/css'),
  html: () => import('@shikijs/langs/html'),
  markdown: () => import('@shikijs/langs/markdown'),
  shellscript: () => import('@shikijs/langs/shellscript'),
  powershell: () => import('@shikijs/langs/powershell'),
  yaml: () => import('@shikijs/langs/yaml'),
  toml: () => import('@shikijs/langs/toml'),
} as const

export type Lang = keyof typeof LANGS

/** 拡張子と対応文法の一覧。 */
const BY_EXT: Record<string, Lang> = {
  ts: 'tsx', tsx: 'tsx', mts: 'tsx', cts: 'tsx', typescript: 'tsx',
  py: 'python', python: 'python', sql: 'sql', rust: 'rust', rs: 'rust', go: 'go', java: 'java', diff: 'diff',
  shell: 'shellscript', shellscript: 'shellscript', powershell: 'powershell',
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  json: 'json', jsonc: 'json',
  css: 'css',
  html: 'html', htm: 'html',
  md: 'markdown', markdown: 'markdown',
  sh: 'shellscript', bash: 'shellscript', zsh: 'shellscript',
  ps1: 'powershell', psm1: 'powershell', psd1: 'powershell',
  yaml: 'yaml', yml: 'yaml',
  toml: 'toml',
}

/** 親フォルダーを除いた名前で言語を決め、未対応なら null を返す。 */
export function langForPath(path: string): Lang | null {
  const ext = /\.([^.]+)$/.exec(winBasename(path))?.[1]
  const key = ext?.toLowerCase()
  return key && Object.hasOwn(BY_EXT, key) ? BY_EXT[key] : null
}

/** 大きな入力で描画を止めないよう強調対象を制限する。 */
export const HIGHLIGHT_MAX_CHARS = 200_000

let highlighterP: Promise<HighlighterCore> | null = null
const loaded = new Set<Lang>()

function getHighlighter(): Promise<HighlighterCore> {
  // 複数タブの同時初期化を避けるため Promise を共有する。
  highlighterP ??= (async () => {
    const [core, engine, light, dark] = await Promise.all([
      import('shiki/core'),
      import('shiki/engine/javascript'),
      import('@shikijs/themes/solarized-light'),
      import('@shikijs/themes/solarized-dark'),
    ])
    return core.createHighlighterCore({
      themes: [light.default, dark.default],
      langs: [],
      // 未対応の正規表現があっても可能な範囲で強調を続ける。
      engine: engine.createJavaScriptRegexEngine({ forgiving: true }),
    })
  })()
  return highlighterP
}

/** 両テーマの色を含む HTML を生成する。失敗時は通常のテキスト表示に戻す。 */
export async function highlightToHtml(code: string, lang: Lang): Promise<string | null> {
  try {
    const hl = await getHighlighter()
    if (!loaded.has(lang)) {
      await hl.loadLanguage((await LANGS[lang]()).default)
      loaded.add(lang)
    }
    return hl.codeToHtml(code, {
      lang,
      themes: { light: 'solarized-light', dark: 'solarized-dark' },
      defaultColor: false,
    })
  } catch {
    return null
  }
}
