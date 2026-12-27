/**
 * Official APIMink client for Node.js 18+.
 *
 * Examples:
 *   - tool(name, input)                  -> JSON tool requests
 *   - `lookup(ip)`                       -> GET  /v1/ip?ip=<address>
 *   - `pdf(operation, { files, fields })` -> POST /v1/pdf/<operation>
 *
 * The client has no third-party dependencies and uses only `fetch`, `FormData`, `Blob` and
 * `AbortController`, all of which are global in Node 18.
 *
 * @module apimink
 */

/** Version of this package; also sent in the `User-Agent` header. */
export const VERSION = '1.2.0';

/** Default API origin. Override with `baseUrl` when talking to a self-hosted instance. */
export const DEFAULT_BASE_URL = 'https://apimink.com';

/** Default per-attempt request timeout, in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 30000;

/** The synchronous PDF operations the toolbox accepts. */
export const PDF_OPERATIONS = Object.freeze([
  'merge',
  'split',
  'rotate',
  'pages',
  'metadata',
  'extract-text',
  'watermark',
  'page-numbers',
  'protect',
  'unlock',
  'set-metadata',
  'clear-metadata',
  'bookmarks',
  'set-bookmarks',
  'insert',
  'compress',
  'pdf-to-jpg',
  'pdf-to-png',
  'header-footer',
  'stamp-pdf',
  'redact',
  'validate',
  'form',
  'set-form',
  'flatten-form',
  'attachments',
  'extract-attachments',
  'add-attachments',
  'sign',
]);

/**
 * Error codes that mean "retrying the identical request cannot help": the key is invalid, the
 * balance or the daily allowance is gone. They are returned as `ApiminkError` but never retried.
 */
const NON_RETRYABLE_CODES = new Set([
  'invalid_api_key',
  'invalid_key',
  'insufficient_credits',
  'key_limit_reached',
  'anonymous_quota_exceeded',
  'free_quota_exceeded',
  'quota_exceeded',
]);

/** Milliseconds a single backoff step may reach. */
const MAX_BACKOFF_MS = 30000;

/**
 * The single error type this client throws.
 *
 * Every failure of an APIMink call - a problem document, a network failure or a timeout - is
 * normalised into this class so callers have one `catch` branch.
 */
export class ApiminkError extends Error {
  /**
   * @param {string} message Human readable message; taken from the problem `detail` when present.
   * @param {object} [options]
   * @param {number} [options.status] HTTP status, or 0 for transport failures.
   * @param {string} [options.code] Stable machine code, e.g. `location_not_found`.
   * @param {string|null} [options.title] Problem `title`.
   * @param {string|null} [options.detail] Problem `detail`.
   * @param {string|null} [options.type] Problem `type` URI.
   * @param {string|null} [options.requestId] Value of `X-APIMink-Request-Id`.
   * @param {number|null} [options.retryAfter] Parsed `Retry-After`, in milliseconds.
   * @param {Record<string, string[]>|null} [options.errors] Field errors for PDF validation failures.
   */
  constructor(message, options = {}) {
    super(message);
    /** @type {string} */
    this.name = 'ApiminkError';
    /** @type {number} */
    this.status = options.status ?? 0;
    /** @type {string} */
    this.code = options.code ?? 'http_error';
    /** @type {string|null} */
    this.title = options.title ?? null;
    /** @type {string|null} */
    this.detail = options.detail ?? null;
    /** @type {string|null} */
    this.type = options.type ?? null;
    /** @type {string|null} */
    this.requestId = options.requestId ?? null;
    /** @type {number|null} */
    this.retryAfter = options.retryAfter ?? null;
    /** @type {Record<string, string[]>|null} */
    this.errors = options.errors ?? null;
  }

  /** `true` when the same request may succeed later (rate limit, 5xx, transport failure). */
  get isRetryable() {
    if (NON_RETRYABLE_CODES.has(this.code)) return false;
    if (this.code === 'network_error' || this.code === 'request_timeout') return true;
    return this.status === 429 || this.status >= 500;
  }

