// No browser evaluation, scripts, stylesheets or subresource requests.
import { parse } from 'parse5';
import { SaxesParser } from 'saxes';
import { assert } from './base.mjs';

export const attr = (n, key) => n?.attrs?.find((x) => x.name === key)?.value || '';
const block = new Set([
  'br',
  'p',
  'div',
  'section',
  'li',
  'tr',
  'article',
  'header',
  'h1',
  'h2',
  'h3',
  'h4',
  'hr',
]);
const hidden = new Set([
  'iframe',
  'style',
  'template',
  'noscript',
  'svg',
  'form',
  'object',
  'video',
  'audio',
  'script',
]);
export function dom(text) {
  assert(text.length <= 3000000, 'HTML 文件过大');
  return parse(text, { scriptingEnabled: false });
}
function* walk(root, includeScripts = false) {
  if (!root) return;
  const stack = [root];
  let count = 0;
  while (stack.length) {
    const n = stack.pop();
    assert(++count < 300000, 'HTML 节点过多');
    if (hidden.has(n.tagName) && !(includeScripts && n.tagName === 'script')) continue;
    yield n;
    if (n.childNodes) for (let i = n.childNodes.length - 1; i >= 0; i--) stack.push(n.childNodes[i]);
  }
}
export function nodes(root, tokens, limit = 1) {
  const found = [];
  for (const x of walk(root, tokens.includes('script'))) {
    if (!x.tagName) continue;
    const classes = attr(x, 'class').split(/\s+/);
    if (tokens.some((t) => (t[0] === '.' ? classes.includes(t.slice(1)) : x.tagName === t))) {
      found.push(x);
      if (found.length >= limit) break;
    }
  }
  return found;
}
export function content(root) {
  const strings = [];
  for (const n of walk(root)) {
    if (block.has(n.tagName)) strings.push('\n');
    if (n.nodeName === '#text') strings.push(n.value);
  }
  return strings
    .join('')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n/g, '\n')
    .trim();
}
export const firstText = (node, ...selectors) => content(nodes(node, selectors)[0]);
export function visibleText(raw) {
  if (!raw.includes('<')) return raw;
  const root = dom(raw);
  return content(nodes(root, ['body'])[0] || root);
}
export function officeText(raw) {
  const parser = new SaxesParser();
  const out = [];
  let writing = false;
  parser.on('doctype', () => {
    throw Error('不支持含 DTD 的 Office 文档');
  });
  parser.on('opentag', (x) => {
    writing = x.name === 'w:t' || x.name === 'a:t';
  });
  parser.on('text', (s) => {
    if (writing) out.push(s);
  });
  parser.on('closetag', (x) => {
    if (x.name === 'w:p' || x.name === 'a:p') out.push('\n');
    writing = false;
  });
  parser.write(raw).close();
  return out.join('');
}
