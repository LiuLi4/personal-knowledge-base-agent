// Only headings printed by resumeHTML may supply evidence for a job. The private
// titles of inline notes, contact details and the desired role are not evidence.
const inline = (card) => ['个人简介', '专业技能'].includes(card.section);
const headings = (card) => (inline(card) ? [] : [card.title, card.subtitle, card.time]);
const placeholder =
  /待(?:补充|填写|完善|确认)|请填写|某某公司|X{2,}(?:公司|大学|项目|%|年|月)|\b(?:TODO|TBD|XXX+)\b|@example\.(?:com|org|net)\b/i;
const sensitive =
  /(?:^|\D)(?:1[3-9]\d(?:[- ]?\d{4}){2}|\d{17}[\dX])(?!\d)|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|file:\/\/|\/(?:Users|home)\/|[a-z]:\\Users\\|(?:token|password|api[_-]?key)\s*[:=]\s*\S+/i;
const safeTitle = (card) => (sensitive.test(card.title) ? '标题含疑似私人信息' : card.title);
const spelling = [
  [/\b(?:Pyhton|Pythno|Phyton)\b/i, 'Python'],
  [/\b(?:Javscript|Javascritp)\b/i, 'JavaScript'],
  [/\b(?:Typescipt|Typscript)\b/i, 'TypeScript'],
  [/\b(?:Kubernets|Kuberentes)\b/i, 'Kubernetes'],
  [/\b(?:Githbu|Githuib)\b/i, 'GitHub'],
];
// A version number or a year by itself is not an outcome. A deliverable can
// support a claim even when the author has no reliable measurements.
const outcome =
  /\d(?:[.,]\d+)?\s*(?:%|％|倍|人|项|个|条|次|家|款|套|份|天|周|小时|分钟|秒|毫秒|万元|万|ms\b|QPS\b)|上线|落地|交付|验收|发布|开源|采纳|合并|复现|奖|专利|报告|文档|原型|案例|演示|https?:\/\//i;

function dateInfo(time) {
  const tokens = [
    ...time.matchAll(/(?<!\d)((?:19|20)\d{2})(?:\s*([./年-])\s*(\d{1,2})(?!\d)月?)?(?!\d)/gu),
  ];
  if (!tokens.length) return {};
  if (tokens.some(([, , , month]) => month && (+month < 1 || +month > 12))) {
    return { error: '月份超出 1 至 12 的范围，请核对原始记录。' };
  }
  const [start, end] = tokens;
  if (
    tokens.length === 2 &&
    /^年?\s*[-–—~～至到]\s*$/.test(time.slice(start.index + start[0].length, end.index))
  ) {
    if (+start[1] > +end[1] || (start[1] === end[1] && +start[3] > +end[3])) {
      return { error: '结束时间早于开始时间，请核对先后顺序。' };
    }
  }
  return { styles: tokens.map((token) => token[2]).filter(Boolean) };
}

function review(profile, cards) {
  const issues = [],
    seen = new Map();
  let dateStyle;
  function checkText(text, add) {
    if (sensitive.test(text))
      add('privacy', '可能含私人信息', '检查联系方式、证件号、本机路径或密钥，分享前按需移除。');
    if (placeholder.test(text))
      add('placeholder', '疑似占位文字', '核对未填项，替换示例或移除暂时无法确认的内容。');
    for (const [pattern, word] of spelling) {
      if (pattern.test(text)) add('spelling', '请核对拼写', '这里是否想写「' + word + '」？');
    }
  }
  const basic = (kind, title, advice) => issues.push({ kind, title, advice, where: '基本信息' });
  checkText([profile.name, profile.role, profile.city].join('\n'), basic);
  if (profile.showContact) {
    const { phone, email, site } = profile;
    if (placeholder.test([phone, email, site].join('\n')))
      basic('placeholder', '疑似示例联系方式', '请核对电话、邮箱和作品集。');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      basic('email', '邮箱格式可疑', '检查空格、@ 和域名。');
    if (sensitive.test(site))
      basic('privacy', '核对作品集链接', '请确认链接不含私人信息、本机路径或密钥。');
  }
  for (const card of cards) {
    const where = card.section + ' · ' + safeTitle(card);
    const add = (kind, title, advice, point) =>
      issues.push({
        kind,
        title,
        advice,
        id: card.id,
        where: point ? where + ' · 第 ' + point + ' 条' : where,
      });
    if (!inline(card)) {
      checkText(headings(card).join('\n'), add);
      if (!card.time && ['工作经历', '教育经历', '实习经历'].includes(card.section)) {
        add('time', '未填起止时间', '如果日期可确认，补充起止年月会更清楚。');
      }
      const { error, styles = [] } = dateInfo(card.time || '');
      if (error) add('time', '请核对日期', error);
      dateStyle ??= styles[0];
      if (styles.some((style) => style !== dateStyle))
        add('style', '日期写法不一致', '统一年月分隔符，例如 2024.06 至今。');
    }
    card.points.forEach((point, index) => {
      const n = index + 1;
      checkText(point, (kind, title, advice) => add(kind, title, advice, n));
      const normalized = point
        .normalize('NFKC')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[。.！!；;]+$/, '');
      if (normalized.length >= 8) {
        if (seen.has(normalized))
          add(
            'duplicate',
            '要点重复',
            '与' + seen.get(normalized) + '内容相同，可合并或突出各自贡献。',
            n,
          );
        else seen.set(normalized, '「' + safeTitle(card) + '」第 ' + n + ' 条');
      }
      const length = Array.from(point).length;
      if (length > 100)
        add('length', '要点较长', '这一条有 ' + length + ' 个字符。可拆成两条，优先保留行动和结果。', n);
    });
    const text = card.points.join('\n');
    if (
      ['工作经历', '实习经历', '项目经历'].includes(card.section) &&
      /负责|参与|协助|提升|优化|改善/.test(text) &&
      !outcome.test(text)
    ) {
      add(
        'outcome',
        '可补充具体成果',
        '如有记录，可写交付物、验证方式或真实的前后变化。没有数据时无需估算。',
      );
    }
  }
  return issues;
}