  /** Plain-object form, handy for `console.error(JSON.stringify(err))` and log shipping. */
  toJSON() {
    return {
      name: this.name,
      message: this.message,
      status: this.status,
      code: this.code,
      title: this.title,
      detail: this.detail,
      type: this.type,
      requestId: this.requestId,
      retryAfter: this.retryAfter,
      errors: this.errors,
    };
  }
}

/** Prefix every APIMink error `type` URI starts with. */
const ERROR_TYPE_PREFIX = 'https://docs.apimink.com/errors/';

/**
 * Renders a human readable title as a snake_case slug.
 *
 * @param {string} title Problem `title`, e.g. `Invalid IP address`.
 * @returns {string} e.g. `invalid_ip_address`.
 */
function slugify(title) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .join('_');
}

/**
 * Turns a problem document (or any JSON object) into a stable code.
 *
 * Resolution order:
 *   1. the problem's own `code` member (sent for PDF errors and for `location_not_found`);
 *   2. the slug of `type` when it points at `docs.apimink.com/errors/`;
 *   3. the `title` as a snake_case slug - the framework-generated problem documents carry a
 *      generic RFC 9110 `type`, which would otherwise leak into client code;
 *   4. `http_<status>`.
 *
 * Hyphens are normalised to underscores so `invalid-api-key` and `invalid_api_key` do not become
 * two codes in client code.
 *
 * @param {unknown} problem Parsed problem document, if any.
 * @param {number} status HTTP status, used only as the last resort.
 * @returns {string}
 */
function codeFromProblem(problem, status) {
  if (problem && typeof problem === 'object') {
    if (typeof problem.code === 'string' && problem.code.length > 0) {
      return problem.code.replace(/-/g, '_');
    }
    if (typeof problem.type === 'string' && problem.type.startsWith(ERROR_TYPE_PREFIX)) {
      const tail = problem.type.slice(ERROR_TYPE_PREFIX.length).split('/')[0];
      if (tail) return tail.replace(/-/g, '_');
    }
    if (typeof problem.title === 'string' && problem.title.length > 0) {
      const slug = slugify(problem.title);
      if (slug) return slug;
    }
  }
  return `http_${status}`;
}

/**
 * Parses `Retry-After` (delta-seconds or HTTP-date) into milliseconds.
 *
 * @param {string|null} value Raw header value.
 * @returns {number|null} Milliseconds to wait, or `null` when absent/unparsable.
 */
function parseRetryAfter(value) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000));
  const timestamp = Date.parse(value);
  if (Number.isFinite(timestamp)) return Math.max(0, timestamp - Date.now());
  return null;
}

/**
 * Parses an integer response header.
 *
 * @param {Headers} headers Response headers.
 * @param {string} name Header name.
 * @returns {number|null}
 */
function intHeader(headers, name) {
  const raw = headers.get(name);
  if (raw === null || raw === '') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}

/**
 * Reads a header, returning `null` instead of an empty string.
 *
 * @param {Headers} headers Response headers.
 * @param {string} name Header name.
 * @returns {string|null}
 */
function textHeader(headers, name) {
  const raw = headers.get(name);
  return raw === null || raw === '' ? null : raw;
}

/**
 * Wraps the accepted payload shapes of a `files` entry into a `Blob`.
 *
 * @param {Buffer|Uint8Array|ArrayBuffer|Blob} data PDF bytes.
 * @returns {Blob}
 */
function toBlob(data, type = 'application/pdf') {
  if (typeof Blob !== 'undefined' && data instanceof Blob) return data;
  if (data instanceof ArrayBuffer) return new Blob([new Uint8Array(data)], { type });
  if (ArrayBuffer.isView(data)) return new Blob([data], { type });
  throw new TypeError('pdf(): each file entry needs `data` as a Buffer, Uint8Array, ArrayBuffer or Blob.');
}

/**
 * Official APIMink client.
 *
 * @example
 * const client = new ApiminkClient({ apiKey: process.env.APIMINK_API_KEY });
 * const geo = await client.lookup('8.8.8.8');
 * console.log(geo.country_code, geo.connection?.organization);
 */
