/** Read at most 2 MiB of decoded response bytes, even for compressed or chunked replies.
 * Embedded before request data in the listing, comparison and file-change scripts. */
(async response => {
  if (!response.body) return null;
  const limit = 2 * 1024 * 1024;
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let bytes = 0, text = '';
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw Error('Library response too large');
      text += decoder.decode(value, {stream: true});
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  // Preserve the HTTP status even when a gateway returns an HTML error page.
  try { return JSON.parse(text + decoder.decode()); } catch { return null; }
})
