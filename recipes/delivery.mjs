export default async function delivery({ api, args }) {
  const next = await api.tool('holidays', { country: 'US', date: args[0] || '2026-12-25', add: 1 });
  const slot = await api.tool('timezone', { zone: 'America/New_York', at: next.result + 'T15:00:00Z' });
  return { orderDate: next.date, holidays: next.holidays, dispatchUTC: slot.utc, dispatchNewYork: slot.local };
}