export class ApiminkClient {
  /**
   * @param {object} [config]
   * @param {string|null} [config.apiKey] `amk_...` key. Omitted calls use the anonymous allowance.
   * @param {string} [config.baseUrl] API origin, default `https://apimink.com`.
   * @param {number} [config.timeoutMs] Per-attempt timeout in milliseconds, default 30000.
   * @param {typeof fetch} [config.fetch] Replacement `fetch` implementation (tests, proxies).
   * @param {{attempts?: number, backoffMs?: number}} [config.retry] Default retry policy for every call.
   * @param {string} [config.userAgent] Override the `User-Agent` header.
   */
  constructor(config = {}) {
    const fetchImpl = config.fetch ?? globalThis.fetch;
    if (typeof fetchImpl !== 'function') {
      throw new TypeError('No global fetch found. Use Node.js 18+ or pass `fetch` in the constructor.');
    }

    /** @type {string|null} */
    this.apiKey = config.apiKey ? String(config.apiKey) : null;
    /** @type {string} */
    this.baseUrl = String(config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    /** @type {number} */
    this.timeoutMs = Number.isFinite(config.timeoutMs) ? Number(config.timeoutMs) : DEFAULT_TIMEOUT_MS;
    /** @type {typeof fetch} */
    this.fetchImpl = fetchImpl;
    /** @type {{attempts: number, backoffMs: number}} */
    this.retry = normaliseRetry(config.retry);
    /** @type {string} */
    this.userAgent = config.userAgent ?? `apimink-node/${VERSION}`;
  }

  /**
   * Looks up one IPv4 or IPv6 address.
   *
   * @param {string} ip Address to look up.
   * @param {{retry?: {attempts?: number, backoffMs?: number}, signal?: AbortSignal}} [options]
   * @returns {Promise<object>} The contract payload plus a `meta` object with response headers.
   * @throws {ApiminkError} On any non-2xx answer or transport failure.
   */
  async lookup(ip, options = {}) {
    if (typeof ip !== 'string' || ip.trim().length === 0) {
      throw new TypeError('lookup(ip) requires a non-empty IP address string.');
    }

    const url = `${this.baseUrl}/v1/ip?ip=${encodeURIComponent(ip.trim())}`;
    const response = await this.#send({
      method: 'GET',
      url,
      headers: this.#headers('application/json'),
      options,
    });

