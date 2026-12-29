const platforms = {
  github: 'https://github.com/',
  boss: 'https://www.zhipin.com/',
  maimai: 'https://maimai.cn/',
  tencent: 'https://careers.tencent.com/',
  baidu: 'https://talent.baidu.com/',
  zhihu: 'https://www.zhihu.com/',
  redbook: 'https://www.xiaohongshu.com/',
  douyin: 'https://www.douyin.com/',
};
const examples = {
  web: ['开源知识库 Markdown', 'AI 智能体工程实践', '全栈开发路线'],
  github: ['obsidian resume', 'agent workflow', 'local first notes'],
  boss: ['AI 应用开发 3-5年', '全栈工程师', '大模型应用工程师'],
  maimai: ['AI 工程师 招聘', '全栈开发工程师', 'Agent 研发'],
  tencent: ['大模型应用开发', '全栈工程师', 'AI 平台工程师'],
  baidu: ['大模型应用开发', '全栈开发', '智能体工程师'],
  zhihu: ['全栈工程师成长', 'AI 项目复盘', '研发效率'],
  redbook: ['个人产品开发', '小程序体验', '通勤实测'],
  douyin: ['小程序演示', '产品设计', '通勤体验'],
};

export function reachUi(ui) {
  const {
    $,
    main,
    dialog,
    esc,
    ic,
    btn,
    field,
    area,
    select,
    toast,
    badge,
    check,
    checked,
    step,
    titlebar,
    empty,
    api,
    icons,
    modal,
    ack,
    fail,
    href,
    value,
    refresh,
  } = ui;
  const data = {
    scope: 'web',
    mode: 'search',
    query: '',
    url: '',
    items: [],
    pending: false,
    started: false,
    channel: '',
    notice: '',
    saved: new Map(),
    status: null,
  };
  let selected, kind, prior;
  const scopeName = () => new Map(data.status.sites).get(data.scope);
  const jobSite = () => ['boss', 'maimai', 'tencent', 'baidu'].includes(data.scope);
  const current = () => (data.mode === 'read' ? data.url : data.query);

  async function render() {
    data.status ??= await api('reach-status');
    if (step.view !== 'reach') return;
    const reading = data.mode === 'read',
      s = data.status;
    const notice = reading
      ? '只把你填写的公开链接交给 GitHub API 或 Jina Reader，网页先检查站点访问规则。'
      : data.scope === 'github'
        ? '只将关键词发给 GitHub 公开 API，不使用你的 GitHub 登录信息。'
        : '关键词和站点范围发给 Exa。点击读取原文时，公开链接会交给 Jina Reader 或 GitHub API。不会附带笔记、简历或 Cookie。';
    const hint = reading
      ? '粘贴公开的岗位、文章、作品或 GitHub 仓库链接'
      : '搜索' + scopeName() + '上的岗位、项目或选题';
    main.innerHTML = `<div class="page reach-page">${titlebar(
      '公开检索',
      '搜索岗位、项目与创作选题。核对原文后，再决定是否保存。',
      btn('add-jobs', '手动导入岗位', 'file-input', 'outline') +
        btn('import', '粘贴资料', 'clipboard-paste', 'outline'),
    )}
      <div class="panel reach-box">
        <div class="between wrap"><div class="mode-tabs">
          <button data-action="reach-mode" data-id="search" aria-pressed="${!reading}">${ic('search')}关键词搜索</button>
          <button data-action="reach-mode" data-id="read" aria-pressed="${reading}">${ic('link-2')}读取公开链接</button>
        </div><span class="reach-brand">${ic('globe')}Agent-Reach ${esc(s.version)} <small>${s.runtime === 'python' ? 'Python 内核' : '内置 JS 适配'}</small></span></div>
        <div class="query-row">
          ${reading ? '' : `<label class="scope-select"><span class="visually-hidden">站点范围</span>${select('reach-scope', s.sites, data.scope)}</label>`}
          <input type="${reading ? 'url' : 'search'}" id="reach-query" maxlength="${reading ? 1500 : 110}" aria-label="${hint}" placeholder="${hint}" autocomplete="off" value="${esc(current())}">
          ${btn('reach-run', data.pending ? '正在检索…' : reading ? '读取原文' : '搜索', data.pending ? 'loader-circle' : reading ? 'book-open' : 'search', 'primary')}
        </div>
        <div class="examples">${reading ? '<span>支持招聘详情页、知乎、小红书、抖音和 GitHub 仓库。仅允许公开详情链接。</span>' : `<span>试试</span>${examples[data.scope].map((s) => btn('reach-example', s, '', 'example', s)).join('')}`}</div>
        <p class="provider-info">${ic('shield-check')}${esc(notice)}</p>
      </div>
      <div id="reach-results" aria-live="polite"></div></div>`;
    const q = $('#reach-query');
    q.oninput = () => {
      data[reading ? 'url' : 'query'] = q.value;
    };
    q.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing && !data.pending) $('[data-action=reach-run]').click();
    };
    if (!reading)
      $('#reach-scope').onchange = (e) => {
        data.scope = e.target.value;
        reset();
        render().catch(fail);
      };
    main.querySelectorAll('.reach-box button,.reach-box input,.reach-box select').forEach((e) => {
      e.disabled = data.pending;
    });
    results();
  }

  function results() {
    const holder = $('#reach-results');
    if (!holder) return;
    const fallback = btn(
      jobSite() ? 'add-jobs' : 'import',
      jobSite() ? '粘贴职位说明' : '粘贴原文',
      'clipboard-paste',
      'outline compact',
    );
    const back = prior ? btn('reach-back', '返回搜索结果', 'arrow-left', 'ghost compact') : '';
    const total = data.items.length;
    let html = '';
    if (data.pending)
      html = `<div class="reach-wait">${ic('loader-circle')}正在读取公开来源，请稍候…</div>`;
    else if (data.notice)
      html = `<section class="panel reach-notice"><div>${ic('info')}<div><h3>本次检索未完成</h3><p>${esc(data.notice)}</p></div></div><div class="row wrap">${back + href(platforms[data.scope], '打开' + scopeName()) + fallback}</div></section>`;
    else if (!data.started) {
      const groups = [
        [
          'briefcase-business',
          '查岗位要求',
          '对照同类岗位的技术要求和经验年限。',
          ['boss', 'maimai', 'tencent', 'baidu'],
        ],
        ['blocks', '看开源项目', '查找仓库，再阅读项目说明和使用条件。', ['github', 'web']],
        ['pen-line', '找创作选题', '从文章和作品中发现值得深入的问题。', ['zhihu', 'redbook', 'douyin']],
      ];
      html = `<h2>按用途选择站点</h2><div class="use-cases">${groups.map(([icon, title, description, scopes]) => `<section class="panel"><div class="case-icon">${ic(icon)}</div><h3>${title}</h3><p>${description}</p><div>${scopes.map((k) => btn('reach-source', new Map(data.status.sites).get(k), '', 'site-link', k)).join('')}</div></section>`).join('')}</div>`;
    } else
      html =
        `<div class="between wrap reach-total"><div class="row wrap">${back}<h2>${data.mode === 'read' ? '原文预览' : '检索结果'} · ${total}</h2>${badge(data.channel)}</div><span class="tiny">${esc(data.asOf)}　预览保留 30 分钟</span></div>` +
        (total
          ? data.items
              .map(
                (item) => `<article class="panel reach-item">
        <div class="row wrap">${badge(item.source, 'green')}${item.isListing ? badge('聚合页') : badge(item.reading ? '原文节选' : '检索摘要')}<span class="tiny">${esc([item.author, item.published].filter(Boolean).join(' · '))}</span></div>
        <h3>${esc(item.title)}</h3>
        <p class="reach-text ${item.reading ? 'reading' : ''}">${esc(item.text || '请打开来源核对内容。')}</p>
        <div class="between wrap result-actions"><div class="row wrap">${href(item.url, '打开来源') + (item.canRead ? btn('reach-read', '读取原文', 'book-open', 'outline compact', item.id) : '')}</div>
        <div class="row wrap">${item.source === 'GitHub' ? btn('practice-github', '记录学习', 'book-open-check', 'primary compact', item.url) : ''}${data.saved.get(item.id + 'note') ? badge('已收录', 'green') : btn('reach-note', '保存笔记', 'bookmark-plus', 'ghost compact', item.id)}${item.canJob ? (data.saved.get(item.id + 'job') ? badge('已加入岗位', 'green') : btn('reach-job', '加入岗位对照', 'briefcase-business', 'primary compact', item.id)) : ''}</div></div>
      </article>`,
              )
              .join('')
          : empty('没有匹配的公开结果', '可调整关键词或站点，也可以手动导入有权查看的内容。', fallback));
    holder.innerHTML = html;
    icons();
  }
  function reset() {
    prior = null;
    Object.assign(data, { items: [], started: false, notice: '', channel: '' });
  }
  async function run() {
    if (data.pending) return;
    const input = current().trim();
    if (!input) {
      $('#reach-query')?.focus();
      return toast(data.mode === 'read' ? '请粘贴公开详情页链接' : '请输入公开关键词', true);
    }
    if (data.mode === 'search') prior = null;
    Object.assign(data, { pending: true, items: [], notice: '', started: true });
    await render();
    try {
      const r = await api('reach', { value: input, scope: data.scope, mode: data.mode, limit: 5 });
      Object.assign(data, { items: r.items, channel: r.channel, scope: r.scope, asOf: r.asOf });
    } catch (e) {
      data.notice = e.message;
    } finally {
      data.pending = false;
      await render();
    }
  }
  function review(item, isJob) {
    kind = isJob ? 'job' : 'note';
    selected = item;
    modal(
      isJob ? '核对岗位信息' : '核对待收录的笔记',
      `<div class="between wrap"><span class="tiny">${esc(item.source + ' · ' + data.channel + ' · ' + item.asOf)}</span>${href(item.url, '打开来源')}</div>
      <div class="hint">${isJob ? '请按原文填写公司、岗位和要求。保存后进入岗位对照，招聘时效仍需复核。' : '请保留自己的笔记和必要的摘录。确认后写入「92 收集箱」，状态为待核，不会自动生成简历选材。'}</div>
      ${field(isJob ? '职位名称' : '标题', 'reach-title', item.title)}
      ${
        isJob
          ? ''
          : `<label class="field">保存用途${select(
              'reach-use',
              [
                ['note', '公开资料 · 待核'],
                ['ip', '个人 IP 选题线索 · 待核'],
              ],
              ['知乎', '小红书', '抖音'].includes(item.source) ? 'ip' : 'note',
            )}</label>`
      }
      ${isJob ? field('公司', 'reach-company') + `<div class="formgrid">${field('城市', 'reach-city') + field('经验要求', 'reach-years')}</div>` : ''}
      ${area(isJob ? '职责与任职要求' : '笔记正文', 'reach-body', item.text, '在此补充已核实的信息', 8)}
      ${isJob ? check('已打开来源核对，确认是单个职位', 'reach-confirm') : ''}`,
      ack('reach-save', isJob ? '确认加入岗位' : '保存到收集箱'),
    );
  }
  return {
    render,
    async action(name, id) {
      if (name === 'go-reach') {
        if (!data.pending) {
          reset();
          data.scope = id;
          data.mode = 'search';
          data.query = '';
        }
        step.view = 'reach';
        return refresh(false);
      }
      if (name === 'reach-save') {
        const r = await api('reach-save', {
          kind,
          id: selected.id,
          title: value('reach-title'),
          text: value('reach-body'),
          usage: value('reach-use'),
          company: value('reach-company'),
          city: value('reach-city'),
          years: value('reach-years'),
          confirmed: checked('reach-confirm'),
        });
        data.saved.set(selected.id + kind, true);
        dialog.close();
        toast(
          r.duplicate || r.created === false
            ? '已在库中，保留原记录'
            : kind === 'job'
              ? '已加入岗位对照，待复核'
              : '已保存到收集箱',
        );
        return results();
      }
      if (data.pending) return;
      if (name === 'reach-source' || name === 'reach-mode') {
        reset();
        if (name === 'reach-source') {
          data.mode = 'search';
          data.scope = id;
        } else data.mode = id;
        await render();
        $('#reach-query')?.focus();
        return;
      }
      if (name === 'reach-back' && prior) {
        Object.assign(data, prior);
        prior = null;
        return render();
      }
      if (name === 'reach-example') {
        data.query = id;
        $('#reach-query').value = id;
        $('#reach-query').focus();
        return;
      }
      if (name === 'reach-run') return run();
      const item = data.items.find((x) => x.id === id);
      if (!item) return;
      if (name === 'reach-read') {
        prior = {
          mode: data.mode,
          items: data.items,
          scope: data.scope,
          channel: data.channel,
          notice: '',
          asOf: data.asOf,
          started: true,
        };
        data.mode = 'read';
        data.url = item.url;
        return run();
      }
      if (['reach-job', 'reach-note'].includes(name)) return review(item, name === 'reach-job');
    },
  };
}
