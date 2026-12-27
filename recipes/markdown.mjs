export default async function markdown({ api, page, save }) {
  const article = await api.tool('web/extract', await page('page.html'));
  await save('article.md', article.markdown + '\n');
  return { title: article.title, links: article.links.length };
}
