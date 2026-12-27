import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { connect, describe } from './lib/client.mjs';

import { listRecipes, recipes } from './recipes.mjs';
const [name, ...args] = process.argv.slice(2);

async function run() {
  if (!name || ['--help', '--list'].includes(name)) {
    console.log((await listRecipes()).join('\n'));
    console.log('\nnode run.mjs --check   Check the public catalog without sending files or spending credits.');
    return;
  }
  if (name === '--check') {
    const { baseUrl } = connect();
    console.log('Availability from ' + baseUrl + '/api/catalog');
    console.log((await listRecipes(baseUrl)).join('\n'));
    return;
  }
  if (!Object.hasOwn(recipes, name)) throw Error('Unknown recipe. Run node run.mjs --list.');
  if (args.length && !recipes[name].usage) throw Error('This recipe uses built-in sample data. Omit the input.');
  if (args.length > 1 && name !== 'pdf') throw Error('Expected at most one input.');
  const api = connect();
  const { default: recipe } = await import('./recipes/' + name + '.mjs');
  const fixture = file => new URL('./fixtures/' + file, import.meta.url);
  const file = async (arg, fallback) => ({
    name: arg ? basename(arg) : fallback,
    data: await readFile(arg || fixture(fallback)),
  });
  const page = async fallback => {
    if (!args[0]) return { html: await readFile(fixture(fallback), 'utf8') };
    const url = new URL(args[0]);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('Use a public web URL.');
    return { url: url.href };
  };
  let dir;
  const save = async (output, data) => {
    if (!dir) {
      await mkdir('out', { recursive: true });
      dir = await mkdtemp(join('out', name + '-'));
    }
    const path = join(dir, output);
    await writeFile(path, data, { flag: 'wx', mode: 0o600 });
    console.log(path);
  };
  const result = await recipe({ api, args, file, page, save });
  if (result) console.log(JSON.stringify(result, null, 2));
}

run().catch(error => {
  console.error(describe(error));
  process.exitCode = 1;
});
