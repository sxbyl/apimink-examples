export default async function cutout({ api, args, file, save }) {
  const product = await file(args[0], 'product.png');
  const cut = await api.convert('images/remove-background', { files: [product], fields: { format: 'png' } });
  await save('cutout.png', cut.buffer);
  const thumb = await api.convert('images', {
    files: [{ name: 'cutout.png', data: cut.buffer }], fields: { width: 240, format: 'png' },
  });
  await save('thumbnail.png', thumb.buffer);
}
