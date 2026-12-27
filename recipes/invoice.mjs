export default async function invoice({ api, file, args, save }) {
  const html = (await file(args[0], 'invoice.html')).data.toString('utf8');
  const pdf = await api.convert('pdf/from-html', { fields: { html, format: 'A4', print_background: true } });
  await save('invoice.pdf', pdf.buffer);
}
