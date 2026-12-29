import { workspaceUi, pageIcon } from '/workspace.mjs';
import { tagsFor } from '/job-tags.mjs';
import { openResumeCheck } from '/resume-check.mjs';
import { libraryUi } from '/library.mjs';
import { readerBody } from '/reader.mjs';
import { reachUi } from '/reach.mjs';
import { canOwnProject, placement, projectSection, reconcileProjects } from '/placement.mjs';
import * as pdfjs from '/pdf.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs';
const desktop = window.pkbDesktop;
let nativeInfo,
  dialogChanged = false;
const $ = (sel) => document.querySelector(sel);
const main = $('#main'),
  dialog = $('#dialog');
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m],
  );
const ic = (name) => `<i data-lucide="${name}"></i>`;
const btn = (action, label, icon = '', cls = 'outline', id = '') =>
  `<button class="${cls}" data-action="${action}" data-id="${esc(id)}">${icon ? ic(icon) : ''}${esc(label)}</button>`;
const iconBtn = (action, icon, title, id = '') =>
  `<button class="icon" data-action="${action}" title="${esc(title)}" aria-label="${esc(title)}" data-id="${esc(id)}">${ic(icon)}</button>`;
const badge = (txt, c = '') => `<span class="badge ${c}">${esc(txt)}</span>`;
const field = (label, id, value = '', placeholder = '', type = 'text') =>
  `<label class="field">${esc(label)}<input id="${id}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}"></label>`;
const area = (label, id, value = '', placeholder = '', rows = 4) =>
  `<label class="field">${esc(label)}<textarea id="${id}" rows="${rows}" placeholder="${esc(placeholder)}">${esc(value)}</textarea></label>`;
const check = (label, id, on = false) =>
  `<label class="check"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}>${esc(label)}</label>`;
const select = (id, opts, value) =>
  `<select id="${id}">${opts
    .map((x) => {
      const [k, l] = Array.isArray(x) ? x : [x, x];
      return `<option value="${esc(k)}" ${k === value ? 'selected' : ''}>${esc(l)}</option>`;
    })
    .join('')}</select>`;
const search = (id, title, value = '') =>
  `<label class="search">${ic('search')}<input id="${id}" placeholder="${esc(title)}" aria-label="${esc(title)}" type="search" value="${esc(value)}"></label>`;
const nfmt = (n) => Number(n || 0).toLocaleString('zh-CN');
const sections = [
  '个人简介',
  '工作经历',
  '项目经历',
  '教育经历',
  '专业技能',
  '实习经历',
  '研究成果',
  '个人作品',
];
const materialTypes = sections.map((s) => (s === projectSection ? [s, '项目素材'] : s));
const glyph = [
  'user-round',
  'briefcase-business',
  'layers-3',
  'graduation-cap',
  'code-xml',
  'notebook-tabs',
  'scroll-text',
  'palette',
];
const step = {
  view: 'resume',
  folder: '',
  keyword: '',
  jobTerm: '',
  group: '',
  q: '',
  active: false,
  zoom: 1,
  wholePage: false,
  offset: 0,
};
const supplied = new URLSearchParams(location.hash.slice(1)).get('session');
if (supplied) {
  sessionStorage.setItem('pkb', supplied);
  history.replaceState(null, '', location.pathname);
}
const key = sessionStorage.getItem('pkb') || '';
let divided;
let state,
  toastTimer,
  pdfData,
  pdfDoc,
  currentPDF,
  saveSerial = Promise.resolve(),
  renderId = 0,
  fileTimer,
  jobTimer,
  aiInput,
  pendingForm,
  pendingNote,
  dirty = false;
const icons = () => window.lucide?.createIcons();
const value = (id) => $('#' + id)?.value?.trim() || '';
const checked = (id) => !!$('#' + id)?.checked;
const count = () => state.cards.filter((c) => c.selected && !c.stale).length;
const sourceCard = (id) => state.cards.find((c) => c.id === id);
const named = (id) => state.notes.find((n) => n.id === id);
function toast(s, error = false) {
  clearTimeout(toastTimer);
  const t = $('#toast');
  t.textContent = s;
  t.className = 'show' + (error ? ' error' : '');
  toastTimer = setTimeout(() => (t.className = ''), 3700);
}
function fail(error) {
  const msg = error.message || '操作未完成';
  if (dialog.open && $('.form-error')) {
    $('.form-error').textContent = msg;
    return;
  }
  toast(msg, true);
}
async function api(action, body = {}, pdf = false) {
  const r = await fetch('/api/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PKB-Session': key },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  if (!r.ok) {
    let error;
    try {
      error = (await r.json()).error;
    } catch {}
    throw Error(error || '无法连接本机服务');
  }
  return pdf ? r : r.json();
}
function modal(title, body, actions = '') {
  dialogChanged = false;
  dialog.innerHTML = `<div class="dialog-head"><h2>${esc(title)}</h2>${iconBtn('close', 'x', '关闭')}</div><div class="dialog-body stack">${body}</div><div class="dialog-footer"><span class="form-error" role="alert"></span>${actions || btn('close', '完成', '', 'primary')}</div>`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  icons();
}
const ack = (mainAction, label, icon = 'check') =>
  btn('close', '取消', '', '') + btn(mainAction, label, icon, 'primary');
const empty = (title, desc, action = '') =>
  `<div class="empty"><h3>${esc(title)}</h3><p>${esc(desc)}</p>${action}</div>`;
const titlebar = (title, desc, actions = '') =>
  `<div class="between pagehead"><div class="page-identity"><span class="page-icon" aria-hidden="true">${pageIcon[step.view]}</span><h1>${esc(title)}</h1><p>${esc(desc)}</p></div><div class="row wrap">${actions}</div></div>`;
