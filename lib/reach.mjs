import { assert, clean, dateKey, line, uid } from './base.mjs';
import { checkPublicAccess, normalizeJob } from './jobs.mjs';
import { safeUrl } from './knowledge.mjs';
import { reachRuntime } from './reach-runtime.mjs';

// An allowlist for sending a URL to a reader. A normal search result may be opened
// manually, but arbitrary result URLs must never be fetched by this service.
const sites = {
  web: ['公开网页', ''],
  github: ['GitHub', 'github.com'],
  boss: ['BOSS 直聘', 'zhipin.com'],
  maimai: ['脉脉', 'maimai.cn'],
  tencent: ['腾讯招聘', 'careers.tencent.com'],
  baidu: ['百度招聘', 'talent.baidu.com'],
  zhihu: ['知乎', 'zhihu.com'],
  redbook: ['小红书', 'xiaohongshu.com'],
  douyin: ['抖音', 'douyin.com'],
};
const routes = [
  ['github', /^(?:www\.)?github\.com$/, /^\/[\w-]{1,39}\/[\w.-]{1,100}\/?$/],
  ['boss', /^(?:www\.|m\.)?zhipin\.com$/, /^\/(?:job_detail\/[\w~-]+\.html|zhaopin\/[\w~-]+\/?)$/],
  ['maimai', /^(?:www\.)?maimai\.cn$/, /^\/n\/job\/(?:geo\/)?[\w-]+\/?$/],
  ['tencent', /^careers\.tencent\.com$/, /^\/jobdesc\.html$/],
  ['baidu', /^talent\.baidu\.com$/, /^\/jobs\/detail\/[\w-]+\/[\w-]+\/?$/],
  ['zhihu', /^(?:www\.|zhuanlan\.)?zhihu\.com$/, /^\/(?:question\/\d+(?:\/answer\/\d+)?|p\/\d+)\/?$/],
  ['redbook', /^(?:www\.)?xiaohongshu\.com$/, /^\/(?:explore|discovery\/item)\/[a-z0-9]{12,40}\/?$/i],
  ['douyin', /^(?:www\.)?douyin\.com$/, /^\/(?:video|note)\/\d+\/?$/],
];
const jobs = new Set(['boss', 'maimai', 'tencent', 'baidu']);
const unsafePath =
  /(?:^|\/)(?:login|settings|auth|redirect|accounts?|self|creator|dashboard|passport|callback|signin|logout|user|oauth|notifications|security|messages?|mypage)(?:[./_-]|$)/i;
const blocked =
  /安全验证|访问验证|请完成验证|登录后(?:查看|浏览)|扫码登录|请求过于频繁|滑动验证|目标页面不存在|验证码登录|请先登录|验证码进行验证|captcha challenge|just a moment\.\.\.|attention required!|target url returned error|access denied|sign in to (?:view|continue)|verify you are human|please verify you are a human|enable javascript and cookies/i;

function urlInfo(raw, reading = false) {
  if (
    typeof raw !== 'string' ||
    raw.length > 1600 ||
    !/^(?:https):\/\/[a-z0-9.-]+\//i.test(raw) ||
    /[\\\s\u0000-\u001f]/.test(raw)
  )
    return;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return;
  }
  if (
    !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) ||
    /(?:\.local|\.internal|\.localhost|\.home\.arpa|\.lan|\.localdomain)$/.test(u.hostname) ||
    u.username ||
    u.password ||
    u.port
  )
    return;
  let decoded;
  try {
    decoded = decodeURIComponent(u.pathname);
  } catch {
    return;
  }
  if (unsafePath.test(decoded) || /[:@\\?#\u0000-\u001f]/.test(decoded) || clean(decoded) !== decoded)
    return;
  if (reading && (u.hash || /(?:^|\/)(?:\.{1,2}|%2e)(?:[/%]|$)/i.test(raw))) return;
  const key = routes.find(
    ([, host, pathname]) => host.test(u.hostname) && pathname.test(u.pathname),
  )?.[0];
  if (key === 'tencent' && !/^\d{1,24}$/.test(u.searchParams.get('postId') || '')) return;
  if (key === 'github') {
    if (
      /^\/(?:topics|orgs|users|features|marketplace|collections|search|settings|apps|events|sponsors|explore|issues|discussions|enterprises|login|notifications)\//i.test(
        u.pathname,
      )
    )
      return;
    u.hostname = 'github.com';
    u.pathname = u.pathname.replace(/(?:\.git)?\/?$/, '');
  }
  const url = safeUrl(u.href);
  if (reading && (!key || u.search !== new URL(url).search)) return;
  return { url, key };
}