// Keep the shared jobs vocabulary. Check specific tool names too, so matching
// a broad category such as 容器 never conceals an absent Docker mention.
const tools =
  /\b(?:Docker|Kubernetes|K8s|Vue|React|Angular|JavaScript|Rust|Swift|Kotlin|MySQL|PostgreSQL|MongoDB|GitHub|GitLab|Git|Linux|Figma|Obsidian|Notion|Excel|Tableau|Power BI|Pandas|PyTorch|TensorFlow|LangChain|MCP|VS Code)\b/gi;
function labels(text, tagsFor) {
  const result = new Map();
  for (const label of [...tagsFor(text), ...(text.match(tools) || [])]) {
    const name = /^k8s$/i.test(label) ? 'Kubernetes' : label;
    result.set(name.toLowerCase(), name);
  }
  return result;
}

export function resumeCheck({ cards, profile }, placement, tagsFor) {
  const { ordered, included, blocked } = placement(cards, profile);
  const selected = ordered.filter(included);
  const visible =
    profile.showContact === true && [profile.phone, profile.email, profile.site].some(Boolean);
  let sources;
  function compare(text) {
    const terms = labels(text, tagsFor);
    if (!sources) {
      sources = new Map();
      for (const card of ordered) {
        if (card.stale || blocked.has(card)) continue;
        const labelsInCard = labels([...headings(card), ...card.points].join('\n'), tagsFor);
        for (const key of labelsInCard.keys()) {
          if (!sources.has(key)) sources.set(key, { current: [], available: [] });
          sources.get(key)[included(card) ? 'current' : 'available'].push(card);
        }
      }
    }
    const current = [],
      available = [],
      missing = [];
    for (const [key, label] of terms) {
      const found = sources.get(key);
      if (found?.current.length) current.push({ label, cards: found.current });
      else if (found?.available.length) available.push({ label, cards: found.available });
      else missing.push(label);
    }
    return { current, available, missing };
  }
  return {
    issues: review(profile, selected),
    count: selected.length,
    points: selected.reduce((sum, card) => sum + card.points.length, 0),
    visible,
    compare,
  };
}

