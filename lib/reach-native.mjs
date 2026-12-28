// Public-only port of Agent-Reach 1.6.3 channels/web.py and channels/github.py.
// Copyright (c) 2025 Agent Eyes. MIT, see vendor/agent-reach/LICENSE.
const reject = (code = 'UPSTREAM_BROKEN') => {
  throw new Error(code);
};
const rate =
  /\b429\b|rate.?limit|too many requests|\bquota\b|(?:usage|request|daily|monthly|free)[ _-]+limit|(?:credit|balance).{0,40}(?:exhaust|deplet|insufficient|exceed|reach)|(?:out of|insufficient|exhausted).{0,20}credits?|try again in/i;

export function exaResults(raw, limit) {
  const entries = raw
    .split(/\r?\n/)
    .filter((x) => x.startsWith('data:'))
    .map((x) => x.slice(5).trim())
    .filter((x) => x && x !== '[DONE]');
  const msg = JSON.parse(entries.at(-1) || raw);
  const body = (msg.result?.content || [])
    .filter((x) => x.type === 'text')
    .map((x) => x.text)
    .join('\n');
  if (msg.error || msg.result?.isError) {
    reject(
      String(msg.error?.code) === '429' || rate.test(msg.error?.message || body)
        ? 'RATE_LIMITED'
        : 'UPSTREAM_BROKEN',
    );
  }
  const out = [];
  for (const block of body.trim().split(/\n(?=Title: )/)) {
    if (!block.startsWith('Title:')) continue;
    const lines = block.split(/\r?\n/),
      fields = {};
    let i = 0,
      m;
    while ((m = /^(Title|URL|Published|Author):\s*(.*)$/.exec(lines[i] || ''))) {
      fields[m[1]] = m[2] === 'N/A' ? '' : m[2].trim();
      i++;
    }
    out.push({
      title: fields.Title,
      url: fields.URL,
      author: fields.Author,
      published_at: fields.Published,
      text: lines
        .slice(i)
        .filter((x) => !['Highlights:', 'Text:'].includes(x.trim()))
        .join('\n')
        .trim(),
    });
  }
  if (!out.length) reject();
  return out.slice(0, limit);
}

export function jinaResult(raw, url) {
  const [headers, ...parts] = raw.split('Markdown Content:');
  const status = headers.match(/Target URL returned error\s+(\d+)/i)?.[1];
  if (status === '429') reject('RATE_LIMITED');
  if (status === '404' || status === '410') reject('NOT_FOUND');
  if (
    status ||
    /requiring captcha|just a moment\.\.\.|performing security verification|attention required! \| cloudflare/i.test(
      headers,
    )
  )
    reject('PLATFORM_BLOCKED');
  if (!parts.length) reject();
  return [
    {
      title: headers.match(/^Title:\s*(.*)$/m)?.[1],
      published_at: headers.match(/^Published Time:\s*(.*)$/m)?.[1],
      url,
      text: parts.join('Markdown Content:').trim(),
    },
  ];
}

async function direct(url, options, fetcher) {
  const r = await fetcher(url, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(16000),
    ...options,
  });
  if (!r.ok) {
    await r.body?.cancel();
    if (r.status === 429 || r.headers.get('x-ratelimit-remaining') === '0') reject('RATE_LIMITED');
    if ([401, 403].includes(r.status)) reject('PLATFORM_BLOCKED');
    if (r.status === 404) reject('NOT_FOUND');
    reject();
  }
  const chunks = [];
  let size = 0;
  for await (const b of r.body) {
    if ((size += b.length) > 2000000) reject();
    chunks.push(b);
  }
  return Buffer.concat(chunks).toString('utf8');
}
const repository = (r, readme) => ({
  title: r.full_name,
  url: r.html_url,
  author: r.owner?.login,
  published_at: r.created_at,
  text: readme || r.description,
});
export async function nativeReach({ op, value, limit }, fetcher = fetch) {
  try {
    if (op === 'web_search') {
      const raw = await direct(
        'https://mcp.exa.ai/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'web_search_exa',
              arguments: { query: value, objective: value, numResults: limit },
            },
          }),
        },
        fetcher,
      );
      return { items: exaResults(raw, limit) };
    }
    if (op === 'web_read') {
      const raw = await direct(
        'https://r.jina.ai/' + value,
        { headers: { Accept: 'text/plain' } },
        fetcher,
      );
      return { items: jinaResult(raw, value) };
    }
    const gh = (rel, accept = 'application/vnd.github+json') =>
      direct(
        'https://api.github.com' + rel,
        { headers: { 'User-Agent': 'PKB-Agent/0.3 (Agent-Reach)', Accept: accept } },
        fetcher,
      );
    if (op === 'github_search') {
      const data = JSON.parse(
        await gh('/search/repositories?' + new URLSearchParams({ q: value, per_page: String(limit) })),
      );
      return { items: data.items.slice(0, limit).map((x) => repository(x)) };
    }
    if (op === 'github_read') {
      const rel = '/repos' + new URL(value).pathname;
      const repo = JSON.parse(await gh(rel));
      let readme;
      try {
        readme = await gh(rel + '/readme', 'application/vnd.github.raw');
      } catch (err) {
        if (err.message !== 'NOT_FOUND') throw err;
      }
      return { items: [repository(repo, readme)] };
    }
    return { error: 'BAD_INPUT' };
  } catch (e) {
    return {
      error:
        e.name === 'TimeoutError'
          ? 'TIMEOUT'
          : ['RATE_LIMITED', 'PLATFORM_BLOCKED', 'NOT_FOUND'].includes(e.message)
            ? e.message
            : 'UPSTREAM_BROKEN',
    };
  }
}
