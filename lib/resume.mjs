import { hash, esc, assert, line, atomic } from './base.mjs';
import { normalizeCard, sections, library } from './knowledge.mjs';
import { placement, reconcileProjects } from './placement.mjs';

export function profileData(x = {}) {
  return {
    name: line(x.name, 44),
    role: line(x.role, 95),
    city: line(x.city, 55),
    email: line(x.email, 108),
    phone: line(x.phone, 44),
    site: line(x.site, 90),
    showContact: x.showContact === true,
    years:
      x.years !== '' && x.years != null && Number.isFinite(+x.years)
        ? Math.min(60, Math.max(0, +x.years))
        : '',
    cities: line(x.cities, 120),
    degree: line(x.degree, 20),
    accent: ['teal', 'blue', 'ink', 'plum'].includes(x.accent) ? x.accent : 'teal',
    layout: x.layout === 'classic' ? 'classic' : 'modern',
    compact: x.compact !== false,
    standaloneProjects: x.standaloneProjects !== false,
    font: ['serif', 'sans'].includes(x.font) ? x.font : 'sans',
    fontSize: Math.min(13, Math.max(10, Number(x.fontSize) || 11)),
  };
}
export async function workspace(ctx, lib) {
  const { notes, warnings } = lib || (await library(ctx));
  const saved = await ctx.load('resume', {});
  const overrides = new Map((saved.cards || []).map((c) => [c.id, c]));
  const cards = [];
  for (const note of notes.filter((x) => x.card)) {
    const v = overrides.get(note.id),
      stale = Boolean(v && v.rev !== note.cardRev);
    const body = v && !stale && v.modified ? v : note.card;
    cards.push({
      ...normalizeCard(body),
      id: note.id,
      rev: note.cardRev,
      selected: stale ? false : v ? v.selected === true : note.card.selected,
      stale,
      modified: !!(v && !stale && v.modified),
      order: v?.order ?? (sections.indexOf(body.section) + 1) * 1000 + cards.length,
      source: note.rel,
    });
  }
  cards.sort((a, b) => a.order - b.order);
  reconcileProjects(cards, saved.profile);
  return {
    profile: profileData(saved.profile),
    cards,
    revision: hash(JSON.stringify(saved)).slice(0, 20),
    notes: notes.map(({ text, card, ...x }) => ({ ...x, prepared: !!card })),
    warnings,
  };
}
export async function saveWorkspace(ctx, input) {
  const lib = await library(ctx);
  const current = await workspace(ctx, lib);
  assert(current.revision === input.revision, '另一窗口更新了简历，请刷新后再编辑');
  assert(Array.isArray(input.cards) && input.cards.length <= 1500, '材料数量无效');
  const map = new Map(lib.notes.filter((n) => n.card).map((n) => [n.id, n]));
  const seen = new Set();
  const cards = input.cards.map((v, i) => {
    const note = map.get(v.id);
    assert(note && v.rev === note.cardRev && !seen.has(v.id), '选材来源变动，请重新载入');
    seen.add(v.id);
    const normalized = normalizeCard(v);
    const modified =
      JSON.stringify({ ...normalized, selected: false }) !==
      JSON.stringify({ ...note.card, selected: false });
    return {
      id: v.id,
      rev: v.rev,
      order: i,
      modified,
      ...normalized,
      selected: v.stale ? false : normalized.selected,
    };
  });
  const saved = { profile: profileData(input.profile), cards };
  reconcileProjects(cards, saved.profile);
  const old = await ctx.load('resume', null);
  if (old && JSON.stringify(saved) !== JSON.stringify(old)) await ctx.save('previous-resume', old);
  await ctx.save('resume', saved);
  return workspace(ctx, lib);
}
const tones = { teal: '#09635e', blue: '#2454a0', ink: '#222a35', plum: '#734568' };
export function resumeHTML(data) {
  const p = profileData(data.profile);
  const cards = data.cards.map((c) => ({
    id: c.id,
    rev: c.rev,
    stale: c.stale,
    ...normalizeCard(c),
  }));
  const { sections: groups } = placement(cards, p);
  const bullets = (c) => '<ul>' + c.points.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>';
  const heading = (c) =>
    '<strong>' +
    esc(c.title) +
    '</strong>' +
    (c.subtitle ? '<span>' + esc(c.subtitle) + '</span>' : '') +
    (c.time ? '<time>' + esc(c.time) + '</time>' : '');
  const project = (c) =>
    '<div class="project"><h4 class="heading">' + heading(c) + '</h4>' + bullets(c) + '</div>';
  const sectionHTML = [...groups]
    .map(([section, items]) => {
      const content = items
        .map(({ card: c, projects }, i) => {
          const inline = ['个人简介', '专业技能'].includes(section);
          const h = inline ? '' : '<h3 class="heading">' + heading(c) + '</h3>';
          const lines = inline ? c.points.map((t) => '<p>' + esc(t) + '</p>').join('') : bullets(c);
          return `<article>${i ? '' : '<h2>' + esc(section) + '</h2>'}${h}${lines}${projects.map(project).join('')}</article>`;
        })
        .join('');
      return '<section>' + content + '</section>';
    })
    .join('');
  const contact = [p.city, ...(p.showContact ? [p.phone, p.email, p.site] : [])].filter(Boolean);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <title>${esc(p.name || '个人简历')}</title><style>
  @page{size:A4;margin:13mm 15.5mm 14mm}
  :root{--tone:${tones[p.accent]};--size:${p.fontSize}pt;--gap:1;--lead:1.57}
  *{box-sizing:border-box}body{margin:0;font:var(--size)/var(--lead) ${p.font === 'serif' ? '"Times New Roman","Songti SC","Noto Serif CJK SC","SimSun",serif' : 'Arial,"Hiragino Sans GB","Microsoft YaHei","PingFang SC","Noto Sans CJK SC","WenQuanYi Micro Hei",sans-serif'};color:#202d36;overflow-wrap:anywhere;print-color-adjust:exact;-webkit-print-color-adjust:exact}
  main{width:179mm}header{border-top:4px solid var(--tone);padding-top:calc(12px * var(--gap));padding-bottom:calc(4px * var(--gap))}
  h1{margin:0;font-size:2.05em;letter-spacing:.06em;color:#15232f;line-height:1.28}
  .head{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap}
  .role{font-size:1.09em;font-weight:600;color:var(--tone)}
  .contact{display:flex;flex-wrap:wrap;color:#485666;margin-top:5px;font-size:.87em}
  .contact span+span:before{content:"·";margin:0 10px;color:#79939b}
  h2{display:flex;align-items:center;gap:11px;letter-spacing:.06em;color:var(--tone);font-size:1.15em;line-height:1.4;margin:calc(14px * var(--gap)) 0 calc(6px * var(--gap));break-after:avoid}
  h2:after{content:"";height:1px;flex:1;background:#c3d6d7}
  .heading{display:flex;align-items:baseline;gap:9px;break-after:avoid;line-height:1.5;margin:0;font-size:1em;font-weight:400}
  strong{font-size:1.03em;color:#142330}.heading span{font-size:.92em;color:#506278}.heading time{white-space:nowrap;flex:none;margin-left:auto;letter-spacing:.015em;font-size:.87em;color:#526471;font-variant-numeric:tabular-nums}
  article+article{margin-top:calc(9px * var(--gap))}article{break-inside:avoid}
  .project{margin:calc(7px * var(--gap)) 0 0 .38em;padding-left:.88em;border-left:1.6px solid #bdcfcd;break-inside:avoid}
  .project h4{font-size:.97em}.project strong{color:var(--tone);font-size:1em}
  .project li{font-size:.98em}.project ul{margin-top:calc(1px * var(--gap))}
  li,p{text-wrap:pretty}p,ul{margin:calc(3px * var(--gap)) 0 0}ul{padding-left:1.22em}li{padding-left:.08em}li+li{margin-top:calc(2px * var(--gap))}li::marker{color:var(--tone);font-size:.85em}
  body.classic header{border-top:0;padding-top:0}.classic .head,.classic .contact{justify-content:center}.classic h2{border-bottom:1.3px solid var(--tone);padding-bottom:3px}.classic h2:after{display:none}
  </style></head><body class="${p.layout}"><main><header><div class="head"><h1>${esc(p.name || '个人简历')}</h1><div class="role">${esc(p.role)}</div></div>
  <div class="contact">${contact.map((t) => '<span>' + esc(t) + '</span>').join('')}</div></header>
  ${sectionHTML || '<p>从知识库中选取已核实的经历，生成简历正文。</p>'}</main></body></html>`;
}
export async function fitPage({ compact, size }) {
  await document.fonts.ready;
  const base = document.documentElement.style,
    main = document.querySelector('main');
  const max = (268 * 96) / 25.4;
  const layout = (s, g, l) => {
    base.setProperty('--size', s + 'pt');
    base.setProperty('--gap', g);
    base.setProperty('--lead', l);
    return main.getBoundingClientRect().height;
  };
  let adjusted = false,
    actual = size;
  if (compact && main.getBoundingClientRect().height > max) {
    for (let i = 1; i <= 9; i++) {
      actual = Math.max(9.5, size - i * 0.18);
      if (layout(actual, Math.max(0.5, 1 - i * 0.07), Math.max(1.32, 1.57 - i * 0.028)) <= max) {
        adjusted = true;
        break;
      }
    }
    if (!adjusted) {
      actual = size;
      layout(size, 1, 1.57);
    }
  }
  return {
    adjusted,
    actual: Math.round(actual * 10) / 10,
    overflow: main.scrollWidth > main.clientWidth + 2,
  };
}
export async function openBrowser() {
  const { chromium } = await import('playwright-core');
  const exe = process.env.PKB_CHROME;
  const opts = {
    headless: true,
    args: [
      '--disable-background-networking',
      '--disable-component-update',
      '--no-first-run',
      '--disable-sync',
    ],
  };
  if (exe) return chromium.launch({ ...opts, executablePath: exe });
  for (const channel of ['chrome', 'msedge', null]) {
    try {
      return await chromium.launch({ ...opts, ...(channel ? { channel } : {}) });
    } catch {}
  }
  throw Error('未找到可用的 Chrome 或 Edge。请设置 PKB_CHROME 为浏览器可执行文件路径。');
}
export async function renderPDF(data, browser) {
  const owned = !browser;
  browser = browser || (await openBrowser());
  const page = await browser.newPage({ offline: true });
  try {
    await page.emulateMedia({ media: 'print' });
    await page.setContent(resumeHTML(data));
    const fit = await page.evaluate(fitPage, {
      compact: data.profile.compact,
      size: data.profile.fontSize,
    });
    assert(!fit.overflow, '存在超宽内容，请缩短时间或标题');
    const buffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      tagged: true,
    });
    return { buffer, fit };
  } finally {
    await page.close().catch(() => {});
    if (owned) await browser.close();
  }
}
export function pdfRenderer(nativePrint) {
  let browser,
    queue = Promise.resolve(),
    cache,
    closeTimer;
  const render = async (data) => {
    const id = hash(resumeHTML(data) + String(data.profile.compact));
    if (cache?.id === id) return cache;
    if (nativePrint) {
      const out = await nativePrint(data);
      cache = { ...out, id };
      return cache;
    }
    clearTimeout(closeTimer);
    if (!browser?.isConnected()) browser = await openBrowser();
    try {
      const out = await renderPDF(data, browser);
      cache = { ...out, id };
      return cache;
    } finally {
      closeTimer = setTimeout(() => browser.close().catch(() => {}), 90000);
      closeTimer.unref();
    }
  };
  return {
    get(data) {
      const p = queue.then(() => render(data));
      queue = p.catch(() => {});
      return p;
    },
    async close() {
      clearTimeout(closeTimer);
      await queue;
      clearTimeout(closeTimer);
      cache = null;
      await browser?.close().catch(() => {});
    },
  };
}

// A saved version is a selection recipe, not a second contact database.
export function snapshot(data, rawName) {
  const name = line(rawName, 48);
  assert(name, '请为这份选材命名');
  const { role, layout, accent, compact, font, fontSize, standaloneProjects } = profileData(
    data.profile,
  );
  const { included } = placement(data.cards, data.profile);
  const cards = data.cards.filter(included).map((c) => ({ id: c.id, rev: c.rev, ...normalizeCard(c) }));
  const at = new Date().toISOString(),
    id = hash(JSON.stringify([name, at, cards])).slice(0, 20);
  return {
    name,
    id,
    at,
    style: { role, layout, accent, compact, font, fontSize, standaloneProjects },
    cards,
  };
}
export async function versions(ctx) {
  const data = await ctx.load('versions', { items: [] });
  const w = await workspace(ctx);
  const source = new Map(w.cards.map((c) => [c.id, c.rev]));
  const describe = (v) => ({
    name: v.name,
    id: v.id,
    at: v.at,
    role: v.style.role,
    count: v.cards.length,
    changed: v.cards.filter(
      (c) => source.get(c.id) !== c.rev || (c.parent && source.get(c.parent.id) !== c.parent.rev),
    ).length,
  });
  return { items: data.items.map(describe), previous: data.previous ? describe(data.previous) : null };
}
export async function changeVersion(ctx, op, { id, name, revision }) {
  const w = await workspace(ctx);
  assert(w.revision === revision, '简历已更新，请重新载入');
  const data = await ctx.load('versions', { items: [] });
  if (op === 'save') {
    const v = snapshot(w, name);
    assert(v.cards.length, '请先选入简历材料');
    assert(data.items.length < 80, '最多保存 80 份，请先移除不再使用的版本');
    assert(!data.items.some((x) => x.name === v.name), '名称已使用，请换一个版本名');
    data.items.unshift(v);
    await ctx.save('versions', data);
    return { id: v.id };
  }
  const item = data.items.find((x) => x.id === id);
  if (op === 'remove') {
    assert(item, '找不到该版本');
    await ctx.save('previous-versions', data);
    data.items = data.items.filter((x) => x.id !== id);
    await ctx.save('versions', data);
    return { removed: true };
  }
  assert(op === 'use', '未知版本操作');
  const version = item || data.previous;
  assert(version && version.id === id, '版本已变化，请重新打开版本列表');
  const old = snapshot(w, '上一次切换前');
  const next = new Map(w.cards.map((c) => [c.id, { ...c, selected: false }]));
  const picked = [];
  for (const c of version.cards) {
    const source = next.get(c.id);
    if (!source || c.rev !== source.rev) continue;
    picked.push({ ...source, parent: undefined, ...normalizeCard(c), selected: true, stale: false });
    next.delete(c.id);
  }
  const restore = {
    ...w,
    profile: { ...w.profile, ...version.style },
    cards: [...picked, ...next.values()],
  };
  const removed = reconcileProjects(restore.cards, restore.profile);
  assert(
    !version.cards.length || picked.length > removed,
    '所有来源或归属均有变动，已保留当前简历，请重新核对笔记',
  );
  await ctx.save('versions', { ...data, previous: old });
  const result = await saveWorkspace(ctx, restore);
  return { revision: result.revision, skipped: version.cards.length - picked.length + removed };
}
