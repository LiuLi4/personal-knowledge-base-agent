import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLayout, pdfRenderer, profileData, resumeHTML, snapshot } from '../lib/resume.mjs';

test('样式保留旧版分页偏好，较小字号与一页设置可以保存为独立版本', () => {
  assert.equal(profileData().fontSize, 10);
  assert.equal(profileData({ fontSize: 7 }).fontSize, 8);
  assert.equal(profileData({ fontSize: 99 }).fontSize, 13);
  const original = { profile: { fontSize: 11, compact: false }, cards: [] };
  assert.match(resumeHTML(original), /data-mode="natural" data-size="11"/);
  assert.match(resumeHTML({ profile: { compact: true }, cards: [] }), /data-mode="auto"/);
  const profile = {
    onePage: true,
    fontSize: 9.5,
    layout: 'minimal',
    compact: false,
    phone: 'sample',
    showContact: true,
  };
  const saved = snapshot({ profile, cards: [] }, '一页版');
  assert.equal(saved.style.onePage, true);
  assert.equal(saved.style.fontSize, 9.5);
  assert.equal(saved.style.compact, false);
  assert.equal(saved.style.layout, 'minimal');
  assert(!('phone' in saved.style));
  assert.match(resumeHTML({ profile: saved.style, cards: [] }), /data-mode="single"/);
});
test('超出一页给出精简建议，多页模式仍可保留原文', () => {
  const layout = { single: true, actual: 8, excess: 9 };
  assert.throws(() => checkLayout(layout), /超出约 9 行/);
  assert.doesNotThrow(() => checkLayout({ ...layout, single: false }));
  assert.throws(() => checkLayout({ ...layout, overflow: true }), /超宽/);
});
test('缓存区分一页排版与默认模式', async () => {
  let calls = 0;
  const r = pdfRenderer(async () => ({ buffer: Buffer.from(String(++calls)), fit: {} }));
  try {
    const data = { profile: { fontSize: 10 }, cards: [] };
    const first = await r.get(data);
    const next = await r.get({ ...data, profile: { ...data.profile, onePage: true } });
    const same = await r.get({ ...data, profile: { ...data.profile, onePage: true } });
    assert.notEqual(first.id, next.id);
    assert.equal(next.id, same.id);
    assert.equal(calls, 2);
  } finally {
    await r.close();
  }
});
