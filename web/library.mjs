import { orderNotes } from '/workspace.mjs';
import { practiceUi } from '/practice.mjs';
import { readMarkdown } from '/reader.mjs';
import { placement, projectSection } from '/placement.mjs';

const categoryIcons = [
  [/方法库|科研与办事/, 'book-open-check'],
  [/项目|实践/, 'blocks'],
  [/个人画像/, 'contact-round'],
  [/首页/, 'house'],
  [/学习|教育|研究/, 'graduation-cap'],
  [/工作|职业/, 'briefcase-business'],
  [/个人\s*IP|创作|作品/, 'pen-line'],
  [/资料核对|收集箱/, 'inbox'],
  [/动态|回顾/, 'history'],
];
const iconFor = (name) => categoryIcons.find(([pattern]) => pattern.test(name))?.[1] || 'folder';
const displayName = (name) => name.replace(/^\d{2} +/, '').replace(/ · [a-f0-9]{12}$/, '');
const pathOf = (n) => n.rel.split('/').slice(0, -1).join('/');
function buildTree(list) {
  const root = { name: '全部笔记', path: '', size: list.length, children: new Map() },
    byPath = new Map([['', root]]);
  for (const n of list) {
    let p = root;
    for (const name of n.rel.split('/').slice(0, -1)) {
      const path = [p.path, name].filter(Boolean).join('/');
      if (!p.children.has(name)) {
        const child = { name, path, size: 0, children: new Map() };
        p.children.set(name, child);
        byPath.set(path, child);
      }
      p = p.children.get(name);
      p.size++;
    }
  }
  return { root, byPath };
}
const kinds = {
  all: ['全部', () => true],
  project: ['项目', (n) => !!n.projectGroup],
  method: ['方法', (n) => n.method],
  material: ['有选材', (n) => n.prepared],
  pending: ['待核', (n) => n.pending || /^(90 |92 )/.test(n.folder)],
};

