import { ApiminkClient } from './index.js';

export function connect(env = process.env) {
  const url = new URL(env.APIMINK_BASE_URL || 'https://apimink.com');
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))) {
    throw new Error('Set APIMINK_BASE_URL to a trusted HTTPS origin or HTTP loopback origin.');
  }
  return new ApiminkClient({
    baseUrl: url.origin, apiKey: env.APIMINK_API_KEY || undefined, timeoutMs: 60000,
  });
}

// Keep customer input, signed links and credentials out of error logs.
export function describe(error) {
  if (error.status == null) return error.code || error.message;
  const hint = [404, 503].includes(error.status) ? ' Check endpoint availability on this deployment.' : '';
  const id = error.requestId ? ' Request ' + error.requestId : '';
  return 'APIMink ' + (error.status || 'transport') + ' ' + error.code + '.' + hint + id;
}
