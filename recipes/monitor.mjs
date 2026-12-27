// Three in-memory pages stand in for successive reads. No external websites are contacted.
export default async function monitor({ api, save }) {
  const sample = (price, time) => '<main><h1>Basic plan</h1><p id="monthly">USD ' + price +
    ' per month</p><span data-diff-ignore>Last checked ' + time + '</span></main>';
  const start = await api.tool('web/diff', { html: sample(29, '09:00') });
  const next = await api.tool('web/diff', { html: sample(35, '10:00'), snapshot: start.snapshot });
  const check = await api.tool('web/diff', { html: sample(35, '11:00'), snapshot: next.snapshot });
  const revisions = next.updated.map(({ id, text }) => ({
    id, before: start.added.find(block => block.id === id)?.text, after: text
  }));
  await save('changes.json', JSON.stringify({ revisions, lastCheck: check.status }, null, 2));
  await save('snapshot.json', JSON.stringify(check.snapshot));
  return { updates: revisions.length, lastCheck: check.status };
}
