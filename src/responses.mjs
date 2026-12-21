export function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

export async function respond(key, options) {
  if (!key) throw failure(503, '还没配置 OpenAI API Key。可以先打开示例，或手动编辑和导出。');
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ store: false, ...options }),
    signal: AbortSignal.timeout(95_000)
  });
  if (response.status === 429) throw failure(429, 'OpenAI 暂时限流或额度不足，已完成的内容仍在。');
  if (response.status === 401) throw failure(401, 'OpenAI 拒绝了当前密钥，请核对配置。');
  if (!response.ok) throw failure(502, 'OpenAI 请求失败（' + response.status + '）。可重试当前步骤。');
  const result = await response.json();
  const output = (result.output || []).flatMap(item => item.content || []);
  const text = output.filter(item => item.type === 'output_text').map(item => item.text).join('\n');
  if (!text || result.status === 'incomplete') throw failure(502, '本次结果不完整。请缩小处理范围或重试。');
  return {
    text,
    links: [...new Map(output.flatMap(item => item.annotations || [])
      .filter(item => item.type === 'url_citation' && /^https:\/\//.test(item.url))
      .map(item => [item.url, { url: item.url, title: item.title }])).values()]
  };
}

export async function structured(key, model, name, instruction, input, schema) {
  const reply = await respond(key, {
    model, instructions: instruction, input: JSON.stringify(input),
    text: { format: { type: 'json_schema', name, strict: true, schema } }
  });
  try { return JSON.parse(reply.text); }
  catch { throw failure(502, '模型返回的结果无法读取。请重试。'); }
}
