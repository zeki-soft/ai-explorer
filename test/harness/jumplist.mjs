// #22: ジャンプリストの項目が行う `--workspace <id>` 起動を実アプリで確認する。
//   npm run build && node test/harness/jumplist.mjs
//
// ジャンプリスト自体は Windows のシェルが描くためここでは操作できない。確認するのは
// 項目を選んだ後に起きること（起動中なら切り替え、終了中なら起動して表示）。
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { launchApp } from './app.mjs';

const require = createRequire(import.meta.url);
const ELECTRON = require('electron');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ENTRY = path.join(ROOT, 'out/main/index.js');

const PROFILE = path.join(os.tmpdir(), `claude-explorer-jumplist-harness-${process.pid}`);
fs.rmSync(PROFILE, { recursive: true, force: true });
fs.mkdirSync(PROFILE, { recursive: true });

// 2つのワークスペースに別々のフォルダーのタブを1つずつ置く。タブ名で表示中の方が分かる。
const tab = (id, cwd) => ({ id, cwd, view: 'files', title: path.basename(cwd) });
fs.writeFileSync(path.join(PROFILE, 'workspace.json'), JSON.stringify({
  version: 1,
  spaces: [
    { id: 'one', name: 'One', tabIds: ['t1'], activeTabId: 't1', layout: null },
    { id: 'two', name: 'Two', tabIds: ['t2'], activeTabId: 't2', layout: null },
  ],
  groups: [],
  tabs: [tab('t1', path.join(ROOT, 'src')), tab('t2', path.join(ROOT, 'test'))],
  activeSpaceId: 'one',
}));

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass });
  console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const secondInstance = (...args) => new Promise((resolve) => {
  const child = spawn(ELECTRON, [`--user-data-dir=${PROFILE}`, ENTRY, ...args], { cwd: ROOT, stdio: 'ignore' });
  const t = setTimeout(() => { child.kill(); resolve(null); }, 6_000);
  child.once('exit', (code) => { clearTimeout(t); resolve(code); });
});

const titles = (win) => win.locator('.tab:not(.add)').allTextContents()
  .then((ts) => ts.map((t) => t.replace(/[\u{1F4C1}▶×]/gu, '').trim()).join(' | '));
const activeSpace = () => JSON.parse(fs.readFileSync(path.join(PROFILE, 'workspace.json'), 'utf8')).activeSpaceId;

console.log('\nrunning app');
{
  const { app, win, close } = await launchApp({ userDataDir: PROFILE });
  await win.waitForSelector('.tab:not(.add)');
  await win.waitForTimeout(1_000);
  check('starts on the saved workspace', await titles(win) === 'src', await titles(win));

  const minimized = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized());
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
  await win.waitForTimeout(500);
  const code = await secondInstance('--workspace', 'two');
  await win.waitForTimeout(1_500);
  check('--workspace exits the second launch', code === 0, `exit ${code}`);
  check('...switches to that workspace', await titles(win) === 'test', await titles(win));
  check('...restores the minimized window', await minimized() === false);
  check('...and the switch is saved', activeSpace() === 'two', activeSpace());

  await secondInstance('--workspace', 'deleted-long-ago');
  await win.waitForTimeout(1_500);
  check('an unknown id changes nothing', await titles(win) === 'test' && activeSpace() === 'two',
    `${await titles(win)} / ${activeSpace()}`);
  await close();
}

// 起動時に前回と違うワークスペースを指定しても、毎回指定先が復元される。
console.log('\ncold start');
{
  const shown = [];
  for (let i = 0; i < 5; i++) {
    const file = path.join(PROFILE, 'workspace.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), activeSpaceId: 'two' }));
    const { win, close } = await launchApp({ userDataDir: PROFILE, extraArgs: ['--workspace', 'one'] });
    await win.waitForSelector('.tab:not(.add)');
    await win.waitForTimeout(2_000);
    shown.push(await titles(win));
    await close();
  }
  check('--workspace on launch shows that workspace, every time',
    shown.every((t) => t === 'src') && activeSpace() === 'one', `${shown.join(', ')} / ${activeSpace()}`);
}

console.log('\ncold start with a deleted id');
{
  const { win, close } = await launchApp({ userDataDir: PROFILE, extraArgs: ['--workspace', 'deleted-long-ago'] });
  await win.waitForSelector('.tab:not(.add)');
  await win.waitForTimeout(2_000);
  check('it just launches on the saved workspace', await titles(win) === 'src', await titles(win));
  await close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('failing:', failed.map((f) => f.name).join('; '));
process.exit(failed.length ? 1 : 0);
