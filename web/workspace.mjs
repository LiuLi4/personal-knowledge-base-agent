// A single directory tree keeps its selection and disclosure state at every width.
const wide = matchMedia('(min-width: 1040px)');
export const pageIcon = { library: '📚', ip: '✍️', jobs: '💼', sync: '🔄', reach: '🔎', resume: '📄' };
// Keep numbered Notion sections together even when directories hold nested records.
export function orderNotes(notes) {
  const numbered = [],
    other = [];
  for (const n of notes)
    (n.notionId && /^Notion\/[^/]+$/.test(n.rel) && /^\d+\s/.test(n.title) ? numbered : other).push(n);
  return numbered.sort((a, b) => parseInt(a.title, 10) - parseInt(b.title, 10)).concat(other);
}

export function workspaceUi(ui, resizePreview) {
  const { $, dialog, get, step, ic, icons, esc, modal, search, api, fail, href } = ui;
  const slot = $('#side-library');
  const toggle = $('#collapse');
  function placeTree() {
    const grid = $('.library-grid');
    const tree = $('.library-tree');
    if (!grid || !tree) return;
    const host = wide.matches && !document.body.classList.contains('compact-nav') ? slot : grid;
    if (tree.parentNode !== host) host.prepend(tree);
  }
  function setCollapsed(collapsed) {
    document.body.classList.toggle('compact-nav', collapsed);
    toggle.title = collapsed ? '展开侧栏' : '收起侧栏';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    placeTree();
  }
  setCollapsed(localStorage.getItem('pkb-compact') === 'true');
  toggle.onclick = () => {
    setCollapsed(!document.body.classList.contains('compact-nav'));
    localStorage.setItem('pkb-compact', String(document.body.classList.contains('compact-nav')));
    resizePreview().catch(fail);
  };
  wide.addEventListener('change', placeTree);

  const noteButton = (n, detail = false) =>
    `<button data-action="note" data-id="${esc(n.id)}" title="${esc(n.title)}"><span class="page-symbol" aria-hidden="true">${n.emoji ? esc(n.emoji) : ic('file-text')}</span><span>${esc(n.title)}</span>${detail ? '<small>' + esc(n.folder) + '</small>' : ''}</button>`;
  function update() {
    const { notes, notion, syncing } = get();
    const button = $('#nav [aria-current="page"]');
    $('#view-name').textContent = button.title;
    document.title = button.title + ' · 个人知识库';
    const library = step.view === 'library' || step.view === 'ip';
    if (!library) slot.replaceChildren();
    const shortcuts = notion.root
      ? orderNotes(
          notes.filter((n) => n.notionId && n.notionId !== notion.root && n.rel.split('/').length === 2),
        )
      : notes;
    $('#side-pages').innerHTML =
      library || !shortcuts.length
        ? ''
        : '<h3>' +
          (notion.root ? 'Notion 页面' : '笔记') +
          '</h3>' +
          shortcuts
            .slice(0, 12)
            .map((n) => noteButton(n))
            .join('');
    const last = notion.status;
    const status = syncing
      ? '正在备份'
      : last?.error
        ? '备份需检查'
        : last?.lastSuccess
          ? '已备份 · ' +
            new Date(last.lastSuccess).toLocaleString('zh-CN', {
              month: 'numeric',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            })
          : '等待备份';
    $('#side-status').innerHTML = notion.root
      ? href('https://www.notion.so/' + notion.root, '打开 Notion') +
        `<button id="backup-info" title="查看资料同步">${ic(last?.error ? 'circle-alert' : 'cloud')}${esc(status)}</button>`
      : '';
    if ($('#backup-info')) $('#backup-info').onclick = () => $('[data-view="sync"]').click();
  }

  function quickFind() {
    if (dialog.open || !get()) return;
    modal(
      '搜索笔记',
      search('quick-query', '在当前知识库中搜索标题和正文') + '<div id="quick-results"></div>',
      '<span class="tiny">↑ ↓ 选择　Enter 打开　Esc 关闭</span>',
    );
    const query = $('#quick-query'),
      list = $('#quick-results');
    const notes = orderNotes(get().notes);
    let index = 0,
      timer;
    const active = () => list.querySelectorAll('button')[index];
    function show(rows, keepSelection = false) {
      const selected = keepSelection ? active()?.dataset.id : null;
      list.innerHTML =
        rows
          .slice(0, 50)
          .map((n) => noteButton(n, true))
          .join('') || '<p class="quiet">没有找到笔记</p>';
      index = Math.max(
        0,
        rows.slice(0, 50).findIndex((n) => n.id === selected),
      );
      active()?.classList.add('highlight');
      if (!keepSelection) list.scrollTop = 0;
      else active()?.scrollIntoView({ block: 'nearest' });
      icons();
    }
    query.oninput = () => {
      clearTimeout(timer);
      const q = query.value.trim().toLowerCase();
      const matched = notes.filter((n) => n.title.toLowerCase().includes(q));
      show(matched);
      if (!q) return;
      timer = setTimeout(async () => {
        try {
          const { ids } = await api('note-find', { q });
          if (!query.isConnected || !dialog.open || q !== query.value.trim().toLowerCase()) return;
          const full = new Set(ids);
          show(
            [...matched, ...notes.filter((n) => full.has(n.id) && !n.title.toLowerCase().includes(q))],
            true,
          );
        } catch (e) {
          if (query.isConnected && dialog.open) fail(e);
        }
      }, 210);
    };
    query.onkeydown = (e) => {
      if (e.isComposing || !active()) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        active().click();
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      active().classList.remove('highlight');
      const size = list.childElementCount;
      index = (index + size + (e.key === 'ArrowUp' ? -1 : 1)) % size;
      active().classList.add('highlight');
      active().scrollIntoView({ block: 'nearest' });
    };
    dialog.addEventListener('close', () => clearTimeout(timer), { once: true });
    show(notes);
    query.focus();
  }
  $('#quick').onclick = $('#mobile-search').onclick = quickFind;
  if (!/Mac|iPhone|iPad/.test(navigator.platform)) $('#quick kbd').textContent = 'Ctrl K';
  document.addEventListener('keydown', (e) => {
    if (!dialog.open && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      quickFind();
    }
  });
  return { update, placeTree };
}