export function reachRequest(input) {
  const value = String(input.value ?? '').trim();
  const limit = Number(input.limit ?? 5);
  assert(Number.isInteger(limit) && limit >= 1 && limit <= 6, '每次检索 1–6 条结果');
  if (input.mode === 'read') {
    const d = urlInfo(value, true);
    assert(
      d?.key,
      '请用支持站点的公开详情页 HTTPS 链接，去掉跟踪参数、登录信息与锚点。腾讯岗位可保留数字 postId。',
    );
    return {
      scope: d.key,
      payload: { op: d.key === 'github' ? 'github_read' : 'web_read', value: d.url, limit: 1 },
    };
  }
  const scope = input.scope;
  assert(
    input.mode === 'search' && typeof scope === 'string' && Object.hasOwn(sites, scope),
    '请选择检索站点',
  );
  assert(
    value.length >= 2 &&
      value.length <= 110 &&
      !/[\x00-\x1f\x7f\\/@=]|(?:^|\s)(?:--?|~|site:|file:|[a-z]:|localhost\b)|(?:session|cookie|password|token|secret|密钥|验证码|密码)\s*[:：]|(?:\d{1,3}\.){3}\d{1,3}|[0-9]{8,}/i.test(
        value,
      ) &&
      clean(value) === value,
    '仅输入 2–110 字的公开关键词，不要包含本地路径、联系方式、凭据或网址。',
  );
  const q = scope === 'github' || scope === 'web' ? value : 'site:' + sites[scope][1] + ' ' + value;
  return {
    scope,
    payload: { op: scope === 'github' ? 'github_search' : 'web_search', value: q, limit },
  };
}

const erase = (s) =>
  clean(String(s || '').replace(/https?:\/\/[^\s<>)]+/gi, (x) => urlInfo(x)?.url || '')).trim();
const message = {
  RATE_LIMITED: '服务已限流，本次已停止。请稍后再查，或手动导入可用正文。',
  PLATFORM_BLOCKED: '页面需要登录、验证或拒绝访问。请在浏览器核对原文后手动导入。',
  NOT_FOUND: '未找到公开内容，页面可能已删除或已过期。',
  BAD_INPUT: '服务无法处理该输入，请改用更短的关键词或公开详情链接。',
  TIMEOUT: '检索超时，未写入知识库。可稍后再试或手动导入。',
  UPSTREAM_BROKEN: '暂时无法解析公开服务的响应。可更换关键词或手动导入正文。',
};
function itemsOf(result, scope, payload) {
  const reading = payload.op.endsWith('_read'),
    out = [],
    seen = new Set();
  for (const item of (Array.isArray(result?.items) ? result.items : []).slice(0, 12)) {
    const source = urlInfo(item?.url);
    if (!source || seen.has(source.url)) continue;
    if (reading && source.url !== payload.value) continue;
    if (scope !== 'web') {
      const domain = sites[scope][1],
        name = new URL(source.url).hostname;
      if (!(name === domain || name.endsWith('.' + domain))) continue;
      if (scope === 'github' && source.key !== 'github') continue;
    }
    const title = line(erase(item.title), 135),
      text = erase(item.text).slice(0, reading ? 7000 : 1100);
    if (
      blocked.test(title + '\n' + text.slice(0, 1400)) ||
      (!title && !text) ||
      (reading && text.length < 12)
    )
      continue;
    const platform = source.key || scope;
    const isListing = platform === 'boss' && new URL(source.url).pathname.startsWith('/zhaopin/');
    seen.add(source.url);
    out.push({
      id: uid(),
      url: source.url,
      title: title || new URL(source.url).hostname,
      text,
      author: line(erase(item.author), 65),
      published: line(erase(item.published_at), 45),
      source: sites[platform][0],
      asOf: dateKey(),
      reading,
      canRead: !reading && !!source.key,
      canJob: jobs.has(source.key) && !isListing,
      isListing,
    });
    if (out.length >= payload.limit) break;
  }
  return out;
}

