import https from 'node:https';
import { lookup } from 'node:dns/promises';
import ipaddr from 'ipaddr.js';
import robots from 'robots-parser';
import { dom, nodes, attr, content, firstText } from './html.mjs';
import { assert, line, clean, hash, dateKey, md } from './base.mjs';
import { textHTML, safeUrl } from './knowledge.mjs';

const publicSites = [
  'zhipin.com',
  'maimai.cn',
  'liepin.com',
  'nowcoder.com',
  '51job.com',
  'zhaopin.com',
  'lagou.com',
  'jobs.lever.co',
  'boards.greenhouse.io',
  'job-boards.greenhouse.io',
];
const bot = 'PKB-Agent';
const lastHit = new Map();
export function jobUrl(s, extra = []) {
  const u = new URL(s);
  assert(
    u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      [...publicSites, ...extra].some((h) => u.hostname === h || u.hostname.endsWith('.' + h)),
    '仅支持允许列表中的公开 HTTPS 职位页面',
  );
  assert(
    !/login|account|passport|auth|cookie|token|session|password|redirect|[?&](user|uid|phone|email|sig|key)=/i.test(
      u.pathname + u.search,
    ),
    '请使用无登录态的公开职位链接',
  );
  u.hash = '';
  return u;
}
async function get(u, max = 2200000) {
  const ips = await lookup(u.hostname, { all: true, verbatim: false });
  assert(
    ips.length > 0 && ips.every((a) => ipaddr.process(a.address).range() === 'unicast'),
    '域名解析到非公网地址，已停止。可粘贴有权使用的正文，或导入本机文件。',
  );
  const entry = ips.find((a) => a.family === 4) || ips[0];
  return new Promise((resolve, reject) => {
    const req = https.request(
      u,
      {
        method: 'GET',
        headers: {
          'User-Agent': 'PKB-Agent/0.1 (+local job research)',
          Accept: 'text/html,application/json,text/plain',
          'Accept-Encoding': 'identity',
        },
        agent: false,
        lookup: (host, opts, cb) =>
          opts.all ? cb(null, [entry]) : cb(null, entry.address, entry.family),
        signal: AbortSignal.timeout(13000),
      },
      (res) => {
        const body = [];
        let size = 0;
        res.on('error', reject);
        res.on('data', (b) => {
          size += b.length;
          if (size > max) req.destroy(Error('响应过大'));
          else body.push(b);
        });
        res.on('end', () =>
          resolve({
            code: res.statusCode,
            text: Buffer.concat(body).toString('utf8'),
            mime: String(res.headers['content-type'] || ''),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}
export async function checkPublicAccess(u, reader = get) {
  const now = Date.now();
  assert(now - (lastHit.get(u.host) || 0) >= 12000, '同一站点请间隔至少 12 秒再查询');
  lastHit.set(u.host, now);
  const link = new URL('/robots.txt', u);
  const rule = await reader(link, 500000);
  assert(
    rule.code === 404 || (rule.code === 200 && !/<html|captcha|验证码/i.test(rule.text)),
    '无法核验站点访问规则，请改为导入有权查看的职位正文',
  );
  if (rule.code === 200) {
    const policy = robots(link.href, rule.text);
    assert(policy.isAllowed(u.href, bot) === true, '站点限制此路径的自动访问，请改为手动导入');
    const delay = Number(policy.getCrawlDelay(bot) || 0);
    assert(delay >= 0 && delay <= 12, '站点要求较长的访问间隔，请改为手动导入');
    if (delay) await new Promise((f) => setTimeout(f, delay * 1000));
  }
}
async function publicPage(u, reader = get) {
  await checkPublicAccess(u, reader);
  const res = await reader(u);
  assert(
    res.code === 200 && /text\/html|application\/(?:ld\+)?json/i.test(res.mime),
    '页面要求跳转、登录或不可访问，请粘贴有权使用的职位说明',
  );
  assert(
    !/安全验证|访问验证|滑动验证|请完成验证|验证码登录后|人机验证|captcha challenge|请求过于频繁/i.test(
      textHTML(res.text).slice(0, 1600),
    ),
    '遇到验证页面，已停止读取。请粘贴有权使用的正文',
  );
  return res.text;
}
export async function crawl(url, extra = [], reader = get) {
  const u = jobUrl(url, extra);
  const rows = parseJobs(await publicPage(u, reader), u.href);
  assert(rows.length, '未识别公开职位数据。动态或登录页面请改用手动导入。');
  return rows;
}
const cityRE =
  /北京|上海|广州|深圳|杭州|成都|重庆|武汉|南京|苏州|合肥|天津|西安|青岛|济南|厦门|长沙|福州|珠海|东莞|佛山|大连|郑州|无锡|宁波|沈阳|远程|不限城市/;
const expRE = /\d{1,2}\s*(?:[-~–—至]\s*\d{1,2})?\s*年(?:及?以上|以内)?|经验不限|应届生?/;
const degreeRE = /博士|硕士|本科|大专|学历不限/;
export function yearsRange(y) {
  if (/经验不限|不限经验/.test(y)) return [0, 100];
  if (/应届/.test(y)) return [0, 0];
  const n = String(y).match(/\d+/g)?.map(Number) || [];
  if (!n.length || n[0] > 60) return null;
  return /以内|以下/.test(y) ? [0, n[0]] : [n[0], n[1] ?? 100];
}
export function normalizeJob(x) {
  const address = x.jobLocation?.address || x.jobLocation?.[0]?.address;
  const desc = clean(textHTML(String(x.description || x.desc || x.职位描述 || ''))).slice(0, 7000);
  const title = line(x.title || x.name || x.岗位, 115);
  const company = line(x.company || x.hiringOrganization?.name || x.公司 || '未披露', 85);
  if (!title || !desc || desc.length < 5) return null;
  const city = line(x.city || x.城市 || address?.addressLocality || address?.addressRegion || '', 44);
  const years = line(x.years || x.experience || x.经验 || desc.match(expRE)?.[0] || '', 30);
  const degree = line(x.degree || x.学历 || desc.match(degreeRE)?.[0] || '', 38);
  const platform = line(x.来源 || x.platform || '手动导入', 42);
  const captured = dateKey();
  let url = '';
  try {
    const u = new URL(x.url || x.链接);
    if (u.protocol === 'https:' && !u.username && !u.password) {
      url = safeUrl(u.href);
    }
  } catch {}
  const id = hash(
    [company, title, city, company === '未披露' ? url || desc : '']
      .join('|')
      .toLowerCase()
      .replace(/\s/g, ''),
  ).slice(0, 20);
  return {
    id,
    title,
    company,
    city,
    years,
    degree,
    description: desc,
    url,
    platform,
    captured,
    asOf: line(x.asOf || captured, 24),
    validThrough: line(x.validThrough, 32),
    salary: line(x.salary || x.薪资, 45),
    note: line(x.note || x.备注, 225),
    reviewReason: line(x.reviewReason || x.待核原因, 115),
  };
}
function csv(s) {
  const out = [];
  let row = [],
    v = '',
    quoted = false;
  const push = () => {
    row.push(v.trim());
    v = '';
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') {
      if (quoted && s[i + 1] === '"') {
        v += '"';
        i++;
      } else quoted = !quoted;
    } else if ((ch === ',' || ch === '\t') && !quoted) push();
    else if (ch === '\n' && !quoted) {
      push();
      out.push(row);
      row = [];
    } else v += ch;
  }
  push();
  out.push(row);
  const header = out.shift();
  return out.map((r) => Object.fromEntries(header.map((k, i) => [k, r[i] || ''])));
}
export function parseJobs(raw, source = '') {
  const s = String(raw).trim();
  if (!s) return [];
  let rows = [];
  const platform = source.includes('zhipin.com')
    ? 'BOSS直聘'
    : source.includes('maimai.cn')
      ? '脉脉'
      : source
        ? '公开页面'
        : '本地导入';
  function addPosting(x) {
    if (Array.isArray(x)) return x.forEach(addPosting);
    if (typeof x === 'object' && x) {
      if (x['@graph']) return addPosting(x['@graph']);
      if (x.jobs) return addPosting(x.jobs);
      if (x.itemListElement) return addPosting(x.itemListElement.map((e) => e.item || e));
      if (!x['@type'] || x['@type'] === 'JobPosting') rows.push(x);
    }
  }
  if (/^[\[{]/.test(s)) {
    addPosting(JSON.parse(s));
  } else if (s.startsWith('<')) {
    const root = dom(s);
    for (const el of nodes(root, ['script'], 500)) {
      if (attr(el, 'type') !== 'application/ld+json') continue;
      try {
        addPosting(JSON.parse(el.childNodes?.[0]?.value));
      } catch {}
    }
    if (!rows.length) {
      const cards = nodes(
        root,
        ['.job-card-wrapper', '.job-card-box', '.job-list-item', '.job-card', '.job-item'],
        300,
      );
      const list = nodes(root, ['.job-list', '.job-list-box', '.job-list-wrap', 'ul'])[0];
      const items = cards.length ? cards : nodes(list, ['li'], 300);
      for (const a of items) {
        const all = line(content(a), 7000);
        if (!/职位|要求|经验|薪|年|[0-9]K|本科|硕士|大专|开发/i.test(all)) continue;
        const links = nodes(a, ['a'], 30)
          .map((n) => attr(n, 'href'))
          .filter(Boolean);
        const href = links.find((x) => /job_detail|\/job\//.test(x)) || links[0];
        let url = source;
        try {
          if (href) url = new URL(href, source || undefined).href;
        } catch {}
        const desc = firstText(
          a,
          '.job-desc',
          '.job-description',
          '.job-detail',
          '.job-text',
          '.info-desc',
          '.job-intro',
          'p',
        );
        const heads = nodes(a, ['h3', 'h4'], 4);
        const title = firstText(a, '.job-name', '.job-title') || content(heads[0]);
        const company =
          firstText(a, '.company-name', '.company-text', '.company-info', '.company') ||
          content(heads[1]);
        if (!title || (!desc && !all.match(expRE))) continue;
        rows.push({
          title,
          company,
          city: firstText(a, '.job-area', '.area', '.city') || all.match(cityRE)?.[0],
          years: all.match(expRE)?.[0],
          degree: all.match(degreeRE)?.[0],
          description: desc || all,
          salary: firstText(a, '.salary', '.job-salary'),
          url,
        });
      }
    }
    if (!rows.length) {
      const desc =
        firstText(
          root,
          '.job-sec-text',
          '.job-detail-section',
          '.job-description',
          '.job-desc',
          '.job-content',
        ) || firstText(root, 'main', 'article');
      const title = firstText(root, 'h1', '.job-title');
      const header = line(
        firstText(root, '.job-banner', '.job-primary', '.job-header') || firstText(root, 'body'),
        700,
      );
      if (
        title &&
        desc.length >= 30 &&
        /职位|岗位|任职|经验|responsibilit|requirements/i.test(desc + header)
      )
        rows.push({
          title,
          description: desc,
          company: firstText(root, '.company-name', '.job-company'),
          city: header.match(cityRE)?.[0],
          years: header.match(expRE)?.[0],
          degree: header.match(degreeRE)?.[0],
        });
    }
  } else if (/(?:^|[,\t])"?(?:title|岗位)"?[,\t]/i.test(s.split('\n')[0])) rows = csv(s);
  else {
    rows = s.split(/\n-{3,}\s*\n/).map((block) => {
      const [first, ...rest] = block.split(/\r?\n/);
      const [title, company, city, years, degree, url] = first.split(/[|｜\t]/).map((x) => x.trim());
      return {
        title,
        company,
        city: city || block.match(cityRE)?.[0],
        years: years || block.match(expRE)?.[0],
        degree: degree || block.match(degreeRE)?.[0],
        url: url || source,
        description: rest.join('\n'),
      };
    });
  }
  const jobs = rows
    .slice(0, 300)
    .filter(Boolean)
    .map((x) => normalizeJob({ platform, ...x, url: x.url || source }))
    .filter(Boolean);
  return [...new Map(jobs.map((x) => [x.id, x])).values()];
}

const rules = [
  ['Agent', /智能体|Agent(?:ic|s)?\b/i],
  ['大模型', /大模型|LLMs?|生成式\s*AI/i],
  ['RAG', /\bRAG\b|检索增强|向量检索|知识检索/i],
  ['多智能体', /多智能体|multi[ -]?agent/i],
  ['任务编排', /编排|调度|任务规划|planning|工作流|workflow/i],
  ['上下文与记忆', /记忆|上下文|memory|context/i],
  ['工具调用', /工具调用|function.call|tool.use|tool.call/i],
  ['模型评测', /模型评测|自动化评测|评测平台|效果评估|模型评估|评测体系|Agent 评测|benchmark/i],
  ['可观测性', /可观测|链路追踪|监控告警|telemetry/i],
  ['全栈', /全栈|前后端|full.?stack/i],
  ['前端', /前端|React|Vue/i],
  ['后端', /后端|服务端|微服务/i],
  ['Python', /Python/i],
  ['Go', /Golang|\bGo\b/i],
  ['Java', /\bJava\b/i],
  ['Node.js', /Node\.?js/i],
  ['TypeScript', /TypeScript/i],
  ['SQL', /SQL|关系型数据库/i],
  ['Redis', /Redis/i],
  ['分布式', /分布式|高并发/],
  ['容器', /Docker|Kubernetes|K8s|容器/i],
  ['数据治理', /数据治理|数据质量/],
  ['研发效能', /研发效能|研发流程|效能工具|开发者工具|代码审阅|研发协作|AI Coding|研发工具|开发者体验/i],
  ['交付', /上线|交付|部署|持续集成|CI\/CD|发布流程/],
  ['权限与隔离', /权限|隔离|沙箱|审批/],
  ['多模态', /多模态|视觉|视频生成/],
  ['电商交易', /电商|商家|交易|计费|支付/],
  ['模型训练', /模型训练|微调|SFT|RLHF|强化学习/i],
];
export const tagsFor = (text) => rules.filter(([, re]) => re.test(text)).map(([tag]) => tag);
const qualifications = ['不限', '大专', '本科', '硕士', '博士'];
const qualification = (s) => qualifications.findIndex((x) => String(s || '').includes(x));
export function matchJobs(jobs, profile, cards) {
  const evidence = new Map();
  const items = cards.filter((c) => c.selected && !c.stale);
  for (const c of items) {
    const text = [c.title, c.subtitle, ...c.points].join('\n');
    for (const tag of tagsFor(text)) {
      const found = evidence.get(tag) || [];
      found.push({ id: c.id, title: c.title });
      evidence.set(tag, found);
    }
  }
  const years = profile.years === '' || profile.years == null ? null : Number(profile.years);
  const cities = String(profile.cities || '')
    .split(/[，,、\s/]+/)
    .filter((x) => x && !x.includes('不限') && x !== '全国');
  return jobs
    .map((job) => {
      const range = yearsRange(job.years);
      const failed = [],
        review = [];
      if (job.reviewReason) review.push(line(job.reviewReason, 115));
      if (job.validThrough && !Number.isFinite(Date.parse(job.validThrough)))
        review.push('有效期格式待核');
      if (
        job.validThrough &&
        (/^\d{4}-\d\d-\d\d$/.test(job.validThrough)
          ? job.validThrough < dateKey()
          : Date.parse(job.validThrough) < Date.now())
      )
        failed.push('职位已过标示有效期');
      if (!range || years == null || !Number.isFinite(years)) review.push('工作年限待核');
      else if (years < range[0] || years > range[1]) failed.push('年限不在标示区间');
      const q = qualification(job.degree),
        current = qualification(profile.degree);
      if (q < 0 || current < 0) review.push('学历待核');
      else if (q > current) failed.push('学历门槛');
      if (cities.length && (!job.city || job.city === '待核')) review.push('城市待核');
      else if (
        cities.length &&
        !cities.some((c) => job.city.includes(c)) &&
        !/不限|远程|全国/.test(job.city)
      )
        failed.push('地区不匹配');
      const tags = tagsFor(job.title + ' ' + job.description);
      if (!tags.length) review.push('技能信息不足');
      const matches = tags.filter((t) => evidence.has(t)),
        gaps = tags.filter((t) => !evidence.has(t));
      const proof = Object.fromEntries(matches.map((t) => [t, evidence.get(t)]));
      const coverage = tags.length ? Math.round((matches.length * 100) / tags.length) : 0;
      const group = failed.length
        ? '不在范围'
        : review.length
          ? '信息待核'
          : matches.length >= 2 && coverage >= 55
            ? '优先核对'
            : '延伸机会';
      const advice = adviceFor(gaps, job.title);
      return { ...job, failed, review, proof, matches, gaps, coverage, group, advice };
    })
    .sort(
      (a, b) =>
        a.failed.length - b.failed.length ||
        a.review.length - b.review.length ||
        b.matches.length - a.matches.length ||
        b.coverage - a.coverage,
    );
}
export function adviceFor(gaps, title) {
  const options = [
    [/模型评测|可观测性/, '用固定回放集记录错误归因、证据引用和耗时，比较两个版本。'],
    [
      /工具调用|多智能体|任务编排|上下文与记忆/,
      '补一条实际执行轨迹，标清工具选择、重试上限、人工接手与停止条件。',
    ],
    [/权限与隔离/, '用合成数据演示权限不足时的拒绝、审批记录和回滚。'],
    [/研发效能|交付/, '保留一张从需求到验收的任务单，按同口径比较返工和用时。'],
    [/RAG|数据治理|SQL/, '分别展示选源、召回、重排和回答核验，用一组反例说明失败原因。'],
    [
      /全栈|前端|后端|TypeScript|Node\.js|电商交易/,
      '准备可运行的完整功能，从接口、状态变化到用户验收逐步说明个人贡献。',
    ],
    [/Go|Java|Redis|分布式|容器/, '准备一个真实服务的性能复盘，记录基线、定位方法、改动与复测结果。'],
    [
      /模型训练|多模态/,
      '核实目标岗位是否要求模型训练或多模态上线经验，缺少证明时优先考虑应用工程方向。',
    ],
  ];
  return (
    options.find(([p]) => p.test(gaps.join(' ')))?.[1] ||
    (gaps.length
      ? '针对“' + gaps[0] + '”核对已有实例，缺少依据的词不写进简历。'
      : '挑一个代表项目，补充可复核的结果和个人决策，复核完整招聘说明。')
  );
}
export function recommendations(list) {
  const hits = list.filter((x) => !x.failed.length);
  const frequencies = (key) =>
    Object.entries(
      hits
        .flatMap((j) => j[key])
        .reduce((m, k) => {
          m[k] = (m[k] || 0) + 1;
          return m;
        }, {}),
    )
      .sort((a, b) => b[1] - a[1])
      .slice(0, 7);
  return {
    scope: hits.length,
    common: frequencies('matches'),
    gaps: frequencies('gaps').map(([term, n]) => [term, n, adviceFor([term])]),
  };
}
export function jobReport(rows) {
  const stat = recommendations(rows);
  const lines = [
    '# 岗位对照 · ' + dateKey(),
    '',
    '共 ' +
      rows.length +
      ' 条，' +
      stat.scope +
      ' 条未触发年限、城市、学历或有效期排除。按当前勾选的简历材料做词项对照。出现关键词不能证明熟练程度，缺项表示未在选材中找到依据。',
    '',
    '## 优先补充',
    '',
    ...stat.gaps.map(([term, n, a]) => '- ' + term + ' · ' + n + ' 条提及。' + a),
    '',
  ];
  for (const r of rows) {
    const listLink =
      r.list && /^https:\/\/[\w./~-]+$/.test(r.list) ? ' · [列表依据](' + r.list + ')' : '';
    const link = r.url
      ? '[原始页面](' + encodeURI(r.url).replaceAll('(', '%28').replaceAll(')', '%29') + ')'
      : '手动材料';
    lines.push(
      '## ' + md(r.company) + ' · ' + md(r.title),
      '',
      md([r.city, r.years, r.degree, r.group, r.platform, r.asOf].filter(Boolean).join(' · ')) +
        ' · ' +
        link +
        listLink,
      '',
      '岗位要点　' + md(r.description),
      '',
      '已见依据　' +
        (r.matches.join('、') || '暂缺') +
        '。待补证据　' +
        (r.gaps.join('、') || '请复核完整要求') +
        '。',
      '',
      md([...r.failed, ...r.review, r.note, r.advice].filter(Boolean).join(' · ')),
      '',
    );
  }
  return lines.join('\n');
}

export async function publicArticle(url, reader = get) {
  const allowed = [
    'zhihu.com',
    'xiaohongshu.com',
    'douyin.com',
    'github.com',
    'weixin.qq.com',
    'bilibili.com',
    'juejin.cn',
    'csdn.net',
    'sspai.com',
    'medium.com',
    'substack.com',
  ];
  const u = jobUrl(url, allowed);
  assert(
    allowed.some((d) => u.hostname === d || u.hostname.endsWith('.' + d)) &&
      !/^creator\./.test(u.hostname) &&
      !/^\/(?:creator|user\/self|settings|admin|inbox|dashboard|messages|login|notifications)(?:\/|$)/i.test(
        u.pathname,
      ),
    '请提供公开主页或作品链接，管理页请改用粘贴或本地导出',
  );
  u.search = '';
  const raw = await publicPage(u, reader);
  const doc = dom(raw),
    meta = nodes(doc, ['meta'], 200);
  const og = (key) =>
    attr(
      meta.find((n) => attr(n, 'property') === 'og:' + key || attr(n, 'name') === key),
      'content',
    );
  const title = clean(og('title') || firstText(doc, 'h1', 'title'));
  const article = firstText(
    doc,
    'article',
    '.RichText',
    '.article-content',
    '.Post-RichTextContainer',
    '.note-content',
  );
  const text = clean([og('description'), article].filter(Boolean).join('\n\n'));
  assert(
    title && text.length > 20 && !/请登录|登录注册|安全验证|security check|captcha/i.test(title),
    '没有可读公开摘要，请直接粘贴本人作品或账号导出。',
  );
  return {
    title: line(title, 110),
    url: u.href,
    text: clipPublic(text),
    scope: article ? '公开正文或摘录' : '仅公开页面摘要',
  };
}
function clipPublic(text) {
  return text.slice(0, 24000);
}
