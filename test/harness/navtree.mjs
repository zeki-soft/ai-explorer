// #12: ナビゲーションに PC・ネットワーク・Linux が出て、ドライブの下をたどれるか、実際の画面で確かめる。
//   npm run build && node test/harness/navtree.mjs [screenshot.png]
import { execFileSync } from 'node:child_process';
import { launchApp } from './app.mjs';

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass });
  console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

let wsl = true;
try {
  execFileSync('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss', '/s', '/v', 'DistributionName'], { stdio: 'ignore' });
} catch { wsl = false; }

const VIS = '.pane:not([hidden]) ';
const { win, close } = await launchApp();
await win.waitForSelector('.entry');

const items = () => win.locator(VIS + '.places .tree-item span').allTextContents();
const item = (name) => win.locator(VIS + '.places .tree-item', { has: win.locator(`span:text-is("${name}")`) }).first();
const toggle = (name) => win.locator(VIS + `.places .tree-toggle[aria-label^="${name} を"]`).first();
const listed = () => win.locator(VIS + '.entry .entry-label span').allTextContents();

await win.locator(VIS + '.places .tree-item span', { hasText: 'Windows (C:)' }).or(
  win.locator(VIS + '.places .tree-item span', { hasText: '(C:)' })).first().waitFor();
await win.waitForTimeout(2500); // ドライブ一覧の取得を待つ。
const top = await items();
const cDrive = top.find(t => t.endsWith('(C:)'));
check('PC is shown with drive C', top.includes('PC') && !!cDrive, top.join(' / '));
check('ネットワーク is shown', top.includes('ネットワーク'));
check('Linux is shown only with WSL', top.includes('Linux') === wsl, `wsl=${wsl}`);

const before = await listed();
await item('PC').click();
await win.waitForTimeout(300);
check('clicking the PC heading collapses the drives', !(await items()).includes(cDrive));
check('clicking a heading keeps the file list', (await listed()).join() === before.join());
await item('PC').click();

await toggle(cDrive).click();
await item('Users').waitFor();
check('> on a drive shows its folders', (await items()).includes('Users'));
check('> does not navigate', (await listed()).join() === before.join());

await item('Users').click();
await win.waitForTimeout(800);
check('clicking a folder name opens it', (await listed()).includes('Public'), (await listed()).slice(0, 5).join(', '));
check('the opened folder is marked', (await item('Users').getAttribute('aria-current')) === 'location');

await toggle('Users').click();
await item('Public').waitFor();
check('a deeper level expands', (await items()).includes('Public'));

if (wsl) {
  await toggle('Linux').click();
  await win.waitForTimeout(300);
  const all = await items();
  check('Linux lists the distributions', all.length > all.indexOf('Linux') + 1, all.slice(all.indexOf('Linux')).join(', '));
}

if (process.argv[2]) await win.screenshot({ path: process.argv[2] });
await close();
const failed = results.filter(r => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
