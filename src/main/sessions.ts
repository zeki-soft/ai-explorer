import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import type { ClaudeSession } from '../shared/types';

export function slugForPath(path: string): string {
  return path.replace(/[^a-zA-Z0-9]/g, '-');
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const t = content.find((b: any) => b?.type === 'text');
    return t?.text ?? '';
  }
  return '';
}

export function parseSession(id: string, folderPath: string, jsonl: string, mtime: number): ClaudeSession {
  let title = '';
  let updated = 0;
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue;
    let obj: any;
    try { obj = JSON.parse(line); } catch { continue; }
    if (!obj || typeof obj !== 'object') continue;
    const ts = typeof obj.timestamp === 'string' ? Date.parse(obj.timestamp) : NaN;
    if (!Number.isNaN(ts)) updated = Math.max(updated, ts);
    if (!title && obj.type === 'user' && obj.message?.role === 'user') {
      const text = textOf(obj.message.content);
      const t = typeof text === 'string' ? text.trim() : '';
      if (t && !t.startsWith('<')) title = t.slice(0, 80);
    }
  }
  return { id, folderPath, title: title || '(無題)', updated: updated || mtime };
}

/** KAN-55 パス、サイズ、更新日時をキーに解析結果を再利用する。 */
const parsed = new Map<string, ClaudeSession>();
const PARSED_MAX = 2000;

/** 新しいセッションから返す。メニューの表示上限は呼び出し元で指定する。 */
export async function listSessions(folderPath: string, cap = Infinity): Promise<ClaudeSession[]> {
  const dir = join(homedir(), '.claude', 'projects', slugForPath(folderPath));
  let files: string[];
  try { files = (await readdir(dir)).filter(f => f.endsWith('.jsonl')); }
  catch { return []; }
  const stats = await Promise.all(files.map(async (f) => {
    const full = join(dir, f);
    // 削除と競合した項目や読めない項目だけを飛ばす。
    try { const st = await stat(full); return { f, full, mtimeMs: st.mtimeMs, size: st.size }; }
    catch { return null; }
  }));
  const top = stats
    .filter((s): s is { f: string; full: string; mtimeMs: number; size: number } => s !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, cap);
  const out = await Promise.all(top.map(async ({ f, full, mtimeMs, size }) => {
    const key = `${full}:${size}:${mtimeMs}`;
    const hit = parsed.get(key);
    if (hit) return hit;
    const jsonl = await readFile(full, 'utf8').catch(() => '');
    const session = parseSession(f.replace(/\.jsonl$/, ''), folderPath, jsonl, mtimeMs);
    parsed.set(key, session);
    while (parsed.size > PARSED_MAX) parsed.delete(parsed.keys().next().value!);
    return session;
  }));
  return out.sort((a, b) => b.updated - a.updated);
}
