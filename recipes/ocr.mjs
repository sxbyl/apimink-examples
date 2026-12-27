export default async function ocr({ api, file, args, save }) {
  const ticket = await api.upload([await file(args[0], 'order.pdf')]);
  const job = await api.createJob(ticket.fileIds, 'ocr');
  const done = await api.job(job.jobId);
  if (done.state !== 'succeeded' || !done.result?.buffer) throw Error('OCR failed. Check worker availability.');
  const { pages } = JSON.parse(done.result.buffer.toString('utf8'));
  await save('pages.txt', pages.map(page => page.text).join('\n\n'));
  return { pages: pages.length };
}
