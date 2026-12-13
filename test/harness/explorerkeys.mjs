// #8: Windows エクスプローラーと同じショートカットキーをファイル一覧で使えるか、実際の画面で確かめる。
//   npm run build && node test/harness/explorerkeys.mjs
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

// 名前順で並ぶ一時フォルダー。フォルダーは常にファイルより前に並ぶ。
const DIR = path.join(os.tmpdir(), `claude-explorer-keys-${process.pid}`);
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(path.join(DIR, 'delta'), { recursive: true });
fs.writeFileSync(path.join(DIR, 'delta', 'inside.txt'), 'x');
for (const n of ['alpha.txt', 'beta.txt', 'bravo.txt', 'charlie.txt']) fs.writeFileSync(path.join(DIR, n), n);
for (let i = 0; i < 60; i++) fs.writeFileSync(path.join(DIR, `zz-${String(i).padStart(2, '0')}.txt`), 'z');

const VIS = '.pane:not([hidden]) ';
const { app, win, close } = await launchApp();
await win.waitForSelector('.entry');

const goTo = async (dir) => {
  const ab = await win.locator(VIS + '.address').boundingBox();
  await win.mouse.click(ab.x + ab.width - 20, ab.y + ab.height / 2);
  await win.locator(VIS + '.address-input').fill(dir);
  await win.keyboard.press('Enter');
  await win.waitForTimeout(800);
};
const selectedNames = () => win.locator(VIS + '.entry.selected .entry-label span').allTextContents();
const press = async (k) => { await win.keyboard.press(k); await win.waitForTimeout(150); };
const tabCount = () => win.locator('.tab:not(.add)').count();

await goTo(DIR);
const names = await win.locator(VIS + '.entry .entry-label span').allTextContents();
check('opened the test folder', names[0] === 'delta' && names.includes('alpha.txt'), names.slice(0, 5).join(', '));

console.log('\n1. 上下・Home・End・PageUp・PageDown');
await win.locator(VIS + '.entry').nth(1).click(); // alpha.txt
await press('ArrowDown');
check('ArrowDown moves to the next item', (await selectedNames()).join() === 'beta.txt', (await selectedNames()).join());
await press('ArrowUp');
await press('ArrowUp');
check('ArrowUp moves back, up to the folder', (await selectedNames()).join() === 'delta', (await selectedNames()).join());
await press('End');
check('End selects the last item', (await selectedNames()).join() === 'zz-59.txt', (await selectedNames()).join());
const lastVisible = await win.locator(VIS + '.entry.selected').evaluate((el) => {
  const l = el.closest('.entries').getBoundingClientRect(); const r = el.getBoundingClientRect();
  return r.top >= l.top - 1 && r.bottom <= l.bottom + 1;
});
check('the selected row is scrolled into view', lastVisible);
await press('Home');
check('Home selects the first item', (await selectedNames()).join() === 'delta', (await selectedNames()).join());
await press('PageDown');
const afterPage = names.indexOf((await selectedNames())[0]);
check('PageDown moves by more than one row', afterPage > 3, `index ${afterPage}`);
await press('PageUp');
check('PageUp moves back to the top', (await selectedNames()).join() === 'delta', (await selectedNames()).join());

console.log('\n2. Shift 付きの範囲選択');
await win.locator(VIS + '.entry').nth(1).click();
await press('Shift+ArrowDown');
await press('Shift+ArrowDown');
check('Shift+ArrowDown extends the selection', (await selectedNames()).join() === 'alpha.txt,beta.txt,bravo.txt', (await selectedNames()).join());
await press('Shift+ArrowUp');
check('Shift+ArrowUp shrinks it again', (await selectedNames()).join() === 'alpha.txt,beta.txt', (await selectedNames()).join());

console.log('\n3. 頭文字ジャンプ');
await win.locator(VIS + '.entry').nth(1).click();
await win.waitForTimeout(1100);
await press('b');
check('typing "b" jumps to the first b-item', (await selectedNames()).join() === 'beta.txt', (await selectedNames()).join());
await press('b');
check('typing "b" again cycles to the next b-item', (await selectedNames()).join() === 'bravo.txt', (await selectedNames()).join());
await win.waitForTimeout(1100);
await win.keyboard.type('ch');
await win.waitForTimeout(150);
check('typing "ch" quickly jumps by prefix', (await selectedNames()).join() === 'charlie.txt', (await selectedNames()).join());

