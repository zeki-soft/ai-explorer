const glyphs = {
  back: '\uE72B',
  forward: '\uE72A',
  up: '\uE74A',
  refresh: '\uE72C',
  search: '\uE721',
  menu: '\uE700',
  right: '\uE76C',
  down: '\uE70D',
  new: '\uE710',
  cut: '\uE8C6',
  copy: '\uE8C8',
  paste: '\uE77F',
  rename: '\uE8AC',
  delete: '\uE74D',
  terminal: '\uE756',
  home: '\uE80F',
  desktop: '\uE7F4',
  downloads: '\uE896',
  pictures: '\uEB9F',
  music: '\uE8D6',
  videos: '\uE8B2',
  drive: '\uEDA2',
  usb: '\uE88E',
  netdrive: '\uE968',
  disc: '\uE958',
  pc: '\uE7F4',
  network: '\uE968',
  linux: '\uE756',
  folder: '\uE8B7',
  file: '\uE7C3',
  close: '\uE8BB',
  check: '\uE73E',
  pin: '\uE718',
  cloud: '\uE753',
  sync: '\uE895',
  pause: '\uE769',
  people: '\uE716',
}

// #13 各社のロゴは利用許可が必要なため使わず、このアプリ独自の頭文字の札にする。
// #14 Antigravity も Google のブランド利用の条件にかかるため、ロゴではなく頭文字の札にする。
const badges = {
  claude: { fill: '#b4532f', text: 'Cl' },
  codex: { fill: '#1f6f68', text: 'Cx' },
  antigravity: { fill: '#5a4fa8', text: 'Ag' },
}
export type IconName = keyof typeof glyphs | keyof typeof badges

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  if (name === 'claude' || name === 'codex' || name === 'antigravity') {
    const badge = badges[name]
    return (
      <svg className="icon" width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
        <rect x="1" y="1" width="18" height="18" rx="5" fill={badge.fill} />
        <text x="10" y="13.8" textAnchor="middle" fill="#fff" fontSize="10.5" fontWeight="700"
          fontFamily="Segoe UI, system-ui, sans-serif">{badge.text}</text>
      </svg>
    )
  }
  return <i className="icon icon-glyph" data-glyph={glyphs[name]} style={{ fontSize: size }} aria-hidden="true" />
}
