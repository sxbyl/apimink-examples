export default async function label({ api, args, save }) {
  const text = args[0] || 'SKU-4815';
  const code = await api.tool('barcodes', { text, format: 'QR_CODE', size: 320 });
  const check = await api.tool('barcodes', { image_base64: code.image_base64 });
  if (check.text !== text) throw Error('The decoded value differs from the original.');
  await save('label.png', Buffer.from(code.image_base64, 'base64'));
  return { verified: true, format: code.format };
}
