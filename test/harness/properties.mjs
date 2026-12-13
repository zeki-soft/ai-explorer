// #17: 右クリックの「プロパティ」と Alt+Enter で Windows 標準のプロパティ画面が開くかを、実際の画面で確かめる。
//   npm run build && node test/harness/properties.mjs
// 実行中はプロパティ画面が何度か開いて閉じる。
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { launchApp } from './app.mjs';

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass });
  console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

// 利用者が開いているプロパティ画面と区別するため、名前にプロセス ID を入れる。
const ID = `ce17-${process.pid}`;
const DIR = path.join(os.tmpdir(), ID);
const FILE = `${ID} a 'b'.txt`;
const OTHER = `${ID} 日本語.txt`;
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(path.join(DIR, `${ID}-sub`), { recursive: true });
fs.writeFileSync(path.join(DIR, FILE), 'x');
fs.writeFileSync(path.join(DIR, OTHER), 'yy');

/** このテストの項目名をタイトルに含む、画面に出ているダイアログを列挙する。close を指定すると閉じる。 */
const WINDOWS = `
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class W {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static List<string> Find(string id, bool close) {
    var list = new List<string>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      var t = new StringBuilder(512); GetWindowTextW(h, t, 512);
      if (IsWindowVisible(h) && t.ToString().Contains(id) && t.ToString().Contains("プロパティ")) {
        list.Add(t.ToString());
        if (close) PostMessageW(h, 0x10, IntPtr.Zero, IntPtr.Zero);
      }
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
'@
[Console]::OutputEncoding = [Text.Encoding]::UTF8
ConvertTo-Json -Compress -InputObject @([W]::Find($env:CE_ID, $env:CE_CLOSE -eq '1'))
`;
const windows = (close = false) => JSON.parse(execFileSync('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WINDOWS, 'utf16le').toString('base64'),
], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, CE_ID: ID, CE_CLOSE: close ? '1' : '0' } }).trim());

const VIS = '.pane:not([hidden]) ';
const { win, close } = await launchApp();
await win.waitForSelector('.entry');

const sleep = (ms) => win.waitForTimeout(ms);
const ab = await win.locator(VIS + '.address').boundingBox();
await win.mouse.click(ab.x + ab.width - 20, ab.y + ab.height / 2);
await win.locator(VIS + '.address-input').fill(DIR);
await win.keyboard.press('Enter');
await sleep(800);

const row = (name) => win.locator(VIS + '.entry', { hasText: name });
/** ダイアログが出るまで待ち、タイトルを返してから閉じる。 */
const takeDialog = async () => {
  for (let i = 0; i < 20; i++) {
    const found = windows();
    if (found.length) { windows(true); await sleep(500); return found; }
    await sleep(300);
  }
  return [];
};
const expectDialog = async (name, ...parts) => {
  const found = await takeDialog();
  check(name, found.length === 1 && parts.every((p) => found[0].includes(p)), found.join(' / ') || '画面が出ない');
};
const expectNoDialog = async (name) => {
  await sleep(4000);
  const found = windows(true);
  check(name, found.length === 0, found.join(' / '));
};
const clearSelection = async () => { await win.locator(VIS + '.entries').focus(); await win.keyboard.press('Escape'); await sleep(200); };

try {
  console.log('\n1. Alt+Enter');
  await row(FILE).click();
  await win.keyboard.press('Alt+Enter');
  await expectDialog('ファイル1件（引用符と空白を含む名前）', FILE);

  await row(`${ID}-sub`).click();
  await win.keyboard.press('Alt+Enter');
  await expectDialog('フォルダー1件', `${ID}-sub`);

  await row(FILE).click();
  await row(OTHER).click({ modifiers: ['Control'] });
  await win.keyboard.press('Alt+Enter');
  const multi = await takeDialog();
  // まとめたプロパティの題名は「先頭の名前, ...のプロパティ」になる。
  check('複数選択はまとめた1つの画面', multi.length === 1 && multi[0].includes(', ...'), multi.join(' / ') || '画面が出ない');

  await clearSelection();
  await win.keyboard.press('Alt+Enter');
  await expectDialog('何も選んでいなければ表示中のフォルダー', `${ID}のプロパティ`);

  console.log('\n2. 右クリックメニュー');
  const openMenu = async (name) => {
    if (name) await row(name).click({ button: 'right' });
    else {
      const box = await win.locator(VIS + '.entries').boundingBox();
      await win.mouse.click(box.x + box.width / 2, box.y + box.height - 10, { button: 'right' });
    }
    await win.waitForSelector('.ctx-menu');
  };
  const lastTwo = () => win.locator('.ctx-menu > li').evaluateAll((els) => els.slice(-2).map((e) => (e.className === 'ctx-sep' ? '---' : e.textContent)));
  const choose = () => win.locator('.ctx-item', { hasText: 'プロパティ' }).click();

  await openMenu(OTHER);
  check('項目のメニューは一番下が区切り線と「プロパティ」', (await lastTwo()).join() === '---,プロパティ', (await lastTwo()).join());
  await choose();
  await expectDialog('項目を右クリック', OTHER);

  await row(FILE).click();
  await openMenu();
  check('余白のメニューにも一番下に「プロパティ」', (await lastTwo()).join() === '---,プロパティ', (await lastTwo()).join());
  await choose();
  await expectDialog('余白を右クリックすると、選択があっても表示中のフォルダー', `${ID}のプロパティ`);

  console.log('\n3. 反応しない場面');
  await row(FILE).click();
  await win.keyboard.press('F2');
  await win.waitForSelector(VIS + '.rename-input');
  await win.keyboard.press('Alt+Enter');
  await expectNoDialog('名前の変更欄');
  await win.keyboard.press('Escape');

  await win.keyboard.press('Control+l');
  await win.waitForSelector(VIS + '.address-input');
  await win.keyboard.press('Alt+Enter');
  await expectNoDialog('アドレス欄');
  await win.keyboard.press('Escape');

  await win.keyboard.press('Control+f');
  await sleep(300);
  await win.keyboard.press('Alt+Enter');
  await expectNoDialog('検索欄');
} finally {
  windows(true);
  await close();
  fs.rmSync(DIR, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
