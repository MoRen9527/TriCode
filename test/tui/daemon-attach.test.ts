import test from 'node:test';
import assert from 'node:assert/strict';
import { userOriginLabel, assistantOriginLabel } from '../../src/r-ink-tui/app.js';
import { daemonAttachMessageToChat, SEAT_BUSY_NOTICE, busyProgressNotice, busyTimeoutNotice, attachToolLine, ATTACH_BUSY_TIMEOUT_MS }
  from '../../src/r-ink-tui/hooks/useDaemonAttach.js';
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

// ── B10 四点修②：progress 帧解析+载荷透传 ──
test('daemon attach progress 帧解析: text_delta/tool_call/tool_result 载荷保留', () => {
  const delta = parseDaemonAttachFrame(JSON.stringify({
    id: 'p1', type: 'progress', seat: 'r-cos', at: '', origin: 'system',
    turnId: 't1', progress: { kind: 'text_delta', delta: '正在分析', turn: 1 },
  }));
  assert.ok(delta && delta.type === 'progress');
  assert.equal((delta as { progress?: { kind?: string; delta?: string } }).progress?.kind, 'text_delta');
  assert.equal((delta as { progress?: { delta?: string } }).progress?.delta, '正在分析');
  const tool = parseDaemonAttachFrame(JSON.stringify({
    id: 'p2', type: 'progress', seat: 'r-cos', at: '', origin: 'system',
    turnId: 't1', progress: { kind: 'tool_call', name: 'ShellExec', summary: '{"command":"dir"}' },
  }));
  assert.ok(tool && tool.type === 'progress');
  assert.equal((tool as { progress?: { name?: string } }).progress?.name, 'ShellExec');
  // 裸 progress 帧（无载荷）解析仍过——渲染侧 handleProgress 空载荷守卫兜底
  const bare = parseDaemonAttachFrame(JSON.stringify({ id: 'p3', type: 'progress', seat: 'r-cos', at: '', origin: 'system' }));
  assert.ok(bare && bare.type === 'progress');
});

// ── B10 四点修③：排队进度/超时文案（纯函数）──
test('busy 进度/超时文案: 三态齐备+超时明示拒', () => {
  assert.match(busyProgressNotice(3, 12.7), /席忙·排队中·在跑第 3 轮·已等 12s/);
  assert.match(busyProgressNotice(undefined, 5), /席忙·排队中·已等 5s/, 'daemon 读数缺失=本地等待秒兜底');
  assert.equal(busyProgressNotice(undefined, undefined), SEAT_BUSY_NOTICE, '读数全缺=旧形文案（零回归）');
  assert.equal(busyProgressNotice(-1, -2), SEAT_BUSY_NOTICE, '负值防御');
  const timeoutText = busyTimeoutNotice(181.4, 180_000);
  assert.match(timeoutText, /席忙排队超时/);
  assert.match(timeoutText, /上限 180s/);
  assert.match(timeoutText, /未投出/);
  assert.ok(ATTACH_BUSY_TIMEOUT_MS >= 10_000, '超时上限缺省≥10s 防线');
});

// ── B10 四点修②：工具行文案（CC TUI 对齐形）──
test('attachToolLine: ⏺ 调用行/⎿ 结果行/缺名拒出', () => {
  assert.equal(attachToolLine('tool_call', 'ShellExec', '{"command":"dir","x":1}', false), '⏺ ShellExec({"command":"dir","x":1})');
  assert.match(attachToolLine('tool_call', 'Edit', 'x'.repeat(300), false)!, /\(x{120}\)/, '长参数截 120');
  assert.equal(attachToolLine('tool_result', undefined, 'file-a.txt', false), '  ⎿ file-a.txt');
  // A8-5（DEM-055 增补二十六读数③b·CTO 归窗修形）：错误行 ASCII 形（⎿/✗ tofu 免疫）
  assert.equal(attachToolLine('tool_result', undefined, 'boom', true), '  - x boom');
  assert.equal(attachToolLine('tool_result', undefined, '{"error":{"message":"bad"}}', true), '  - x bad', 'JSON error 载荷美化');
  assert.equal(attachToolLine('tool_call', '', undefined, false), null, '空名调用行不出');
});
