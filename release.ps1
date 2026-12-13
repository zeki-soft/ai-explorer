# 更新用の3ファイルをまとめたリリース下書きを1件作成する。
# electron-builder 26 系での下書き重複を避け、認証済みの gh を使う。
$ErrorActionPreference = 'Stop'

npm run package
if ($LASTEXITCODE -ne 0) { exit 1 }

$version = (Get-Content "$PSScriptRoot\package.json" -Raw | ConvertFrom-Json).version
$dist = Join-Path $PSScriptRoot 'dist'

# GitHub の空白変換に備え、latest.yml が参照するハイフン区切りの名前でコピーする。
$exe = Join-Path $dist "Claude-Explorer-Setup-$version.exe"
Copy-Item (Join-Path $dist "Claude Explorer Setup $version.exe") $exe -Force
Copy-Item (Join-Path $dist "Claude Explorer Setup $version.exe.blockmap") "$exe.blockmap" -Force

gh release create "v$version" --draft --title "v$version" --generate-notes `
  $exe "$exe.blockmap" (Join-Path $dist 'latest.yml')
