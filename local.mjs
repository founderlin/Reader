import { createServer } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { lookup } from 'node:dns/promises';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, sep, extname } from 'node:path';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import ipaddr from 'ipaddr.js';
import { handle } from './src/server.mjs';

const home = fileURLToPath(new URL('.', import.meta.url));
const app = JSON.parse(await readFile(resolve(home, 'package.json'), 'utf8')).name;
const data = process.env.APP_DATA_DIRECTORY || resolve(homedir(), '.personal-apps', app);
const dist = resolve(home, 'dist/client');
await mkdir(resolve(data, 'assets'), { recursive: true, mode: 0o700 });
const sqlite = new DatabaseSync(resolve(data, 'library.sqlite3'));
sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3500;');
sqlite.exec(await readFile(resolve(home, 'drizzle/0000_library.sql'), 'utf8'));

function same(a, b) {
  const aa = Buffer.from(a || ''), bb = Buffer.from(b || '');
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}

async function publicFetch(url, options) {
  const endpoint = new URL(url);
  const host = endpoint.hostname;
  const answers = await lookup(host, { all: true, verbatim: true });
  if (!answers.length || answers.some(answer => ipaddr.process(answer.address).range() !== 'unicast')) {
    const error = new Error('此链接指向非公开地址。'); error.status = 422; throw error;
  }
  const { address, family } = answers[0];
  return new Promise((resolve, reject) => {
    const req = httpsRequest(endpoint, {
      headers: options.headers, signal: options.signal, agent: false, family,
      lookup: (_name, _options, callback) => callback(null, address, family)
    }, response => {
      const headers = new Headers();
      for (const [key, value] of Object.entries(response.headers)) if (value) headers.set(key, String(value));
      const hasBody = ![204, 304].includes(response.statusCode);
      if (!hasBody) response.resume();
      resolve(new Response(hasBody ? Readable.toWeb(response) : null, { status: response.statusCode, headers }));
    });
    req.once('error', reject);
    req.end();
  });
}

function assetFile(key) {
  const id = key.split('/').at(-1);
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error('Invalid asset key');
  return resolve(data, 'assets', id);
}

const env = {
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  OPENAI_MODEL: process.env.OPENAI_MODEL,
  setKey(key) { env.OPENAI_API_KEY = key; },
  publicFetch,
  DB: {
    prepare(sql) { return { bind(...args) {
      const statement = sqlite.prepare(sql);
      return {
        async run() { return { meta: { changes: Number(statement.run(...args).changes) } }; },
        async get() { return statement.get(...args); },
        async first() { return statement.get(...args); },
        async all() { return { results: statement.all(...args) }; }
      };
    } }; }
  },
  BUCKET: {
    async put(key, bytes, { httpMetadata }) {
      const file = assetFile(key);
      await writeFile(file, bytes, { mode: 0o600 });
      await writeFile(file + '.mime', httpMetadata.contentType, { mode: 0o600 });
    },
    async get(key) {
      try {
        const file = assetFile(key);
        return { body: await readFile(file), httpMetadata: { contentType: await readFile(file + '.mime', 'utf8') } };
      } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    }
  }
};

const session = crypto.randomUUID(), startup = crypto.randomUUID();
const mime = { '.html':'text/html; charset=utf-8', '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css', '.png':'image/png', '.ttf':'font/ttf', '.txt':'text/plain', '.wasm':'application/wasm', '.webp':'image/webp' };
let consumed = false;
const server = createServer(async (req, res) => {
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    if (req.headers.host !== new URL(origin).host || (req.headers.origin && req.headers.origin !== origin)) {
      res.writeHead(403).end(); return;
    }
    const url = new URL(req.url, origin);
    if (url.pathname === '/open' && same(url.searchParams.get('key'), startup) && !consumed) {
      consumed = true;
      res.writeHead(303, { location: '/', 'set-cookie': 'local_session=' + session + '; Path=/; HttpOnly; SameSite=Strict', 'referrer-policy':'no-referrer' }).end();
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const cookie = (req.headers.cookie || '').split(/;\s*/).find(value => value.startsWith('local_session='))?.slice(14);
      if (!same(cookie, session) || req.headers['sec-fetch-site'] === 'cross-site') {
        res.writeHead(401, {'content-type':'application/json'}).end(JSON.stringify({ error:'请从启动器打开此应用。' })); return;
      }
      const body = ['GET','HEAD'].includes(req.method) ? undefined : Readable.toWeb(req);
      const response = await handle(new Request(url, { method: req.method, headers: req.headers, body, ...(body ? { duplex:'half' } : {}) }), env, 'local');
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) Readable.fromWeb(response.body).pipe(res); else res.end();
      return;
    }
    const file = resolve(dist, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
    if (!file.startsWith(dist + sep) || !(await stat(file).catch(() => null))?.isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': mime[extname(file)] || 'application/octet-stream', 'x-content-type-options':'nosniff', 'referrer-policy':'no-referrer' });
    res.end(await readFile(file));
  } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
});
server.listen(Number(process.env.PORT || 0), '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + server.address().port + '/open?key=' + startup;
  console.log(url);
  if (process.env.NO_OPEN === '1') return;
  const command = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', url] : ['xdg-open', url];
  spawn(command[0], command.slice(1), { stdio: 'ignore' }).on('error', () => {});
});
