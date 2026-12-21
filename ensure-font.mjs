import { readFile, writeFile, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const font = new URL('./public/noto-sc.ttf', import.meta.url);
const version = '2894aab31764f10f29c421bdfd2340d3b382d384';
const checksum = 'a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const existing = await readFile(font).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
if (existing && hash(existing) !== checksum) throw new Error('PDF font checksum does not match the pinned Noto Sans SC version.');
if (!existing) {
  const url = 'https://raw.githubusercontent.com/google/fonts/' + version + '/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf';
  const response = await fetch(url, { signal:AbortSignal.timeout(95_000) });
  if (!response.ok) throw new Error('Could not load the pinned PDF font ('+response.status+').');
  const content = new Uint8Array(await response.arrayBuffer());
  if (hash(content) !== checksum) throw new Error('Downloaded PDF font checksum did not match.');
  const pending = new URL('./public/.noto-sc-'+process.pid+'.tmp',import.meta.url);
  await writeFile(pending,content);
  await rename(pending,font);
}
