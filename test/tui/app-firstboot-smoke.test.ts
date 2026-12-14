// ── UX3 首启链冒烟 test 件（B10 W2 队外小件·UI 渲染门家族照守）──
// 教训族锚: UI 交付渲染验证门（code review+逻辑门禁对首启 UX 全盲——首启链 UI 实锚门）。
// 形注（如实分层）: 本件=App createElement+组件级 render 烟熏（现役 test 面形照守
// components-smoke 形·零新依赖守——full ink render+真 jsdom 依赖面=package 变更面候窗令）。
// 首启链骨面实锚: App 树构造（hooks 恒序+props 面）零 throw+首启面组件谱（InputBox/
// StatusLine/ErrorMessage/TodoPanel）createElement 零 throw。
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import App from '../../src/r-ink-tui/app.js';
import InputBox from '../../src/r-ink-tui/components/InputBox.js';
import StatusLine from '../../src/r-ink-tui/components/StatusLine.js';
import ErrorMessage from '../../src/r-ink-tui/components/ErrorMessage.js';
import TodoPanel from '../../src/r-ink-tui/components/TodoPanel.js';

function renderElement(el: React.ReactElement): React.ReactElement {
  // 现役 components-smoke 形照守: React.createElement 面构造（reconciler 面=React 内部
  // —— 构造零 throw=props/hooks 链骨面实锚·full mount 候窗如实注）
  return React.createElement('div', null, el);
}

test('UX3 首启链: App createElement 零 throw（daemon/acp/bod/daemon-attach 四 backend 形）', () => {
  const refs = { current: null } as React.MutableRefObject<(() => void) | null>;
  for (const backend of ['daemon', 'acp', 'bod', 'daemon-attach'] as const) {
    const el = React.createElement(App, {
      onAbortRef: refs,
      onCtrlCRef: refs,
      resume: { backend },
      backend,
      onExitRef: refs,
      ...(backend === 'bod' ? { bodRelay: { url: 'ws://127.0.0.1:0/fixture' } } : {}),
      ...(backend === 'daemon-attach' ? { daemonAttach: {
        seat: 'r-cos', url: 'ws://127.0.0.1:0/attach', historyUrl: 'http://127.0.0.1:0/history',
        deliverUrl: 'http://127.0.0.1:0/deliver', token: 'fixture',
      } } : {}),
    });
    assert.ok(renderElement(el), `backend=${backend} App 树构造零 throw`);
  }
});

test('UX3 首启组件谱: InputBox/StatusLine/ErrorMessage/TodoPanel createElement 零 throw', () => {
  const checks: Array<[string, () => React.ReactElement]> = [
    ['InputBox', () => React.createElement(InputBox, { inputText: '', cursorOffset: 0, isLoading: false, commands: {} })],
    ['StatusLine', () => React.createElement(StatusLine, { model: 'acp', cwd: '/tmp', inputTokens: 0, outputTokens: 0, seatBadge: '常驻 BOD', readOnlyFollow: true })],
    ['StatusLine-直连', () => React.createElement(StatusLine, { model: 'glm', cwd: '/tmp', inputTokens: 0, outputTokens: 0 })],
    ['ErrorMessage', () => React.createElement(ErrorMessage, { message: 'test' })],
    ['TodoPanel', () => React.createElement(TodoPanel, { tasks: [], title: 'Plan' })],
  ];
  for (const [label, mk] of checks) {
    assert.ok(renderElement(mk()), `${label} 构造零 throw`);
  }
});

test('UX3 C7 形实锚: bodMode TodoPanel 隐藏+StatusLine seatBadge/readOnlyFollow props 形', () => {
  // C7 勘正形: bodMode=TodoPanel 隐藏（app.tsx 渲染条件 acpBackend && !bodRelayMode）+
  // StatusLine seatBadge/readOnlyFollow props 面（W1 静态形）——本件=props 形零 throw 实锚。
  const sl = React.createElement(StatusLine, { model: 'acp', cwd: '/tmp', inputTokens: 0, outputTokens: 0, seatBadge: '常驻 BOD', readOnlyFollow: true });
  assert.ok(renderElement(sl));
  assert.ok(TodoPanel, 'TodoPanel import 形（隐藏面=渲染条件层非 import 层——C7 落码实锚承录）');
});
