// The public catalog describes availability. Reading it never uploads sample files.
export const recipes = {
  ip:         { usage: '[address]',       needs: ['ip-geolocation'] },
  pdf:        { usage: '[a.pdf b.pdf …]', needs: ['pdf-toolkit'] },
  invoice:    { usage: '[invoice.html]',  needs: ['html-to-pdf'] },
  screenshot: { usage: '[url]',           needs: ['screenshots'] },
  markdown:   { usage: '[url]',           needs: ['web-extraction'] },
  signup:     { usage: '',                needs: ['email-validation', 'phone-validation', 'ip-geolocation', 'user-agent'] },
  cutout:     { usage: '[photo.jpg]',     needs: ['background-removal', 'image-processing'] },
  label:      { usage: '[text]',          needs: ['barcodes'] },
  delivery:   { usage: '[YYYY-MM-DD]',    needs: ['holidays', 'time-zone'] },
  monitor:    { usage: '',                needs: ['web-diff'] },
  review:     { usage: '[order.pdf]',     needs: ['document-extract', 'pdf-toolkit'] },
  citations:  { usage: '[manual.pdf]',    needs: ['document-parse', 'pdf-toolkit'] },
  ocr:        { usage: '[scan.pdf]',      needs: ['ocr', 'pdf-toolkit'] },
};

export async function listRecipes(origin) {
  let live;
  if (origin) {
    const response = await fetch(new URL('/api/catalog', origin), {
      headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000), redirect: 'error',
    });
    if (!response.ok) throw Error('Catalog HTTP ' + response.status);
    const catalog = await response.json();
    if (!Array.isArray(catalog) || !catalog.every(p => p && typeof p.slug === 'string' && typeof p.isLive === 'boolean')) {
      throw Error('Unexpected catalog. Check APIMINK_BASE_URL.');
    }
    live = new Set(catalog.filter(p => p.isLive).map(p => p.slug));
  }
  return Object.entries(recipes).map(([name, { usage, needs }]) => {
    const command = ('node run.mjs ' + name + ' ' + usage).trim();
    if (!live) return command;
    const pending = needs.filter(slug => !live.has(slug));
    return command.padEnd(42) + (pending.length ? 'Preview or unavailable: ' + pending.join(', ') : 'Live');
  });
}
