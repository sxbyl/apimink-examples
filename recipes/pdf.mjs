export default async function pdf({ api, file, args, save }) {
  if (args.length === 1 || args.length > 20) throw Error('Pass 2 to 20 PDFs, or omit all inputs for the sample.');
  const password = process.env.APIMINK_PDF_PASSWORD;
  if (password && (password.length < 4 || password.length > 64 || !password.trim())) {
    throw Error('Use a test PDF password of 4–64 characters or unset APIMINK_PDF_PASSWORD.');
  }
  const files = args.length ? await Promise.all(args.map(path => file(path))) :
    [await file(null, 'order.pdf'), await file(null, 'terms.pdf')];
  const merged = await api.pdf('merge', { files });
  if (!password) return save('merged.pdf', merged.buffer);

  // Opt into three more API calls by supplying a password in your environment.
  const step = (operation, previous, fields) =>
    api.pdf(operation, { files: [{ name: 'bundle.pdf', data: previous.buffer }], fields });
  const compressed = await step('compress', merged);
  const marked = await step('watermark', compressed, { text: 'REVIEW COPY' });
  const secured = await step('protect', marked, { user_password: password });
  await save('protected.pdf', secured.buffer);
}