const metrics = (arr) =>
  `<div class="metrics">${arr.map(([k, v]) => `<div class="panel"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('')}</div>`;
const href = (url, label) =>
  /^https:\/\//.test(url || '')
    ? `<a class="btn compact" href="${esc(url)}" rel="noreferrer noopener" target="_blank">${esc(label)}${ic('external-link')}</a>`
    : '';
async function refresh(keep = true) {
  await saveSerial;
  const y = keep ? $('.source-scroll')?.scrollTop || 0 : 0;
  const firstLoad = !state;
  state = await api('state');
  if (firstLoad && state.notion.root) step.view = 'library';
  dirty = false;
  document.querySelectorAll('[data-view]').forEach((b) => {
    if (b.dataset.view === step.view) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  workspace.update();
  if (step.view === 'resume') studio();
  if (step.view === 'library' || step.view === 'ip') shelf(step.view === 'ip');
  if (step.view === 'jobs') jobs();
  if (step.view === 'sync') syncPanel();
  if (step.view === 'reach') await reach.render();
  if ($('.source-scroll')) $('.source-scroll').scrollTop = y;
  icons();
}
const fontSizes = Array.from({ length: 11 }, (_, i) => 8 + i / 2).map((n) => [n, n + ' pt']);
function fitControls() {
  const p = state.profile;
  const control = $('[data-action="one-page"]');
  if (!control) return;
  control.setAttribute('aria-pressed', String(p.onePage));
  control.title = p.onePage ? '退出一页排版，恢复原分页方式' : '自动调整留白、行距和字号，保留全部选材';
  $('#quick-size').value = String(p.fontSize);
  $('#fit-report').textContent = '';
  $('#pages').textContent = '';
}
function studio() {
  const p = state.profile;
  main.innerHTML = `<div class="studio">
  <section class="materials">
  <div class="toolbar"><h2>知识库选材</h2><span id="counter"></span><div class="grow"></div>${btn('import', '添加材料', 'plus', 'outline compact')}${btn('mobile', '预览', 'file-text', 'mobile-only ghost compact')}</div>
  <div class="source-scroll">
  <div class="identity row"><div class="avatar">${esc(p.name?.[0] || '我')}</div><div class="grow"><h3>${esc(p.name || '填写姓名')}</h3><p>${esc(p.role || '设置求职方向与基本信息')}</p></div>${btn('versions', '版本', 'layers', 'outline compact')}${iconBtn('profile', 'square-pen', '编辑基本信息')}</div>
  <div class="subbar">${search('findMaterial', '搜索经历、项目、技能', step.q)}${check('仅看已选', 'chosen', step.active)}</div>
  <div id="materials"></div>
  </div></section>
  <section class="preview">
    <div class="toolbar">${btn('mobile', '选材', 'arrow-left', 'mobile-only compact')}<h2>简历预览</h2><span class="tiny" id="pages"></span>
    <div class="pdfstatus" id="pdfstatus"></div><span class="sep"></span>
    ${iconBtn('out', 'minus', '缩小')}<span class="zoom" id="zoom"></span>${iconBtn('in', 'plus', '放大')}
    <span class="fit">${iconBtn('fit', 'scan', '适应宽度')}${iconBtn('whole-page', 'rectangle-vertical', '查看整页')}</span><span class="sep"></span>${btn('style', '样式', 'sliders-horizontal', 'outline compact')}
    ${btn('download', desktop ? '保存 PDF' : '下载 PDF', 'download', 'primary')}
    </div>
    <div class="fit-tools">
      <button class="compact one-page" data-action="one-page" aria-pressed="${p.onePage}">${ic('file-check-2')}一页排版</button>
      <label class="type-size"><span>正文</span>${select('quick-size', fontSizes, p.fontSize)}</label>
      <span id="fit-report" role="status"></span>
      ${btn('resume-check', '简历检查', 'list-checks', 'outline compact')}
    </div>
    <div class="pdfstage" id="stage"><div class="splash">正在生成本机 PDF…</div></div>
  </section></div>`;
  materials();
  preparePDF().catch(fail);
}
function materials() {
  if (!$('#materials')) return;
  $('#counter').innerHTML = badge(count() + ' / ' + state.cards.length + ' 已选', 'green');
  const { ordered, parents, blocked } = placement(state.cards, state.profile);
  const groupFor = (c) => parents.get(c)?.section || c.section;
  const visible = ordered.filter(
    (c) =>
      (!step.active || c.selected) &&
      [c.title, c.subtitle, c.section, parents.get(c)?.title, ...c.points]
        .join(' ')
        .toLowerCase()
        .includes(step.q.toLowerCase()),
  );
  const groups = [...new Set(visible.map(groupFor))];
  $('#materials').innerHTML =
    groups
      .map((group, index) => {
        const list = visible.filter((c) => groupFor(c) === group);
        const move =
          step.q || step.active
            ? ''
            : (index > 0 ? iconBtn('section-up', 'arrow-up', '上移' + group + '板块', group) : '') +
              (index < groups.length - 1
                ? iconBtn('section-down', 'arrow-down', '下移' + group + '板块', group)
                : '');
        const label =
          group === projectSection && !state.profile.standaloneProjects ? '未关联的项目素材' : group;
        return (
          `<div class="group-title">${ic(glyph[sections.indexOf(group)] || 'file')}<h3>${esc(label)}</h3><span>${list.filter((c) => c.selected).length} / ${list.length}</span><div class="grow"></div>${move}${iconBtn('add-card', 'plus', '添加' + label, group)}</div>` +
          list
            .map(
              (c) => `
      <div class="source-item ${c.selected ? '' : 'off'} ${parents.has(c) ? 'nested-project' : ''}">
      <input type="checkbox" aria-label="选择${esc(c.title)}" data-card="${c.id}" ${c.selected ? 'checked' : ''} ${c.stale || blocked.has(c) ? 'disabled' : ''}>
      <div class="grow">
        ${parents.has(c) ? '<div class="owner-line">' + ic('corner-down-right') + esc(parents.get(c).title) + '</div>' : ''}
        <div class="between"><h3>${esc(c.title)}</h3><div class="tools">${iconBtn('edit-card', 'pencil', '编辑选材', c.id)}${iconBtn('more', 'ellipsis', '移动与恢复', c.id)}</div></div>
        <div class="details">${esc([c.subtitle, c.time].filter(Boolean).join(' · '))}</div>
        ${blocked.has(c) ? '<div class="project-hint">' + esc(blocked.get(c)) + '</div>' : ''}
        <div class="abstract">${esc(c.points.join(' '))}</div>
        <div class="between">${btn('note', '查看依据', 'file-text', 'linklike', c.id)}${c.stale ? btn('adopt', '核对新版', 'refresh-cw', 'ghost compact', c.id) : c.modified ? badge('已调整') : ''}</div>
      </div></div>`,
            )
            .join('')
        );
      })
      .join('') ||
    empty(
      state.cards.length ? '没有匹配的选材' : '先导入一份简历或项目记录',
      '可从本地文件、社交账号或笔记中提取材料，确认后再写入简历。',
      btn('import', '添加材料', 'plus', 'primary'),
    );
  icons();
}
function pdfStatus(text, bad = false) {
  const el = $('#pdfstatus');
  if (!el) return;
  el.classList.toggle('error', bad);
  el.title = text;
  el.innerHTML = ic(bad ? 'circle-alert' : 'circle-check') + '<span>' + esc(text) + '</span>';
  icons();
}
function downloadState(off) {
  const b = $('[data-action="download"]');
  if (b) b.disabled = off || !count();
}
async function save() {
  const removed = reconcileProjects(state.cards, state.profile);
  if (removed) toast('已同步取消 ' + removed + ' 个项目的选用，知识库原文保留');
  const data = structuredClone({ profile: state.profile, cards: state.cards });
  dirty = true;
  renderId++;
  paint++;
  fitControls();
  downloadState(true);
  pdfStatus('保存中');
  const p = saveSerial.then(async () => {
    const saved = await api('resume', { ...data, revision: state.revision });
    state.revision = saved.revision;
    if (p === saveSerial) {
      dirty = false;
      state.cards = saved.cards;
      state.profile = saved.profile;
      if (step.view === 'resume') {
        materials();
        await preparePDF();
      }
    }
  });
  saveSerial = p;
  p.catch((e) => {
    if (p === saveSerial) {
      saveSerial = Promise.resolve();
      pdfStatus('保存失败', true);
    }
    fail(e);
  });
  return p;
}
async function preparePDF() {
  if (!$('#stage')) return;
  const seq = ++renderId;
  fitControls();
  downloadState(true);
  pdfStatus('生成中');
  try {
    const r = await api('pdf', { revision: state.revision }, true);
    const file = await r.blob();
    const doc = await pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      isEvalSupported: false,
      useSystemFonts: true,
    }).promise;
    if (seq !== renderId || !$('#stage')) {
      await doc.destroy();
      return;
    }
    if (state.profile.onePage && doc.numPages !== 1) {
      await doc.destroy();
      throw Error('实际 PDF 超出一页，请减少选材或改用自动分页。');
    }
    const previous = pdfDoc;
    pdfDoc = doc;
    previous?.destroy().catch(() => {});
    pdfData = file;
    currentPDF = r.headers.get('X-PDF-ID');
    $('#pages').textContent = doc.numPages + ' 页';
    await renderDocument();
    if (seq !== renderId || !$('#stage')) return;
    const fit = Number(r.headers.get('X-Fit-Size'));
    const fill = Number(r.headers.get('X-Page-Fill'));
    const report = $('#fit-report');
    const summary = 'A4 · ' + doc.numPages + ' 页 · 实际 ' + fit + ' pt';
    const density = doc.numPages === 1 && fill && count() ? ' · 已用 ' + Math.min(fill, 100) + '%' : '';
    report.innerHTML = esc(summary) + '<span>' + esc(density) + '</span>';
    report.classList.toggle('warm', fit < 9);
    report.title = '实际排版 ' + summary + density + (fit < 9 ? '，字号偏小，建议精简选材' : '');
    pdfStatus(fit < 9 ? '字号偏小' : state.profile.onePage ? '已适配一页' : '已同步');
    downloadState(dirty);
  } catch (e) {
    if (seq !== renderId) return;
    pdfData = null;
    currentPDF = null;
    paint++;
    pdfDoc?.destroy().catch(() => {});
    pdfDoc = null;
    const tooLong = state.profile.onePage && /超出/.test(e.message);
    pdfStatus(tooLong ? '一页空间不足' : '生成失败', true);
    if ($('#stage'))
      $('#stage').innerHTML = empty(
        tooLong ? '当前内容放不下一页 A4' : '暂时无法生成 PDF',
        e.message,
        tooLong
          ? btn('auto-pages', '改用自动分页', 'files', 'primary')
          : btn('retry', '重新生成', 'refresh-cw', 'outline'),
      );
  }
}
let paint = 0;
async function renderDocument() {
  const seq = ++paint;
  const stage = $('#stage');
  if (!stage || !pdfDoc || !stage.clientWidth) return;
  const css = getComputedStyle(stage);
  const available = Math.min(
    840,
    stage.clientWidth - parseFloat(css.paddingRight) - parseFloat(css.paddingLeft),
  );
  if (step.wholePage) {
    const height = Math.max(120, stage.clientHeight - 2 * parseFloat(css.paddingTop) - 2);
    step.zoom = Math.min(1, (height * (210 / 297)) / available);
  }
  const width = Math.round(available * step.zoom);
  const full = $('[data-action="whole-page"]');
  full?.setAttribute('aria-pressed', String(step.wholePage));
  stage.classList.toggle('whole-page', step.wholePage);
  $('#zoom').textContent = Math.round(100 * step.zoom) + '%';
  const fragment = document.createDocumentFragment();
  for (let i = 1; i <= Math.min(pdfDoc.numPages, 15); i++) {
    const page = await pdfDoc.getPage(i);
    const dpr = Math.max(1.45, Math.min(2, window.devicePixelRatio || 1));
    const viewport = page.getViewport({ scale: (width * dpr) / page.getViewport({ scale: 1 }).width });
    const div = document.createElement('div');
    div.className = 'paper';
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    canvas.style.width = width + 'px';
    canvas.style.height = Math.round(viewport.height / dpr) + 'px';
    canvas.setAttribute('aria-label', '简历 PDF 第 ' + i + ' 页');
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    if (seq !== paint) return;
    div.append(canvas);
    fragment.append(div);
  }
  if (pdfDoc.numPages > 15) fragment.append('预览前 15 页，下载文件包含全部页面。');
  const y = stage.scrollTop;
  stage.replaceChildren(fragment);
  stage.scrollTop = step.wholePage && pdfDoc.numPages === 1 ? 0 : y;
}
let resize;
window.addEventListener('resize', () => {
  clearTimeout(resize);
  resize = setTimeout(() => renderDocument().catch(() => {}), 140);
});
function openProfile() {
  const p = state.profile;
  modal(
    '基本信息与求职筛选',
    `<div class="formgrid">
    ${field('姓名', 'name', p.name)}${field('目标岗位', 'role', p.role)}
    ${field('现居城市', 'city', p.city)}${field('求职城市 · 留空为全国', 'cities', p.cities, '多个城市用逗号分隔')}
    ${field('工作年限 · 仅用于筛选', 'years', p.years, '例如 3', 'number')}
    <label class="field">最高学历${select('degree', ['', '大专', '本科', '硕士', '博士'], p.degree)}</label>
    ${field('邮箱', 'email', p.email)}${field('电话', 'phone', p.phone)}
    <div class="full">${field('作品集', 'site', p.site)}</div>
    <div class="full">${check('在 PDF 上显示电话、邮箱和作品集', 'show-contact', p.showContact)}</div>
  </div><p class="hint">这些信息保存在本机私有目录，不会作为岗位检索参数发送。年限和学历只参与本地筛选。</p>`,
    ack('save-profile', '保存信息'),
  );
}
let versionList;
async function openVersions() {
  await saveSerial;
  if (dirty) throw Error('请先解决保存冲突');
  versionList = await api('versions');
  const render = (v) => `<section class="split-entry">
    <div class="between wrap"><div class="grow"><h3>${esc(v.name)}</h3>
    <p class="tiny">${esc(v.role || '未指定方向')} · ${v.count} 项 · ${v.onePage ? '一页排版 · ' : ''}${v.fontSize} pt · ${new Date(v.at).toLocaleDateString('zh-CN')}</p></div>
    <div class="row">${v === versionList.previous ? '' : iconBtn('version-confirm', 'trash-2', '移除这个已存版本', v.id)}
    ${btn('version-use', v === versionList.previous ? '恢复' : '使用', 'arrow-up-right', 'outline compact', v.id)}</div></div>
    ${v.changed ? '<p class="hint warn">' + v.changed + ' 篇来源已删除或改动，切换时跳过，需重新核对。</p>' : ''}</section>`;
  return modal(
    '简历版本',
    field('把当前选材保存为', 'version-name', '', '如“智能应用 · 平台开发”') +
      '<p class="hint">保存勾选项、顺序、简历文案、方向和样式。联系方式、显示开关及求职筛选条件沿用当前设置。可还原最近一次切换前的选材。</p>' +
      versionList.items.map(render).join('') +
      (versionList.previous ? render(versionList.previous) : ''),
    ack('version-save', '保存当前版本', 'archive'),
  );
}
function ownerPicker(sectionId, item = {}) {
  const owners = state.cards.filter((c) => c.id !== item.id && canOwnProject(c));
  const verified = owners.find((c) => c.id === item.parent?.id && c.rev === item.parent?.rev);
  const missing = item.parent && !verified;
  const choices = [
    ...(missing ? [['review', '原经历已变动，请重新选择']] : []),
    ['', state.profile.standaloneProjects ? '无关联 · 单独展示' : '暂不关联 · 仅保留素材'],
    ...owners.map((c) => [c.id, [c.title, c.subtitle, c.time].filter(Boolean).join(' · ')]),
  ];
  const update = () => {
    $('#owner-picker').hidden = value(sectionId) !== projectSection;
  };
  const el = document.createElement('div');
  el.id = 'owner-picker';
  el.innerHTML = `<label class="field">所属经历${select('project-owner', choices, missing ? 'review' : verified?.id || '')}</label>
     <div class="tiny">选择工作、实习或教育经历，项目将显示在对应条目下。取消勾选该经历时，关联项目也会取消勾选。</div>`;
  $('#' + sectionId)
    .closest('label')
    .after(el);
  $('#' + sectionId).addEventListener('change', update);
  update();
}
function chosenParent(section) {
  if (section !== projectSection) return null;
  const id = value('project-owner');
  if (!id) return null;
  const owner = sourceCard(id);
  if (!canOwnProject(owner)) throw Error('请核对项目的所属经历');
  return { id: owner.id, rev: owner.rev };
}
function currentEditableCard() {
  // A pending save can replace the array while this modal is open.
  const item = sourceCard(pendingNote?.id);
  if (!item || item.rev !== pendingNote.rev) throw Error('选材来源已变动，请刷新后核对。');
  return item;
}
function editCard(c) {
  pendingNote = c;
  modal(
    '编辑简历选材',
    field('标题', 'card-title', c.title) +
      `<label class="field">选材类型${select('card-section', materialTypes, c.section)}</label><div class="formgrid">${field('职责或专业', 'card-sub', c.subtitle)}${field('起止时间', 'card-time', c.time)}</div>` +
      area('要点 · 每行一条', 'card-points', c.points.join('\n'), '', 6) +
      check('加入当前简历', 'card-selected', c.selected) +
      `<p class="hint">仅调整简历表述。可通过“查看依据”回到知识库原文。</p>`,
    btn('ai-card', 'Codex 润色', 'sparkles', 'ghost') + ack('save-card', '保存选材'),
  );
  ownerPicker('card-section', c);
}
function cardFields() {
  if (
    value('card-title').length > 112 ||
    value('card-sub').length > 88 ||
    value('card-time').length > 48
  )
    throw Error('标题最多 112 字，职责或专业最多 88 字，起止时间最多 48 字。');
  const points = value('card-points')
    .split('\n')
    .map((p) => p.trim())
    .filter(Boolean);
  if (!value('card-title') || !points.length || points.length > 12 || points.some((s) => s.length > 420))
    throw Error('填写标题和 1 至 12 条要点，每条最多 420 字。');
  return {
    title: value('card-title'),
    subtitle: value('card-sub'),
    time: value('card-time'),
    points,
    section: value('card-section'),
    parent: chosenParent(value('card-section')),
    selected: checked('card-selected'),
  };
}

const noteStack = [];
function shelf(ip = false) {
  return libraryView.shelf(ip);
}
async function openNote(id, how = 'open') {
  const n = await api('note', { id });
  if (how === 'open') noteStack.length = 0;
  if (how === 'follow' && pendingNote && id !== pendingNote.id) {
    noteStack.push({ id: pendingNote.id, top: dialog.scrollTop });
    if (noteStack.length > 24) noteStack.shift();
  }
  const prev = how === 'back' ? noteStack.pop() : null;
  pendingNote = n;
  const can = !/^(90 |91 |93 |99 )/.test(n.rel) && !['PKB-PROFILE', 'PKB-INDEX'].includes(n.code);
  modal(
    (n.emoji ? n.emoji + ' ' : '') + n.title,
    readerBody(n, state.notes) +
      (n.card ? '<p class="hint">本篇已有求职选材。简历工作台中的表述可单独调整。</p>' : ''),
    (noteStack.length ? btn('note-back', '返回上篇', 'arrow-left', 'outline') : '') +
      (n.notionId ? href('https://www.notion.so/' + n.notionId, 'Notion') : '') +
      `<a class="btn ${n.method ? 'read-original' : ''}" href="${esc(n.uri)}">${ic('external-link')}Obsidian</a>` +
      (n.practice ? btn('practice-edit', '更新进展', 'history', 'outline', id) : '') +
      btn('ai-note', 'Codex 整理', 'sparkles', 'ghost') +
      (n.card
        ? btn('edit-card', '编辑简历选材', 'pencil', 'primary', id)
        : can && (!n.method || n.practice)
          ? btn('attach', '提取选材', 'plus', 'primary', id)
          : btn('close', '完成', '', 'primary')),
  );
  if (prev) dialog.scrollTop = prev.top;
}
function openAttach() {
  const n = pendingNote;
  modal(
    '从笔记提取求职选材',
    field('标题', 'card-title', n.title) +
      `<label class="field">选材类型${select('card-section', materialTypes, n.practice?.section || projectSection)}</label><div class="formgrid">${field('角色', 'card-sub')}${field('时间', 'card-time')}</div>` +
      area(
        '核对后每行保留一个要点',
        'card-points',
        n.practice
          ? ''
          : n.text
              .split('\n')
              .filter((s) => s.length > 10 && !s.startsWith('#'))
              .slice(0, 3)
              .join('\n'),
        '',
        6,
      ) +
      '<p class="hint">' +
      (n.practice ? '请只写本人验证过的做法或成果。阅读、收藏和 Fork 不代表贡献。' : '') +
      '会在这篇 Markdown 末尾追加选材并备份原笔记。保存后默认未勾选。</p>',
    ack('attach-save', '写入笔记'),
  );
  ownerPicker('card-section');
}
function importForm(input = {}) {
  pendingForm = input;
  const isSocial = input.source === '自媒体账号 / 作品';
  modal(
    '添加材料',
    `<div class="formgrid"><label class="field">来源类型${select('source', ['手动补记', '个人简历', '本地文件', '自媒体账号 / 作品', '工作记录', '项目记录', '学习笔记', 'Codex 草稿'], input.source || '手动补记')}</label>${field('标题', 'imp-title', input.title, '经历、作品或账号名称')}</div>
    ${field('公开来源链接 · 可选', 'url', input.url, '默认只存出处，不读取登录页或私信')}
    <div class="between wrap"><span class="tiny" id="article-status">仅在点击后读取公开主页或文章</span>${btn('article', '提取公开内容', 'link', 'outline compact')}</div>
    <label class="field">从本机读取文件<input type="file" id="doc-file" accept=".txt,.md,.markdown,.docx,.pdf,.pptx,.json,.html,.htm,.csv,.rst"></label>
    <p class="tiny" id="file-status">上限 12 MB。只选自己有权使用的材料，无法解析的扫描件请粘贴文字。</p>
    ${area('正文 · 可直接粘贴', 'raw', input.text, isSocial ? '账号定位、代表作品、发布日期、本人贡献与反馈' : '粘贴简历、博客、项目复盘或学习记录…', 6)}
    <div class="row wrap">${btn('rules', '本地提取要点', 'list-filter', 'outline compact')}${btn('split', '按简历板块拆分', 'split', 'outline compact')}${btn('ai-import', '用 Codex 整理', 'sparkles', 'ghost compact')}</div>
    <label class="field">选材类型${select('imp-section', [['', '只记笔记'], ...materialTypes], input.section || '')}</label>
    ${area('求职要点 · 每行一条，核对后再写入', 'imp-points', input.points?.join('\n'), '提取后可手动调整，笔记原文与要点分开保留', 3)}
    <div class="hint">本机保存为待核 Markdown。新的简历选材默认关闭，勾选后才进入 PDF。公开链接会去除查询参数。</div>`,
    ack('store', '保存到知识库'),
  );
  ownerPicker('imp-section', input);
  $('#doc-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) return fail(Error('请使用小于 12 MB 的文件'));
    const target = $('#file-status');
    target.textContent = '正在读取…';
    try {
      const data = await fileData(file);
      const result = await api('extract', { name: file.name, file: data });
      if (!target.isConnected) return;
      target.textContent = result.truncated
        ? '仅提取前 20 万字符，请检查内容。'
        : '提取完成，常见联系方式已隐藏。请核对正文。';
      $('#raw').value = result.text;
      $('#imp-title').value = result.draft.title;
      $('#imp-points').value = result.draft.points.join('\n');
      if (value('source') === '手动补记')
        $('#source').value = result.draft.category === '求职材料' ? '个人简历' : '本地文件';
    } catch (e) {
      target.textContent = '文件未写入';
      fail(e);
    }
  };
}
function reviewSections(form, result) {
  divided = { form, items: result.drafts };
  const body = result.drafts
    .map(
      (item, i) => `<section class="split-entry stack">
    <div class="between">${check('保留第 ' + (i + 1) + ' 段', 'take-' + i, true)}${select('section-' + i, materialTypes, item.section)}</div>
    ${field('标题', 'title-' + i, item.title)}
    <div id="owner-slot-${i}"></div>
    <div class="formgrid">${field('职位或角色', 'subtitle-' + i, item.subtitle)}${field('时间', 'time-' + i, item.time)}</div>
    ${area('简历要点 · 每行一条', 'points-' + i, item.points.join('\n'), '', 3)}
    ${item.more ? '<p class="hint warn">要点暂取前 12 条，其余内容仍在下方原文。</p>' : ''}
    <details><summary>核对和编辑留存的原文</summary>${area('仅保存在本机', 'origin-' + i, item.text, '', 5)}</details>
    </section>`,
    )
    .join('');
  modal(
    '分段核对 · ' + result.drafts.length + ' 段',
    `<p class="hint">本地规则按独立板块标题拆分，跳过了 ${result.skipped} 行页首或联系信息。可编辑每段的选材和原文。每个保留段单独生成一篇待核笔记，重复段落不改动。</p>` +
      body +
      check('将本次新增的选材加入当前 PDF，我已核对要点', 'split-include'),
    btn('split-back', '返回原文') + btn('split-store', '保存所选段落', 'check', 'primary'),
  );
  $('.dialog-body').scrollTop = 0;
  const updateOwners = () => {
    const choices = [
      ['', state.profile.standaloneProjects ? '无关联 · 单独展示' : '暂不关联 · 仅保留素材'],
      ...result.drafts.flatMap((_, i) =>
        checked('take-' + i) && canOwnProject({ section: value('section-' + i) })
          ? [['draft-' + i, '第 ' + (i + 1) + ' 段 · ' + value('title-' + i)]]
          : [],
      ),
      ...state.cards
        .filter(canOwnProject)
        .map((c) => [c.id, [c.title, c.subtitle, c.time].filter(Boolean).join(' · ')]),
    ];
    result.drafts.forEach((_, i) => {
      const slot = $('#owner-slot-' + i);
      const id = 'owner-' + i;
      const prior = $('#' + id)?.value || '';
      slot.hidden = value('section-' + i) !== projectSection;
      if (prior && !choices.some(([key]) => key === prior))
        choices.push([prior, '所属经历已取消，请重新选择']);
      slot.innerHTML = slot.hidden
        ? ''
        : '<label class="field">所属经历' + select(id, choices, prior) + '</label>';
    });
  };
  $('.dialog-body').addEventListener('change', (e) => {
    if (/^(take|section|title)-/.test(e.target.id)) updateOwners();
  });
  updateOwners();
}
const fileData = (file) =>
  new Promise((ok, bad) => {
    const reader = new FileReader();
    reader.onload = () => ok(reader.result.split(',')[1]);
    reader.onerror = bad;
    reader.readAsDataURL(file);
  });
function formData() {
  return {
    source: value('source'),
    title: value('imp-title'),
    text: value('raw'),
    url: value('url'),
    section: value('imp-section'),
    parent: chosenParent(value('imp-section')),
    points: value('imp-points').split('\n').filter(Boolean),
  };
}
function askAI(kind, text, back, apply) {
  aiInput = { kind, text, back, apply };
  modal(
    'Codex CLI · 核对输入',
    `<p class="hint warn">调用本机 Codex CLI 可能通过当前登录账号把下方文字发送给模型服务。不会自动附加整库、文件路径或账号凭据。请自行移除单位内部信息与敏感数据。</p>
  ${area('仅保留允许交给模型的文字', 'ai-text', text.slice(0, 16000), '', 8)}
  <p class="tiny">使用临时、只读模式。模型输出只是草稿，不自动修改原始笔记。</p>
  <details><summary>查看完整提示词</summary><pre id="prompt"></pre></details>
  ${check('已检查这些内容，同意本次调用', 'ai-check')}`,
    btn('ai-back', '返回') + btn('ai-go', '生成草稿', 'sparkles', 'primary'),
  );
  if (!state.model.available)
    $('.form-error').textContent = '没有检测到 Codex CLI。可以使用本地提取或手动编辑。';
  const update = async () => {
    const raw = value('ai-text');
    $('#ai-check').checked = false;
    if (!raw) {
      $('#prompt').textContent = '';
      return;
    }
    const r = await api('prompt', { kind, text: raw });
    if ($('#prompt') && value('ai-text') === raw) $('#prompt').textContent = r.prompt;
  };
  $('#ai-text').oninput = () => update().catch(fail);
  update().catch(fail);
}
async function runAI() {
  if (!checked('ai-check') || !$('#prompt').textContent) throw Error('请先核对并确认本次输入');
  const current = aiInput;
  const payload = {
    kind: current.kind,
    text: value('ai-text'),
    prompt: $('#prompt').textContent,
    confirmed: true,
  };
  const target = $('#ai-text');
  target.readOnly = true;
  $('.form-error').textContent = '正在等待 Codex CLI 返回草稿…';
  try {
    const r = await api('codex', payload);
    if (!target.isConnected || !dialog.open || current !== aiInput) return;
    aiInput.result = r;
    modal(
      '复核 Codex 草稿',
      `<div class="hint warn">核对数据、署名和真实职责后再采用。${esc(r.warnings.join(' · '))}</div>
    ${field('标题', 'result-title', r.title)}${area('摘要', 'result-summary', r.summary, '', 3)}${area('要点', 'result-points', r.points.join('\n'), '', 7)}
    <div class="row wrap">${r.keywords.map((s) => badge(s)).join('')}</div>`,
      btn('ai-back', '放弃草稿') + btn('ai-use', '采用到编辑区', 'check', 'primary'),
    );
  } finally {
    target.readOnly = false;
  }
}
function draftNote(kind, text, section = '') {
  askAI(
    kind,
    text,
    () => dialog.close(),
    (r) =>
      importForm({
        source: 'Codex 草稿',
        title: r.title,
        section,
        points: r.points,
        text: [r.summary, ...r.points, '待核', ...r.warnings].join('\n'),
      }),
  );
}

function jobs() {
  const rows = state.jobList,
    s = state.recommend;
  main.innerHTML = `<div class="page">${titlebar('岗位探索', '按已选简历与公开岗位对照。技能词只用于找证据，不能预测录用。', btn('go-reach', '搜公开岗位', 'globe', 'outline', 'boss') + btn('profile', '筛选条件', 'sliders-horizontal') + btn('add-jobs', '添加岗位', 'plus', 'primary'))}
  ${metrics([
    ['已收录岗位', rows.length],
    ['优先核对', rows.filter((x) => x.group === '优先核对').length],
    ['目标城市', state.profile.cities || '全国'],
    ['参考年限', state.profile.years === '' ? '未填' : state.profile.years + ' 年'],
  ])}
  <div class="result"><div>
  <div class="filter">${search('job-q', '按岗位、公司、城市或技能筛选', step.jobTerm)}${select('job-group', [['', '全部岗位'], '优先核对', '延伸机会', '信息待核', '不在范围'], step.group)}</div>
  <div class="note-list" id="job-list"></div></div>
  <aside class="panel"><div class="between"><h3>发展建议</h3>${iconBtn('report', 'file-output', '更新 Markdown 岗位报告')}</div>
  <p class="tiny mt">基于 ${s.scope} 个未触发硬性排除的岗位</p>
  <div class="row mt wrap">${s.common
    .slice(0, 4)
    .map(([t, n]) => badge(t + ' ' + n, 'green'))
    .join('')}</div>
  ${
    s.gaps
      .slice(0, 4)
      .map(
        ([t, n, a]) =>
          `<div class="advice"><strong>${esc(t)}</strong>　${badge(n + ' 个待补')}<p>${esc(a)}</p></div>`,
      )
      .join('') || '<p class="tiny mt">导入更多目标岗位，查看重复出现的要求。</p>'
  }
  <div class="mt">${btn('career-draft', 'Codex 求职建议', 'sparkles', 'ghost compact')}</div></aside></div></div>`;
  const display = () => {
    step.jobTerm = value('job-q');
    step.group = value('job-group');
    const shown = rows.filter(
      (j) =>
        (!step.group || j.group === step.group) &&
        [j.company, j.title, j.city, j.description, j.platform]
          .join(' ')
          .toLowerCase()
          .includes(step.jobTerm.toLowerCase()),
    );
    $('#job-list').innerHTML =
      shown
        .slice(0, 120)
        .map(
          (j) => `<article class="panel job">
    <div class="between wrap"><h3>${esc(j.title)}</h3>${badge(j.group, j.failed.length ? 'orange' : j.group === '优先核对' ? 'green' : '')}</div>
    <div class="company">${esc([j.company, j.city, j.years, j.degree, j.salary].filter(Boolean).join(' · '))}</div>
    <p>${esc(j.description.slice(0, 290))}${j.description.length > 290 ? '…' : ''}</p>
    <div class="skilltags">${j.matches.map((t) => badge('✓ ' + t, 'green')).join('')}${j.gaps.map((t) => badge('待补 ' + t)).join('')}</div>
    <div class="adv">${esc([...j.failed, ...j.review, j.advice].join(' · '))}</div>
    <div class="between wrap"><span class="tiny">${esc(j.platform)} · ${esc(j.asOf)} ${j.note ? ' · ' + esc(j.note) : ''}</span>
    <div class="row wrap">${btn('proof', '选材依据', 'list-checks', 'linklike', j.id)}${href(j.list, '列表') + href(j.url, '原文')}</div></div>
    </article>`,
        )
        .join('') ||
      empty(
        '没有匹配的职位',
        '粘贴岗位描述，或导入有权使用的公开岗位列表。',
        btn('add-jobs', '添加岗位', 'plus', 'primary'),
      );
    icons();
  };
  display();
  $('#job-q').oninput = display;
  $('#job-group').onchange = display;
}
function addJobs() {
  modal(
    '收集目标岗位',
    `<div class="hint">支持 BOSS 直聘、脉脉等公开可访问的职位页。只请求本页，遵循站点访问规则。遇登录、验证或动态加载时，请改用有权查看的文字或导出文件。</div>
    ${field('公开职位或列表链接', 'job-url', '', 'https://…')}
    <div class="row">${btn('job-web', '读取公开页面', 'link', 'outline')}</div>
    <label class="field">或导入 CSV、JSON、HTML、TXT<input id="job-file" type="file" accept=".csv,.txt,.html,.htm,.json"></label>
    ${area('也可直接粘贴 · 首行用竖线分隔，其余行写职责', 'job-text', '', 'AI 应用工程师 | 示例公司 | 杭州 | 3-5年 | 本科\n负责 RAG 检索及评测体系建设…\n---\n全栈工程师 | 示例公司 | 上海 | 3年以上 | 本科\n负责 Vue 和 Python 服务…', 7)}
    <p class="tiny">多条岗位用独占一行的 --- 隔开。已有同公司、岗位和城市的记录将更新，保留上一次本地快照。</p>`,
    ack('job-import', '导入文字或文件'),
  );
  $('#job-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 2000000) return fail(Error('文件请小于 2 MB'));
    $('#job-text').value = await file.text();
  };
}
let backupTimer;
function syncPanel() {
  const s = state.settings,
    r = state.inventory,
    log = state.sync,
    backup = state.notion.status,
    otherErrors = log?.errors?.filter((e) => e !== log.notion?.error);
  clearTimeout(backupTimer);
  if (state.notion.root && state.syncing) {
    const poll = async () => {
      if (step.view !== 'sync') return;
      const latest = await api('state');
      if (step.view !== 'sync') return;
      if (latest.syncing || dialog.open) backupTimer = setTimeout(() => poll().catch(fail), 4000);
      else await refresh();
    };
    backupTimer = setTimeout(() => poll().catch(fail), 4000);
  }
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString('zh-CN', { hour12: false }) : '尚未更新');
  const sources = [
    s.autoScan ? '每 ' + s.interval + ' 分钟盘点' : '未开启定时盘点',
    s.captureGit
      ? '本地 Git 已选 ' + s.repoList.filter((x) => x.enabled).length + ' 个仓库'
      : '未启用本地 Git',
    state.gitlabEnabled ? 'GitLab 已配置' : 'GitLab 未配置',
  ];
  main.innerHTML = `<div class="page">${titlebar('资料同步', '上次执行 ' + fmt(log?.at) + '　·　' + sources.join('　·　'), (desktop ? btn('gitlab', 'GitLab', 'gitlab') : '') + btn('settings', '来源设置', 'settings-2') + btn('sync', state.syncing ? '更新中…' : '立即更新', 'refresh-cw', 'primary'))}
    <section class="panel notion-backup"><div class="between wrap"><h3>Notion 备份</h3>${btn('notion-config', state.notion.root ? '管理连接' : '连接 Notion', 'cloud')}</div>
    <p class="quiet mt">${state.notion.root ? '从 Notion 单向备份到本地 Notion 文件夹，每 ' + s.interval + ' 分钟更新。' : '在 Notion 维护原文，本地 Markdown 可用于检索、AI 整理和简历选材。'}</p>
    ${
      state.notion.root
        ? `<p class="tiny mt" role="status">${state.syncing ? '正在更新…　' : ''}上次成功 ${fmt(backup?.lastSuccess)}　·　${nfmt(backup?.pages)} 页　·　新增 ${nfmt(backup?.added)}　·　更新 ${nfmt(backup?.updated)}　·　未变化 ${nfmt(backup?.unchanged)}</p>
    ${backup?.error ? '<p class="hint warn">' + esc(backup.error) + '</p>' : ''}
    ${backup?.localEdits ? '<p class="hint warn">本地手改的 ' + nfmt(backup.localEdits) + ' 份原稿已存入私有目录 notion-history。</p>' : ''}
    ${backup?.missing ? '<p class="hint warn">本次未见 ' + nfmt(backup.missing) + ' 页，仍保留本地备份。</p>' : ''}
    ${backup?.attachments || backup?.unsupported ? '<p class="tiny">附件或不支持的内容请在 Notion 原文查看。</p>' : ''}
    ${href('https://www.notion.so/' + state.notion.root, '打开知识库')}`
        : ''
    }</section>
    ${metrics([
      ['已枚举文件', nfmt(r?.total.enumerated)],
      ['待核材料', nfmt(r?.total.candidates)],
      ['本地 Git 仓库', nfmt(r?.repoCount)],
      ['已记录活动', nfmt(log?.totalActivity)],
    ])}
    <div class="panel"><div class="between wrap"><h3>候选材料</h3>${badge('未读取候选正文', 'green')}</div>
    <p class="quiet mt">选择一份有权使用的资料后才提取正文。模型整理需要逐次核对。活动和来源更新记录保留在知识库的「91 本地动态」。</p>
    ${otherErrors?.length ? '<p class="hint warn mt">' + esc(otherErrors.join(' · ')) + '</p>' : ''}
    <div class="filter gap">${search('file-q', '搜索文件名、文件夹或编号')}${select('category', [['', '全部类别'], ...Object.entries(r?.classes || {}).map(([k, v]) => [k, k + ' · ' + v])])}
      ${btn('scan-ai', 'Codex 归类当前页', 'sparkles', 'ghost compact')}</div>
    <div id="files"></div></div><p class="tiny mt">${esc(state.model.version)}　·　运行期间按配置更新，关闭服务后停止。定时更新不会调用 Codex。</p></div>`;
  step.offset = 0;
  files().catch(fail);
  const changed = () => {
    clearTimeout(fileTimer);
    step.offset = 0;
    fileTimer = setTimeout(() => files().catch(fail), 210);
  };
  $('#category').onchange = changed;
  $('#file-q').oninput = changed;
}
let requestNo = 0,
  displayedFiles = [];
async function files() {
  const no = ++requestNo;
  const r = await api('files', {
    keyword: value('file-q'),
    category: value('category'),
    offset: step.offset,
  });
  if (!$('#files') || no !== requestNo) return;
  displayedFiles = r.items;
  $('#files').innerHTML = r.items.length
    ? `<div class="between"><span class="tiny">${step.offset + 1}–${step.offset + r.items.length} / ${r.total}</span><div>${step.offset ? btn('prev', '上一页', 'chevron-left', 'compact') : ''}${step.offset + r.items.length < r.total ? btn('next', '下一页', 'chevron-right', 'compact') : ''}</div></div>` +
      r.items
        .map(
          (x) =>
            `<div class="file-row">${ic('file')}<div class="grow"><h3>${esc(x.path.split(/[\\/]/).pop())}</h3><p class="tiny">${esc(x.root + ' / ' + x.path)} · ${new Date(x.mtime).toLocaleDateString('zh-CN')} · ${Math.ceil(x.size / 1024)} KB</p></div>${x.canImport ? btn('read-file', '选择读取', 'file-input', 'outline compact', x.id) : badge('仅索引')}</div>`,
        )
        .join('')
    : empty(
        '无候选材料',
        '选择资料目录并启动盘点，或更换检索条件。',
        btn('settings', '设置目录', 'folder-open', 'primary'),
      );
  icons();
}
function settings() {
  const s = state.settings;
  modal(
    '盘点与更新设置',
    `<p class="hint">选择有权盘点的目录，每行一个绝对路径。选个人主目录可扩大范围，默认跳过隐藏、云盘、敏感文件和知识库。只写入本地私有索引与动态笔记。</p>
  ${desktop ? btn('add-roots', '选择本地文件夹', 'folder-plus', 'outline compact') : ''}
  ${area('本地目录', 'roots', s.roots.join('\n'), nativeInfo?.platform === 'Windows' ? 'D:\\Projects' : '~/Documents/Projects', 4)}
  ${field('间隔分钟 · 5 至 1440', 'interval', s.interval, '', 'number')}
  <p class="tiny">更新间隔同时适用于已连接的 Notion。文件盘点可独立关闭。</p>
  ${check('运行期间定期盘点文件变化', 'auto-scan', s.autoScan)}
  ${check('记录所选本地 Git 项目中匹配本人署名的提交', 'capture-git', s.captureGit)}
  ${field('Git 署名邮箱 · 多个用逗号分隔', 'authors', '', s.hasAuthor ? '已配置，留空沿用' : '仅在本机匹配')}
  <details><summary>选择本地 Git 仓库（${s.repoList.length}）</summary><div class="repo-checks mt">${s.repoList.map((x) => check(x.name, 'repo-' + x.id, x.enabled)).join('') || '请先盘点代码目录'}</div></details>
  ${
    desktop
      ? '<p class="tiny">GitLab 的实例、项目与令牌在资料同步页面的「GitLab」中设置。</p>'
      : `<details><summary>连接 GitLab</summary><p class="tiny mt">仅通过终端绑定信任的实例。在启动服务前设置只读令牌环境变量 PKB_GITLAB_TOKEN，按项目 ID 或完整路径指定来源，完成后重启工作台。不要在这里粘贴令牌。</p><pre>node cli.mjs gitlab https://gitlab.example.org team/project
node cli.mjs sync</pre></details>`
  }`,
    ack('settings-save', '保存设置'),
  );
}

async function labSettings() {
  const info = await desktop.info();
  const cfg = info.gitlab;
  modal(
    'GitLab 项目同步',
    `
  <p class="hint">${cfg.ready ? '已配置 · ' + { env: '终端环境变量', system: '已使用系统加密', session: '仅本次打开有效' }[cfg.source] : cfg.url ? '请重新提供令牌后再同步。' : '只读取指定项目中与本人匹配的提交和本人创建的合并请求。'}</p>
  ${field('可信 HTTPS 实例地址', 'lab-url', cfg.url, 'https://gitlab.example.org', 'url')}
  ${area('项目 ID 或完整路径 · 每行一个', 'lab-projects', cfg.projects.join('\n'), 'team/project', 3)}
  <label class="field">只读访问令牌 · 建议使用 read_api<input type="password" id="lab-key" autocomplete="off" spellcheck="false" maxlength="2048" placeholder="${cfg.url ? '修改连接时请重新输入' : '不写入 Markdown'}"></label>
  ${check('使用系统加密在此电脑记住令牌', 'lab-remember', cfg.source === 'system')}
  <p class="tiny">切换知识库或退出会清除未记住的令牌。同步按「来源设置」中的间隔执行，也可以保存后点「立即更新」。令牌应只授予所需的读取权限。</p>`,
    (cfg.url ? btn('lab-remove', '断开连接', 'unlink', 'ghost compact') : '') +
      ack('lab-save', '保存连接', 'check'),
  );
}
async function action(name, id) {
  const c = sourceCard(id);
  if (name.startsWith('practice-')) return libraryView.action(name, id);
  if (name.startsWith('reach-') || name === 'go-reach') return reach.action(name, id);
  switch (name) {
    case 'gitlab':
      return labSettings();
    case 'lab-save':
    case 'lab-remove': {
      const result = await desktop.gitlab(
        name === 'lab-remove'
          ? { remove: true }
          : {
              url: value('lab-url'),
              projects: value('lab-projects'),
              token: value('lab-key'),
              remember: checked('lab-remember'),
            },
      );
      if (!result) return;
      $('#lab-key').value = '';
      dialog.close();
      dialog.replaceChildren();
      await refresh();
      return toast(result.url ? '已保存 GitLab 连接，可立即更新验证' : '已移除本库的 GitLab 连接');
    }
    case 'transfer': {
      if (await desktop.transfer()) {
        dialog.close();
        toast('已导出迁移文件。在新电脑的选择知识库页面点击「从另一台电脑迁入」。');
      }
      return;
    }
    case 'desktop':
      return desktopOptions();
    case 'show-folder':
      return desktop.folder();
    case 'switch-book':
      await saveSerial;
      if (dirty) throw Error('请先处理简历保存冲突，再切换知识库。');
      return desktop.chooser();
    case 'select-cli': {
      const status = await desktop.pickCli();
      if (status) {
        state.model = status;
        await desktopOptions();
      }
      return;
    }
    case 'add-roots': {
      const folders = await desktop.pickRoots();
      if (folders.length) {
        $('#roots').value = [
          ...new Set([
            ...value('roots')
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean),
            ...folders,
          ]),
        ].join('\n');
        dialogChanged = true;
      }
      return;
    }
    case 'help':
      return modal(
        '个人知识库',
        `<p>按 ⌘ K 或 Ctrl K 搜索本机笔记。在「资料同步」中管理 Notion 连接和备份间隔。</p><p>开源学习、项目探索和常用软件可以在「知识库 → 日常实践」持续记录。在知识库中打开笔记，提取求职选材，在简历工作台勾选后下载。可点「一页排版」将选材放进一张 A4，或用「简历检查」核对内容和目标岗位。简历的单独编辑不会改动原文。</p>
    <p>资料同步先盘点本机目录，再按需选择正文。Codex CLI 仅处理你确认的输入，可能使用联网模型。「公开检索」通过 Agent-Reach 搜索公开资料，核对后再保存。「整理方法」按一份原件一篇笔记保存到方法库。不会自动投递简历或发布作品。</p>
    <div class="hint">${esc(state?.model?.version || '本地服务')} · ${desktop ? '桌面工作台使用本机服务。按快捷键切换工作区或保存 PDF，具体按键见顶部菜单。' : '浏览器仅连接本机服务。请勿分享包含临时密钥的链接。'}</div>`,
      );
    case 'close':
      dialog.close();
      return;
    case 'refresh':
      return refresh();
    case 'mobile':
      $('.studio').classList.toggle('pdf-mobile');
      return renderDocument();
    case 'versions':
      return openVersions();
    case 'version-save': {
      await api('version', { op: 'save', name: value('version-name'), revision: state.revision });
      await openVersions();
      return toast('当前选材已保存');
    }
    case 'version-use': {
      downloadState(true);
      let r;
      try {
        r = await api('version', { op: 'use', id, revision: state.revision });
      } catch (e) {
        downloadState(!pdfData || dirty);
        throw e;
      }
      dialog.close();
      step.q = '';
      step.active = false;
      await refresh(false);
      return toast(r.skipped ? '已跳过 ' + r.skipped + ' 条变动来源，请复核' : '已切换简历版本');
    }
    case 'version-confirm': {
      const item = versionList.items.find((x) => x.id === id);
      return modal(
        '移除已存版本',
        `<p>移除“${esc(item.name)}”的选材记录？当前简历、Markdown 及已下载的文件将保留。</p>`,
        btn('versions', '返回') + btn('version-remove', '确认移除', 'trash', 'primary', id),
      );
    }
    case 'version-remove':
      await api('version', { op: 'remove', id, revision: state.revision });
      return openVersions();
    case 'profile':
      return openProfile();
    case 'save-profile':
      Object.assign(state.profile, {
        name: value('name'),
        role: value('role'),
        city: value('city'),
        cities: value('cities'),
        years: value('years'),
        degree: value('degree'),
        phone: value('phone'),
        email: value('email'),
        site: value('site'),
        showContact: checked('show-contact'),
      });
      await save();
      dialog.close();
      return refresh();
    case 'one-page':
      state.profile.onePage = !state.profile.onePage;
      step.wholePage = state.profile.onePage;
      step.zoom = 1;
      return save();
    case 'auto-pages':
      step.wholePage = false;
      step.zoom = 1;
      state.profile.onePage = false;
      state.profile.compact = true;
      return save();
    case 'resume-check':
      return openResumeCheck({ state, modal, placement, btn, esc, tagsFor });
    case 'style': {
      const p = state.profile;
      return modal(
        '简历样式',
        `<div class="template-list" id="layout" role="radiogroup" aria-label="简历版式" data-tone="${p.accent}">
        ${[
          ['modern', '现代'],
          ['classic', '经典'],
          ['minimal', '精简'],
        ]
          .map(
            ([layout, label]) => `
          <label class="template-option">
          <span class="template-paper ${layout}" aria-hidden="true"><b></b><i></i><em></em><i></i><em></em></span>
          <span><input type="radio" name="layout" value="${layout}" ${p.layout === layout ? 'checked' : ''}>${label}</span>
          </label>`,
          )
          .join('')}</div>
        <div class="template-fields">
        <label class="field">主题色${select(
          'accent',
          [
            ['teal', '松石绿'],
            ['blue', '靛蓝'],
            ['ink', '墨黑'],
            ['plum', '梅紫'],
          ],
          p.accent,
        )}</label>
        <label class="field">字体${select(
          'font',
          [
            ['sans', '无衬线'],
            ['serif', '衬线'],
          ],
          p.font,
        )}</label>
        <label class="field">正文字号${select('size', fontSizes, p.fontSize)}</label></div>
        <label class="field">A4 分页${select(
          'pagination',
          [
            ['single', '一页排版 · 全部选材放在一页'],
            ['auto', '自动分页 · 能放下一页时适当紧凑'],
            ['natural', '自然分页 · 保持指定字号和间距'],
          ],
          p.onePage ? 'single' : p.compact ? 'auto' : 'natural',
        )}</label>
        <p class="hint">推荐正文 10 pt。一页排版会根据内容调整页边距与行距，必要时将正文缩小至 8 pt。仍然放不下时会提示精简，不会删减文字。</p>
        ${check('单列未关联的项目', 'standalone-projects', p.standaloneProjects)}
        <p class="hint">关闭后，未关联的项目将取消勾选，简历中不再单列「项目经历」。已关联的项目始终跟随所属经历。</p>`,
        ack('save-style', '应用样式'),
      );
    }
    case 'save-style':
      if ((value('pagination') === 'single') !== state.profile.onePage) {
        step.wholePage = value('pagination') === 'single';
        step.zoom = 1;
      }
      Object.assign(state.profile, {
        layout: $('#layout input:checked').value,
        accent: value('accent'),
        font: value('font'),
        fontSize: Number(value('size')),
        compact:
          value('pagination') === 'single' ? state.profile.compact : value('pagination') === 'auto',
        onePage: value('pagination') === 'single',
        standaloneProjects: checked('standalone-projects'),
      });
      dialog.close();
      return save();
    case 'edit-card':
      return editCard(c);
    case 'save-card': {
      const data = cardFields();
      if (data.selected && data.section === projectSection) {
        const reason = placement([...state.cards, data], state.profile).blocked.get(data);
        if (reason) throw Error(reason + '，或取消「加入当前简历」');
      }
      Object.assign(currentEditableCard(), data, { stale: false });
      dialog.close();
      materials();
      return save();
    }
    case 'section-up':
    case 'section-down': {
      const { parents, ordered } = placement(state.cards, state.profile);
      const group = (card) => parents.get(card)?.section || card.section;
      const order = [...new Set(ordered.map(group))];
      const i = order.indexOf(id);
      const j = i + (name === 'section-up' ? -1 : 1);
      if (i < 0 || !order[j] || step.q || step.active) return;
      [order[i], order[j]] = [order[j], order[i]];
      state.cards.sort((a, b) => order.indexOf(group(a)) - order.indexOf(group(b)));
      materials();
      await save();
      const moved = Array.from(document.querySelectorAll('.group-title button')).find(
        (el) => el.dataset.id === id,
      );
      moved?.closest('.group-title').scrollIntoView({ block: 'nearest' });
      return;
    }
    case 'more':
      pendingNote = c;
      return modal(
        '调整选材',
        `<h3>${esc(c.title)}</h3><p class="quiet">顺序按板块归并，同一板块内可以逐项调整。恢复原文会清除这条选材的简历改写。</p>
      <div class="row wrap">${btn('up', '向上移动', 'arrow-up')}${btn('down', '向下移动', 'arrow-down')}${btn('reset-card', '恢复原文', 'undo-2')}</div>`,
      );
    case 'up':
    case 'down': {
      const list = state.cards,
        idx = list.indexOf(currentEditableCard()),
        direction = name === 'up' ? -1 : 1;
      let to = idx + direction;
      while (
        list[to] &&
        (list[to].section !== pendingNote.section || list[to].parent?.id !== pendingNote.parent?.id)
      )
        to += direction;
      if (!list[to]) throw Error('已到该板块边界');
      [list[idx], list[to]] = [list[to], list[idx]];
      dialog.close();
      materials();
      return save();
    }
    case 'adopt':
      return editCard(c);
    case 'reset-card': {
      const note = await api('note', { id: pendingNote.id });
      Object.assign(currentEditableCard(), { parent: null }, note.card, {
        selected: false,
        stale: false,
        modified: false,
        rev: note.cardRev,
      });
      dialog.close();
      return save();
    }
    case 'sidebar-note':
    case 'note':
      return openNote(id);
    case 'follow':
      return openNote(id, 'follow');
    case 'note-back':
      return openNote(noteStack.at(-1).id, 'back');
    case 'chapter':
    case 'anchor': {
      const target = [...dialog.querySelectorAll('.markdown :is(h2,h3,h4,h5)')].find((h) =>
        name === 'chapter' ? h.id === id : h.textContent === id,
      );
      if (target) {
        dialog.scrollTop +=
          target.getBoundingClientRect().top -
          dialog.getBoundingClientRect().top -
          $('.dialog-head').offsetHeight -
          20;
        for (const b of dialog.querySelectorAll('[data-action=chapter]'))
          b.setAttribute('aria-current', String(b.dataset.id === target.id));
      }
      return;
    }
    case 'organize':
      return modal(
        '生成知识库导览',
        `<p class="hint">将本地的 ${state.notes.length} 篇笔记分类索引，并从 ${count()} 条已勾选材料整理求职画像。仅处理本机已有笔记，不调用模型，不读取候选文件。</p><p class="copy">生成「00 首页 / 知识库导览」「01 个人画像 / 求职画像草稿」「90 资料核对 / 来源与待核材料」三篇 Markdown。已手写的同名文件会保留，更新内容另存建议。</p>`,
        ack('organize-save', '在本机生成'),
      );
    case 'organize-save': {
      const r = await api('organize');
      dialog.close();
      libraryView.reset();
      await refresh(false);
      const conflicts = Object.values(r.results).filter((x) => x === 'conflict').length;
      return toast(
        conflicts
          ? '保留 ' + conflicts + ' 处手改，请查看更新建议'
          : '已汇总 ' + r.count + ' 篇来源，选用 ' + r.selected + ' 条素材',
      );
    }
    case 'open-vault': {
      const note =
        state.notes.find((n) => n.code === 'HOME') ||
        state.notes.find((n) => n.code === 'PKB-INDEX') ||
        state.notes[0];
      if (!note) throw Error('请先添加笔记');
      const r = await api('note', { id: note.id });
      if (desktop) return desktop.link(r.uri);
      location.href = r.uri;
      return;
    }
    case 'attach':
      return openAttach();
    case 'attach-save':
      await api('attach', { id: pendingNote.id, revision: pendingNote.revision, card: cardFields() });
      dialog.close();
      toast('已保存，可在简历工作台勾选');
      return refresh();
    case 'add-card':
      return importForm({ section: id });
    case 'import':
      return importForm({ source: id });
    case 'github':
      return modal(
        '盘点 GitHub 公开仓库',
        field('公开用户名或个人主页', 'github-login', '', 'octocat') +
          '<p class="hint">只向 GitHub 公开接口提交用户名。分页读取公开仓库名称、说明、语言及 Fork 标志，生成本地 Markdown 快照。不会读取私有仓库、克隆代码或自动认定贡献。</p>',
        ack('github-save', '获取并保存快照'),
      );
    case 'github-save': {
      const r = await api('github', { login: value('github-login') });
      dialog.close();
      step.keyword = 'GitHub 公开仓库';
      step.folder = '';
      await refresh();
      return toast(
        '公开仓库 ' +
          r.count +
          ' 个，其中 ' +
          r.forks +
          ' 个 Fork' +
          (r.result === 'conflict' ? '，因有手改，另存为更新建议' : ''),
      );
    }
    case 'article': {
      if (value('raw')) throw Error('先保存当前正文或清空编辑区，避免覆盖已编辑内容。');
      const a = await api('article', { url: value('url') });
      if (!$('#article-status')) return;
      $('#raw').value = a.text;
      $('#imp-title').value = a.title;
      $('#url').value = a.url;
      $('#article-status').textContent = a.scope;
      $('#source').value = '自媒体账号 / 作品';
      return;
    }
    case 'split': {
      const f = formData();
      if (!f.text) throw Error('请先粘贴或选择一份含板块标题的简历。');
      return reviewSections(f, await api('split', { text: f.text }));
    }
    case 'split-back':
      return importForm(divided.form);
    case 'split-store': {
      const kept = divided.items.map((_, i) => i).filter((i) => checked('take-' + i));
      const attribution = (i) => {
        const choice = $('#owner-' + i)?.value;
        if (!choice) return {};
        if (choice.startsWith('draft-')) {
          const parentIndex = kept.indexOf(Number(choice.slice(6)));
          if (parentIndex < 0) throw Error('请重新选择第 ' + (i + 1) + ' 段的所属经历');
          return { parentIndex };
        }
        const parent = sourceCard(choice);
        if (!canOwnProject(parent)) throw Error('请重新核对所属经历');
        return { parent: { id: parent.id, rev: parent.rev } };
      };
      const items = divided.items.flatMap((d, i) =>
        checked('take-' + i)
          ? [
              {
                title: value('title-' + i),
                section: value('section-' + i),
                ...attribution(i),
                subtitle: value('subtitle-' + i),
                time: value('time-' + i),
                points: value('points-' + i)
                  .split('\n')
                  .map((p) => p.trim())
                  .filter(Boolean),
                text: value('origin-' + i),
              },
            ]
          : [],
      );
      const include = checked('split-include');
      const result = await api('sections', {
        items,
        title: divided.form.title,
        include,
        revision: state.revision,
      });
      dialog.close();
      divided = null;
      step.q = '';
      step.keyword = '';
      step.active = false;
      step.folder = '';
      step.view = include ? 'resume' : 'library';
      await refresh(false);
      toast(
        '新增 ' +
          result.created +
          ' 篇笔记，略过 ' +
          result.duplicates +
          ' 篇重复内容' +
          (result.pending ? '，另有 ' + result.pending + ' 项需核对所属经历后再勾选' : ''),
      );
      return;
    }
    case 'rules': {
      if (!value('raw')) throw Error('请先提供正文');
      const r = await api('suggest', { title: value('imp-title'), text: value('raw') });
      if (!value('imp-title')) $('#imp-title').value = r.title;
      $('#imp-points').value = r.points.join('\n');
      return;
    }
    case 'store': {
      const f = formData();
      if (!f.text && f.url) f.text = f.source + ' · ' + f.title;
      if (f.section && !f.points.length) throw Error('请添加至少一条求职要点，或选择只记笔记');
      const r = await api('note-add', {
        ...f,
        category: f.source,
        card: f.section
          ? { section: f.section, parent: f.parent, title: f.title, points: f.points }
          : null,
      });
      dialog.close();
      step.q = '';
      step.keyword = '';
      step.active = false;
      step.folder = '';
      if (f.source !== '项目记录') libraryView.reset();
      toast(r.created ? '已保存到收集箱' + (f.section ? '，等待勾选' : '') : '相同材料已收录');
      return refresh();
    }
    case 'ai-import': {
      const f = formData();
      return askAI(
        'knowledge',
        f.text,
        () => importForm(f),
        (r) =>
          importForm({
            ...f,
            title: r.title,
            points: r.points,
            text:
              f.text +
              '\n\n整理草稿\n' +
              r.summary +
              '\n' +
              r.points.join('\n') +
              '\n待核\n' +
              r.warnings.join('\n'),
          }),
      );
    }
    case 'ai-card': {
      const saved = cardFields(),
        original = pendingNote;
      const back = () => {
        editCard({ ...original, ...saved });
        pendingNote = original;
      };
      return askAI('resume', [saved.title, saved.subtitle, ...saved.points].join('\n'), back, (r) => {
        back();
        $('#card-points').value = r.points.join('\n');
      });
    }
    case 'ai-note':
      return draftNote('knowledge', pendingNote.text);
    case 'ai-back':
      return aiInput.back();
    case 'ai-go':
      return runAI();
    case 'ai-use':
      return aiInput.apply({
        ...aiInput.result,
        title: value('result-title'),
        summary: value('result-summary'),
        points: value('result-points').split('\n').filter(Boolean),
      });
    case 'ip-draft':
      return draftNote(
        'brand',
        state.cards
          .filter((c) => c.selected && ['个人简介', '个人作品'].includes(c.section))
          .flatMap((c) => c.points)
          .join('\n'),
      );
    case 'scan-ai':
      if (!displayedFiles.length) throw Error('先选择需要归类的候选材料');
      return draftNote(
        'knowledge',
        '请按主题整理这些候选文件名，不推断个人贡献。\n' +
          displayedFiles.map((x) => x.path.split(/[\\/]/).pop()).join('\n'),
      );
    case 'career-draft':
      return draftNote(
        'jobs',
        state.cards
          .filter((c) => c.selected)
          .map((c) => [c.title, ...c.points].join(' '))
          .join('\n') +
          '\n\n目标岗位\n' +
          state.jobList
            .filter((j) => !j.failed.length)
            .slice(0, 12)
            .map((x) => x.title + ' · ' + x.description)
            .join('\n'),
      );
    case 'folder':
    case 'projects':
    case 'reset-shelf':
    case 'method':
    case 'method-save':
      return libraryView.action(name, id);
    case 'proof': {
      const job = state.jobList.find((r) => r.id === id);
      const evidence = Object.entries(job.proof)
        .map(
          ([tag, items]) =>
            `<div class="advice"><h3>${esc(tag)}</h3><div class="row wrap mt">${items.map((x) => btn('note', x.title, 'file-text', 'linklike', x.id)).join('')}</div></div>`,
        )
        .join('');
      return modal(
        job.title,
        `<p class="copy">${esc(job.description)}</p><p class="hint">依据已勾选选材的关键词，未验证熟练程度。待补证据：${esc(job.gaps.join('、') || '暂无，仍需核实实际要求')}</p><div>${evidence}</div>`,
      );
    }
    case 'add-jobs':
      return addJobs();
    case 'job-web':
    case 'job-import': {
      if (name === 'job-web' && !value('job-url')) throw Error('请先提供公开页面');
      const r = await api(
        'jobs',
        name === 'job-web'
          ? { url: value('job-url') }
          : { text: value('job-text'), source: value('job-url') },
      );
      toast('新增 ' + r.added + ' 条，更新 ' + r.updated + ' 条');
      dialog.close();
      step.jobTerm = '';
      step.group = '';
      return refresh();
    }
    case 'report': {
      const r = await api('report');
      toast(r.status === 'conflict' ? '检测到手改，另存更新建议' : '岗位对照已保存到知识库');
      return;
    }
    case 'notion-config': {
      const n = state.notion;
      return modal(
        'Notion 单向备份',
        '<p class="hint">只读取所选页面及其子页。请在 Notion 开发者门户创建内部连接，授予读取内容权限，并在「Content access」中选择知识库根页面。</p>' +
          field('知识库根页面链接或 ID', 'notion-page', n.root, 'https://www.notion.so/…') +
          (n.mac
            ? '<label class="field">内部连接令牌 · 保存在本机钥匙串<input type="password" id="notion-token" autocomplete="off" spellcheck="false" maxlength="256" placeholder="输入连接令牌"></label>'
            : '') +
          '<p class="tiny">' +
          (n.env
            ? '已检测到 PKB_NOTION_TOKEN，令牌留空时使用环境变量。'
            : n.mac
              ? '也可在启动前设置 PKB_NOTION_TOKEN。'
              : '请先设置 PKB_NOTION_TOKEN 环境变量并重启服务。') +
          ' 正文按原文保存在本地，请妥善保管。断开后保留已有备份。</p>',
        (n.root ? btn('notion-remove', '断开连接', 'unlink', 'ghost compact') : '') +
          ack('notion-save', '验证并连接'),
      );
    }
    case 'notion-remove':
    case 'notion-save': {
      const input = $('#notion-token');
      const token = input?.value.trim();
      if (input) input.value = '';
      await api(
        'notion-config',
        name === 'notion-remove' ? { remove: true } : { page: value('notion-page'), token },
      );
      dialog.close();
      toast(name === 'notion-remove' ? '已断开，备份仍保留' : 'Notion 已连接');
      return refresh();
    }
    case 'settings':
      return settings();
    case 'settings-save': {
      const repoIds = state.settings.repoList.filter((x) => checked('repo-' + x.id)).map((x) => x.id);
      await api('settings', {
        roots: value('roots').split('\n'),
        interval: value('interval'),
        captureGit: checked('capture-git'),
        autoScan: checked('auto-scan'),
        repoIds,
        authors: value('authors'),
      });
      dialog.close();
      toast('来源已保存，可执行立即更新');
      return refresh();
    }
    case 'sync': {
      const b = $('[data-action=sync]');
      b.textContent = '正在更新…';
      try {
        const r = await api('sync');
        toast(
          r.errors.length
            ? '部分来源需核对'
            : r.notion
              ? 'Notion 已备份 ' + r.notion.pages + ' 页'
              : '已更新 · 新增 ' + r.added + ' 份候选，' + r.newActivity + ' 条活动',
        );
        await refresh();
      } finally {
        b.textContent = '立即更新';
      }
      return;
    }
    case 'prev':
    case 'next':
      step.offset = Math.max(0, step.offset + (name === 'next' ? 35 : -35));
      window.scrollTo(0, 0);
      return files();
    case 'read-file': {
      const f = displayedFiles.find((x) => x.id === id);
      return modal(
        '选择读取',
        `<div class="doc-body">${esc(f.path)}</div><p>只在本机提取该文件文字，核对后再保存。请确认有权读取该材料。</p>`,
        btn('close', '取消') + btn('extract', '提取正文', 'file-text', 'primary', id),
      );
    }
    case 'extract': {
      const r = await api('extract', { id });
      return importForm({
        source: '本地文件',
        title: r.draft.title,
        text: r.text,
        points: r.draft.points,
      });
    }
    case 'retry':
      return dirty ? save() : preparePDF();
    case 'whole-page':
      step.wholePage = !step.wholePage;
      step.zoom = 1;
      return renderDocument();
    case 'out':
    case 'in':
    case 'fit':
      step.wholePage = false;
      step.zoom =
        name === 'fit' ? 1 : Math.min(1.7, Math.max(0.25, step.zoom + (name === 'in' ? 0.1 : -0.1)));
      return renderDocument();
    case 'download': {
      if (!pdfData || !count() || dirty || (state.profile.onePage && pdfDoc?.numPages !== 1)) return;
      if (desktop) {
        const saved = await desktop.savePdf(currentPDF);
        if (saved) toast('已保存当前预览的 PDF');
        return;
      }
      const url = URL.createObjectURL(pdfData);
      const a = document.createElement('a');
      a.href = url;
      a.download = (state.profile.name || '个人') + '-求职简历.pdf';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      return;
    }
  }
}
document.addEventListener('click', async (e) => {
  const link = e.target.closest('a[href]');
  if (desktop && link) {
    e.preventDefault();
    if (e.isTrusted) desktop.link(link.href).catch(fail);
    return;
  }
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const { view, action: name, id } = b.dataset;
  if (!view && !name) return;
  b.disabled = true;
  try {
    if (view) {
      if (!state) await startup;
      if (!state) throw Error('请用本次启动的链接打开');
      if (dirty) await saveSerial;
      if (dirty) throw Error('请先处理简历保存冲突，再切换页面。');
      step.view = view;
      libraryView.reset();
      window.scrollTo(0, 0);
      await refresh(false);
    } else await action(name, id);
  } catch (err) {
    fail(err);
  } finally {
    b.disabled = false;
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'findMaterial') {
    step.q = e.target.value;
    materials();
  }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.card) {
    const c = sourceCard(el.dataset.card);
    c.selected = el.checked;
    materials();
    save().catch(() => {});
  }
  if (el.id === 'accent' && $('#layout')) $('#layout').dataset.tone = el.value;
  if (el.id === 'quick-size') {
    state.profile.fontSize = Number(el.value);
    save().catch(() => {});
  }
  if (el.id === 'chosen') {
    step.active = el.checked;
    materials();
  }
});
window.addEventListener('beforeunload', (e) => {
  if (dirty || (desktop && dialog.open && dialogChanged)) {
    e.preventDefault();
    e.returnValue = '';
  }
});
async function desktopOptions() {
  const info = (nativeInfo = await desktop.info());
  modal(
    '本机设置',
    `
  <section class="native-section"><div class="between wrap"><h3>${esc(info.name)}</h3>${badge(info.demo ? '独立示例' : '本地知识库', 'green')}</div>
  <p class="native-path">${esc(info.dir)}</p><div class="row wrap">
  ${btn('show-folder', info.platform === 'macOS' ? '在访达中显示' : '在资源管理器中显示', 'folder-open', 'outline compact')}
  ${btn('switch-book', '切换知识库', 'arrow-left-right', 'ghost compact')}${btn('transfer', '导出迁移文件', 'package-open', 'ghost compact')}</div></section>
  <section class="native-section"><div class="between wrap"><h3>Codex CLI</h3>${badge(state.model.version, state.model.available ? 'green' : '')}</div>
  ${info.cli ? '<p class="native-path">' + esc(info.cli) + '</p>' : ''}
  <p class="quiet mt">选择已安装的原生可执行文件。模型服务可能联网，每次处理前都会显示待发送的文字。</p>
  <div class="row mt">${btn('select-cli', state.model.available ? '更换 Codex CLI' : '选择 Codex CLI', 'terminal', 'outline compact')}</div></section>
  <p class="tiny">个人知识库agent　${esc(info.version)} · ${esc(info.platform)} ${esc(info.arch)}　|　退出应用后暂停定期更新</p>`,
  );
}
async function connectDesktop() {
  const info = (nativeInfo = await desktop.info());
  document.body.classList.add('desktop');
  const slot = $('#private');
  slot.innerHTML = `<button class="library-picker" data-action="desktop" title="本机设置与切换知识库" aria-label="本机设置与切换知识库">${ic(info.demo ? 'flask-conical' : 'folder-lock')}<span>${esc(info.name)}</span>${ic('chevron-down')}</button>`;
  desktop.onMenu((command) => {
    if (!state || dialog.open) return;
    if (command === 'chooser') return action('switch-book').catch(fail);
    if (command === 'folder') return desktop.folder().catch(fail);
    if (/^view-[0-5]$/.test(command))
      return document.querySelectorAll('#nav button')[Number(command.at(-1))].click();
    if (command === 'download') {
      const control = $('[data-action="download"]');
      if (!control || control.disabled) return toast('请先在简历工作台确认 PDF 已生成');
      return control.click();
    }
    if (['help', 'import', 'desktop'].includes(command)) action(command, '').catch(fail);
  });
  dialog.addEventListener('input', () => {
    dialogChanged = true;
  });
  dialog.addEventListener('close', () => {
    const el = $('#lab-key');
    if (el) el.value = '';
  });
}
const ui = {
  $,
  main,
  dialog,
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
  checked,
  check,
  href,
  fileData,
  refresh,
  get: () => state,
  openNote,
};
const workspace = workspaceUi(ui, renderDocument);
const libraryView = libraryUi(ui, workspace),
  reach = reachUi(ui);
icons();
const startup = (async () => {
  if (desktop) await connectDesktop();
  await refresh();
})().catch((e) => {
  main.innerHTML = empty('个人知识库agent', e.message);
});
