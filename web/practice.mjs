const hints = {
  study: ['组织名 / 仓库名', '例如，索引是何时更新的？', '读了哪段代码、如何复现、哪些做法值得借鉴？'],
  project: [
    '项目或实验名称',
    '例如，离线检索能否达到预期？',
    '记录原型、实验条件和实际结果，保留失败的尝试。',
  ],
  tool: ['软件名称', '例如，批量处理会议录音', '从哪个菜单进入？依次怎么配置？遇到了什么问题？'],
};

export function practiceUi(ui) {
  const { $, field, area, select, modal, ack, get, value, api } = ui;
  let current;
  function form(name, id, scope) {
    const { notes, practiceTypes: types, settings } = get();
    const source = name === 'practice-github' ? id : '';
    current =
      name === 'practice-edit'
        ? notes.find((n) => n.id === id && n.practice)
        : source &&
          notes.find(
            (n) => n.practice?.kind === 'study' && n.practice.url.toLowerCase() === source.toLowerCase(),
          );
    if (name === 'practice-edit' && !current) throw Error('请重新加载实践笔记');
    const info = current?.practice;
    const kind = info?.kind || (source ? 'study' : scope || 'study');
    const options = Object.entries(types).map(([k, t]) => [k, t.label]);
    modal(
      current ? '更新进展 · ' + current.title : '记实践',
      `<div class="practice-editor stack">
      <div class="formgrid">
        <label class="field">实践类型${select('practice-kind', options, kind)}</label>
        <label class="field" id="practice-stage-wrap"></label>
      </div>
      ${current ? '' : `<div class="formgrid" id="practice-name-wrap">${field('名称', 'practice-title', source.replace(/^https:\/\/github\.com\//i, '').replace(/\/$/, ''))}<div id="practice-name-source" style="min-width:0"></div></div>`}
      <div class="formgrid">
        ${field('版本或提交号', 'practice-version', info?.version, '如 v2.0 或 commit ID')}
        ${field('来源链接', 'practice-url', info?.url || source, 'https://…', 'url')}
      </div>
      ${field('', 'practice-focus') + area('', 'practice-detail', '', '', 4)}
      <div id="practice-keys">${area('快捷键或命令', 'practice-shortcut', '', '如 ⌘ + K', 2)}</div>
      <details id="practice-code"><summary>记录开源贡献 · 仅在实际提交后填写</summary>${field('本人提交的内容', 'practice-contribution', '', '阅读和 Fork 只记为学习，声明贡献需附证据')}</details>
      <div class="formgrid">
        ${field('验证与证据', 'practice-evidence', '', 'PR 链接、测试结果或笔记位置')}
        ${field('下一步', 'practice-next', '', '下次要解决的问题')}
      </div>
      <p class="hint" id="practice-path"></p></div>`,
      ack('practice-save', current ? '追加进展' : '保存实践', 'book-check'),
    );
    const picker = $('#practice-kind');
    picker.disabled = !!current;
    const label = (id, name, placeholder) => {
      const control = $('#' + id);
      control.placeholder = placeholder;
      control.parentElement.replaceChildren(name, control);
    };
    function nameOptions(code) {
      const holder = $('#practice-name-source');
      const title = $('#practice-title');
      const choices = (label, values) => {
        holder.innerHTML = `<label class="field">${label}${select('practice-name-choice', [['', '选择后仅填入名称'], ...values], '')}</label>`;
        $('#practice-name-choice').onchange = (event) => {
          if (!event.target.value) return;
          title.value = event.target.value;
          event.target.value = '';
          title.dispatchEvent(new Event('input', { bubbles: true }));
        };
      };
      if (code !== 'tool') {
        const names = [
          ...new Set(
            (settings.repoList || []).map((r) => r.name).filter((s) => s && !/[\\/\r\n]/.test(s)),
          ),
        ].sort((a, b) => a.localeCompare(b, 'zh-CN'));
        holder.replaceChildren();
        holder.hidden = !names.length;
        title.parentElement.classList.toggle('full', !names.length);
        if (names.length) choices('已盘点的仓库', names);
        return;
      }
      title.parentElement.classList.remove('full');
      holder.hidden = false;
      holder.innerHTML =
        '<div class="stack" style="gap:6px"><span class="tiny">仅查看软件名称，不读取使用记录</span><button type="button" class="outline" id="practice-local-apps">从本机选择</button></div>';
      const button = $('#practice-local-apps');
      button.onclick = async () => {
        button.disabled = true;
        button.textContent = '正在读取软件名称…';
        let names;
        try {
          ({ names } = await api('practice-apps'));
        } catch {
          names = [];
        }
        if (!button.isConnected || !button.closest('dialog')?.open || picker.value !== 'tool') return;
        if (names?.length) {
          choices('本机软件', names);
          holder
            .closest('dialog')
            .addEventListener('close', () => holder.replaceChildren(), { once: true });
        } else {
          holder.innerHTML = '<span class="tiny" role="status">没有可选软件，请手动填写名称。</span>';
          title.focus();
        }
      };
    }
    const show = () => {
      const code = picker.value,
        type = types[code];
      const [title, focus, detail] = hints[code];
      if (!current) {
        $('#practice-title').placeholder = title;
        nameOptions(code);
      }
      const stages =
        current && !type.stages.includes(current.status)
          ? [
              [current.status, current.status ? current.status + '（原笔记）' : '请选择阶段'],
              ...type.stages,
            ]
          : type.stages;
      $('#practice-stage-wrap').innerHTML =
        '当前阶段' + select('practice-stage', stages, current?.status);
      label('practice-focus', type.focus, focus);
      label('practice-detail', type.detail, detail);
      $('#practice-keys').hidden = code !== 'tool';
      $('#practice-code').hidden = code !== 'study';
      $('#practice-path').textContent = current
        ? '将进展添加到原笔记顶部，保留历史、手写内容和原有选材。'
        : '存入「' + type.folder + '」。仅记录实践，之后可从笔记中手动提取简历选材。';
    };
    picker.onchange = show;
    show();
    $(current ? '#practice-detail' : '#practice-title').focus();
  }
  async function save() {
    const fields = [
      'kind',
      'title',
      'stage',
      'version',
      'url',
      'focus',
      'detail',
      'shortcut',
      'contribution',
      'evidence',
      'next',
    ];
    const data = Object.fromEntries(fields.map((k) => [k, value('practice-' + k)]));
    for (const k of ['detail', 'shortcut']) data[k] = $('#practice-' + k).value;
    const result = await api('practice-save', { ...data, id: current?.id, revision: current?.revision });
    return { ...result, kind: data.kind, updated: !!current };
  }
  return { form, save };
}
