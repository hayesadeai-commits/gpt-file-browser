/** Read-only Library, Trash and quota transport. Both listings use the same limits.
 * Keep the request data placeholder last in script assembly. */
(async () => {
  if (location.origin !== 'https://chatgpt.com') throw Error('Sign-in required');
  const readJson = __READ_JSON__;
  const a = __ARGS__, headers = {Authorization: a.authorization, 'X-GPT-File-Browser': '1'};
  if (a.account) headers['ChatGPT-Account-ID'] = a.account;
  if (a.body) headers['Content-Type'] = 'application/json';
  const pick = item => {
    if (!item || typeof item !== 'object') return item;
    const out = {};
    for (const key of a.fields) if (Object.hasOwn(item, key)) out[key] = item[key];
    return out;
  };
  const body = a.body ? JSON.stringify(a.body) : undefined;
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(a.url, {
      method: a.body ? 'POST' : 'GET', credentials: 'include', redirect: 'error',
      headers, body, signal: AbortSignal.timeout(30000),
    });
    if ([429, 502, 503, 504].includes(r.status) && attempt < 3) {
      const seconds = Number(r.headers.get('retry-after'));
      const wait = seconds > 0 ? Math.min(seconds * 1000, 8000) : 500 * 2 ** attempt;
      try { await r.body?.cancel(); } catch {}
      await new Promise(resolve => setTimeout(resolve, wait));
      continue;
    }
    let result = await readJson(r);
    if (a.fields && Array.isArray(result?.items)) {
      result = {items: result.items.map(pick), cursor: result.cursor};
    }
    return {status: r.status, body: result};
  }
})()
