// DEM-039 T4b 白盒·展示历史薄层+恢复链 replay 接回（TriCode 仓 test/ 顶层位）
// 门禁配合面: 案 1 帧协议族（薄层输入面）/案 2 replay 重建断言案（onRejoined turns 全等配合）/案 4 自愈案（状态机谱）
// 跑法: node --import tsx --test test/t4b-display-rejoin.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DisplayHistory, displayTurnFromUpdate,
  DISPLAY_HISTORY_CAPACITY_DEFAULT, DISPLAY_HISTORY_CAPACITY_ENV, resolveDisplayCapacity,
  type DisplayTurn,
} from '../src/r-ink-tui/acp/display-history.js';
import { RejoinController, type RejoinIo, type RejoinState } from '../src/r-ink-tui/acp/replay-rejoin.js';

function turn(msgId: string, role: string, text: string): DisplayTurn {
  return { msgId, role, text };
}

// ── 薄层·三输入面 ──

test('DH-01 全量重建（backfill 形）: rebuild 换装+保序保真', () => {
  const h = new DisplayHistory();
  h.applyLive({ sessionUpdate: 'agent_message_chunk', msgId: 'old', text: 'x' });
  h.rebuild([turn('a', 'user', 'hello'), turn('b', 'agent', 'hi')]);
  assert.deepEqual(h.snapshot().map((t) => t.msgId), ['a', 'b']);
  assert.equal(h.snapshot()[0].text, 'hello');
});

test('DH-02 live 增量: 展示族收·非展示族零触（relay_queued/done/keepalive）', () => {
  const h = new DisplayHistory();
  assert.equal(h.applyLive({ sessionUpdate: 'agent_message_chunk', msgId: 'm1', text: 'reply' }), true);
  assert.equal(h.applyLive({ sessionUpdate: 'user_message_chunk', msgId: 'm2', text: 'ask' }), true);
  assert.equal(h.applyLive({ sessionUpdate: 'relay_queued', position: 1 }), false);
  assert.equal(h.applyLive({ sessionUpdate: 'done' }), false);
  assert.equal(h.applyLive({ sessionUpdate: 'keepalive' }), false);
  assert.deepEqual(h.snapshot().map((t) => t.msgId), ['m1', 'm2']);
  assert.equal(h.snapshot()[0].role, 'agent');
  assert.equal(h.snapshot()[1].role, 'user');
});

test('DH-03 replay 重建: 事件流→投影→重建轮数回执（非展示事件滤除）', () => {
  const h = new DisplayHistory();
  const n = h.rebuildFromReplay([
    { sessionUpdate: 'user_message_chunk', msgId: 'r1', text: 'q1' },
    { sessionUpdate: 'keepalive' },
    { sessionUpdate: 'agent_message_chunk', msgId: 'r2', text: 'a1' },
    { sessionUpdate: 'relay_queued', position: 2 },
    { sessionUpdate: 'tool_call', msgId: 'r3', text: 'tool:x' },
  ]);
  assert.equal(n, 3);
  assert.deepEqual(h.snapshot().map((t) => t.msgId), ['r1', 'r2', 'r3']);
});

test('DH-04 capacity 翻转: rolling 丢旧·容量 env 覆盖·代码默认不覆盖显式（兜底三律）', () => {
  const prev = process.env[DISPLAY_HISTORY_CAPACITY_ENV];
  try {
    // 显式 opts 优先
    assert.equal(new DisplayHistory({ capacity: 7 }).capacity, 7);
    // env 次之
    process.env[DISPLAY_HISTORY_CAPACITY_ENV] = '5';
    assert.equal(resolveDisplayCapacity().valueOf(), 5);
    const h = new DisplayHistory();
    for (let i = 0; i < 8; i++) h.applyLive({ sessionUpdate: 'agent_message_chunk', msgId: `m${i}`, text: 't' });
    assert.equal(h.size, 5);
    assert.deepEqual(h.snapshot().map((t) => t.msgId), ['m3', 'm4', 'm5', 'm6', 'm7']); // 丢 m0-m2
    // 缺省=代码默认（env null 语义不覆盖）
    process.env[DISPLAY_HISTORY_CAPACITY_ENV] = 'null';
    assert.equal(resolveDisplayCapacity(), DISPLAY_HISTORY_CAPACITY_DEFAULT);
  } finally {
    if (prev === undefined) delete process.env[DISPLAY_HISTORY_CAPACITY_ENV];
    else process.env[DISPLAY_HISTORY_CAPACITY_ENV] = prev;
  }
});

test('DH-05 判别投影: 缺 msgId 生成占位·user 判别 role 映射·快照为副本', () => {
  const t = displayTurnFromUpdate({ sessionUpdate: 'user_message_chunk', text: 'no-id' });
  assert.ok(t);
  assert.equal(t!.role, 'user');
  assert.ok(t!.msgId.length > 0);
  const h = new DisplayHistory();
  h.applyLive({ sessionUpdate: 'agent_message_chunk', msgId: 's1', text: 'x' });
  const snap = h.snapshot();
  snap.push(turn('ghost', 'agent', 'leak'));
  assert.equal(h.size, 1); // 快照副本防外洩内态
});

// ── 恢复链·rejoin 状态机（注入形·零 IO）──