    const payload = parseJsonBody(response);
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new ApiminkError('APIMink returned an unexpected IP lookup body.', {
        status: response.status,
        code: 'invalid_response',
        requestId: textHeader(response.headers, 'x-apimink-request-id'),
      });
    }

    return Object.assign(payload, { meta: metaOf(response) });
  }

  /**
   * The lookup API requires an explicit address; there is no "my IP" endpoint, on purpose:
   * an address in the URL is cacheable and the response is the same for everyone.
   *
   * @returns {never}
   * @throws {ApiminkError} Always, with code `not_supported`.
   */
  requesterIp() {
    throw new ApiminkError(
      'APIMink has no requester-IP endpoint. Call lookup(ip) with the address you want to resolve.',
      { code: 'not_supported' },
    );
  }

  /** Look up a phone, exchange rate, user agent, country list, country or VAT number. */
  async query(name, params = {}, options = {}) {
    if (!['phone', 'exchange', 'user-agent', 'countries', 'vat'].includes(name)) {
      throw new TypeError('Unknown APIMink query.');
    }
    const values = { ...params };
    const key = name === 'vat' ? 'number' : name === 'countries' ? 'code' : null;
    let route = name;
    if (key && (name === 'vat' || Object.hasOwn(values, key))) {
      const value = values[key];
      if (typeof value !== 'string' || !/^[A-Za-z0-9-]+$/.test(value)) throw new TypeError('Invalid ' + key);
      route += '/' + value;
      delete values[key];
    }
    const search = new URLSearchParams(Object.entries(values).filter(([, v]) => v != null)).toString();
    const response = await this.#send({
      method: 'GET', url: this.baseUrl + '/v1/' + route + (search ? '?' + search : ''),
      headers: this.#headers('application/json'), options,
    });
    const result = parseJsonBody(response);
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new ApiminkError('Expected JSON.', { status: response.status, code: 'invalid_response' });
    }
    return result;
  }

  /** Render HTML or convert a single image or Office file. */
  async convert(name, request = {}, options = {}) {
    const render = ['pdf/from-html', 'screenshots'].includes(name);
    if (!render && !['images', 'images/remove-background', 'office/to-pdf'].includes(name)) {
      throw new TypeError('Unknown APIMink conversion.');
    }
    const files = request.files ?? [];
    if (!Array.isArray(files) || files.length !== (render ? 0 : 1)) {
      throw new TypeError(render ? 'Pass HTML or URL in fields.' : 'Pass one file.');
    }
    return this.#multipart(name, files, request.fields ?? {}, 'file', options);
  }

  /**
   * Runs one PDF toolbox operation.
   *
   * @param {string} operation One of {@link PDF_OPERATIONS}.
   * @param {{files?: Array<{name: string, data: Buffer|Uint8Array|ArrayBuffer|Blob}>, fields?: Record<string, string|number|boolean|Array<string|number|boolean>|null|undefined>}} [request]
   * @param {{retry?: {attempts?: number, backoffMs?: number}, signal?: AbortSignal}} [options]
   * @returns {Promise<{buffer: Buffer, contentType: string, engine: string|null, pages: number|null, filename: string|null, credits: number|null, remaining: number|null, requestId: string|null, quota: string|null, json: object|null}>}
   * @throws {ApiminkError} On any non-2xx answer or transport failure.
   */
  async pdf(operation, request = {}, options = {}) {
    const name = typeof operation === 'string' ? operation.trim().toLowerCase() : '';
    if (!/^[a-z][a-z-]*$/.test(name)) {
      throw new TypeError(`pdf(operation) needs an operation name, one of: ${PDF_OPERATIONS.join(', ')}.`);
    }

    const files = Array.isArray(request.files) ? request.files : [];
    if (files.length === 0) {
      throw new TypeError('pdf() needs at least one file, e.g. pdf("merge", { files: [{ name: "a.pdf", data }] }).');
    }

    const fields = request.fields && typeof request.fields === 'object' ? request.fields : {};
    return this.#multipart('pdf/' + name, files, fields, 'files', options);
  }

  async #multipart(route, files, fields, part, options) {
    const url = this.baseUrl + '/v1/' + route;

    // The body is built inside the retry loop: a FormData instance cannot be sent twice.
    const buildBody = () => {
      const form = new FormData();
      for (const file of files) {
        if (!file || file.data == null) {
          throw new TypeError('Each file entry needs data.');
        }
        const filename = typeof file.name === 'string' && file.name.length > 0 ? file.name : 'document.pdf';
        form.append(part, toBlob(file.data, part === 'file' ? 'application/octet-stream' : 'application/pdf'), filename);
      }
      for (const [key, value] of Object.entries(fields)) {
        if (value === null || value === undefined) continue;
        if (Array.isArray(value)) {
          for (const item of value) form.append(key, String(item));
        } else {
          form.append(key, String(value));
        }
      }
      return form;
    };

    const response = await this.#send({
      method: 'POST',
      url,
      headers: this.#headers('application/pdf, application/zip, application/json, image/*'),
      buildBody,
      options,
    });

    const contentType = (textHeader(response.headers, 'content-type') ?? 'application/octet-stream')
      .split(';')[0]
      .trim()
      .toLowerCase();

    return {
      buffer: response.buffer,
      contentType,
      engine: textHeader(response.headers, 'x-apimink-engine'),
      pages: intHeader(response.headers, 'x-apimink-pages'),
      filename: textHeader(response.headers, 'x-apimink-filename'),
      credits: intHeader(response.headers, 'x-apimink-credits-cost'),
      remaining: intHeader(response.headers, 'x-apimink-credits-remaining'),
      requestId: textHeader(response.headers, 'x-apimink-request-id'),
      quota: textHeader(response.headers, 'x-apimink-quota'),
      json: contentType.includes('json') ? safeJson(response.buffer) : null,
    };
  }

  /**
   * Creates a job from a registered upload.
   *
   * @param {string[]} fileIds `file_ids` returned by `upload()`.
   * @param {string} operation One of `PDF_OPERATIONS`.
   * @param {Record<string, string|number|boolean|null|undefined>} [fields] Operation fields.
   * @param {{retry?: {attempts?: number, backoffMs?: number}, signal?: AbortSignal}} [options]
   * @returns {Promise<{jobId: string, state: string, pollUrl: string}>}
   * @throws {ApiminkError} On any non-2xx answer or transport failure.
   */
  async createJob(fileIds, operation, fields = {}, options = {}) {
    if (!Array.isArray(fileIds) || !fileIds.length || fileIds.some(id => typeof id !== 'string' || !id.trim())) {
      throw new TypeError('createJob(fileIds) requires the file_ids returned by upload().');
    }
    if (typeof operation !== 'string' || operation.trim().length === 0) {
      throw new TypeError('createJob(fileIds, operation) needs an operation name.');
    }
    const normalized = Object.fromEntries(
      Object.entries(fields ?? {}).filter(([, value]) => value !== null && value !== undefined).map(([key, value]) => [key, String(value)]),
    );
    const body = JSON.stringify({ file_ids: fileIds.map(id => id.trim()), callback_url: options.callbackUrl, operation: operation.trim(), fields: normalized });
    return this.#submitJob('pdf/jobs', body, options);
  }

  /** Submit one uploaded PDF for Markdown extraction. Use job() for the result. */
  async parseDocument(fileId, settings = {}, options = {}) {
    if (typeof fileId !== 'string' || !fileId.trim()) throw new TypeError('Expected an uploaded file ID.');
    return this.#submitJob('documents/parse', JSON.stringify({ ...settings, file_id: fileId.trim() }), options);
  }

  /** Extract invoice or order fields. Retain jobId for job(). */
  async extractDocument(fileId, settings, options = {}) {
    if (typeof fileId !== 'string' || !fileId.trim()) throw new TypeError('Expected an uploaded file ID.');
    return this.#submitJob('documents/extract', JSON.stringify({ ...settings, file_id: fileId.trim() }), options);
  }

  async #submitJob(route, body, options) {
    const response = await this.#send({
      method: 'POST',
      url: `${this.baseUrl}/v1/${route}`,
      headers: { ...this.#headers('application/json'), 'content-type': 'application/json' },
      body,
      options,
    });
    const payload = safeJson(response.buffer);
    if (!payload || typeof payload.job_id !== 'string') {
      throw new ApiminkError('APIMink returned an unexpected job body.', { status: response.status, code: 'invalid_response' });
    }
    return { jobId: payload.job_id, state: payload.state, pollUrl: payload.poll_url };
  }

  /**
   * Registers an upload and PUTs the files straight to the upload endpoint.
   *
   * The API never receives the bytes: `POST /v1/pdf/uploads` returns one presigned URL per file,
   * and each file is uploaded with a plain `fetch` PUT. Files up to 4 GiB work.
   *
   * @param {Array<{name: string, data: Buffer|Uint8Array|ArrayBuffer|Blob, contentType?: string}>} files
   * @param {{onProgress?: (progress: {index: number, total: number, name: string, loaded: number, percent: number}) => void, signal?: AbortSignal, retry?: {attempts?: number, backoffMs?: number}}} [options]
   * @returns {Promise<{fileIds: string[], expiresAt: string, files: Array<{name: string, fileId: string, size: number}>}>}
   * @throws {ApiminkError} On any non-2xx answer or transport failure.
   */
  async upload(files, options = {}) {
    if (!Array.isArray(files) || files.length === 0) {
      throw new TypeError('upload(files) needs at least one file, e.g. upload([{ name: "a.pdf", data }]).');
    }
    const entries = files.map((file, index) => {
      if (!file || file.data == null) throw new TypeError('upload(): each file entry needs `data`.');
      const name = typeof file.name === 'string' && file.name.length > 0 ? file.name : `document-${index + 1}.pdf`;
      const contentType = typeof file.contentType === 'string' && file.contentType.length > 0 ? file.contentType : 'application/pdf';
      const blob = toBlob(file.data);
      return { name, contentType, blob, size: blob.size };
    });

    const body = JSON.stringify({
      files: entries.map((entry) => ({ name: entry.name, content_type: entry.contentType, size: entry.size })),
    });
    const response = await this.#send({
      method: 'POST',
      url: `${this.baseUrl}/v1/pdf/uploads`,
      headers: { ...this.#headers('application/json'), 'content-type': 'application/json' },
      body,
      options,
    });
    const payload = safeJson(response.buffer);
    if (!payload || !Array.isArray(payload.files) || payload.files.length !== entries.length ||
        payload.files.some(slot => !slot?.file_id || !slot.url)) {
      throw new ApiminkError('APIMink returned an unexpected upload body.', { status: response.status, code: 'invalid_response' });
    }

    const uploaded = [];
    for (let index = 0; index < payload.files.length; index += 1) {
      const slot = payload.files[index];
      const entry = entries[index];
      const put = await this.fetchImpl(slot.url, {
        method: 'PUT',
        headers: slot.headers ?? {},
        body: entry.blob,
        signal: options.signal,
      });
      if (!put.ok) {
        throw new ApiminkError(`Upload failed for ${entry.name}: HTTP ${put.status}.`, {
          status: put.status,
          code: 'upload_failed',
        });
      }
      uploaded.push({ name: slot.name ?? entry.name, fileId: slot.file_id, size: entry.size });
      options.onProgress?.({ index: index + 1, total: entries.length, name: entry.name, loaded: entry.size, percent: 100 });
    }

    return { fileIds: uploaded.map(file => file.fileId), expiresAt: payload.expires_at, files: uploaded };
  }

  /**
   * Polls a job until it reaches a terminal state, then optionally downloads the result.
   *
   * `onProgress` receives every answer, so `progress.percent` can drive a progress bar. The delay
   * starts at `intervalMs` and grows 1.5x per poll, capped at 5 s.
   *
   * @param {string} jobId Value of `job_id` returned by `POST /v1/pdf/jobs`.
   * @param {{onProgress?: (job: object) => void, intervalMs?: number, timeoutMs?: number, download?: boolean, signal?: AbortSignal, retry?: {attempts?: number, backoffMs?: number}}} [options]
   * @returns {Promise<object>} The terminal job, with `result.buffer` when `download` is not false.
   * @throws {ApiminkError} On any non-2xx answer, transport failure or job timeout.
   */
  async job(jobId, options = {}) {
    if (typeof jobId !== 'string' || jobId.trim().length === 0) {
      throw new TypeError('job(id) requires the job_id returned by POST /v1/pdf/jobs.');
    }
    const deadline = Date.now() + (Number.isFinite(options.timeoutMs) ? Number(options.timeoutMs) : 15 * 60 * 1000);
    let delay = Number.isFinite(options.intervalMs) ? Math.max(50, Number(options.intervalMs)) : 1000;

    for (;;) {
      const response = await this.#send({
        method: 'GET',
        url: `${this.baseUrl}/v1/pdf/jobs/${encodeURIComponent(jobId.trim())}`,
        headers: this.#headers('application/json'),
        options,
      });
      const job = safeJson(response.buffer);
      if (!job || typeof job.state !== 'string') {
        throw new ApiminkError('APIMink returned an unexpected job body.', { status: response.status, code: 'invalid_response' });
      }
      options.onProgress?.(job);

      if (job.state === 'succeeded' || job.state === 'failed') {
        if (job.state === 'succeeded' && options.download !== false && job.result && typeof job.result.url === 'string') {
          const file = await this.fetchImpl(job.result.url, { signal: options.signal });
          if (!file.ok) {
            throw new ApiminkError(`Could not download the result: HTTP ${file.status}.`, { status: file.status, code: 'download_failed' });
          }
          job.result.buffer = Buffer.from(await file.arrayBuffer());
        }
        return job;
      }

      if (Date.now() >= deadline) {
        throw new ApiminkError(`Job ${jobId} did not finish within ${Math.round((options.timeoutMs ?? 900000) / 1000)} s.`, {
          status: 0,
          code: 'job_timeout',
        });
      }
      if (options.signal?.aborted) throw new ApiminkError('The job poll was cancelled.', { code: 'request_timeout' });
      await sleep(delay);
      delay = Math.min(5000, Math.round(delay * 1.5));
    }
  }

  /**
   * Builds the headers common to every call.
   *
   * @param {string} accept `Accept` value.
   * @returns {Record<string, string>}
   */
  #headers(accept) {
    const headers = { accept, 'user-agent': this.userAgent };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    return headers;
  }

  /** Call a JSON tool on an instance with the preview routes enabled. */
  async tool(name, input = {}, options = {}) {
    if (!['email', 'timezone', 'iban', 'swift', 'routing', 'tax-id', 'holidays', 'barcodes', 'domain', 'web/extract', 'web/diff'].includes(name)) {
      throw new TypeError('Unknown APIMink tool.');
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new TypeError('tool() expects a JSON object.');
    }
    const response = await this.#send({
      method: 'POST', url: this.baseUrl + '/v1/' + name,
      headers: { ...this.#headers('application/json'), 'content-type': 'application/json' },
      body: JSON.stringify(input), options,
    });
    const value = safeJson(response.buffer);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new ApiminkError('APIMink returned an unexpected tool response.', { status: response.status, code: 'invalid_response' });
    }
    return value;
  }

  /**
   * Performs one call, applying the retry policy on retryable failures.
   *
   * @param {{method: string, url: string, headers: Record<string, string>, buildBody?: () => FormData, options: {retry?: object, signal?: AbortSignal}}} request
   * @returns {Promise<{status: number, headers: Headers, buffer: Buffer}>}
   */
  async #send({ method, url, headers, buildBody, body, options }) {
    if (method === 'POST' && !url.endsWith('/uploads')) {
      headers['Idempotency-Key'] = options?.idempotencyKey ?? (await import('node:crypto')).randomUUID();
    }
    const retry = normaliseRetry(options?.retry ?? this.retry);
    let attempt = 0;

    for (;;) {
      attempt += 1;
      try {
        return await this.#attempt({ method, url, headers, buildBody, body, signal: options?.signal });
      } catch (error) {
        if (!(error instanceof ApiminkError) || !error.isRetryable || attempt >= retry.attempts) {
          throw error;
        }
        await sleep(backoffDelay(retry.backoffMs, attempt, error.retryAfter));
      }
    }
  }

  /**
   * Performs exactly one HTTP attempt.
   *
   * @param {{method: string, url: string, headers: Record<string, string>, buildBody?: () => FormData, signal?: AbortSignal}} request
   * @returns {Promise<{status: number, headers: Headers, buffer: Buffer}>}
   */
  async #attempt({ method, url, headers, buildBody, body, signal }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new ApiminkError(`APIMink did not answer within ${this.timeoutMs} ms.`, {
      code: 'request_timeout',
    })), this.timeoutMs);

    const onAbort = () => controller.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) controller.abort(signal.reason);
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      /** @type {RequestInit} */
      const init = { method, headers, signal: controller.signal };
      if (buildBody) init.body = buildBody();
      else if (body !== undefined) init.body = body;

      let response;
      try {
        response = await this.fetchImpl(url, init);
      } catch (cause) {
        throw transportError(cause);
      }

      const buffer = Buffer.from(await response.arrayBuffer());
      if (!response.ok) throw problemError(response.status, response.headers, buffer);
      return { status: response.status, headers: response.headers, buffer };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }
}

