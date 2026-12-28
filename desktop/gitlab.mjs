import { assert, hash, locked } from '../lib/base.mjs';
import { gitlabToken } from '../lib/sync.mjs';

export function parseBinding(input) {
  let url;
  try {
    url = new URL(String(input.url).trim());
  } catch {
    throw Error('请填写完整的 GitLab HTTPS 实例地址');
  }
  const projects = [
    ...new Set(
      String(input.projects || '')
        .split(/[\s,，]+/)
        .filter(Boolean),
    ),
  ];
  assert(
    url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.href.length < 2048 &&
      /^\/(?:[\w.-]+\/)*[\w.-]*$/.test(url.pathname) &&
      !url.pathname.includes('..') &&
      !/\/api\/v\d+(?:\/|$)/i.test(url.pathname),
    '请使用可信的 GitLab 实例根地址，不能包含账号、参数或 API 路径',
  );
  assert(
    projects.length &&
      projects.length <= 50 &&
      projects.every(
        (p) =>
          /^\d+$/.test(p) ||
          (/^[\w.-]+(?:\/[\w.-]+)+$/.test(p) &&
            p.split('/').every((part) => part !== '.' && !part.includes('..'))),
      ),
    '请指定 1 到 50 个项目 ID 或完整的组名/项目名',
  );
  const token = String(input.token || '').trim();
  assert(/^[\x21-\x7e]{8,2048}$/.test(token), '请输入有效的只读访问令牌');
  return { url: url.href, projects, token, remember: input.remember === true };
}
const scope = (ctx, cfg) => hash(JSON.stringify([ctx.home, cfg.url, cfg.projects]));
export function describeBinding(ctx) {
  const cfg = ctx.cfg.gitlab;
  return {
    url: cfg?.url || '',
    projects: cfg?.projects || [],
    ready: !!gitlabToken(ctx),
    source: !cfg ? 'none' : !cfg.desktop ? 'env' : cfg.desktop.sealed ? 'system' : 'session',
  };
}
export async function unlockBinding(ctx, storage) {
  ctx.gitlabCredential = null;
  const cfg = ctx.cfg.gitlab;
  if (!cfg?.desktop?.sealed) return;
  try {
    if (!(await storage.isAsyncEncryptionAvailable())) return;
    const { result } = await storage.decryptStringAsync(Buffer.from(cfg.desktop.sealed, 'base64'));
    const secret = JSON.parse(result);
    if (secret.scope === scope(ctx, cfg) && typeof secret.token === 'string' && secret.token)
      ctx.gitlabCredential = { url: cfg.url, token: secret.token };
  } catch {
    // A moved profile or a locked keychain remains disconnected until the user reconnects.
  }
}
export async function saveBinding(ctx, values, storage) {
  return locked(ctx, async () => {
    const prior = await ctx.load('settings', ctx.cfg);
    const cfg = values ? { url: values.url, projects: values.projects, desktop: {} } : null;
    if (values?.remember) {
      try {
        assert(await storage.isAsyncEncryptionAvailable(), 'unavailable');
        const encrypted = await storage.encryptStringAsync(
          JSON.stringify({ scope: scope(ctx, cfg), token: values.token }),
        );
        cfg.desktop.sealed = encrypted.toString('base64');
      } catch {
        throw Error('系统加密暂时不可用。可取消记住令牌，只在本次使用。');
      }
    }
    const next = { ...prior, gitlab: cfg };
    await ctx.save('settings', next);
    ctx.cfg = next;
    ctx.gitlabCredential = cfg ? { url: cfg.url, token: values.token } : null;
    return describeBinding(ctx);
  });
}
