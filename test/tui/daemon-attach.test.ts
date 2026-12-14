import test from 'node:test';
import assert from 'node:assert/strict';
import { userOriginLabel, assistantOriginLabel } from '../../src/r-ink-tui/app.js';
import { daemonAttachMessageToChat, SEAT_BUSY_NOTICE } from '../../src/r-ink-tui/hooks/useDaemonAttach.js';
import { parseDaemonAttachFrame } from '../../src/r-ink-tui/daemon-attach-client.js';

test('daemon attach origin 渲染标签: holder 与 TUI 可区分，席回复标明回谁', () => {
  assert.equal(userOriginLabel({ origin: 'daemon' }), '▎ Holder [daemon]');
  assert.equal(userOriginLabel({ origin: 'tui' }), '▎ You [tui]');
  assert.equal(userOriginLabel({}), '▎ You');
  assert.equal(assistantOriginLabel({ origin: 'system', replyTo: 'daemon' }), 'Seat · 回 holder');
  assert.equal(assistantOriginLabel({ origin: 'system', replyTo: 'tui' }), 'Seat · 回我');
  assert.equal(assistantOriginLabel({}), null, '普通 daemon/acp 后端不加标签零回归');
  assert.match(SEAT_BUSY_NOTICE, /席忙·排队中/);
});

test('daemon attach 帧映射: origin/replyTo/id 保留，attached/坏帧解析安全', () => {
  const event = {
    id: 'm1', type: 'message' as const, seat: 'r-cos', at: '', origin: 'system' as const,
    role: 'assistant' as const, content: 'answer', replyTo: 'tui' as const, sessionId: 'sid-1',
  };
  const mapped = daemonAttachMessageToChat(event);
  assert.equal(mapped?.id, 'm1');
  assert.equal(mapped?.origin, 'system');
  assert.equal(mapped?.replyTo, 'tui');
  assert.equal(mapped?.content, 'answer');
  assert.equal(parseDaemonAttachFrame(JSON.stringify({ type: 'attached', messages: [] }))?.type, 'attached');
  assert.equal(parseDaemonAttachFrame('{bad'), null);
  assert.equal(parseDaemonAttachFrame(JSON.stringify({ type: 'unknown' })), null);
});
