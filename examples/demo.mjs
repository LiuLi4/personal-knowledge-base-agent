import { context, atomic, exists } from '../lib/base.mjs';
import { materialBlock, library } from '../lib/knowledge.mjs';
import { workspace, saveWorkspace } from '../lib/resume.mjs';
import { saveJobs } from '../lib/server.mjs';
import { parseJobs } from '../lib/jobs.mjs';
import path from 'node:path';
import fs from 'node:fs/promises';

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
  for (const [i, [section, title, subtitle, time, points]] of data.entries()) {
    const file = path.join(dir, i + 1 + ' ' + title + '.md');
    if (!(await exists(file)))
      await atomic(
        file,
        '# ' +
          title +
          '\n\n虚构演示材料，所有人物、项目和数字均为示例。\n\n' +
          materialBlock({ section, title, subtitle, time, points, selected: true }),
        { exclusive: true },
      );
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
  };
  await saveWorkspace(ctx, w);
  await saveJobs(ctx, parseJobs(await fs.readFile(new URL('./jobs.csv', import.meta.url), 'utf8')));
  await atomic(ctx.file('demo-ready'), 'synthetic\n', { exclusive: true });
}
