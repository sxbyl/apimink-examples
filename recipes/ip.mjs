export default async function ip({ api, args }) {
  const result = await api.lookup(args[0] || '8.8.8.8');
  return {
    ip: result.ip, country: result.country_code, city: result.city_name,
    zone: result.time_zone, network: result.connection?.organization,
    precision: result.precision, source: result.source, credits: result.meta.credits,
  };
}
