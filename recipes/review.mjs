// Keep the report private. Evidence contains text extracted from the source PDF.
export default async function review({ api, file, args, save }) {
  const ticket = await api.upload([await file(args[0], 'order.pdf')]);
  const job = await api.extractDocument(ticket.fileIds[0], {
    template: 'order', fields: ['order_number','date','customer','currency','subtotal','tax','total'],
    limits: { max_pages: 10, max_ocr_pages: 5 }
  });
  const done = await api.job(job.jobId);
  if (done.state !== 'succeeded' || !done.result?.buffer) throw Error('Extraction failed for job ' + job.jobId);
  const result = JSON.parse(done.result.buffer.toString('utf8'));
  const unresolved = Object.entries(result.fields).filter(([, field]) => field.status !== 'found').map(([key]) => key);
  const needsReview = result.review_required || unresolved.length > 0 || result.checks.totals !== 'balanced';
  await save('evidence.json', done.result.buffer);
  return { needsReview, unresolved, totals: result.checks.totals };
}
