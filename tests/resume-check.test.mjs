import test from 'node:test';
import assert from 'node:assert/strict';
import { resumeCheck } from '../web/resume-check.mjs';
import { placement } from '../lib/placement.mjs';
import { tagsFor } from '../lib/jobs.mjs';

const card = (id, extra = {}) => ({
  id,
  title: '样本' + id,
  selected: true,
  section: '工作经历',
  time: '2023.08 — 2024.06',
  points: ['发布图书检索服务'],
  ...extra,
});
const review = (cards, profile = {}) => resumeCheck({ cards, profile }, placement, tagsFor);
const kinds = (report) => report.issues.map((item) => item.kind);

test('只检查 PDF 实际显示的内容，跳过失效、被阻止和未选材料', () => {
  const cards = [
    card('a', { rev: 'new', selected: false, points: ['TODO'] }),
    card('b', { section: '项目经历', parent: { id: 'a', rev: 'new' }, points: ['TODO Redis'] }),
    card('c', { stale: true, points: ['TODO Java'] }),
    card('d', { section: '项目经历', points: ['TODO SQL'] }),
    card('e', {
      section: '专业技能',
      title: 'TODO Rust',
      subtitle: 'Redis',
      time: '2020.99',
      points: ['Python'],
    }),
  ];
  const profile = { standaloneProjects: false, role: 'Java 开发', email: 'bad', showContact: false };
  const before = structuredClone(cards);
  const report = review(cards, profile);
  assert.deepEqual([report.count, report.points, report.visible], [1, 1, false]);
  assert.deepEqual(kinds(report), []);
  const comparison = report.compare('Java、Rust、Python、SQL 和 Redis');
  assert.deepEqual(
    comparison.current.map((x) => x.label),
    ['Python'],
  );
  assert.deepEqual(comparison.available, []);
  assert.deepEqual(comparison.missing.sort(), ['Java', 'Redis', 'Rust', 'SQL']);
  assert.deepEqual(cards, before);
});

test('重复、拼写、占位符和长度能定位到原选材和行号，保留真实名词的区别', () => {
  const report = review([
    card('a', { points: ['使用 Python 完成日志分析。', '使用 C++ 完成日志分析'] }),
    card('b', {
      points: [
        '使用 C# 完成日志分析',
        '使用  python 完成日志分析',
        'Pyhton 模块待补充',
        '项'.repeat(101),
      ],
    }),
  ]);
  assert.deepEqual(kinds(report), ['duplicate', 'placeholder', 'spelling', 'length']);
  assert.ok(report.issues.every((issue) => issue.id === 'b'));
  assert.match(report.issues[0].where, /第 2 条/);
  assert.match(report.issues[0].advice, /样本a.*第 1 条/);
  assert.match(report.issues.at(-1).advice, /101/);
});

test('日期支持年、年月、至今、区间，检查月份范围、倒序和写法变化', () => {
  for (const time of [
    '2021-2023',
    '2024年1月至今',
    '2021-09 至 2021-10',
    '2022.10—2023.02',
    '2025 至今',
  ]) {
    assert.deepEqual(kinds(review([card(1, { time })])), [], time);
  }
  for (const time of [
    '',
    '2025/00',
    '2023.13 至今',
    '2024年5月—2024年4月',
    '2024-2022',
    '2025-01 至 2024-12',
  ]) {
    assert.deepEqual(kinds(review([card(1, { time })])), ['time'], time);
  }
  assert.deepEqual(kinds(review([card(1), card(2, { time: '2020/12 至今', points: ['其他事项'] })])), [
    'style',
  ]);
});

test('成果仅作提示，接受定性描述，不把版本号当作成果', () => {
  const report = review([
    card('a', { points: ['负责 Python 3.12 模块优化'] }),
    card('b', { points: ['协助完成并发布接口文档'] }),
    card('c', { points: ['优化查询，耗时下降 12%'] }),
    card('d', { section: '教育经历', points: ['参与读书社'] }),
  ]);
  assert.deepEqual(kinds(report), ['outcome']);
  assert.equal(report.issues[0].id, 'a');
});

test('隐藏的联系方式不参与检查，但正文出现联系方式和本机路径时仍会提示', () => {
  const report = review(
    [card('a', { points: ['地址 /Users/sample/demo', '联系 demo@sample.invalid'] })],
    { email: 'bad', showContact: false },
  );
  assert.deepEqual(kinds(report), ['privacy', 'privacy']);
  assert.doesNotMatch(JSON.stringify(report.issues), /demo/);
  const contact = review([], { email: 'bad', showContact: true });
  assert.deepEqual(kinds(contact), ['email']);
  assert.equal(contact.visible, true);
  assert.equal(contact.issues[0].id, undefined);
});

test('岗位按当前正文、可核对的备选材料和未找到的词区分，同类工具不能互相代替', () => {
  const report = review([
    card('a', { rev: 'r', points: ['在 K8s 部署服务'] }),
    card('b', {
      section: '项目经历',
      parent: { id: 'a', rev: 'r' },
      points: ['通过 Obsidian 整理笔记'],
    }),
    card('c', { selected: false, points: ['使用 Docker 和 GitLab'] }),
  ]);
  const result = report.compare('使用 Kubernetes、Docker、Obsidian 和 Figma');
  assert.deepEqual(
    result.current.map(({ label }) => label),
    ['容器', 'Kubernetes', 'Obsidian'],
  );
  assert.equal(result.current.at(-1).cards[0].id, 'b');
  assert.equal(result.available[0].cards[0].id, 'c');
  assert.deepEqual(result.missing, ['Figma']);
  assert.deepEqual(report.compare('无具体要求'), { current: [], available: [], missing: [] });
});
