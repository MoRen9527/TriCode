// ── Ink TUI bootstrap (自研 fork 渲染 + CC input pipeline) ──
// P10: CC terminal input layer replaces npm ink's stdin/useInput.
// Rendering components (Box, Text, render) 走 src/tui/fork.js barrel（自研
// src/tui/ink/ 引擎；npm ink 依赖已撤，batch-03 件 2 V3 裁条）。
// Stdin is managed by InputPipeline; the fork receives a shim stdin.
import React from 'react';
import { render } from './fork.js';
import App from './app.js';
import { ThemeProvider } from './design-system/theme.js';
import { InputPipeline } from './termio/InputPipeline.js';
import { InputContext } from './termio/InputContext.js';
import { createStdinShim } from './termio/stdin-shim.js';
import type { DaemonAttachOptions } from './daemon-attach-client.js';

// ── P10 feature flag ──
// Set to true to use CC InputPipeline instead of npm ink stdin management.
const USE_CC_INPUT = true;

const SIGINT_RESET_MS = 1000;

export interface TUIResumeOptions {
  sessionId?: string;
  messages?: Array<{ role: 'user' | 'assistant'; content: string }>;
  // REQ-013: onboarding persona etc. — carried on auto-resume (cli.ts)
  systemPrompt?: string;
  // D' 段 1 (架构稿裁决②): 'acp' → useAcpSession (dsh --profile acp 子进程面);
  // 缺省 'daemon' → useChat (8711 Anthropic 面, 现役链路不动)。
  // W1-3 (B10): 'bod' → useAcpSession bodMode (中继 WebSocketTransport·零本地 spawn dsh)。
  backend?: 'daemon' | 'acp' | 'bod' | 'daemon-attach' | 'acp-ssh';
  /** W1-3: --bod 中继面连接参数（loopback WebSocket·B1 token 门注入点）。 */
  bodRelay?: { url: string; token?: string };
  /** TUI 先行接通（CEO mid-turn 令）: acp-ssh 面 ssh 直跑传输参数（host/seat 形）。 */
  acpSsh?: import('./acp/ssh-transport.js').SshTransportOptions;
  /** daemon 常驻席 attach：daemon 唯一会话持有者，TUI 仅渲染/输入。 */
  daemonAttach?: DaemonAttachOptions;
}

export async function startTUI(resume?: TUIResumeOptions, onExitRef?: React.MutableRefObject<(() => void) | null>): Promise<{ unmount: () => void; waitUntilExit: () => Promise<void> }> {
  let exitResolve: (() => void) | null = null;
  const exitPromise = new Promise<void>(r => { exitResolve = r; });

  const abortRef: React.MutableRefObject<(() => void) | null> = { current: null };
  const ctrlCRef: React.MutableRefObject<(() => void) | null> = { current: null };

  let sigintCount = 0;
  let sigintTimer: ReturnType<typeof setTimeout> | null = null;

  const handleSigint = () => {
    if (ctrlCRef.current) {
      ctrlCRef.current();
      return;
    }
    if (abortRef.current) {
      sigintCount++;
      if (sigintCount === 1) {
        abortRef.current();
        if (sigintTimer) clearTimeout(sigintTimer);
        sigintTimer = setTimeout(() => { sigintCount = 0; }, SIGINT_RESET_MS);
        return;
      }
    }
    exitResolve?.();
    process.exit(0);
  };

  process.on('SIGINT', handleSigint);

  // ── P10: CC InputPipeline ──
  let pipeline: InputPipeline | null = null;
  let rawModeCount = 0;

  const setRawMode = (enabled: boolean) => {
    if (!pipeline) return;
    if (enabled) {
      if (rawModeCount === 0) pipeline.start();
      rawModeCount++;
    } else {
      if (--rawModeCount === 0) pipeline.stop();
    }
  };

  if (USE_CC_INPUT && process.stdin.isTTY) {
    pipeline = new InputPipeline(process.stdin);
  }


  // Determine stdin: CC mode uses a shim so npm ink doesn't touch real stdin;
  // otherwise pass the real stdin for npm ink's native handling.
  const inkStdin = USE_CC_INPUT && pipeline
    ? createStdinShim()
    : process.stdin;

  const appElement = React.createElement(ThemeProvider, null,
    React.createElement(App, { onAbortRef: abortRef, onCtrlCRef: ctrlCRef, resume, backend: resume?.backend, onExitRef, bodRelay: resume?.bodRelay, daemonAttach: resume?.daemonAttach, acpSsh: resume?.acpSsh })
  );

  // Wrap with InputContext when using CC input pipeline
  const wrappedElement = pipeline
    ? React.createElement(InputContext.Provider, {
        value: {
          setRawMode,
          internal_eventEmitter: pipeline.emitter,
        }
      }, appElement)
    : appElement;

  const { unmount, waitUntilExit: inkWait } = await render(wrappedElement, {
    stdin: inkStdin as NodeJS.ReadStream,
    exitOnCtrlC: false,
    patchConsole: false,
  });

  // /exit 正形（CEO 2026-12-12：清屏后 Ink 补帧残尾实锚）——先 unmount 停渲染，
  // 再写 CC 清屏序列，最后 exit。经 onExitRef 注入 App（/exit 与 Ctrl+C 双击共用）。
  const doExit = () => {
    try { unmount(); } catch { /* best-effort */ }
    try { pipeline?.dispose(); } catch { /* 重复 dispose/异态不阻退出 */ }
    // Ink 渲染是异步队列：unmount 的终帧在同步清屏之后才 flush（盖屏实锚·
    // CEO 三轮验证）——清屏必须排在渲染队列 flush 之后，80ms 后再 exit。
    setTimeout(() => {
      try { process.stdout.write('\x1b[2J\x1b[3J\x1b[H'); } catch { /* best-effort */ }
      process.exit(0);
    }, 80);
  };
  if (onExitRef) onExitRef.current = doExit;

  return {
    unmount: () => {
      process.off('SIGINT', handleSigint);
      // dispose() drops all 'input' subscriptions + timers (full teardown).
      // stop() alone would be wrong here: stop() is also driven by the
      // raw-mode refcount and must NOT remove listeners (REQ-014).
      pipeline?.dispose();
      unmount();
    },
    waitUntilExit: () => Promise.race([inkWait(), exitPromise]),
  };
}