console.log('\n4. Enter で開く');
await win.locator(VIS + '.entry').nth(0).click();
await press('Enter');
await win.waitForTimeout(600);
const inside = await win.locator(VIS + '.entry .entry-label span').allTextContents();
check('Enter on a folder opens it', inside.join() === 'inside.txt', inside.join());
await press('Alt+ArrowLeft');
await win.waitForTimeout(600);
const tabsBefore = await tabCount();
await win.locator(VIS + '.entry').nth(1).click();
await press('Enter');
await win.waitForTimeout(800);
check('Enter on a file opens it in a tab', (await tabCount()) === tabsBefore + 1, `${tabsBefore} → ${await tabCount()}`);
// ファイル一覧のタブへ戻す。
await win.locator('.tab:not(.add)').nth(0).click();
await win.waitForTimeout(400);
await win.locator(VIS + '.entry').nth(1).click();
await press('Control+a');
const tabsBeforeAll = await tabCount();
await press('Enter');
await win.waitForTimeout(500);
check('Enter after Ctrl+A does not open 60+ tabs', (await tabCount()) === tabsBeforeAll, `${tabsBeforeAll} → ${await tabCount()}`);

console.log('\n5. アドレス欄へ移動');
for (const k of ['Control+l', 'Alt+d', 'F4']) {
  await win.locator(VIS + '.entry').nth(1).click();
  await press(k);
  const focusedAddress = await win.evaluate(() => document.activeElement?.classList.contains('address-input'));
  check(`${k} focuses the address bar`, !!focusedAddress);
  await press('Escape');
}

console.log('\n6. 検索');
for (const k of ['Control+e', 'F3']) {
  await win.locator(VIS + '.entry').nth(1).click();
  await press(k);
  check(`${k} opens the search box`, await win.locator(VIS + '.search-input').isVisible());
  await press('Escape');
}

console.log('\n7. 右クリックメニュー');
await win.locator(VIS + '.entry').nth(2).click();
await press('Shift+F10');
check('Shift+F10 opens the context menu', (await win.locator('.ctx-menu').count()) > 0);
const menuItems = await win.locator('.ctx-menu > .ctx-item').allTextContents();
check('the menu is for the selected file', menuItems.includes('開く') && menuItems.includes('パスのコピー'), menuItems.slice(0, 4).join(', '));
await press('Escape');
check('Escape closes the menu but keeps the selection',
  (await win.locator('.ctx-menu').count()) === 0 && (await selectedNames()).join() === 'beta.txt', (await selectedNames()).join());

console.log('\n8. パスのコピー');
await win.locator(VIS + '.entry').nth(1).click();
await win.locator(VIS + '.entry').nth(2).click({ modifiers: ['Control'] });
await press('Control+Shift+c');
const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
check('Ctrl+Shift+C copies quoted paths',
  clip === `"${path.join(DIR, 'alpha.txt')}"\r\n"${path.join(DIR, 'beta.txt')}"`, JSON.stringify(clip));
check('it does not arm an in-app file copy', (await win.locator(VIS + '.commands button[title="貼り付け"]').isDisabled()));

console.log('\n9. Ctrl+D で削除');
await win.locator(VIS + '.entry').nth(1).click();
await press('Control+d');
check('Ctrl+D asks to delete the selection', (await win.locator('.modal-backdrop').count()) === 1);
const tabsAtDialog = await tabCount();
await press('Enter'); // 既定のフォーカスはキャンセル
await win.waitForTimeout(400);
check('Enter in the dialog cancels it, without opening the file',
  (await win.locator('.modal-backdrop').count()) === 0 && fs.existsSync(path.join(DIR, 'alpha.txt')) && (await tabCount()) === tabsAtDialog);

