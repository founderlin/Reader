import { library, limit } from './library.mjs';
import { failure } from './responses.mjs';
import { parseArticle, publicUrl, translate } from './article.mjs';
import { xTarget, parsePost } from './x-post.mjs';

const defaultHosts = ['en.wikipedia.org', 'zh.wikipedia.org', 'upload.wikimedia.org', 'a16z.com', 'www.anthropic.com', 'openai.com', 'developers.openai.com', 'cdn.openai.com', 'raw.githubusercontent.com', 'www.gutenberg.org', 'api.fxtwitter.com', 'pbs.twimg.com'];
const imageTypes = new Set(['image/png','image/jpeg','image/webp','image/gif','image/avif']);
const safeID = /^[a-zA-Z0-9_-]{8,100}$/;
const modelDefault = 'gpt-5-mini';

async function input(request, max = limit) {
  const reader = request.body?.getReader();
  if (!reader) return {};
  let size = 0;
  const utf8 = new TextDecoder();
  let data = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) throw failure(413, '内容太大。');
      data += utf8.decode(value, { stream: true });
    }
    return JSON.parse(data + utf8.decode());
  } catch (error) {
    if (error.status) throw error;
    throw failure(400, '无法读取请求。');
  } finally { await reader.cancel().catch(() => {}); }
}

async function readBytes(response, max) {
  const reader = response.body?.getReader();
  const chunks = [];
  let length = 0;
  if (!reader) throw failure(422, '来源返回空内容。');
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > max) throw failure(413, '来源文件过大，请改用手动导入。');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const all = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.length; }
  return all;
}

export async function readPublic(inputURL, env, accept, max) {
  let url = publicUrl(inputURL);
  const allowed = new Set([...defaultHosts, ...(env.READER_ALLOWED_HOSTS || '').split(',').map(host => host.trim().toLowerCase())]);
  const deadline = AbortSignal.timeout(14_000);
  for (let attempt = 0; attempt < 5; attempt++) {
    if (!url) throw failure(400, '请输入公开 HTTPS 链接。');
    const hostname = new URL(url).hostname;
    if (!env.publicFetch && !allowed.has(hostname)) {
      throw failure(422, '当前云端读取尚未开放此域名。可粘贴正文或导入 HTML。');
    }
    const response = await (env.publicFetch || fetch)(url, {
      redirect: 'manual', signal: deadline,
      headers: { accept: [...accept].join(', ') }
    });
    if (response.status >= 300 && response.status < 400) {
      const redirect = response.headers.get('location');
      await response.body?.cancel();
      url = redirect && publicUrl(redirect, url);
      continue;
    }
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!response.ok || !accept.has(type)) {
      await response.body?.cancel();
      throw failure(422, '来源没有返回可读取的正文或图片。');
    }
    return { bytes: await readBytes(response, max), type, url };
  }
  throw failure(422, '链接跳转次数过多。');
}

export async function common(request, env, owner, feature) {
  const url = new URL(request.url);
  const [root, id, action, sub] = url.pathname.split('/').slice(2);
  const method = request.method;
  const db = library(env.DB);
  if (root === 'config' && method === 'GET') return { configured: !!env.OPENAI_API_KEY, local: !!env.publicFetch };
  if (root === 'config' && method === 'POST' && env.setKey) {
    const { key } = await input(request, 4096);
    if (typeof key !== 'string' || !/^sk-[\w-]{8,256}$/.test(key)) throw failure(400, '请输入有效格式的 OpenAI API Key。');
    await env.setKey(key);
    return { configured: true };
  }
  if (root === 'works' && !id && method === 'GET') return { items: await db.list(owner) };
  if (root === 'works' && !id && method === 'POST') return db.save(owner, crypto.randomUUID(), 0, await input(request));
  if (root === 'works' && safeID.test(id)) {
    if (method === 'PATCH' && !action) {
      const { baseRev, draft } = await input(request);
      if (!Number.isInteger(baseRev) || baseRev < 1 || !draft || typeof draft !== 'object') throw failure(400, '作品版本无效。');
      return db.save(owner, id, baseRev, draft);
    }
    if (method === 'GET' && action === 'versions') return { items: await db.history(owner, id) };
    if (method === 'GET' && !action) {
      const revision = Number(url.searchParams.get('rev') || 0);
      return db.get(owner, id, revision);
    }
    if (method === 'POST' && action === 'restore') {
      const { revision, baseRev } = await input(request, 4096);
      if (![revision, baseRev].every(value => Number.isInteger(value) && value >= 1)) throw failure(400, '作品版本无效。');
      return db.save(owner, id, baseRev, await db.get(owner, id, revision));
    }
  }
  if (root === 'assets' && env.BUCKET) {
    if (method === 'POST' && !id) {
      const type = request.headers.get('content-type');
      if (!imageTypes.has(type)) throw failure(415, '请选择 PNG、JPEG、WebP、GIF 或 AVIF 图片。');
      const data = await readBytes(request, 8_000_000);
      const asset = crypto.randomUUID();
      await env.BUCKET.put(owner + '/' + asset, data, { httpMetadata: { contentType: type } });
      return { asset };
    }
    if (method === 'GET' && safeID.test(id)) {
      const data = await env.BUCKET.get(owner + '/' + id);
      if (!data) throw failure(404, '图片尚未保存。');
      return new Response(data.body, { headers: { 'content-type': data.httpMetadata.contentType, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=3600' } });
    }
  }
  return feature({ root, id, action, sub, method, env, db, owner, request, input: (max) => input(request, max) });
}

export function serve(feature) {
  return async (request, env, owner) => {
    try {
      const result = await common(request, env, owner, feature);
      return result instanceof Response ? result : Response.json(result, { headers: { 'cache-control': 'no-store' } });
    } catch (error) {
      const status = error.status || (error.name === 'TimeoutError' ? 504 : 500);
      if (!error.status) console.error('Request failed', new URL(request.url).pathname, error.name);
      return Response.json({ error: error.status ? error.message : status === 504 ? '本次操作超时，可重试。' : '服务暂时无法处理此操作。当前稿件仍在。' }, { status });
    }
  };
}

export const handle = serve(async ({ root, method, env, db, owner, request, input: body }) => {
  if (method !== 'POST') throw failure(404, '没有这个操作。');
  if (root === 'import') {
    const { url, markup, xConsent } = await body(4_000_000);
    if (typeof markup === 'string') return parseArticle(markup, publicUrl(url), false);
    const target = xTarget(url);
    if (target) {
      if (!xConsent) return { confirmX: true };
      const post = await readPublic(target.api, env, new Set(['application/json']), 4_000_000);
      return parsePost(JSON.parse(new TextDecoder().decode(post.bytes)),target);
    }
    const page = await readPublic(url, env, new Set(['text/html','application/xhtml+xml']), 4_000_000);
    return parseArticle(new TextDecoder().decode(page.bytes), page.url, true);
  }
  if (root === 'picture') {
    const { url } = await body(8192);
    const picture = await readPublic(url, env, imageTypes, 8_000_000);
    const asset = crypto.randomUUID();
    await env.BUCKET.put(owner + '/' + asset, picture.bytes, { httpMetadata: { contentType: picture.type } });
    return { asset };
  }
  if (root === 'translate') {
    const { rows } = await body(120_000);
    const id = request.headers.get('Idempotency-Key');
    if (!safeID.test(id)) throw failure(400, '缺少任务标识。');
    return db.run(owner, id, () => translate(env.OPENAI_API_KEY, env.OPENAI_MODEL || modelDefault, rows));
  }
  throw failure(404, '没有这个操作。');
});
