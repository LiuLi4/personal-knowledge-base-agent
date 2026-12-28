import { context, atomic, exists } from '../lib/base.mjs';
import { materialBlock, library } from '../lib/knowledge.mjs';
import { workspace, saveWorkspace } from '../lib/resume.mjs';
import { saveJobs } from '../lib/server.mjs';
import { parseJobs } from '../lib/jobs.mjs';
import path from 'node:path';
import fs from 'node:fs/promises';

import { methodGroups, saveMethod } from '../lib/methods.mjs';

const demoMethods = [
  [
    0,
    '01 准备交付材料',
    '## 一、确认版本\n\n核对安装包、版本说明和测试环境。三者应属于同一个版本。\n\n## 二、准备附件\n\n| 材料 | 具体要求 |\n| --- | --- |\n| 安装包 | 对照本次发布版本记录文件名和校验值 |\n| 操作手册 | 写清首次启动和离线使用的方法 |\n| 测试记录 | 写明设备、系统版本和复现步骤 |\n\n## 三、交接\n\n1. 验证同事能打开全部附件。\n2. 确认验收人和交接日期。\n\n下一步　[验证安装与升级](02%20验证安装与升级.md)',
    '版本交付',
  ],
  [
    0,
    '02 验证安装与升级',
    '## 首次使用\n\n用空目录启动，核对首页和默认设置。\n\n## 从旧版升级\n\n备份示例数据，升级后核对条目数量和关键设置。\n\n[返回材料准备](01%20准备交付材料.md) · [整理验收记录](03%20整理验收记录.md)',
    '版本交付',
  ],
  [
    0,
    '03 整理验收记录',
    '## 记录结论\n\n按版本列出已经通过的检查、遗留问题和复验日期。\n\n[返回安装验证](02%20验证安装与升级.md)',
    '版本交付',
  ],
  [1, '怎样检查检索结果是否有依据', '从常见问题中选取样例，为每个问题标出能直接支持答案的原文。'],
  [1, '给问答系统建立回归用例', '固定一组问题、期望回答与证据位置，每次调整后记录差异。'],
  [2, '如何复现一次线上故障', '依次记录出现时间、影响范围、复现步骤、修复版本和验证结果。'],
  [3, '把项目复盘写成面试素材', '选一个具体问题，写下我的判断、行动、结果，以及如何验证。'],
  [4, '研究报告的图表如何交接', '核对图表编号、原始数据版本和生成步骤，列出引用来源。'],
  [5, '从读者提问里找下期选题', '按读者想完成的任务归类，选一个能通过实际演示回答的问题。'],
];

const data = [
  [
    '个人简介',
    '个人定位',
    '',
    '',
    [
      '专注于企业知识检索与全栈产品开发。喜欢从一个具体的业务问题出发，把检索、验证和人工复核连成可追溯的工作流。',
    ],
  ],
  [
    '工作经历',
    '云杉信息技术工作室',
    '全栈工程师',
    '2022.09 – 至今',
    [
      '围绕社区服务团队的日常协作，开发知识检索、工单分配和运营数据看板。负责从用户访谈、前端交互到服务上线的完整流程。',
      '与编辑团队共同制定知识更新标准，将文档版本、来源与失效日期纳入检索索引。',
    ],
  ],
  [
    '项目经历',
    '林间问答',
    '多源知识检索 · 项目负责人',
    '2024.03 – 至今',
    [
      '用 Python 构建 RAG 检索流程，组合关键词与向量检索，对问题先做路由判断，再返回带来源的回答。',
      '维护 120 条人工标注问题，增加过期条目过滤、拒答与反馈跟踪，按版本复检失败样例。',
    ],
  ],
  [
    '项目经历',
    '纸桥协作台',
    '任务编排 · 全栈开发',
    '2023.02 – 2024.01',
    [
      '在 Vue 和 Node.js 中实现任务队列和编辑工作台。由 Agent 识别任务类型并生成检查清单，敏感操作保留人工审批。',
      '拆分请求接收、异步执行和结果确认，使用幂等键处理网络重试，加入超时、取消和补偿测试。',
    ],
  ],
  [
    '项目经历',
    '行舟阅读地图',
    '个人项目',
    '2025.05',
    ['从社区图书馆的真实需求出发，设计分馆检索与无障碍路线标注。支持离线收藏和按距离排序。'],
  ],
  [
    '教育经历',
    '星河理工学院',
    '软件工程 · 本科',
    '2018.09 – 2022.06',
    ['课程方向包括数据库、软件测试和信息可视化。'],
  ],
  [
    '专业技能',
    '工程技能',
    '',
    '',
    ['Python、TypeScript、Vue、Node.js、SQL、Docker。熟悉大模型应用、检索增强生成和自动化测试。'],
  ],
];
export async function demo(ctx) {
  if (await exists(ctx.file('demo-ready'))) return;
  const dir = await ctx.dir('示例档案');
  let employer;
  for (const [i, [section, title, subtitle, time, points]] of data.entries()) {
    const file = path.join(dir, i + 1 + ' ' + title + '.md');
    const projectInfo =
      section === '项目经历'
        ? [
            ['重点项目', '持续维护 · 负责检索与评估'],
            ['工作项目', '已交付 · 负责协作流程'],
            ['个人项目', '原型阶段 · 完成首轮体验验证'],
          ][i - 2]
        : null;
    if (!(await exists(file)))
      await atomic(
        file,
        (projectInfo
          ? '---\n类型: "' + projectInfo[0] + '"\n状态: "' + projectInfo[1] + '"\n---\n\n'
          : '') +
          '# ' +
          title +
          '\n\n虚构演示材料，所有人物、项目和数字均为示例。\n\n' +
          materialBlock({
            section: i === 4 ? '个人作品' : section,
            title,
            subtitle,
            time,
            points,
            selected: true,
            parent: i === 2 || i === 3 ? employer : undefined,
          }),
        { exclusive: true },
      );
    if (i === 1) {
      const job = (await library(ctx)).notes.find((n) => n.rel === '示例档案/' + path.basename(file));
      if (job?.card?.section === '工作经历') employer = { id: job.id, rev: job.cardRev };
    }
  }
  for (const [i, title, text, topic] of demoMethods) {
    const group = methodGroups[i];
    const file = path.join(ctx.vault, '09 方法库', group, topic || '', title + '.md');
    if (!(await exists(file))) await saveMethod(ctx, { title, group, topic, text });
  }
  const w = await workspace(ctx);
  w.profile = {
    ...w.profile,
    name: '林知远',
    city: '杭州',
    email: 'lin@example.org',
    role: 'AI 应用工程师 · 全栈开发',
    years: 3,
    degree: '本科',
    showContact: true,
    standaloneProjects: false,
  };
  await saveWorkspace(ctx, w);
  await saveJobs(ctx, parseJobs(await fs.readFile(new URL('./jobs.csv', import.meta.url), 'utf8')));
  await atomic(ctx.file('demo-ready'), 'synthetic\n', { exclusive: true });
}