export function createReach({
  runtime = reachRuntime(),
  check = checkPublicAccess,
  now = Date.now,
} = {}) {
  const previews = new Map(),
    cooldowns = new Map();
  let busy = false;
  const prune = () => {
    for (const [id, x] of previews) if (now() - x.time > 1800000) previews.delete(id);
    while (previews.size > 60) previews.delete(previews.keys().next().value);
  };
  return {
    get busy() {
      return busy;
    },
    async status() {
      return {
        ...(await runtime.status()),
        sites: Object.entries(sites).map(([k, [label]]) => [k, label]),
      };
    },
    async query(input) {
      const { scope, payload } = reachRequest(input);
      const channel =
        scope === 'github' ? 'GitHub API' : payload.op === 'web_read' ? 'Jina Reader' : 'Exa';
      assert(!busy, '已有一次检索正在进行');
      assert(now() >= (cooldowns.get(channel) || 0), '该通道刚刚收到限流提示，请稍后再试。');
      busy = true;
      try {
        if (payload.op === 'web_read') await check(new URL(payload.value));
        const result = await runtime.query(payload);
        if (result.error === 'RATE_LIMITED') cooldowns.set(channel, now() + 60000);
        if (result.error)
          throw Error(
            Object.hasOwn(message, result.error) ? message[result.error] : message.UPSTREAM_BROKEN,
          );
        const items = itemsOf(result, scope, payload);
        if (!items.length && payload.op.endsWith('_read')) throw Error(message.PLATFORM_BLOCKED);
        for (const item of items) previews.set(item.id, { item, time: now(), channel });
        prune();
        return { items, channel, scope, asOf: dateKey() };
      } finally {
        busy = false;
      }
    },
    draft(b) {
      prune();
      const entry = previews.get(b.id);
      assert(entry, '预览已过期，请重新检索后再保存。');
      const { item, channel } = entry;
      const title = line(clean(b.title), 110),
        text = clean(b.text).slice(0, 10000);
      assert(title && text.length >= 5, '请先核对标题、内容与来源，正文至少 5 字。');
      const source =
        'Agent-Reach · ' +
        item.source +
        ' · ' +
        channel +
        ' · ' +
        (item.reading ? '公开原文' : '检索摘要');
      if (b.kind === 'job') {
        assert(item.canJob, '聚合页或非职位来源仅可作为待核笔记保存。');
        assert(b.confirmed === true, '请先核对原始职位及要求。');
        const job = normalizeJob({
          title,
          company: clean(b.company),
          city: clean(b.city),
          description: text,
          years: clean(b.years),
          url: item.url,
          asOf: item.asOf,
          platform: source,
          reviewReason: '公开来源，需复核招聘时效和岗位要求',
          note: '原始页面标题　' + item.title,
        });
        assert(job, '请填写有效的职责与任职要求');
        return { job };
      }
      assert(b.kind === 'note', '请选择保存方式');
      const provenance = [
        '检索日期　' + item.asOf,
        '原始标题　' + item.title,
        item.author ? '来源作者　' + item.author : '',
        item.published ? '页面标注时间　' + item.published : '',
      ].filter(Boolean);
      return {
        note: {
          title,
          text: [text, '', ...provenance].join('\n'),
          category: b.usage === 'ip' ? '个人 IP 选题线索（待核）' : '公开资料（待核）',
          source,
          url: item.url,
        },
      };
    },
  };
}
