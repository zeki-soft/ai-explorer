// #21 タブがないワークスペースの開始画面。
//   npm run build && node test/harness/startscreen.mjs
//
// Claude と Codex は起動しない。メイン側の `pty:spawn` を差し替え、どの引数で呼ばれたかだけを確かめる。
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { launchApp } from './app.mjs';

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass });
  console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-explorer-startscreen-'));
const PROFILE = path.join(TMP, 'profile');
const SHOTS = process.env.SHOTS_DIR;

// 6件を登録し、新しい順に5件だけ出ることを確かめる。
const folders = ['one', 'two', 'three', 'four', 'five', 'six'].map((n) => path.join(TMP, n));
for (const f of folders) {
  fs.mkdirSync(f);
  fs.writeFileSync(path.join(f, 'marker.txt'), '');
}

const start = (win) => win.locator('.startscreen');
const heading = (win) => win.locator('.startscreen h1').textContent({ timeout: 3000 }).catch(() => '(none)');
const tabs = (win) => win.locator('.tab:not(.add)');
const shot = async (win, name) => { if (SHOTS) await win.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const appears = (locator) => locator.waitFor({ timeout: 3000 }).then(() => true, () => false);

/** 端末を起動せず、呼ばれた引数を記録する。起動を少し遅らせて二度押しも確かめる。 */
const fakeSpawn = (app) => app.evaluate(({ ipcMain }) => {
  globalThis.__spawns = [];
  ipcMain.removeHandler('pty:spawn');
  ipcMain.handle('pty:spawn', async (_e, opts) => {
    globalThis.__spawns.push(opts);
    await new Promise((r) => setTimeout(r, 400));
    return `fake-pty-${globalThis.__spawns.length}`;
  });
});
const spawns = (app) => app.evaluate(() => globalThis.__spawns);

async function createSpace(win, name) {
  await win.click('.spacemenu-btn');
  await win.locator('.spacemenu-item', { hasText: '新しい空のワークスペース' }).click();
  await win.locator('.spacemenu-rename').fill(name);
  await win.keyboard.press('Enter');
  await win.waitForTimeout(500);
}

async function run(options, body) {
  const session = await launchApp({ userDataDir: PROFILE, homeTab: false, ...options });
  try {
    await body(session);
    check('no uncaught renderer errors', session.consoleErrors.length === 0, session.consoleErrors.join(' / '));
  } finally {
    await session.close();
  }
}

console.log('\n1. 初回起動');
await run({}, async ({ app, win }) => {
  check('タブがないので開始画面が出る', await appears(start(win)));
  check('ワークスペース名を示す', (await heading(win)) === 'ワークスペース「メイン」にはタブがありません', await heading(win));
  check('ホームのタブは自動で作らない', (await tabs(win).count()) === 0);
  check('ロゴが読み込まれる',
    await win.locator('.startscreen-logo').evaluate((el) => el.complete && el.naturalWidth > 0));
  check('最近使ったフォルダーがなければ欄を出さない',
    (await win.locator('.startscreen-recents').count()) === 0);
  const text = await start(win).textContent({ timeout: 3000 }).catch(() => '');
  check('Ctrl+T を併記する', text.replace(/\s/g, '').includes('Ctrl+T'), text);
  await shot(win, 'first-run');

  await win.locator('.startscreen-new').click({ timeout: 3000 });
  check('「新しいタブ」でファイル一覧のタブが開く', await appears(win.locator('.entry').first()));
  check('タブを開くと開始画面は消える', (await start(win).count()) === 0 && (await tabs(win).count()) === 1);

  await win.locator('.tab:not(.add) .close').first().click();
  check('すべて閉じると開始画面に戻る', await appears(start(win)));

  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('file:new-tab').click());
  check('Ctrl+T と同じメニュー操作でもタブが開く', await appears(win.locator('.entry').first()));
  await win.locator('.tab:not(.add) .close').first().click();

  await createSpace(win, 'Beta');
  check('新しいワークスペースでも開始画面が出る',
    (await heading(win)) === 'ワークスペース「Beta」にはタブがありません', await heading(win));
});

// 最近使ったフォルダーは新しい順に並ぶ。
fs.writeFileSync(path.join(PROFILE, 'recents.json'), JSON.stringify(
  [...folders].reverse().map((p, i) => ({ path: p, name: path.basename(p), lastOpened: 1000 - i })),
));

console.log('\n2. 空のまま再起動');
await run({}, async ({ app, win }) => {
  await fakeSpawn(app);
  check('空のまま再起動しても開始画面が出る', await appears(start(win)));
  await appears(win.locator('.startscreen-recents'));
  const names = await win.locator('.startscreen-recent-name').allTextContents();
  check('最近使ったフォルダーは新しい順に5件', names.join('|') === 'six|five|four|three|two', names.join('|'));
  await win.emulateMedia({ colorScheme: 'dark' });
  await shot(win, 'recents-dark');
  await win.emulateMedia({ colorScheme: 'light' });
  await shot(win, 'recents-light');
  await win.emulateMedia({ colorScheme: null });

  await win.locator('.startscreen-recent-open').first().click({ timeout: 3000 });
  check('フォルダーをクリックするとファイル一覧のタブが開く',
    await appears(win.locator('.entry', { hasText: 'marker.txt' })));
  check('開いたのはそのフォルダー', (await tabs(win).first().textContent()).includes('six'));
  check('ファイル一覧では端末を起動しない', (await spawns(app)).length === 0);

  // ダブルクリックしても起動は1回だけ。
  await createSpace(win, 'ForClaude');
  await win.getByRole('button', { name: 'five を Claude で開く' }).dblclick({ timeout: 3000 });
  await win.waitForTimeout(1500);
  let s = await spawns(app);
  check('「Claude」はそのフォルダーで Claude を1回だけ起動する',
    s.length === 1 && s[0].path === folders[4] && !s[0].codex && !s[0].shell && !!s[0].sessionId, JSON.stringify(s));
  check('Claude のタブが1つ開く', (await tabs(win).count()) === 1 && (await start(win).count()) === 0);

  await createSpace(win, 'ForCodex');
  await win.getByRole('button', { name: 'four を Codex で開く' }).click({ timeout: 3000 });
  await win.waitForTimeout(1500);
  s = await spawns(app);
  check('「Codex」はそのフォルダーで Codex を起動する',
    s.length === 2 && s[1].path === folders[3] && s[1].codex === true, JSON.stringify(s));
  check('Codex のタブが1つ開く', (await tabs(win).count()) === 1 && (await start(win).count()) === 0);
});

console.log('\n3. 読み込み中に開始画面を出さない');
fs.writeFileSync(path.join(PROFILE, 'workspace.json'), JSON.stringify({
  version: 1,
  spaces: [{ id: 's1', name: 'メイン', tabIds: ['t1'], layout: null, activeTabId: 't1' }],
  groups: [],
  tabs: [{ id: 't1', view: 'files', cwd: folders[0], title: 'one' }],
  activeSpaceId: 's1',
}));
await run({}, async ({ win }) => {
  await win.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('.startscreen')) window.__sawStart = true;
    }).observe(document, { childList: true, subtree: true });
  });
  await win.reload();
  await win.waitForSelector('.entry');
  await win.waitForTimeout(300);
  check('タブがある状態の読み込みでは一瞬も出ない', !(await win.evaluate(() => window.__sawStart)));
});

fs.rmSync(TMP, { recursive: true, force: true });
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
