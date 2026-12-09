import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = (file) => readFile(new URL(file, root));
const worker = await read('sw.js');
const source = worker.toString();
const [, release] = source.match(/const RELEASE = '([\d.]+)'/);
const html = (await read('index.html')).toString();
if (!html.includes(`data-release="${release}"`) || !html.includes(`./v${release}/`)) {
  throw new Error('HTML и Service Worker относятся к разным релизам');
}
const paths = [
  'index.html', 'manifest.json',
  ...(await readdir(new URL('icons/', root))).filter((name) => name.endsWith('.png'))
    .map((name) => 'icons/' + name),
  ...(await readdir(new URL(`v${release}/`, root))).filter((name) => /\.(css|js)$/.test(name))
    .map((name) => `v${release}/${name}`),
];
const digest = {};
for (const path of paths) digest[path] = createHash('sha256').update(await read(path)).digest('hex');
const block = `/* Release integrity (generated) */\nconst DIGESTS = ${JSON.stringify(digest, null, 2)};\n/* End release integrity */`;
const updated = source.replace(/\/\* Release integrity \(generated\) \*\/[\s\S]*?\/\* End release integrity \*\//, block);
if (process.argv.includes('--check')) {
  if (updated !== source || !source.includes(block)) throw new Error('Обновите контрольные суммы релиза.');
} else if (updated !== source) {
  await writeFile(new URL('sw.js', root), updated);
}
