export default async function screenshot({ api, page, save }) {
  const fields = { ...await page('page.html'), width: 960, height: 540, format: 'png' };
  const image = await api.convert('screenshots', { fields });
  await save('page.png', image.buffer);
}
