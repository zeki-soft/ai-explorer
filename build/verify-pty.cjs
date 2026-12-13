// macOS の CI で、パッケージ内の node-pty からコマンドを実行できることを確認する。
const pty = require(process.argv[2])
const p = pty.spawn('/bin/sh', ['-c', 'echo PTY_$((6*7))'], { cols: 80, rows: 24, cwd: '/tmp', env: process.env })
let out = ''
p.onData((d) => { out += d })
p.onExit(() => {
  if (!out.includes('PTY_42')) {
    console.error('pty ran but printed: ' + JSON.stringify(out))
    process.exit(1)
  }
  console.log('pty OK')
  process.exit(0)
})
setTimeout(() => {
  console.error('pty timed out, output so far: ' + JSON.stringify(out))
  process.exit(1)
}, 15000)
