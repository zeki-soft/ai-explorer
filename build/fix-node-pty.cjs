// POSIX のインストール後処理。配布時に失われることがある node-pty の spawn-helper の実行権限を復元する。
const fs = require('node:fs')
const path = require('node:path')

if (process.platform === 'win32') process.exit(0)
const dir = path.join(__dirname, '..', 'node_modules', 'node-pty', 'prebuilds')
if (!fs.existsSync(dir)) process.exit(0)
for (const arch of fs.readdirSync(dir)) {
  const helper = path.join(dir, arch, 'spawn-helper')
  if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755)
}
