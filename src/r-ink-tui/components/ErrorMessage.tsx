// ── ErrorMessage (P1-7): error rendering with optional details ──
// A8-5（DEM-055 增补二十六读数③c·CTO 归窗修形）：message 为 JSON error 载荷时提取
// 可读 message 再渲染（防裸 English JSON 直吐 TUI）。
import React from 'react';
import { Box, Text } from '../fork.js';

function humanizeErrorMessage(message: string): string {
  const raw = message.trim();
  if (!raw.startsWith('{') && !raw.startsWith('seat_')) return raw;
  try {
    const start = raw.indexOf('{');
    const parsed = JSON.parse(raw.slice(start)) as { error?: unknown; message?: unknown; code?: unknown };
    const inner = parsed.error;
    const text = typeof inner === 'string'
      ? inner
      : inner && typeof inner === 'object' && typeof (inner as { message?: unknown }).message === 'string'
        ? (inner as { message: string }).message
        : typeof parsed.message === 'string' ? parsed.message : null;
    if (text) {
      const code = typeof parsed.code === 'string' ? ` [${parsed.code}]` : '';
      return `${text}${code}`;
    }
  } catch { /* 非 JSON → 原文 */ }
  return raw;
}

export default function ErrorMessage({ message, details }: { message: string; details?: string }) {
  return React.createElement(Box, { flexDirection: "column" },
    React.createElement(Text, { color: "red" }, `Error: ${humanizeErrorMessage(message).slice(0, 500)}`),
    details ? React.createElement(Text, { dimColor: true }, details) : null);
}
