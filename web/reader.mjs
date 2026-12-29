import { Lexer } from '/marked.js';

// Only emit our own HTML. Markdown and retrieved sites cannot inject DOM attributes,
// load remote images, or pass arbitrary URIs to the desktop bridge.
const escape = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
function decode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return '';
  }
}
function relative(base, href) {
  const parts = base.split('/').slice(0, -1);
  if (!href || href.startsWith('/') || /[\\:\0]/.test(href)) return;
  for (const part of href.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/').normalize('NFC');
}
function outward(s) {
  if (!/^https:\/\//i.test(s)) return;
  try {
    const u = new URL(s);
    if (!u.username && !u.password && !u.port && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname))
      return u.href;
  } catch {}
}
export function readMarkdown(note, notes, preview = false) {
  const index = new Map(notes.map((x) => [x.rel.normalize('NFC'), x.id]));
  const outline = [];
  let first = true;
  const plain = () => ({
    html: '<pre class="md-fallback">' + escape(note.text || note.markdown) + '</pre>',
    outline: [],
  });
  function tokens(ts, depth = 0) {
    if (depth > 18) throw Error('nested');
    return (ts || [])
      .map((t) => {
        const content = () => (t.tokens ? tokens(t.tokens, depth + 1) : escape(t.text));
        switch (t.type) {
          case 'space':
            return '';
          case 'br':
            return '<br>';
          case 'hr':
            return '<hr>';
          case 'text':
          case 'escape':
            return content();
          case 'paragraph':
            return '<p>' + content() + '</p>';
          case 'heading': {
            if (first && t.depth === 1 && t.text === note.title) {
              first = false;
              return '';
            }
            first = false;
            const level = Math.min(5, Math.max(2, t.depth));
            const id = 'md-sec-' + outline.length;
            outline.push({ id, level, label: t.text.replace(/\*{2}|\x60/g, '') });
            return `<h${level} id="${id}">${content()}</h${level}>`;
          }
          case 'strong':
            return '<strong>' + content() + '</strong>';
          case 'em':
            return '<em>' + content() + '</em>';
          case 'del':
            return '<del>' + content() + '</del>';
          case 'code':
            return '<pre><code>' + escape(t.text) + '</code></pre>';
          case 'codespan':
            return '<code>' + escape(t.text) + '</code>';
          case 'blockquote':
            return '<blockquote>' + content() + '</blockquote>';
          case 'checkbox':
            return `<span class="md-box">${t.checked ? '☑' : '☐'}</span> `;
          case 'list': {
            const name = t.ordered ? 'ol' : 'ul',
              start = t.ordered && Number.isInteger(t.start) ? ' start="' + t.start + '"' : '';
            return (
              '<' +
              name +
              start +
              '>' +
              t.items.map((x) => '<li>' + tokens(x.tokens, depth + 1) + '</li>').join('') +
              '</' +
              name +
              '>'
            );
          }
          case 'table': {
            const row = (list, cell) =>
              '<tr>' +
              list
                .map((x) => '<' + cell + '>' + tokens(x.tokens, depth + 1) + '</' + cell + '>')
                .join('') +
              '</tr>';
            return (
              '<div class="md-table"><table><thead>' +
              row(t.header, 'th') +
              '</thead><tbody>' +
              t.rows.map((r) => row(r, 'td')).join('') +
              '</tbody></table></div>'
            );
          }
          case 'link': {
            const label = content() || escape(t.href);
            if (preview) return label;
            const href = outward(t.href);
            if (href)
              return `<a target="_blank" rel="noreferrer noopener" href="${escape(href)}">${label} ↗</a>`;
            if (t.href === 'local:original' || t.href.startsWith('http://'))
              return `<span class="md-original" title="在 Obsidian 中打开原笔记查看链接">${label}</span>`;
            const [file, fragment] = t.href.split('#');
            if (!file && fragment)
              return `<button class="md-link" data-action="anchor" data-id="${escape(decode(fragment))}">${label}</button>`;
            const id = index.get(relative(note.rel || '', decode(file)));
            return id
              ? `<button class="md-link" data-action="follow" data-id="${escape(id)}">${label}</button>`
              : label;
          }
          case 'image': {
            const src = note.images?.[decode(t.href)];
            const caption = escape(t.text || '图片');
            return typeof src === 'string' &&
              /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(src)
              ? `<figure><img loading="lazy" src="${src}" alt="${caption}"><figcaption>${caption}</figcaption></figure>`
              : `<span class="md-caption">〔${caption} · 在原笔记查看〕</span>`;
          }
          default:
            return escape(t.raw);
        }
      })
      .join('');
  }
  try {
    if (!note.markdown || note.markdown.length > 350000) return plain();
    const html = tokens(Lexer.lex(note.markdown, { gfm: true, breaks: true }));
    return { html, outline };
  } catch {
    return plain();
  }
}
export function readerBody(n, notes) {
  const { html, outline } = readMarkdown(n, notes);
  const chapters = outline.filter((x) => x.level === 2);
  const items = chapters.length < 2 ? outline.filter((x) => x.level <= 3) : chapters;
  const toc =
    items.length > 1
      ? `<aside class="reader-toc"><h3>本篇目录</h3>${items.map((x) => `<button data-action="chapter" data-id="${x.id}">${escape(x.label)}</button>`).join('')}</aside>`
      : '';
  return `<div class="reader-meta"><span>${escape(
    n.rel
      .split('/')
      .slice(0, -1)
      .map((part) => (n.notionId ? part.replace(/ · [a-f0-9]{12}$/, '') : part))
      .join(' / ') || '知识库',
  )}</span>${n.markdown?.includes('](local:original)') ? '<small>原件链接请在 Obsidian 中打开</small>' : ''}</div>
  <div class="reader-layout ${toc ? 'with-toc' : ''}">${toc}<article class="doc-body markdown">${html}</article></div>`;
}