function makeIo(over: Partial<RejoinIo> = {}, opts?: { failFirst?: number; failAt?: keyof RejoinIo }): { io: RejoinIo; calls: string[] } {
  const calls: string[] = [];
  let n = 0;
  const failAt = opts?.failAt;
  const failFirst = opts?.failFirst ?? 0;
  // wrap 必须透传 fn 返回值（fetchReplay 返事件流——吞返回值=桥 TypeError 假死环·RJ-01 首跑实锚教训）
  const wrap = (name: keyof RejoinIo, fn: (args: unknown) => unknown) => async (...args: [unknown]) => {
    calls.push(name);
    n += 1;
    if (failAt === name && n <= failFirst) throw new Error(`fail#${n}`);
    return await fn(args);
  };
  return {
    calls,
    io: {
      connect: wrap('connect', async () => undefined),
      resume: wrap('resume', async () => undefined),
      fetchReplay: wrap('fetchReplay', async () => [] as Array<Record<string, unknown>>),
      subscribeLive: wrap('subscribeLive', async () => undefined),
      ...over,
    } as unknown as RejoinIo,
  };
}

test('RJ-01 接回全谱: degraded→rejoining→rebuilt→live_resumed+onRejoined 回执（门禁案 2 配合面）', async () => {
  const { io, calls } = makeIo();
  const states: Array<[RejoinState, RejoinState]> = [];
  const rejoined: Array<[string, DisplayTurn[]]> = [];
  const c = new RejoinController(io, {
    onStateChange: (f, t) => states.push([f, t]),
    onRejoined: (sid, turns) => rejoined.push([sid, turns]),
  });
  c.bindHistoryBridge((events) => (events as unknown[]).length as unknown as DisplayTurn[]); // 桥形: 轮数即轮集（断言形）
  c.markDegraded();
  assert.equal(c.current, 'degraded');
  const r = await c.rejoin('sess-1');
  assert.equal(r.ok, true);
  assert.equal(c.current, 'live_resumed');
  assert.deepEqual(calls, ['connect', 'resume', 'fetchReplay', 'subscribeLive']); // 接回四步序
  assert.equal(rejoined.length, 1);
  assert.equal(rejoined[0][0], 'sess-1');
  assert.deepEqual(states, [
    ['attached', 'degraded'], ['degraded', 'rejoining'], ['rejoining', 'rebuilt'], ['rebuilt', 'live_resumed'],
  ]);
});

test('RJ-02 薄层重建接线: fetchReplay 事件流→bridge→回执 turns 全等（replay 断言配合）', async () => {
  const { io } = makeIo({
    fetchReplay: async () => [
      { sessionUpdate: 'user_message_chunk', msgId: 'q1', text: 'hi' },
      { sessionUpdate: 'agent_message_chunk', msgId: 'a1', text: 'yo' },
    ],
  });
  const h = new DisplayHistory();
  const rejoined: DisplayTurn[][] = [];
  const c = new RejoinController(io, { onRejoined: (_s, turns) => rejoined.push(turns) });
  c.bindHistoryBridge((events) => {
    h.rebuildFromReplay(events);
    return h.snapshot();
  });
  c.markDegraded();
  const r = await c.rejoin('sess-2');
  assert.equal(r.ok, true);
  assert.equal(rejoined.length, 1);
  assert.deepEqual(rejoined[0].map((t) => t.msgId), ['q1', 'a1']); // 会话态全等断言配合面
  assert.equal(h.snapshot()[1].text, 'yo');
});

test('RJ-03 重试谱: 一次失败回 degraded 重试毕成功+attemptCount 归零', async () => {
  const base = makeIo();
  let n = 0;
  const io: RejoinIo = {
    ...base.io,
    resume: async () => {
      n += 1;
      if (n === 1) throw new Error('transient');
    },
  };
  const states: RejoinState[] = [];
  const c = new RejoinController(io, { onStateChange: (_f, t) => states.push(t) }, { delay: async () => {} });
  c.markDegraded();
  const r = await c.rejoin('sess-3');
  assert.equal(r.ok, true);
  assert.equal(c.current, 'live_resumed');
  assert.equal(c.attemptCount, 0); // 成功归零
  assert.ok(states.filter((s) => s === 'degraded').length >= 2); // 初次+失败回落
});

test('RJ-04 give_up 终态: 全败翻转 maxRetries→give_up·markDegraded 后续零触（守护外层接管面）', async () => {
  const { io, calls } = makeIo({}, { failAt: 'connect', failFirst: 999 }); // connect 恒败（wrap 版·calls 照记）
  const states: RejoinState[] = [];
  const c = new RejoinController(io, { onStateChange: (_f, t) => states.push(t) }, { maxRetries: 2, delay: async () => {} });
  c.markDegraded();
  const r = await c.rejoin('sess-4');
  assert.equal(r.ok, false);
  assert.equal(c.current, 'give_up');
  assert.equal(calls.length, 3); // 3 次尝试（首轮+2 重试·每轮 connect 一步即败）
  c.markDegraded(); // give_up 后零触
  assert.equal(c.current, 'give_up');
  const r2 = await c.rejoin('sess-4b'); // give_up 态 rejoin=状态守卫 {ok:false}
  assert.equal(r2.ok, false);
  assert.equal(calls.length, 3); // 守卫拦截零新增
});

test('RJ-05 薄层未绑如实: rejoin 走通回执 turns=[]（不伪装·装配缺位如实承）', async () => {
  const { io } = makeIo();
  const rejoined: DisplayTurn[][] = [];
  const c = new RejoinController(io, { onRejoined: (_s, turns) => rejoined.push(turns) });
  c.markDegraded();
  const r = await c.rejoin('sess-5');
  assert.equal(r.ok, true);
  assert.deepEqual(rejoined[0], []);
});

test('RJ-06 非 degraded 态 rejoin 拒: attached 态直接调=零动作（防误触发）', async () => {
  const { io, calls } = makeIo();
  const c = new RejoinController(io);
  const r = await c.rejoin('sess-6');
  assert.equal(r.ok, false);
  assert.deepEqual(calls, []); // 四步零触
  assert.equal(c.current, 'attached');
});
