// #9: ファイル一覧の列幅をドラッグとダブルクリックで変えられるか、実際の画面で確かめる。
//   npm run build && node test/harness/columns.mjs
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { launchApp } from './app.mjs';

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass });
  console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const DIR = path.join(os.tmpdir(), `claude-explorer-columns-${process.pid}`);
const PROFILE = path.join(os.tmpdir(), `claude-explorer-columns-profile-${process.pid}`);
for (const d of [DIR, PROFILE]) fs.rmSync(d, { recursive: true, force: true });
fs.mkdirSync(path.join(DIR, 'folder'), { recursive: true });
const LONG = `a-very-long-file-name-${'that-does-not-fit-'.repeat(9)}end.txt`;
fs.writeFileSync(path.join(DIR, LONG), 'x');
for (let i = 0; i < 60; i++) fs.writeFileSync(path.join(DIR, `b-${String(i).padStart(2, '0')}.txt`), 'x');

const VIS = '.pane:not([hidden]) ';
const COLS = ['name', 'modified', 'type', 'size'];
let session;
const start = async () => {
  session = await launchApp({ userDataDir: PROFILE });
  const { win } = session;
  await win.setViewportSize({ width: 1400, height: 800 });
  await win.waitForSelector('.entry');
  const ab = await win.locator(VIS + '.address').boundingBox();
  await win.mouse.click(ab.x + ab.width - 20, ab.y + ab.height / 2);
  await win.locator(VIS + '.address-input').fill(DIR);
  await win.keyboard.press('Enter');
  await win.waitForTimeout(800);
  return win;
};
let win = await start();

const box = (sel) => win.locator(VIS + sel).first().boundingBox();
const head = (col) => box(`.columns [data-col="${col}"]`);
const widthOf = async (col) => Math.round((await head(col))?.width ?? 0);
const widths = async () => Object.fromEntries(await Promise.all(COLS.map(async (c) => [c, await widthOf(c)])));
const resizer = (col) => win.locator(VIS + `.columns [data-col="${col}"] .col-resizer`);
const sortLabel = async () => (await win.locator(VIS + '.columns button').evaluateAll(
  (bs) => bs.map((b) => b.getAttribute('aria-label')))).join();
const drag = async (col, dx) => {
  const b = await resizer(col).boundingBox();
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await win.mouse.move(x, y);
  await win.mouse.down();
  await win.mouse.move(x + dx, y, { steps: 5 });
  await win.mouse.up();
  await win.waitForTimeout(200);
};
// 見出しと1行目のセルの左端と幅が同じか。
const aligned = async () => {
  const bad = [];
  for (const c of COLS) {
    const h = await head(c);
    const r = await box(`.entry [data-col="${c}"]`);
    if (!h && !r) continue;
    if (!h || !r || Math.abs(h.x - r.x) > 1 || Math.abs(h.width - r.width) > 1) bad.push(`${c} ${h?.x}/${h?.width} vs ${r?.x}/${r?.width}`);
  }
  return [bad.length === 0, bad.join('; ')];
};
const nameCut = () => win.locator(VIS + '.entry .entry-label span', { hasText: LONG })
  .evaluate((el) => el.scrollWidth > el.clientWidth);

console.log('\n1. 初期表示');
check('header and rows are aligned', ...(await aligned()));
const folder = win.locator(VIS + '.entry').filter({ has: win.getByText('folder', { exact: true }) });
const agentLabels = ['Claude で開く', 'Codex で開く', 'Antigravity で開く'];
await folder.hover();
check('hovering over an unselected folder shows no launch buttons',
  await folder.evaluate((el) => !el.matches('.selected') && !el.querySelector('button')));
await folder.click();
await win.mouse.move(0, 0);
check('selecting a folder shows no launch buttons',
  await folder.evaluate((el) => el.matches('.selected') && !el.querySelector('button')));
check('the command bar has all three launch buttons', (await Promise.all(agentLabels.map((name) =>
  win.locator(VIS + '.commands').getByRole('button', { name, exact: true }).isVisible()))).every(Boolean));