// "Edit" delegates to the studio's existing actions, preserving its revision,
// validation and project-parent checks. The temporary JD stays in this dialog.
export function openResumeCheck({ state, modal, placement, btn, esc, tagsFor }) {
  const report = resumeCheck(state, placement, tagsFor);
  const jobs = state.jobList || [];
  const edit = (id) =>
    id
      ? btn('edit-card', '编辑选材', '', 'outline compact', id)
      : btn('profile', '基本信息', '', 'outline compact');
  const issue = ({ title, advice, where, id }) => `
    <li class="rc-row"><div><strong>${esc(title)}</strong><div class="tiny">${esc(where)}</div>
    <p>${esc(advice)}</p></div>${edit(id)}</li>`;
  const select = jobs.length
    ? `<label class="field">对照来源
    <select id="rc-job"><option value="">临时粘贴岗位描述</option>
    ${jobs.map((job, index) => `<option value="${index}">${esc([job.title, job.company, job.city].filter(Boolean).join(' · '))}</option>`).join('')}</select>
    </label>`
    : '';
  modal(
    '简历检查',
    `<div class="resume-check">
    <div class="rc-switch" role="group" aria-label="检查方式">
      <button type="button" aria-pressed="true" aria-controls="rc-content">内容检查 · ${report.issues.length}</button>
      <button type="button" aria-pressed="false" aria-controls="rc-match">岗位对照</button>
    </div>
    <section id="rc-content">
      <div class="rc-row">
        <div><strong>当前简历 · ${report.count} 项选材 · ${report.points} 条要点</strong>
          <p>${report.visible ? '已显示填写的联系方式或作品集，公开分享前请核对。' : '页眉未显示电话、邮箱或作品集。'}</p>
        </div>${edit()}
      </div>
      ${report.count ? '' : '<p class="hint">尚无正文，请先勾选要加入简历的材料。</p>'}
      ${
        report.issues.length
          ? '<ul>' + report.issues.map(issue).join('') + '</ul>'
          : report.count
            ? '<p class="hint">暂未发现常见问题。提交前请核对经历、数据和专有名词。</p>'
            : ''
      }
      <p class="tiny">本机规则检查重复、日期、长度、占位符、常见技术词拼写和隐私线索。建议仅供核对。</p>
    </section>
    <section id="rc-match" hidden>
      ${select}
      <label class="field" id="rc-paste">岗位描述
        <textarea id="rc-jd" rows="4" maxlength="12000" spellcheck="false" autocomplete="off"
          placeholder="例如，负责使用 Python 和 Docker 部署模型服务，熟悉向量检索"></textarea>
      </label>
      <p class="tiny">只在本机对照。临时文字不会保存，关闭检查或进入编辑后清除。</p>
      <div id="rc-results" aria-live="polite"></div>
    </section>
  </div>`,
  );
  const root = document.querySelector('#dialog .resume-check');
  const tabs = root.querySelectorAll('.rc-switch button');
  for (const tab of tabs) {
    tab.onclick = () => {
      for (const other of tabs) {
        const active = tab === other;
        other.setAttribute('aria-pressed', String(active));
        root.querySelector('#' + other.getAttribute('aria-controls')).hidden = !active;
      }
    };
  }
  const picker = root.querySelector('#rc-job');
  const jd = root.querySelector('#rc-jd');
  const output = root.querySelector('#rc-results');
  const chips = (terms, css = '') =>
    `<div class="rc-chips">${terms
      .map((name) => `<span class="badge ${css}">${esc(name)}</span>`)
      .join('')}</div>`;
  const sources = (terms) => {
    const grouped = new Map();
    for (const { label, cards } of terms) {
      for (const card of cards) {
        if (!grouped.has(card)) grouped.set(card, []);
        grouped.get(card).push(label);
      }
    }
    return [...grouped]
      .map(
        ([card, names]) => `<div class="rc-row">
      <div><strong>${esc(safeTitle(card))}</strong><p>${esc(names.join('、'))}</p></div>${edit(card.id)}
    </div>`,
      )
      .join('');
  };
  function update() {
    const job = picker?.value ? jobs[Number(picker.value)] : null;
    root.querySelector('#rc-paste').hidden = Boolean(job);
    const text = job ? job.title + '\n' + job.description : jd.value.trim();
    if (!text) {
      output.replaceChildren();
      return;
    }
    const { current, available, missing } = report.compare(text);
    if (!current.length && !available.length && !missing.length) {
      output.innerHTML = '<p class="hint">未识别出词典中的技能或工具。请对照岗位原文核实要求。</p>';
      return;
    }
    output.innerHTML = `<p class="rc-summary">简历提及 ${current.length} 项 · 未选材料提及 ${available.length} 项 · 未找到 ${missing.length} 项</p>
      ${missing.length ? '<h3>待核实的关键词</h3>' + chips(missing, 'orange') : ''}
      ${available.length ? '<h3>可核对的未选材料</h3>' + sources(available) : ''}
      ${
        current.length
          ? '<h3>简历已提及</h3>' +
            chips(
              current.map((entry) => entry.label),
              'green',
            ) +
            '<details><summary>查看对应选材</summary>' +
            sources(current) +
            '</details>'
          : ''
      }
      <p class="tiny">按技能类别和工具名称查找选材，未判断熟练程度。请核实原始记录后再补充经历。</p>`;
  }
  if (picker) picker.onchange = update;
  jd.oninput = update;
  // The desktop shell tracks edits in this shared modal. A temporary comparison
  // is not a change to the résumé and should not trigger its unsaved-edit alert.
  root.addEventListener('input', (event) => event.stopPropagation());
  const dialog = root.closest('dialog');
  function clearComparison() {
    jd.value = '';
    output.replaceChildren();
    dialog.removeEventListener('close', clearComparison);
  }
  dialog.addEventListener('close', clearComparison);
  root.addEventListener('click', (event) => {
    // The studio replaces modal contents without firing a dialog close event.
    if (event.target.closest('button[data-action]')) clearComparison();
  });
}