console.log('\n10. Backspace は「戻る」');
await win.locator(VIS + '.entry').nth(0).click(); // delta
await press('Enter');
await win.waitForTimeout(500);
await press('Alt+ArrowUp'); // 上へ: 履歴は DIR → delta → DIR
await win.waitForTimeout(500);
await press('Backspace');
await win.waitForTimeout(500);
const afterBack = await win.locator(VIS + '.entry .entry-label span').allTextContents();
check('Backspace goes back in history (to delta), not up', afterBack.join() === 'inside.txt', afterBack.join());
await press('Alt+ArrowLeft'); // テスト用フォルダーへ戻す
await win.waitForTimeout(500);

console.log('\n10b. マウスの「戻る」「進む」ボタン');
// Playwright の mouse は親指ボタンを送れないため、CDP で直接送る。
const cdp = await win.context().newCDPSession(win);
const sideClick = async (button) => {
  const b = await win.locator(VIS + '.entries').boundingBox();
  const at = { x: b.x + b.width / 2, y: b.y + b.height / 2, button, clickCount: 1 };
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at });
  await win.waitForTimeout(500);
};
const listed = async () => (await win.locator(VIS + '.entry .entry-label span').allTextContents()).slice(0, 2).join();
await win.locator(VIS + '.entry').nth(0).click(); // delta
await press('Enter');
await win.waitForTimeout(500);
await sideClick('back');
check('the mouse Back button goes back', (await listed()).startsWith('delta'), await listed());
await sideClick('forward');
check('the mouse Forward button goes forward', (await listed()) === 'inside.txt', await listed());
await sideClick('back');

console.log('\n11. Ctrl+C / X / V を他のアプリと共有');
// OS のクリップボードを外から読み書きする。このテストは利用者のクリップボードを上書きするため、最後にテキストを戻す。
const savedText = await app.evaluate(({ clipboard }) => clipboard.readText());
const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command',
  `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; ${script}`], { encoding: 'utf8' }).trim();
const osFiles = () => ps(`[System.Windows.Forms.Clipboard]::GetFileDropList() -join '|'`);
const osEffect = () => ps(`$s=[System.Windows.Forms.Clipboard]::GetData('Preferred DropEffect'); if ($s) { [BitConverter]::ToInt32($s.ToArray(),0) } else { -1 }`);

await win.locator(VIS + '.entry').nth(1).click(); // alpha.txt
await press('Control+c');
await win.waitForTimeout(2000);
check('Ctrl+C puts the file on the OS clipboard', osFiles() === path.join(DIR, 'alpha.txt'), osFiles());
check('…as a copy (drop effect 5)', osEffect() === '5', osEffect());

await win.locator(VIS + '.entry').nth(2).click(); // beta.txt
await press('Control+x');
await win.waitForTimeout(2000);
check('Ctrl+X puts the file on the OS clipboard as a move (drop effect 2)',
  osFiles() === path.join(DIR, 'beta.txt') && osEffect() === '2', `${osFiles()} / ${osEffect()}`);
const isCut = (name) => win.locator(VIS + '.entry', { hasText: name }).first().evaluate((el) => el.classList.contains('cut'));
const opacityOf = (name) => win.locator(VIS + '.entry', { hasText: name }).first().evaluate((el) => getComputedStyle(el).opacity);
check('the cut item is shown semi-transparent, like Explorer', (await isCut('beta.txt')) && Number(await opacityOf('beta.txt')) < 1,
  `cut=${await isCut('beta.txt')} opacity=${await opacityOf('beta.txt')}`);
check('…and only the cut item', !(await isCut('alpha.txt')) && (await opacityOf('alpha.txt')) === '1');

// 他のアプリ（ここでは PowerShell）でコピーしたファイルを、アプリで貼り付ける。日本語の名前も確かめる。
const OUTSIDE = path.join(os.tmpdir(), `claude-explorer-keys-src-${process.pid}`);
fs.mkdirSync(OUTSIDE, { recursive: true });
const jp = path.join(OUTSIDE, '日本語ファイル.txt');
fs.writeFileSync(jp, 'jp');
execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command',
  `Add-Type -AssemblyName System.Windows.Forms; $l=New-Object System.Collections.Specialized.StringCollection; [void]$l.Add($env:CE_SRC); [System.Windows.Forms.Clipboard]::SetFileDropList($l)`],
  { env: { ...process.env, CE_SRC: jp } });
