import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { PDF_OPERATIONS } from './lib/index.js';
import { connect } from './lib/client.mjs';
import { listRecipes, recipes } from './recipes.mjs';
import citations from './recipes/citations.mjs';
import ocr from './recipes/ocr.mjs';
import pdf from './recipes/pdf.mjs';
import label from './recipes/label.mjs';

test('collection, inputs and modules agree with the bundled SDK', async () => {
  const collection = JSON.parse(readFileSync('postman/APIMink.postman_collection.json', 'utf8'));
  const requests = collection.item.flatMap(folder => folder.item);
  for (const name of PDF_OPERATIONS) assert.ok(requests.some(r => r.request.url === '{{baseUrl}}/v1/pdf/' + name));
  const html = requests.filter(r => r.request.url === '{{baseUrl}}/v1/pdf/from-html');
  assert.equal(html.length, 2);
  assert.deepEqual(html[1].request.body.formdata.map(f => [f.key, f.src]),
    [['files', 'fixtures/index.html'], ['files', 'fixtures/product.png']]);
  for (const r of requests) for (const field of r.request.body?.formdata || []) {
    if (field.type === 'file' && field.src) assert.ok(readFileSync(field.src).length > 0, field.src);
  }
  for (const name of ['order', 'terms', 'form']) assert.equal(readFileSync('fixtures/' + name + '.pdf').subarray(0, 5).toString(), '%PDF-');
  for (const name of Object.keys(recipes)) {
    assert.equal(typeof (await import('./recipes/' + name + '.mjs')).default, 'function');
  }
  assert.throws(() => connect({ APIMINK_BASE_URL: 'http://example.org' }));
});

test('catalog check sends no key or user data and requires all dependencies', async t => {
  assert.equal((await listRecipes()).length, 13);
  const request = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url.href, 'https://example.com/api/catalog');
    assert.equal(init.body, undefined);
    assert.deepEqual(init.headers, { accept: 'application/json' });
    assert.equal(init.redirect, 'error');
    return Response.json([
      { slug: 'ip-geolocation', isLive: true },
      { slug: 'image-processing', isLive: true },
      { slug: 'background-removal', isLive: false },
    ]);
  });
  const rows = await listRecipes('https://example.com');
  assert.equal(request.mock.callCount(), 1);
  assert.match(rows.find(row => row.startsWith('node run.mjs ip ')), / Live$/);
  assert.match(rows.find(row => row.includes('cutout')), /unavailable: background-removal$/);
});

test('merge uses fixture order and protects the final output when requested', async t => {
  const calls = [], output = [];
  const api = { async pdf(op, { files }) {
    calls.push(op);
    if (op === 'merge') assert.deepEqual(files.map(f => f.name), ['order.pdf', 'terms.pdf']);
    return { buffer: Buffer.from(op) };
  } };
  const password = process.env.APIMINK_PDF_PASSWORD;
  t.after(() => {
    if (password === undefined) delete process.env.APIMINK_PDF_PASSWORD;
    else process.env.APIMINK_PDF_PASSWORD = password;
  });
  process.env.APIMINK_PDF_PASSWORD = 'a';
  await assert.rejects(pdf({ api, args: [] }), /password/);
  assert.equal(calls.length, 0);
  process.env.APIMINK_PDF_PASSWORD = 'test-only';
  await pdf({ api, file: (_, name) => ({ name }), args: [], save: name => output.push(name) });
  assert.deepEqual(calls, ['merge', 'compress', 'watermark', 'protect']);
  assert.deepEqual(output, ['protected.pdf']);
});

test('OCR uses upload IDs and joins page text in reading order', async () => {
  const api = {
    upload: async () => ({ fileIds: ['f1'] }),
    createJob: async (ids, op) => {
      assert.deepEqual(ids, ['f1']); assert.equal(op, 'ocr');
      return { jobId: 'j1' };
    },
    job: async id => {
      assert.equal(id, 'j1');
      return { state: 'succeeded', result: { buffer: Buffer.from('{"pages":[{"text":"a"},{"text":"b"}]}') } };
    },
  };
  let result;
  await ocr({ api, file: () => ({}), args: [], save: (_, data) => { result = data; } });
  assert.equal(result, 'a\n\nb');
  api.job = async () => ({ state: 'failed' });
  await assert.rejects(ocr({ api, file: () => ({}), args: [] }), /OCR failed/);
});

test('a mismatched label is never written', async () => {
  const api = { tool: async () => ({ image_base64: 'AA==', text: 'wrong' }) };
  await assert.rejects(label({ api, args: [] }), /decoded value/);
});

test('citation reader keeps document text inert and only saves local files', async () => {
  const output = new Map();
  const data = { usage:{pages:1,ocr_pages:0}, warnings:[], markdown:"test",
    chunks:[{text:'</script><p>document text</p>',sources:[{page:1}],heading_path:[]}] };
  const api = {
    upload:async()=>({fileIds:['example']}),
    parseDocument:async id=>{assert.equal(id,'example');return {jobId:'j'};},
    job:async()=>({state:'succeeded',result:{buffer:Buffer.from(JSON.stringify(data))}})
  };
  await citations({api,args:[],file:async()=>({data:Buffer.from('sample')}),save:(k,v)=>output.set(k,v)});
  assert.equal(output.size,4);
  assert.equal(output.get('document.md'),'test');
  assert.ok(!output.get('index.html').includes('</script><p>document text'));
  assert.ok(output.get('index.html').includes('source.pdf#page='));
});

test('order review keeps incomplete arithmetic in the manual queue', async () => {
  const {default:review} = await import('./recipes/review.mjs');
  const result = {review_required:false,fields:{total:{status:'found'}},checks:{totals:'not_checked'}};
  const api = {
    upload:async()=>({fileIds:['f']}),
    extractDocument:async(id,s)=>{assert.equal(id,'f');assert.equal(s.template,'order');return {jobId:'j'};},
    job:async()=>({state:'succeeded',result:{buffer:Buffer.from(JSON.stringify(result))}})
  };
  const checked = await review({api,args:[],file:async()=>({}),save:()=>{}});
  assert.equal(checked.needsReview,true);
});
