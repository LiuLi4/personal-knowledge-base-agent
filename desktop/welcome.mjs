const api = window.pkbDesktop;
const $ = (s) => document.querySelector(s),
  notice = $('#notice'),
  dialog = $('dialog');
let working = false;
function say(text, busy = false) {
  notice.textContent = text;
  notice.toggleAttribute('data-ok', busy);
}
async function launch(type, id) {
  if (working) return;
  working = true;
  const buttons = document.querySelectorAll('button');
  buttons.forEach((b) => (b.disabled = true));
  say(type === 'demo' ? '正在准备独立示例…' : '正在打开知识库…', true);
  try {
    await api.open(type, id);
    say('');
  } catch (e) {
    say(e.message);
  } finally {
    working = false;
    buttons.forEach((b) => (b.disabled = false));
  }
}
async function render() {
  const { version, platform, arch, problem, recent } = await api.info();
  $('#version').textContent = platform + ' · ' + arch + '　' + version;
  if (problem) say(problem);
  if (recent.length) $('#recent').hidden = false;
  for (const item of recent) {
    const button = document.createElement('button');
    button.dataset.op = 'recent';
    button.dataset.id = item.id;
    button.title = item.dir;
    button.innerHTML =
      '<i data-lucide="folder"></i><div><b></b><span></span></div><i data-lucide="chevron-right"></i>';
    button.querySelector('b').textContent = item.name;
    button.querySelector('span').textContent = item.dir;
    $('#items').append(button);
  }
  window.lucide?.createIcons();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-op]');
  if (!b || working) return;
  const { op, id } = b.dataset;
  if (op === 'new') {
    dialog.showModal();
    $('#name').select();
    return;
  }
  launch(op, id);
});
$('#cancel').onclick = () => dialog.close();
$('#form').onsubmit = (e) => {
  e.preventDefault();
  dialog.close();
  launch('create', $('#name').value);
};
api.onMenu((command) => {
  if (command === 'chooser' && !dialog.open) launch('open');
});
render().catch((e) => say(e.message));