await folder.click({ button: 'right' });
check('the folder context menu has all three launch items', (await Promise.all(agentLabels.map((name) =>
  win.locator('.ctx-menu').getByText(name, { exact: true }).isVisible()))).every(Boolean));
await win.keyboard.press('Escape');
check('the resize cursor is shown on a boundary',
  (await resizer('name').evaluate((el) => getComputedStyle(el).cursor)) === 'col-resize');
check('the long name starts out truncated', await nameCut());

console.log('\n2. ドラッグ');
const sortBefore = await sortLabel();
const before = await widths();
await drag('modified', 60);
let now = await widths();
check('dragging a boundary widens the column on its left', now.modified === before.modified + 60, `${before.modified} -> ${now.modified}`);
check('the other columns keep their width', now.name === before.name && now.type === before.type && now.size === before.size, JSON.stringify(now));
check('header and rows stay aligned', ...(await aligned()));
await drag('modified', -2000);
now = await widths();
check('a column cannot be shrunk away', now.modified >= 40, `${now.modified}`);
await drag('size', 40);
check('the last column can be resized too', (await widthOf('size')) === before.size + 40, `${await widthOf('size')}`);
check('dragging did not sort', (await sortLabel()) === sortBefore, await sortLabel());

console.log('\n3. ダブルクリックで自動調整');
await resizer('name').dblclick();
await win.waitForTimeout(300);
check('double-click fits the longest name', !(await nameCut()), `name ${await widthOf('name')}`);
await resizer('modified').dblclick();
await win.waitForTimeout(300);
const clipped = await win.locator(VIS + '.entry [data-col="modified"], ' + VIS + '.columns [data-col="modified"] button')
  .evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).length);
check('double-click fits a column that was too narrow', clipped === 0, `${clipped} clipped, width ${await widthOf('modified')}`);
check('double-click did not sort', (await sortLabel()) === sortBefore, await sortLabel());

console.log('\n4. 横スクロール');
await drag('name', 900);
const overflow = await win.locator(VIS + '.entries').evaluate((el) => el.scrollWidth - el.clientWidth);
check('columns wider than the pane can be scrolled sideways', overflow > 0, `${overflow}`);
await win.locator(VIS + '.entries').evaluate((el) => { el.scrollLeft = el.scrollWidth; });
await win.waitForTimeout(200);
check('the header scrolls with the list', ...(await aligned()));
const rowBox = await box('.entry');
const sizeBox = await box('.entry [data-col="size"]');
check('the row highlight covers every column', rowBox.x + rowBox.width >= sizeBox.x + sizeBox.width - 1);
await win.locator(VIS + '.entries').evaluate((el) => { el.scrollLeft = 0; });
await win.waitForTimeout(200);

console.log('\n5. 再起動後も残る');
await resizer('name').dblclick();
await win.waitForTimeout(300);
check('a boundary scrolled off screen can still be used', (await widthOf('name')) < 1500, `${await widthOf('name')}`);
const saved = await widths();
await session.close();
win = await start();
check('widths survive a restart', JSON.stringify(await widths()) === JSON.stringify(saved), `${JSON.stringify(saved)} vs ${JSON.stringify(await widths())}`);

console.log('\n6. 狭いペイン');
await win.setViewportSize({ width: 600, height: 700 });
await win.waitForTimeout(400);
check('the type column is still hidden in a narrow pane', !(await head('type')) && !(await box('.entry [data-col="type"]')));
check('header and rows are aligned when narrow', ...(await aligned()));
await win.setViewportSize({ width: 320, height: 700 });
await win.waitForTimeout(400);
check('only the name column remains in a very narrow pane', !!(await head('name')) && !(await head('size')) && !(await head('modified')));

if (process.env.SHOT) {
  await win.setViewportSize({ width: 1400, height: 800 });
  await win.waitForTimeout(400);
  await win.screenshot({ path: process.env.SHOT });
}
await session.close();
for (const d of [DIR, PROFILE]) fs.rmSync(d, { recursive: true, force: true });
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
