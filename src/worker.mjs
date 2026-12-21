import { handle } from './server.mjs';

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const owner = request.headers.get('oai-authenticated-user-id');
    if (!owner) return Response.json({ error: '请从私有 Sites 打开。' }, { status: 401 });
    return handle(request, env, owner);
  }
};