await win.evaluate(() => window.dispatchEvent(new Event('focus')));
await win.waitForTimeout(2000);
check('copying something else in another app cancels the cut (the item is no longer faded)', !(await isCut('beta.txt')));
check('the paste button is enabled for a file copied in another app',
  !(await win.locator(VIS + '.commands button[title="貼り付け"]').isDisabled()));
await win.locator(VIS + '.entry').nth(0).click(); // delta
await press('Enter');
await win.waitForTimeout(500);
await win.locator(VIS + '.entries').click({ position: { x: 300, y: 200 } });
await press('Control+v');
await win.waitForTimeout(2500);
check('Ctrl+V pastes a file copied in another app (Japanese name)',
  fs.existsSync(path.join(DIR, 'delta', '日本語ファイル.txt')) && fs.existsSync(jp));

// アプリで切り取って、別のフォルダーへ貼り付ける。
await press('Alt+ArrowLeft');
await win.waitForTimeout(500);
await win.locator(VIS + '.entry').nth(4).click(); // charlie.txt
await press('Control+x');
await win.waitForTimeout(2000);
check('a cut made in the app is faded until it is pasted', await isCut('charlie.txt'));
await win.locator(VIS + '.entry').nth(0).click();
await press('Enter');
await win.waitForTimeout(500);
await win.locator(VIS + '.entries').click({ position: { x: 300, y: 200 } });
await press('Control+v');
await win.waitForTimeout(2500);
check('cut + paste moves the file', fs.existsSync(path.join(DIR, 'delta', 'charlie.txt')) && !fs.existsSync(path.join(DIR, 'charlie.txt')));
check('…and empties the OS clipboard afterwards', osFiles() === '', JSON.stringify(osFiles()));
await press('Alt+ArrowLeft');
await win.waitForTimeout(500);
await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), savedText);
fs.rmSync(OUTSIDE, { recursive: true, force: true });

console.log('\n12. Ctrl+Tab / Ctrl+1〜9 でタブを移動');
const activeTitle = () => win.locator('.tab.active .tab-title').first().textContent();
const tabsNow = await tabCount();
const t0 = await activeTitle();
await press('Control+Tab');
const t1 = await activeTitle();
check('Ctrl+Tab moves to the next tab', tabsNow >= 2 && t1 !== t0, `${t0} → ${t1}`);
await press('Control+Shift+Tab');
check('Ctrl+Shift+Tab moves back', (await activeTitle()) === t0, `${t1} → ${await activeTitle()}`);
await press('Control+Shift+Tab');
check('Ctrl+Shift+Tab wraps around from the first tab', (await activeTitle()) === t1, await activeTitle());
await press('Control+1');
check('Ctrl+1 selects the first tab', (await activeTitle()) === t0, await activeTitle());
await press('Control+2');
check('Ctrl+2 selects the second tab', (await activeTitle()) === t1, await activeTitle());
await press('Control+1');

console.log('\n13. Ctrl+PageUp / Ctrl+PageDown でスペースを切り替え');
const spaceName = () => win.locator('.spacemenu-name').textContent().then((t) => t.trim());
const s0 = await spaceName();
await win.click('.spacemenu-btn');
await win.waitForSelector('.spacemenu-dropdown');
await win.locator('.spacemenu-item', { hasText: '新しい空のワークスペース' }).click();
await win.waitForSelector('.spacemenu-rename');
await win.locator('.spacemenu-rename').fill('KeysB');
await press('Enter');
await win.waitForTimeout(400);
check('a second space exists and is active', (await spaceName()) === 'KeysB', await spaceName());
await press('Control+PageUp');
await win.waitForTimeout(300);
check('Ctrl+PageUp switches to the space above', (await spaceName()) === s0, await spaceName());
await press('Control+PageDown');
await win.waitForTimeout(300);
check('Ctrl+PageDown switches to the space below', (await spaceName()) === 'KeysB', await spaceName());
await press('Alt+1');
await win.waitForTimeout(300);
check('Alt+1 switches to the first space (new default for switching spaces by number)', (await spaceName()) === s0, await spaceName());

