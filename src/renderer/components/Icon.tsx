const paths = {
  back: 'M17 10H3m6-6-6 6 6 6',
  forward: 'M3 10h14m-6-6 6 6-6 6',
  up: 'M10 17V3m-6 6 6-6 6 6',
  refresh: 'M16 7a7 7 0 1 0 .6 5M16 2v5h-5',
  search: 'M13.5 8a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0ZM12 12l5 5',
  menu: 'M3 5h14M3 10h14M3 15h14',
  right: 'm8 5 5 5-5 5',
  down: 'm5 8 5 5 5-5',
  new: 'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM6 10h8m-4-4v8',
  cut: 'M8 14.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm9 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM7 12.5 15 2M13 12.5 5 2',
  copy: 'M7 3h9v11H7zM4 6H3v11h10v-1',
  paste: 'M7 4H4v13h12V4h-3M7 2h6v4H7zM7 10h6m-6 3h4',
  rename: 'M8 2h4m-2 0v16m-2 0h4M7 6H2v8h5m6 0h5V6h-5',
  delete: 'M3 5h14M8 2h4M5 5l1 12h8l1-12M8.5 8v6m3-6v6',
  terminal: 'M2 3h16v14H2zM5 7l3 3-3 3m5 0h4',
  home: 'm2 9 8-7 8 7m-14-1v9h4v-6h4v6h4V8',
  desktop: 'M2 3h16v11H2zM7 17h6m-3-3v3',
  downloads: 'M10 2v11m-5-5 5 5 5-5M4 17h12',
  pictures: 'M2 3h16v14H2zM2 14l4-4 4 3 4-5 4 5M7 7a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z',
  music: 'M8 14V5l9-2v9M8 14a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0Zm9-2a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0Z',
  videos: 'M2 4h16v12H2zM8 7l5 3-5 3z',
  drive: 'M2 11h16v5H2zM2 11l3-7h10l3 7m-4 2.5h1',
  usb: 'M7 2h6v5H7zM5 7h10v9q0 2-2 2H7q-2 0-2-2ZM8.5 4.5h.1m2.8 0h.1',
  netdrive: 'M2 3h16v6H2zm8 6v5m-8 2h6m4 0h6M8 14h4v4H8z',
  disc: 'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-6 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  pc: 'M3 4h14v9H3zM1 16h18',
  network: 'M7 2h6v5H7zM2 13h6v5H2zm10 0h6v5h-6zM10 7v3m-5 3v-3h10v3',
  linux: 'M6.5 16C4 16 4 13 5.5 11S7 8 7 5.5 8 2 10 2s3 1 3 3.5.5 3.5 1.5 5.5S16 16 13.5 16M6 17.5h8M8.5 6h.1m2.8 0h.1M8.5 8.5l1.5 1 1.5-1',
}

export type IconName = keyof typeof paths | 'folder' | 'file' | keyof typeof badges

// #13 各社のロゴは利用許可が必要なため使わず、このアプリ独自の頭文字の札にする。
// #14 Antigravity も Google のブランド利用の条件にかかるため、ロゴではなく頭文字の札にする。
const badges = {
  claude: { fill: '#b4532f', text: 'Cl' },
  codex: { fill: '#1f6f68', text: 'Cx' },
  antigravity: { fill: '#5a4fa8', text: 'Ag' },
}
const isBadge = (name: string): name is keyof typeof badges => name in badges

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      {name === 'folder' ? (
        <g stroke="none">
          <path fill="#df9221" d="M1 4q0-1.5 1.5-1.5H8l2 2h7.5Q19 4.5 19 6v9H1Z" />
          <path fill="#fff4cd" d="M3 6h14v6H3z" />
          <path fill="#ffcd4d" d="M1 8h7l2-1.5h9v9q0 1.5-1.5 1.5h-15Q1 17 1 15.5Z" />
          <path fill="#f3b536" d="M1 13q8 2 18-3v5.5q0 1.5-1.5 1.5h-15Q1 17 1 15.5Z" />
        </g>
      ) : name === 'file' ? (
        <g stroke="#8796a5" strokeWidth="1">
          <path fill="#fff" d="M4 1.5h7l5 5v12H4Z" />
          <path d="M11 2v5h5M7 10h6m-6 3h5" />
        </g>
      ) : isBadge(name) ? (
        <g stroke="none">
          <rect x="1" y="1" width="18" height="18" rx="5" fill={badges[name].fill} />
          <text x="10" y="13.8" textAnchor="middle" fill="#fff" fontSize="10.5" fontWeight="700"
            fontFamily="Segoe UI, system-ui, sans-serif">{badges[name].text}</text>
        </g>
      ) : <path d={paths[name]} />}
    </svg>
  )
}
