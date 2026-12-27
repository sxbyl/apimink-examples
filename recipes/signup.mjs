export default async function signup({ api }) {
  // Substitute values you are authorized to process. Treat each result as a hint.
  const email = await api.tool('email', { email: 'sales@example.com', dns: false });
  const phone = await api.query('phone', { number: '+442079460018' });
  const geo = await api.lookup('8.8.8.8');
  const agent = await api.query('user-agent', { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0' });
  return {
    emailSyntax: email.syntax_valid, disposableDomain: email.disposable, roleAddress: email.role,
    phoneFormatValid: phone.valid, phoneRegion: phone.region_code,
    ipCountry: geo.country_code, reportsBot: agent.is_bot,
  };
}