console.log('\n14. Esc で取り消す');
const paneName = async () => (await win.locator(VIS + '.entry .entry-label span').allTextContents());
await goTo(DIR);
await win.locator(VIS + '.entry', { hasText: 'alpha.txt' }).click();
await press('Control+x');
await win.waitForTimeout(2000);
check('set-up: alpha.txt is cut', await isCut('alpha.txt'));
await press('Escape');
await win.waitForTimeout(2500);
check('Esc cancels the cut (no longer faded)', !(await isCut('alpha.txt')));
check('…and keeps the selection', (await selectedNames()).join() === 'alpha.txt', (await selectedNames()).join());
check('…and takes the cut off the OS clipboard', osFiles() === '', JSON.stringify(osFiles()));
await press('Control+v');
await win.waitForTimeout(1500);
check('…so a paste afterwards does nothing', fs.existsSync(path.join(DIR, 'alpha.txt')));
await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), savedText);
await press('Escape');
check('a second Esc clears the selection', (await selectedNames()).length === 0);

await win.locator(VIS + '.entry', { hasText: 'beta.txt' }).click();
await press('F2');
await win.locator(VIS + '.rename-input').fill('renamed.txt');
await press('Escape');
await win.waitForTimeout(500);
check('Esc cancels a rename', fs.existsSync(path.join(DIR, 'beta.txt')) && !fs.existsSync(path.join(DIR, 'renamed.txt'))
  && (await paneName()).includes('beta.txt'));

await win.locator('.tab:not(.add)').first().click({ button: 'right' });
await win.waitForSelector('.ctx-menu');
await press('Escape');
check('Esc closes the tab context menu', (await win.locator('.ctx-menu').count()) === 0);

await press('Control+f');
await win.waitForSelector(VIS + '.search-overlay');
await win.locator(VIS + '.pathbar, ' + VIS + '.statusbar').first().click({ position: { x: 5, y: 5 } });
await press('Escape');
check('Esc closes search after the cursor left the search box', (await win.locator('.search-overlay').count()) === 0);

await app.evaluate(({ Menu, BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'open-settings'));
await win.waitForSelector('.settings-modal');
await win.locator('.settings-modal h2').click();
await press('Escape');
check('Esc closes Settings even when no text box has the focus', (await win.locator('.settings-modal').count()) === 0);

await win.locator(VIS + '.entry', { hasText: 'beta.txt' }).click();
await press('Delete');
await win.waitForSelector('.modal');
await win.locator('.modal p').first().click();
await press('Escape');
check('Esc cancels a confirm dialog after clicking its text', (await win.locator('.modal').count()) === 0
  && fs.existsSync(path.join(DIR, 'beta.txt')));

console.log('\n15. Ctrl+W はタブを閉じる（アプリは終了しない）');
// Playwright が送るキーは Electron のメニューのショートカットまで届かないため、割り当てを主プロセスで確かめてから、
// Ctrl+W と同じメニュー項目を実行する。
const ctrlW = await app.evaluate(({ Menu }) => {
  const out = [];
  const walk = (items) => items.forEach((i) => {
    if (/^(CmdOrCtrl|CommandOrControl|Ctrl|Control)\+W$/i.test(i.accelerator ?? '') && i.registerAccelerator !== false) out.push(i.id || i.role);
    if (i.submenu) walk(i.submenu.items);
  });
  walk(Menu.getApplicationMenu()?.items ?? []);
  return out;
});
check('Ctrl+W is assigned only to タブを閉じる (the window\'s 閉じる no longer takes it)',
  JSON.stringify(ctrlW) === JSON.stringify(['file:close-tab']), JSON.stringify(ctrlW));
const before = await tabCount();
await win.locator(VIS + '.entries').click({ position: { x: 300, y: 200 } });
await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('file:close-tab')?.click());
await win.waitForTimeout(800);
check('タブを閉じる (Ctrl+W) closes the current tab', (await tabCount()) === before - 1, `${before} → ${await tabCount()}`);
check('…and the window stays open', !win.isClosed() && (await app.windows()).length >= 1);

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('failing:', failed.map((f) => f.name).join('; '));

await close();
fs.rmSync(DIR, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
