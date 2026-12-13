import { useEffect, useRef } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { isWindows } from '../../shared/pathutil';
import type { AgentState, TerminalKind } from '../../shared/types';
import { stateFromOsc } from '../claudestate';
import { DEFAULT_SPACE_KEYBINDS, pinnedSpaceIndex, primaryMod, spaceCycle, spaceIndex, tabIndexKey, type SpaceKeybinds } from '../keys';

const terminalTheme = { background: '#0c0c0c', foreground: '#cccccc', cursor: '#ffffff' };

/** #14 AI のエージェントを動かす端末。シェル以外のすべて。 */
const isAgent = (kind?: TerminalKind): boolean =>
  kind === 'claude' || kind === 'codex' || kind === 'antigravity';

// Windows Terminal の Campbell 配色。RGB 指定の色は Claude、Codex、Antigravity の出力をそのまま使う。
const campbell = {
  ...terminalTheme,
  black: '#0c0c0c', red: '#c50f1f', green: '#13a10e', yellow: '#c19c00',
  blue: '#0037da', magenta: '#881798', cyan: '#3a96dd', white: '#cccccc',
  brightBlack: '#767676', brightRed: '#e74856', brightGreen: '#16c60c', brightYellow: '#f9f1a5',
  brightBlue: '#3b78ff', brightMagenta: '#b4009e', brightCyan: '#61d6d6', brightWhite: '#f2f2f2',
};

/** サイズ変更終了とみなす無操作時間。 */
const SETTLE_MS = 120;
/** 連続変更時もこの時間内に端末へ通知する。 */
const MAX_HOLD_MS = 250;

export function Terminal({
  ptyId, kind, keybinds = DEFAULT_SPACE_KEYBINDS, active, onAgentState,
}: {
  ptyId: string; kind?: TerminalKind; keybinds?: SpaceKeybinds; active: boolean;
  onAgentState?: (ptyId: string, state: AgentState, source: 'codex' | 'antigravity') => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const terminal = useRef<XTerm | null>(null);
  // KAN-83 端末を作り直さずに最新のキー設定を参照する。
  const keybindsRef = useRef(keybinds);
  useEffect(() => { keybindsRef.current = keybinds; }, [keybinds]);

  useEffect(() => {
    if (!ref.current) return;
    const term = new XTerm({
      cursorBlink: true,
      fontFamily: 'Cascadia Mono, Consolas, monospace',
      fontSize: 13,
      theme: isWindows && isAgent(kind) ? campbell : terminalTheme,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(ref.current);
    terminal.current = term;

    if (kind === 'codex' || kind === 'antigravity') {
      term.parser.registerOscHandler(7501, (data) => {
        const state = stateFromOsc(data, kind);
        if (state) onAgentState?.(ptyId, state, kind);
        return !!state;
      });
    }
    const offData = window.api.onPtyData((id, d) => { if (id === ptyId) term.write(d); });
    const offExit = window.api.onPtyExit((id) => { if (id === ptyId) term.write('\r\n[セッションが終了しました]\r\n'); });
    term.onData((d) => window.api.ptyWrite(ptyId, d));

    // KAN-58 false を返すと xterm のキー処理を止める。他の DOM リスナーには別途対処する。
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      // KAN-91 Ctrl+V と Ctrl+Shift+V の貼り付けが二重に処理されないようにする。
      if (primaryMod(e) && (e.key === 'v' || e.key === 'V')) {
        e.preventDefault();
        // KAN-60 クリップボードに画像がある場合は通常のテキスト貼り付けと区別する。
        const text = window.api.clipboardReadText();
        if (!text && kind !== 'shell' && window.api.clipboardHasImage()) {
          // #14 Antigravity は Ctrl+V で画像を受け取る。Claude と Codex には Alt+V を送る。
          window.api.ptyWrite(ptyId, kind === 'antigravity' ? '\u0016' : '\u001bv');
          return false;
        }
        if (text) term.paste(text);
        return false;
      }
      // KAN-91 Ctrl または Shift と Enter で送信せず改行を挿入する。
      if (e.key === 'Enter' && (primaryMod(e) || e.shiftKey)) {
        e.preventDefault();
        window.api.ptyWrite(ptyId, '\n');
        return false;
      }
      // KAN-59 スペース切り替えの数字キーは端末へ渡さない。
      if (spaceIndex(e, keybindsRef.current.switchUnpinned) !== null) {
        if (!e.ctrlKey) e.preventDefault();
        return false;
      }

      // KAN-82 固定スペース用の割り当ても設定に応じてアプリに渡す。
      if (pinnedSpaceIndex(e, keybindsRef.current.switchPinned) !== null) {
        if (!e.ctrlKey) e.preventDefault();
        return false;
      }

      // #8 Ctrl+1〜9 はタブの切り替えに使う。該当するタブがなくても端末に渡さない（Ctrl+3 は ESC になり、Claude の作業を中断させる）。
      if (tabIndexKey(e) !== null) {
        if (!e.ctrlKey) e.preventDefault();
        return false;
      }

      // KAN-82 順送りと逆送りのキーはアプリ側が処理する。
      if (spaceCycle(e, keybindsRef.current.cycleNext, keybindsRef.current.cyclePrev) !== null) {
        e.preventDefault();
        return false;
      }
      return true;
    });

    // KAN-63 Windows の端末操作に合わせて右クリックで貼り付ける。
    const el = ref.current;
    const onContextMenu = () => {
      if (term.modes.mouseTrackingMode !== 'none') return;  // 右ボタンはアプリが処理する。
      if (term.hasSelection()) return;
      const text = window.api.clipboardReadText();
      if (text) term.paste(text);
    };
    el.addEventListener('contextmenu', onContextMenu);

    // KAN-50 サイズ変更の送信経路を検証できるようにする。
    const mirror = () => {
      if (!ref.current) return;
      ref.current.dataset.pty = ptyId;
      ref.current.dataset.cols = String(term.cols);
      ref.current.dataset.rows = String(term.rows);
    };
    term.onResize(mirror);
    mirror();

    // KAN-50 非表示タブでは寸法を測らず、連続リサイズはまとめて反映する。
    let raf = 0;
    let settle = 0;
    let heldSince = 0;
    let told = false;
    const send = () => {
      clearTimeout(settle);
      settle = 0;
      told = true;
      window.api.ptyResize(ptyId, term.cols, term.rows);
    };
    const resize = () => {
      if (!ref.current?.clientHeight) return;
      fit.fit();
      if (!told) return send();
      if (!settle) heldSince = Date.now();
      else if (Date.now() - heldSince >= MAX_HOLD_MS) return send();
      clearTimeout(settle);
      settle = window.setTimeout(send, SETTLE_MS);
    };
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(resize);
    });
    ro.observe(ref.current);
    resize();
    // フォントと配置の確定後に再計測してスクロールバーとの重なりを防ぐ。
    const fonts = setTimeout(resize, 60);

    return () => {
      clearTimeout(fonts); clearTimeout(settle); cancelAnimationFrame(raf);
      el.removeEventListener('contextmenu', onContextMenu);
      terminal.current = null;
      offData(); offExit(); ro.disconnect(); term.dispose();
    };
    // KAN-23 端末の種類で貼り付け処理が変わるため依存に含める。
  }, [ptyId, kind, onAgentState]);

  useEffect(() => {
    if (active && isAgent(kind)) terminal.current?.focus();
  }, [active, ptyId, kind]);

  return <div className="terminal" ref={ref} style={{ width: '100%', height: '100%' }} />;
}
