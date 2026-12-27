// Once parsed, the index works offline. The output directory contains a copy of the original PDF.
export default async function citations({ api, file, args, save }) {
  const source = await file(args[0], 'order.pdf');
  const ticket = await api.upload([source]);
  const job = await api.parseDocument(ticket.fileIds[0], { ocr: 'auto', limits: { max_pages: 50, max_ocr_pages: 10 } });
  const done = await api.job(job.jobId);
  if (done.state !== 'succeeded' || !done.result?.buffer) throw Error('Document parsing failed. Check job ' + job.jobId);
  const data = JSON.parse(done.result.buffer.toString('utf8'));
  if (!Array.isArray(data.chunks) || typeof data.markdown !== 'string') throw Error('Missing parsed text or chunks.');
  await save('source.pdf', source.data);
  await save('document.md', data.markdown);
  await save('document.json', done.result.buffer);
  await save('index.html', reader(data));
  return { pages: data.usage.pages, chunks: data.chunks.length, warnings: data.warnings.length };
}

function reader({ chunks, usage, warnings }) {
  // Keep document content inert even if it contains HTML or a closing script tag.
  const embedded = JSON.stringify({ chunks, usage, warnings }).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Source reader · APIMink</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f7fb;color:#152e50;font:16px/1.6 system-ui,sans-serif}
header{background:#0c2240;color:white}main,header div{max-width:860px;margin:auto;padding:26px 24px}
header div,section{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
header a{color:#b8dcff}b{letter-spacing:.02em}h1{font-size:clamp(26px,5vw,36px);letter-spacing:-.04em;margin:6px 0}
input{width:100%;padding:14px 16px;font:inherit;border:1px solid #a9bcd3;border-radius:8px}
:focus-visible{outline:3px solid #488bf9;outline-offset:3px}
small,#count,#stats{color:#466180}#stats{margin:0 0 22px}#count{font-size:14px}
article{padding:22px;background:white;border:1px solid #dce4ef;border-radius:12px;margin-bottom:14px;overflow-wrap:anywhere}
article p{white-space:pre-wrap;margin-bottom:0}article a{font-weight:600;color:#075aca}
details{margin:14px 0;color:#814400;background:#fff3da;padding:12px 16px;border-radius:8px}
button{background:#115dda;color:white;padding:10px 18px;font:inherit;border:0;border-radius:8px}
</style></head>
<body><header><div><b>APIMink / Source reader</b><a href="source.pdf" target="_blank" rel="noopener">Open original PDF ↗</a></div></header>
<main><h1>Search this document</h1><p id="stats"></p>
<input type="search" id="query" placeholder="Find a word or exact phrase" aria-label="Search document">
<details hidden><summary></summary><ul></ul></details><p id="count" role="status"></p>
<div id="results"></div><button type="button" hidden>Show more</button></main>
<script type="application/json" id="source">${embedded}</script>
<script>
const doc = JSON.parse(document.getElementById('source').textContent);
const el = selector => document.querySelector(selector);
const node = (tag, content) => { const item = document.createElement(tag); item.textContent = content; return item; };
el('#stats').textContent = doc.usage.pages + ' pages · ' + doc.usage.ocr_pages + ' OCR · ' + doc.chunks.length + ' passages';
if (doc.warnings.length) {
  el('details').hidden = false;
  el('summary').textContent = 'Review quality warnings (' + doc.warnings.length + ')';
  for (const warning of doc.warnings) el('ul').append(node('li','Page ' + warning.page + ' · ' + warning.code));
}
let matches, offset;
function more() {
  for (const part of matches.slice(offset, offset + 40)) {
    const source = part.sources[0], page = Number(source.page);
    const card = document.createElement('article'), head = document.createElement('section');
    const link = node('a', 'Page ' + page + ' ↗');
    link.href = 'source.pdf#page=' + page; link.target = '_blank'; link.rel = 'noopener';
    head.append(node('small', [part.id, source.method, ...part.heading_path].join(' · ')), link);
    card.append(head, node('p',part.text));
    el('#results').append(card);
  }
  offset += 40;
  el('button').hidden = offset >= matches.length;
}
function search() {
  const value = el('#query').value.trim().toLowerCase();
  matches = doc.chunks.filter(c => c.text.toLowerCase().includes(value));
  el('#count').textContent = matches.length ? 'Matching passages · ' + matches.length : 'No matches. Try a shorter phrase.';
  offset = 0;
  el('#results').replaceChildren();
  more();
}
el('button').onclick = more;
el('#query').oninput = search;
search();
</script></body></html>`;
}