/**
 * Normalises a partial retry policy into a complete one.
 *
 * @param {{attempts?: number, backoffMs?: number}|undefined|null} policy
 * @returns {{attempts: number, backoffMs: number}}
 */
function normaliseRetry(policy) {
  const attempts = Number.isFinite(policy?.attempts) ? Math.max(1, Math.trunc(Number(policy.attempts))) : 1;
  const backoffMs = Number.isFinite(policy?.backoffMs) ? Math.max(0, Number(policy.backoffMs)) : 500;
  return { attempts, backoffMs };
}

/**
 * Exponential backoff with jitter, never shorter than the server's `Retry-After`.
 *
 * @param {number} backoffMs Base delay.
 * @param {number} attempt Attempt number that just failed (1-based).
 * @param {number|null} retryAfter Server hint in milliseconds.
 * @returns {number}
 */
function backoffDelay(backoffMs, attempt, retryAfter) {
  const exponential = Math.min(MAX_BACKOFF_MS, backoffMs * 2 ** (attempt - 1));
  const jittered = exponential > 0 ? exponential * (0.75 + Math.random() * 0.5) : 0;
  const honoured = retryAfter === null ? 0 : Math.min(MAX_BACKOFF_MS, retryAfter);
  return Math.max(jittered, honoured);
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Builds the metadata object returned alongside an IP lookup payload.
 *
 * @param {{status: number, headers: Headers}} response
 * @returns {{requestId: string|null, credits: number|null, remaining: number|null, source: string|null, quota: string|null, status: number}}
 */
function metaOf(response) {
  return {
    requestId: textHeader(response.headers, 'x-apimink-request-id'),
    credits: intHeader(response.headers, 'x-apimink-credits-cost'),
    remaining: intHeader(response.headers, 'x-apimink-credits-remaining'),
    source: textHeader(response.headers, 'x-apimink-source'),
    quota: textHeader(response.headers, 'x-apimink-quota'),
    status: response.status,
  };
}

/**
 * Parses a JSON body, returning `null` when the bytes are not JSON.
 *
 * @param {{buffer: Buffer}} response
 * @returns {any}
 */
function parseJsonBody(response) {
  return safeJson(response.buffer);
}

/**
 * @param {Buffer} buffer
 * @returns {any}
 */
function safeJson(buffer) {
  const text = buffer.toString('utf8').trim();
  if (text.length === 0) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Converts a thrown `fetch` failure into an {@link ApiminkError}.
 *
 * @param {unknown} cause
 * @returns {ApiminkError}
 */
function transportError(cause) {
  if (cause instanceof ApiminkError) return cause;
  const isTimeout = cause instanceof Error && (cause.name === 'AbortError' || cause.name === 'TimeoutError');
  return new ApiminkError(
    isTimeout
      ? 'The request to APIMink timed out.'
      : `Could not reach APIMink: ${cause instanceof Error ? cause.message : String(cause)}`,
    { code: isTimeout ? 'request_timeout' : 'network_error' },
  );
}

/**
 * Converts a non-2xx answer into an {@link ApiminkError}.
 *
 * @param {number} status HTTP status.
 * @param {Headers} headers Response headers.
 * @param {Buffer} buffer Response body.
 * @returns {ApiminkError}
 */
function problemError(status, headers, buffer) {
  const problem = safeJson(buffer);
  const code = codeFromProblem(problem, status);
  const detail = problem && typeof problem === 'object' && typeof problem.detail === 'string' ? problem.detail : null;
  const title = problem && typeof problem === 'object' && typeof problem.title === 'string' ? problem.title : null;
  const type = problem && typeof problem === 'object' && typeof problem.type === 'string' ? problem.type : null;
  const errors = problem && typeof problem === 'object' && problem.errors && typeof problem.errors === 'object'
    ? problem.errors
    : null;

  return new ApiminkError(detail ?? title ?? `APIMink returned HTTP ${status}.`, {
    status,
    code,
    title,
    detail,
    type,
    errors,
    requestId: textHeader(headers, 'x-apimink-request-id'),
    retryAfter: parseRetryAfter(headers.get('retry-after')),
  });
}

export default ApiminkClient;