export function libraryUi(ui, workspace) {
  const {
    $,
    main,
    esc,
    ic,
    btn,
    iconBtn,
    field,
    area,
    select,
    toast,
    badge,
    search,
    step,
    titlebar,
    empty,
    api,
    icons,
    modal,
    ack,
    fail,
    value,
    fileData,
    refresh,
    get,
    openNote,
  } = ui;
  const practice = practiceUi(ui);
  let practices = false,
    kind = '',
    stage = '';
  let expanded = new Set(),
    initialized = false,
    filter = 'all',
    shown = 35,
    timer,
    projects = false,
    scope = '';
  function reset() {
    filter = 'all';
    step.folder = '';
    step.keyword = '';
    shown = 35;
    projects = practices = false;
    kind = stage = scope = '';
  }
  function shelf(ip = false) {
    const state = get();
    const cards = new Map(state.cards.map((c) => [c.id, c]));
    const { parents, included } = placement(state.cards, state.profile);
    const ownerOf = (n) => parents.get(cards.get(n.id));
    const totalProjects = state.notes.filter((n) => n.projectGroup).length;
    if (ip || step.folder) projects = practices = false;
    const types = state.practiceTypes;
    clearTimeout(timer);
    const list = orderNotes(state.notes).filter(
      (n) =>
        !ip ||
        /个人\s*IP|自媒体|内容创作|社媒|作品记录|个人品牌|GitHub 公开仓库/.test(
          n.rel + ' ' + n.title + ' ' + n.category + ' ' + n.snippet,
        ),
    );
    const { root, byPath } = buildTree(list);
    if (!byPath.has(step.folder)) step.folder = '';
    const active = byPath.get(step.folder);
    if (!initialized && !ip) {
      for (const x of root.children.values()) if (/方法库/.test(x.name)) expanded.add(x.path);
      if (state.notion.root) expanded.add('Notion');
      initialized = true;
    }
    const trail = step.folder
      .split('/')
      .filter(Boolean)
      .map((name, i) => ({
        name,
        path: step.folder
          .split('/')
          .slice(0, i + 1)
          .join('/'),
      }));
    for (const { path } of trail) expanded.add(path);
    const pages = list
      .filter((n) => n.notionId && pathOf(n) === 'Notion' && n.notionId !== state.notion.root)
      .slice(0, 40);
    // A Notion page and its folder of child pages share the same filename stem.
    // Show one row, with a separate folder button for its descendants.
    const pagePaths = new Set(pages.map((n) => n.rel.slice(0, -3)));
    const notionList = pages
      .map((n) => {
        const dir = byPath.get(n.rel.slice(0, -3));
        const current = dir && step.folder === dir.path;
        const openChildren = dir
          ? iconBtn('folder', 'folder-open', '查看' + n.title + '的子页面', dir.path)
          : '';
        return `<div class="tree-line ${current ? 'current' : ''}"><button class="tree-target page-target" data-action="sidebar-note" data-id="${esc(n.id)}" title="${esc(n.title)}"><span class="page-symbol" aria-hidden="true">${n.emoji ? esc(n.emoji) : ic('file-text')}</span><span>${esc(n.title)}</span></button>${openChildren}</div>`;
      })
      .join('');
    const node = (item, depth = 0) => {
      const links = item.path === 'Notion' ? notionList : '';
      const folders = [...item.children.values()].filter((child) => !pagePaths.has(child.path));
      const open = expanded.has(item.path),
        selected = !projects && !practices && step.folder === item.path,
        children = folders.length > 0 || Boolean(links);
      return `<div class="branch ${depth ? 'nested' : ''}">
      <div class="tree-line ${selected ? 'current' : ''}">
      ${children ? `<button aria-label="${open ? '收起' : '展开'}${esc(item.name)}" data-expand="${esc(item.path)}" aria-expanded="${open}" class="disclosure">${ic('chevron-right')}</button>` : '<i class="tree-gap"></i>'}
      <button class="tree-target" data-action="folder" data-id="${esc(item.path)}" ${selected ? 'aria-current="location"' : ''} title="${esc(item.path || item.name)}">
      ${ic(item.path ? (depth ? 'folder' : iconFor(item.name)) : 'layers-3')}<span>${esc(item.name.replace(/ · [a-f0-9]{12}$/, ''))}</span><small>${item.size}</small></button></div>
      ${children ? `<div class="tree-children" ${open ? '' : 'hidden'}>${links}${folders.map((x) => node(x, depth + 1)).join('')}</div>` : ''}</div>`;
    };
    const oldTop = $('.tree-scroll')?.scrollTop || 0;
    const section = projects
      ? '项目总览'
      : practices
        ? '日常实践'
        : step.folder
          ? displayName(active.name)
          : '';
    const name = ip ? '个人 IP' : '知识库';
    $('#view-name').innerHTML = section
      ? btn('reset-shelf', name, '', 'path-button') +
        '<span class="slash">/</span><span class="section-name">' +
        esc(section) +
        '</span>'
      : name;
    const quick = ip
      ? btn('go-reach', '搜选题', 'globe', 'outline', 'zhihu') +
        btn('github', 'GitHub 盘点', 'github', 'outline')
      : practices
        ? btn('go-reach', '搜 GitHub', 'github', 'outline', 'github')
        : (state.canOrganize ? btn('organize', '生成导览', 'list-tree', 'outline') : '') +
          btn('method', '整理方法', 'book-open-check', 'ghost') +
          btn('practice-new', '记实践', 'notebook-pen', 'outline');
    main.innerHTML = `<div class="page library-page">${titlebar(
      ip ? '个人 IP' : projects ? '项目总览' : practices ? '日常实践' : '知识库',
      ip
        ? '集中管理账号定位、代表作品和选题。'
        : projects
          ? '按项目查看成果与选材。'
          : practices
            ? '记录学习、项目探索和软件使用进展。'
            : state.notion.root
              ? '在 Notion 维护原文，在这里检索笔记、整理和选材。'
              : state.vault + ' · ' + list.length + ' 篇 Markdown 笔记',
      quick +
        (practices
          ? btn('practice-new', '记实践', 'plus', 'primary')
          : btn(
              'import',
              ip ? '记录作品' : projects ? '记录项目' : '添加材料',
              'plus',
              'primary',
              ip ? '自媒体账号 / 作品' : projects ? '项目记录' : '',
            )),
    )}
      ${ip ? `<section class="panel ip-strip"><div class="between wrap"><div class="grow"><div class="tiny">个人介绍 · 内部草稿</div><h2>${esc(state.profile.name || '个人品牌')}　${esc(state.profile.role)}</h2><p class="copy mt">${esc(state.cards.find((c) => c.section === '个人简介' && !c.stale)?.points?.[0] || '先保存一个代表作和自己的贡献。')}</p></div>${btn('ip-draft', '撰写账号简介', 'sparkles', 'ghost')}</div></section>` : ''}
      <div class="library-grid">
      <aside class="panel library-tree">
        <div class="between tree-head"><h3>笔记目录</h3><div class="row">${iconBtn('refresh', 'refresh-cw', '重新读取笔记')}<button class="icon" id="tree-mode" title="展开或收起全部" aria-label="展开或收起全部">${ic('list-tree')}</button></div></div>
        <div class="tree-scroll">${node({ ...root, children: new Map() })}${ip ? '' : `<div class="tree-line ${practices ? 'current' : ''}"><i class="tree-gap"></i><button class="tree-target" data-action="practice-list" ${practices ? 'aria-current="location"' : ''}>${ic('notebook-pen')}<span>日常实践</span><small>${list.filter((n) => n.practice).length}</small></button></div><div class="tree-line project-nav ${projects ? 'current' : ''}"><i class="tree-gap"></i><button class="tree-target" data-action="projects" ${projects ? 'aria-current="location"' : ''}>${ic('blocks')}<span>项目总览</span><small>${totalProjects}</small></button></div>`}${[...root.children.values()].map((x) => node(x)).join('')}</div>
        <button data-action="open-vault" class="obsidian-open">${ic('external-link')}在 Obsidian 中打开</button>
      </aside>
      <section class="shelf">
        <div class="shelf-search">${search('keyword', practices ? '搜索名称、版本、使用方法、快捷键和心得' : '搜索标题、路径、编号和正文', step.keyword)}</div>
        <div class="between wrap trail-wrap">
          <div class="crumbs">${practices ? '<strong>日常实践</strong>' : projects ? '<strong>项目总览</strong>' : [{ name: '全部笔记', path: '' }, ...trail].map(({ path, name }, i) => (i ? ic('chevron-right') : '') + (i === trail.length ? `<strong>${esc(displayName(name))}</strong>` : btn('folder', displayName(name), '', 'crumb', path))).join('')}</div>
          <div class="row"><span id="result-total" role="status"></span>
            ${projects || practices ? '' : '<div class="view-switch"><button type="button" data-mode="table" title="表格视图" aria-label="表格视图">' + ic('table-2') + '</button><button type="button" data-mode="list" title="列表视图" aria-label="列表视图">' + ic('list') + '</button></div>'}</div>
        </div>
        <div id="subfolders"></div>
        <div id="kinds" class="kinds" aria-label="按笔记用途筛选"></div>
        <div class="column-heads" aria-hidden="true"><span>${ic('type')}名称</span><span>${ic('align-left')}内容摘要</span><span>${ic('folder-closed')}位置</span></div>
        <div id="shelf-list" class="note-list"></div>
      </section></div></div>`;
    // The previous tree may be docked outside main.
    $('#side-library').replaceChildren();
    workspace.placeTree();
    const setMode = (mode) => {
      $('.shelf').classList.toggle('table-mode', mode === 'table' && !projects && !practices);
      for (const b of document.querySelectorAll('[data-mode]'))
        b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    };
    setMode(localStorage.getItem('pkb-view') || 'table');
    for (const b of document.querySelectorAll('[data-mode]'))
      b.onclick = () => {
        localStorage.setItem('pkb-view', b.dataset.mode);
        setMode(b.dataset.mode);
      };
    const tree = $('.tree-scroll');
    tree.scrollTop = oldTop;
    tree.onclick = (e) => {
      const b = e.target.closest('[data-expand]');
      if (!b) return;
      const open = b.getAttribute('aria-expanded') === 'true';
      b.setAttribute('aria-expanded', String(!open));
      b.setAttribute('aria-label', (open ? '展开' : '收起') + b.dataset.expand.split('/').at(-1));
      b.parentElement.nextElementSibling.hidden = open;
      if (open) expanded.delete(b.dataset.expand);
      else expanded.add(b.dataset.expand);
    };
    $('#tree-mode').onclick = () => {
      const nodes = [...tree.querySelectorAll('[data-expand]')],
        open = nodes.some((b) => b.getAttribute('aria-expanded') === 'false');
      for (const b of nodes) if (b.getAttribute('aria-expanded') !== String(open)) b.click();
    };
    const input = $('#keyword');
    let hits = null;
    const render = () => {
      if (!input.isConnected) return;
      const term = value('keyword').toLowerCase();
      const inFolder = list.filter(
        (n) =>
          (!projects || n.projectGroup) &&
          (!practices || n.practice) &&
          (!step.folder || n.rel.startsWith(step.folder + '/')) &&
          (!term ||
            hits?.has(n.id) ||
            [
              n.title,
              n.snippet,
              n.rel,
              n.code,
              n.category,
              n.status,
              n.practice?.version,
              n.practice?.url,
              ownerOf(n)?.title,
            ]
              .join(' ')
              .toLowerCase()
              .includes(term)),
      );
      const order = ['重点项目', '工作项目', '个人探索', '项目记录'];
      const rows = practices
        ? inFolder
            .filter((n) => (!kind || n.practice.kind === kind) && (!stage || n.status === stage))
            .sort((a, b) => b.practice.updated.localeCompare(a.practice.updated))
        : projects
          ? inFolder
              .filter((n) => !scope || n.projectGroup === scope)
              .sort((a, b) => order.indexOf(a.projectGroup) - order.indexOf(b.projectGroup))
          : inFolder.filter(kinds[filter][1]);
      if (ip)
        rows.sort(
          (a, b) =>
            Number(b.code === 'BRAND') - Number(a.code === 'BRAND') ||
            Number(b.code === 'IP4') - Number(a.code === 'IP4') ||
            Number(b.code === 'ACCOUNTS') - Number(a.code === 'ACCOUNTS'),
        );
      $('#result-total').textContent = rows.length + ' 篇' + (term && !hits ? ' · 正在查正文' : '');
      $('#subfolders').innerHTML =
        step.folder && !term && active.children.size
          ? `<div class="folder-grid">${[...active.children.values()].map((f) => `<button data-action="folder" data-id="${esc(f.path)}">${ic('folder')}<span>${esc(displayName(f.name))}</span><small>${f.size}</small></button>`).join('')}</div>`
          : '';
      if (projects)
        $('#subfolders').innerHTML = `<div class="project-summary">
        ${['', ...order]
          .map((k) => {
            const total = k ? inFolder.filter((n) => n.projectGroup === k).length : inFolder.length;
            if (k && k !== scope && !total) return '';
            return `<button data-project="${k}" aria-pressed="${scope === k}"><span>${k || '全部项目'}</span><b>${total}</b></button>`;
          })
          .join('')}
      </div>`;
      if (practices) {
        const categories = [['', '全部实践'], ...Object.entries(types).map(([k, t]) => [k, t.label])];
        const stages = [
          ...new Set(
            inFolder
              .filter((n) => !kind || n.practice.kind === kind)
              .map((n) => n.status)
              .filter(Boolean),
          ),
        ];
        if (stage && !stages.includes(stage)) stages.push(stage);
        $('#subfolders').innerHTML = `<div class="project-summary practice-summary">
          ${categories
            .map(([k, label]) => {
              const count = inFolder.filter((n) => !k || n.practice.kind === k).length;
              return `<button data-practice="${k}" aria-pressed="${kind === k}"><span>${esc(label)}</span><b>${count}</b></button>`;
            })
            .join('')}
        </div>${stages.length ? `<div class="practice-filter"><label>当前阶段${select('practice-filter', [['', '全部阶段'], ...stages.sort()], stage)}</label><small>按最近更新排序</small></div>` : ''}`;
        if ($('#practice-filter'))
          $('#practice-filter').onchange = (e) => {
            stage = e.target.value;
            shown = 35;
            render();
          };
      }
      $('#kinds').innerHTML =
        projects || practices
          ? ''
          : Object.entries(kinds)
              .map(([k, [name, test]]) => {
                const total = inFolder.filter(test).length;
                if (k !== 'all' && k !== filter && (!total || total === inFolder.length)) return '';
                return `<button data-kind="${k}" aria-pressed="${k === filter}">${name}<span>${total}</span></button>`;
              })
              .join('');
      $('#kinds').hidden = $('#kinds').children.length < 2;
      $('#shelf-list').classList.toggle('project-cards', projects && rows.length > 0);
      $('#shelf-list').innerHTML =
        rows
          .slice(0, shown)
          .map((n) => {
            const sub = pathOf(n).split('/').filter(Boolean).map(displayName).join(' / ');
            const summary = n.notionId
              ? n.snippet
                  .replace(
                    /<\/?(?:callout|toggle|summary|details|empty-block|file|page|unknown|columns?|color|table(?:_row|_cell)?)\b[^>]*(?:>|$)/gi,
                    '',
                  )
                  .replace(/(?:^|\s)-\s+/g, ' · ')
                  .replace(/^ · /, '')
              : n.snippet;
            const desc = summary
              .split('\n')
              .join(' ')
              .replace(/^#+\s+/, '')
              .replace(/\|(?:[-:\s|]{3,})\|/g, ' · ')
              .replace(/\s{2,}/g, ' ')
              .trim();
            if (projects) {
              const owner = ownerOf(n);
              const card = cards.get(n.id);
              const inResume = card && included(card);
              const use = inResume
                ? '已选入 · ' + (owner?.section || card.section)
                : card?.parent && !owner
                  ? '归属待核'
                  : card?.section === projectSection && !owner
                    ? '未关联经历'
                    : n.prepared
                      ? '备选素材'
                      : '仅作记录';
              return `<article class="shelf-row project-card">
          <div class="project-meta">${badge(n.projectGroup, n.projectGroup === '重点项目' ? 'green' : '')}<small>${esc(use)}</small></div>
          <h3><button data-action="note" data-id="${esc(n.id)}">${esc(n.title)}${ic('arrow-up-right')}</button></h3>
          ${owner ? btn('note', owner.title, 'corner-down-right', 'owner-link', owner.id) : ''}
          <p>${esc(desc || '打开项目记录查看详情。')}</p>
          <div class="project-state">${ic(n.pending ? 'circle-dashed' : 'file-text')}<span>${esc(n.status || sub || '根目录')}</span></div>
        </article>`;
            }
            if (n.practice && practices) {
              const icon = { study: 'book-open', project: 'blocks', tool: 'keyboard' }[n.practice.kind];
              const meta = [n.category, n.practice.version, n.practice.updated.slice(0, 10)]
                .filter(Boolean)
                .join(' · ');
              return `<article class="shelf-row practice-row">
                <div class="note-symbol is-method">${ic(icon)}</div>
                <div class="row-body">
                  <div class="note-meta"><span>${esc(meta)}</span>${badge(n.status, 'green')}${n.prepared ? badge('有选材') : ''}</div>
                  <h3><button data-action="note" data-id="${esc(n.id)}">${esc(n.title)}</button></h3>
                  <p>${esc(desc)}</p>
                </div>
                ${btn('practice-edit', '更新进展', 'history', 'ghost compact', n.id)}
              </article>`;
            }
            const mark = n.method ? 'book-open' : n.prepared ? 'file-check-2' : 'file-text';
            return `<article class="shelf-row entry">
          <h3><button data-action="note" data-id="${esc(n.id)}"><span class="note-symbol" aria-hidden="true">${n.emoji ? esc(n.emoji) : ic(mark)}</span><span>${esc(n.title)}</span></button></h3>
          <p>${esc(desc)}</p>
          <div class="note-meta"><span title="${esc(sub)}">${esc(sub || '根目录')}</span>${n.prepared ? badge('有选材', 'green') : n.pending ? badge('待核') : ''}${n.practice ? iconBtn('practice-edit', 'history', '更新进展', n.id) : ''}</div>
        </article>`;
          })
          .join('') +
          (rows.length > shown
            ? `<button id="more-notes" class="ghost">继续显示 ${Math.min(35, rows.length - shown)} 篇</button>`
            : '') ||
        (practices
          ? empty(
              term && !hits
                ? '正在查找正文…'
                : term || stage
                  ? '未找到匹配的实践'
                  : '记录一项' + (types[kind]?.label || '日常实践'),
              term || stage
                ? '清除搜索条件或调整阶段。'
                : '保留阅读、项目验证和软件使用过程。下一次打开原笔记，即可继续记录。',
              term || stage
                ? btn('practice-list', '清除筛选', 'list', 'outline')
                : btn('practice-new', '记实践', 'plus', 'primary'),
            )
          : empty(
              term && !hits ? '正在查找正文…' : list.length ? '没有匹配的笔记' : '从第一篇笔记开始',
              list.length
                ? '可清除筛选，或回到全部笔记查找。'
                : '添加本地材料，或保留原文整理一份方法。',
              list.length
                ? btn('reset-shelf', '显示全部笔记', 'layers-3', 'outline')
                : btn('import', '添加材料', 'plus', 'primary'),
            ));
      if ($('#more-notes'))
        $('#more-notes').onclick = () => {
          shown += 35;
          render();
        };
      icons();
    };
    $('#subfolders').onclick = (e) => {
      const k = e.target.closest('[data-practice]');
      if (k) {
        kind = k.dataset.practice;
        stage = '';
        shown = 35;
        return render();
      }
      const b = e.target.closest('[data-project]');
      if (b) {
        scope = b.dataset.project;
        shown = 35;
        render();
      }
    };
    $('#kinds').onclick = (e) => {
      const b = e.target.closest('[data-kind]');
      if (b) {
        filter = b.dataset.kind;
        shown = 35;
        render();
      }
    };
    const update = () => {
      clearTimeout(timer);
      const q = (step.keyword = value('keyword'));
      hits = null;
      render();
      if (q)
        timer = setTimeout(async () => {
          try {
            const r = await api('note-find', { q });
            if (!input.isConnected || step.keyword !== q) return;
            hits = new Set(r.ids);
            render();
          } catch (e) {
            if (input.isConnected) {
              hits = new Set();
              render();
              fail(e);
            }
          }
        }, 210);
    };
    input.oninput = () => {
      shown = 35;
      update();
    };
    update();
    const current = tree.querySelector('.tree-line.current');
    if (current && step.folder) {
      if (
        current.getBoundingClientRect().bottom > tree.getBoundingClientRect().bottom ||
        current.getBoundingClientRect().top < tree.getBoundingClientRect().top
      )
        tree.scrollTop += current.getBoundingClientRect().top - tree.getBoundingClientRect().top - 32;
    }
  }
  function method() {
    const groups = get().methodGroups;
    const group = groups.find((g) => step.folder.startsWith('09 方法库/' + g)) || groups[0];
    const topic = step.folder.startsWith('09 方法库/') ? step.folder.split('/')[2] || '' : '';
    modal(
      '整理方法',
      `<div class="method-editor"><section class="method-fields">
        <div class="formgrid"><label class="field">分类${select('method-group', groups, group)}</label>${field('主题文件夹 · 可选', 'method-topic', topic, '如版本发布')}</div>
        ${field('笔记标题', 'method-title', '', '保留原文件名称或填写标题')}
        <label class="field">从原件提取文字<input id="method-file" type="file" accept=".txt,.md,.markdown,.docx,.pdf"></label>
        <small id="method-status">一份原件对应一篇 Markdown。提取文字会替换下方正文，图片和扫描页需对照原件核实。</small>
        ${area('正文 · 支持 Markdown', 'method-text', '', '## 第一步　准备材料\n\n1. 填写表格\n2. 核对附件', 11)}
      </section><section class="method-preview"><div class="tiny">保存预览</div><div id="method-path"></div><article class="markdown" id="method-render"></article></section></div>`,
      ack('method-save', '按原文保存', 'book-check'),
    );
    const root = $('.method-editor');
    const render = () => {
      const title = value('method-title') || '未命名',
        markdown = value('method-text');
      $('#method-path').textContent = [
        '09 方法库',
        value('method-group'),
        value('method-topic'),
        title + '.md',
      ]
        .filter(Boolean)
        .join(' / ');
      $('#method-render').innerHTML =
        `<h2>${esc(title)}</h2>` +
        (markdown
          ? readMarkdown({ markdown, title }, [], true).html
          : '<p>原有步骤、标题和表格会显示在这里。</p>');
    };
    root.oninput = render;
    $('#method-group').onchange = () => {
      $('#method-topic').value = '';
      render();
    };
    $('#method-file').onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const save = $('[data-action=method-save]'),
        input = $('#method-text'),
        status = $('#method-status');
      const changed = input.value;
      if (changed && !confirm('替换当前未保存的正文和标题？')) {
        e.target.value = '';
        return;
      }
      save.disabled = true;
      try {
        if (file.size > 12 * 1024 * 1024) throw Error('请使用 12 MB 以内的文件');
        status.textContent = '正在读取本机文件…';
        const result = await api('extract', {
          name: file.name,
          file: await fileData(file),
          method: true,
        });
        if (!root.isConnected || file !== e.target.files[0]) return;
        if (changed !== input.value || result.truncated)
          throw Error('正文已变动或文件过长，请分段粘贴后核对。');
        input.value = result.text;
        root.dataset.source = file.name;
        $('#method-title').value = file.name.replace(/\.[^.]+$/, '');
        status.textContent = '已提取文字，请对照原件核实图片、表格和脱敏处。仅保存左侧正文。';
        render();
      } catch (err) {
        status.textContent = '未替换当前正文。';
        fail(err);
      } finally {
        save.disabled = false;
      }
    };
    render();
  }
  return {
    shelf,
    reset,
    async action(name, id) {
      if (name === 'practice-list') {
        reset();
        practices = true;
        window.scrollTo(0, 0);
        return shelf();
      }
      if (['practice-edit', 'practice-new', 'practice-github'].includes(name)) {
        return practice.form(name, id, practices ? kind : projects ? 'project' : '');
      }
      if (name === 'practice-save') {
        const r = await practice.save();
        $('#dialog').close();
        if (step.view === 'library' && !r.updated) {
          reset();
          practices = true;
          kind = r.kind;
        } else if (practices && step.view === 'library') stage = '';
        await refresh(false);
        await openNote(r.id);
        return toast(r.updated ? '已保留历史并追加进展' : '已保存到日常实践');
      }
      if (name === 'projects') {
        reset();
        projects = true;
        window.scrollTo(0, 0);
        return shelf();
      }
      if (name === 'folder' || name === 'reset-shelf') {
        projects = practices = false;
        if (name === 'reset-shelf') reset();
        else {
          step.folder = id;
          filter = 'all';
          shown = 35;
        }
        window.scrollTo(0, 0);
        return shelf(step.view === 'ip');
      }
      if (name === 'method') return method();
      const r = await api('method-save', {
        group: value('method-group'),
        topic: value('method-topic'),
        title: value('method-title'),
        text: value('method-text'),
        source: $('.method-editor').dataset.source || '',
      });
      $('#dialog').close();
      reset();
      step.folder = r.folder;
      await refresh(false);
      await openNote(r.id);
      toast('已保存到方法库');
    },
  };
}
