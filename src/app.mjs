import { paragraph, applyTranslation, pastedParagraphs } from './article.mjs';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';

const byId = id => document.getElementById(id);
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};
const button = (text, callback, className) => {
  const control = node('button', text, className);
  control.type = 'button';
  control.addEventListener('click', () => run(callback));
  return control;
};
GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

let work, configured = false, local = false, busy = false, stop = false, imageTarget;
let pdfUrl, pdfFor, pendingSave = Promise.resolve(), noticeTimer;
const dialog = byId('dialog');

function notice(message) {
  const bar = byId('notice');
  bar.textContent = message;
  bar.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { bar.hidden = true; }, 9000);
}
async function run(action) {
  try { await action(); }
  catch (error) { notice(error.message || String(error)); }
}
async function api(path, data, { method = 'POST', headers = {} } = {}) {
  const response = await fetch('/api/' + path, data === undefined ? {} : {
    method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || '请求失败。'), { status: response.status });
  return result;
}
function showDialog(title, content, actions = []) {
  dialog.close();
  const bar = node('div', undefined, 'dialog-actions');
  bar.append(button('关闭', () => dialog.close()), ...actions);
  byId('dialog-content').replaceChildren(node('h2', title), content, bar);
  dialog.showModal();
}
function field(tag, label, value = '') {
  const wrapper = node('label', label);
  const control = node(tag);
  control.value = value;
  wrapper.append(control);
  return { wrapper, control };
}
async function recent() {
  const { items } = await api('works');
  byId('recent-count').textContent = items.length ? items.length + ' 份' : '';
  byId('recent').replaceChildren(...(items.length ? items.map(item => {
    const row = button(item.title, async () => open(await api('works/' + item.id)), 'recent-entry');
    row.append(node('small', new Date(item.changed).toLocaleDateString('zh-CN')));
    return row;
  }) : [node('p', '生成的双语文章会出现在这里。', 'recent-empty')]));
}
function invalidatePdf() {
  if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  pdfUrl = pdfFor = null;
  byId('download').hidden = true;
}
function update(next) {
  work = next;
  invalidatePdf();
  render();
}
function open(next) {
  byId('home').hidden = true;
  byId('workspace').hidden = false;
  update(next);
  window.scrollTo(0, 0);
}
async function create(input) {
  if (!input.blocks.length) throw new Error('先加入一段正文。');
  if (!input.blocks.some(block => block.kind === 'heading' && block.source === input.title)) {
    input.blocks.unshift(paragraph(input.title, 'heading'));
  }
  open(await api('works', input));
}
function save(change) {
  const step = pendingSave.catch(() => {}).then(async () => {
    const base = work;
    const draft = change(base);
    byId('saved').textContent = '正在保存';
    try {
      update(await api('works/' + base.id, { draft, baseRev: base.revision }, { method: 'PATCH' }));
    } catch (error) {
      byId('saved').textContent = '尚未同步';
      if (error.status === 409) {
        const content = node('p', '其他设备已有更新。可查看最新稿，或把这次编辑存成一份独立副本。');
        showDialog('已有更新', content, [
          button('另存本次编辑', async () => { const { id, revision, ...copy } = draft; open(await api('works', copy)); dialog.close(); }),
          button('打开最新稿', async () => { update(await api('works/' + base.id)); dialog.close(); }, 'primary')
        ]);
      }
      throw error;
    }
  });
  pendingSave = step;
  return step;
}
const patchBlock = (id, transform) => save(draft => ({ ...draft, blocks: draft.blocks.map(block => block.id === id ? transform(block) : block) }));
const counts = () => ({
  missing: work.blocks.filter(block => block.kind !== 'code' && block.source && !(block.zh && block.en)),
  images: work.blocks.filter(block => block.kind === 'image' && !block.asset)
});

function render() {
  byId('work-title').textContent = work.title;
  byId('work-meta').textContent = [work.author, work.sourceUrl ? new URL(work.sourceUrl).hostname : '', '版本 ' + work.revision].filter(Boolean).join(' · ');
  byId('saved').textContent = '已保存';
  const { missing, images } = counts();
  byId('count').textContent = missing.length + ' 段待补译' + (images.length ? ' · ' + images.length + ' 张图待补' : '');
  byId('retryImages').hidden = !images.length;
  byId('translate').textContent = missing.length ? '补齐翻译' : '重译全文';
  byId('translate').disabled = busy;
  byId('preview').disabled = busy;
  byId('stop').hidden = !busy;
  byId('back').disabled = busy;
  byId('history').disabled = busy;
  const outline = byId('outline');
  outline.replaceChildren(...work.blocks.filter(item => item.kind === 'heading').slice(0, 70).map(row =>
    button((row.zh || row.en).slice(0, 80), () => byId('block-' + row.id).scrollIntoView({ block:'start' }))));
  byId('blocks').replaceChildren(...work.blocks.map(block => {
    const section = node('section', undefined, 'pair ' + block.kind);
    section.id = 'block-' + block.id;
    if (block.kind === 'image' && block.asset) {
      const image = node('img');
      image.src = '/api/assets/' + block.asset;
      image.alt = block.alt || '原文插图';
      image.loading = 'lazy';
      section.append(image);
    }
    if (block.kind === 'code') { section.append(node('pre', block.source)); return section; }
    if (block.source) {
      section.append(node('p', block.zh || '中文待译', block.zh ? 'zh' : 'pending'));
      const original = node('p', block.en || 'English translation pending', block.en ? 'en' : 'pending');
      original.lang = 'en';
      section.append(original);
    }
    const actions = node('div', undefined, 'pair-actions');
    if (block.source) actions.append(button('校对', () => edit(block)), button('重译本段', () => translateRows([block.id])));
    if (block.kind === 'image' && !block.asset) actions.append(button('补本地图片', () => { imageTarget = block.id; byId('image-file').click(); }));
    section.append(actions);
    if (block.suggestion) {
      const proposal = node('div', undefined, 'proposal');
      proposal.append(node('strong', '这处译文已手动校对'), node('p', block.suggestion.value),
        button('保留我的修改', () => patchBlock(block.id, item => ({ ...item, suggestion: null }))),
        button('采用建议', () => patchBlock(block.id, item => ({ ...item, [item.suggestion.lang]: item.suggestion.value, suggestion: null })), 'primary'));
      section.append(proposal);
    }
    return section;
  }));
}
function edit(row) {
  const language = row.lang === 'zh' ? 'en' : 'zh';
  const { wrapper, control } = field('textarea', language === 'zh' ? '中文译文' : '英文译文', row[language]);
  showDialog('校对这一段', wrapper, [button('保存修改', async () => {
    const value = control.value.trim();
    await patchBlock(row.id, item => ({ ...item, [language]: value, protected: [...new Set([...item.protected, language])], suggestion: null }));
    dialog.close();
    byId('block-' + row.id).scrollIntoView({ block:'nearest' });
  }, 'primary')]);
  control.focus();
}
async function fillPictures() {
  const target = work.id;
  const list = counts().images.filter(block => block.imageUrl);
  for (const row of list) {
    if (work.id !== target) return;
    try {
      const { asset } = await api('picture', { url: row.imageUrl });
      if (work.id === target) await patchBlock(row.id, item => ({ ...item, asset }));
    } catch (error) {
      if (error.status === 409) throw error;
    }
  }
  if (work.id === target && counts().images.length) notice('部分插图未能读取，可以从本地补图。');
}
async function translateRows(ids) {
  if (busy) return;
  if (!configured) throw new Error('请先在「设置」中配置 OpenAI API Key。');
  const target = work.id;
  busy = true;
  stop = false;
  render();
  try {
    const initial = work.blocks.filter(item => ids.includes(item.id) && item.source);
    for (let i = 0; i < initial.length && !stop; i += 3) {
      byId('count').textContent = '翻译中 · ' + i + ' / ' + initial.length;
      const rows = initial.slice(i, i + 3).map(({ id, source, lang }) => ({ id, source, lang }));
      const reply = await api('translate', { rows }, { headers: { 'Idempotency-Key': crypto.randomUUID() } });
      if (work.id !== target) break;
      const fresh = await api('works/' + target);
      if (fresh.revision > work.revision) work = fresh;
      const replacements = new Map(reply.items.map(item => [item.id, item.translation]));
      await save(base => {
        return { ...base, blocks: base.blocks.map(block => {
          const source = rows.find(row => row.id === block.id);
          return source?.source === block.source && replacements.has(block.id) ? applyTranslation(block, replacements.get(block.id)) : block;
        }) };
      });
    }
    if (!stop && !counts().missing.length && !counts().images.length) notice('双语段落已配齐，可以预览 PDF。');
  } finally {
    busy = false;
    render();
  }
}
function sample() {
  const contents = [
    ['换型后的第一批。','The first batch after changeover.','heading'],
    ['换型后，首批电芯的良率降至 96%。操作员调整了光源，复测前保留原始图像。','After the changeover, the yield of the first batch of cells fell to 96%. The operator adjusted the lighting and kept the original images before retesting.','text'],
    ['这次复测只验证误判，节拍和真实缺陷仍要单独测量。','This retest checks false positives only. Cycle time and actual defects still need to be measured separately.','text']
  ];
  return create({ title:contents[0][0], author:'Reader · 虚构样稿', blocks:contents.map(([zh,en,kind]) => ({ ...paragraph(zh,kind,'zh'), en })) });
}
function fileToBitmap(file) {
  return createImageBitmap(file).then(bitmap => {
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const canvas = node('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { alpha:false });
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return new Promise((resolve, reject) => canvas.toBlob(file => file ? resolve(file) : reject(new Error('图片转换失败。')), 'image/jpeg', .86));
  });
}
async function preview() {
  await pendingSave;
  const { missing, images } = counts();
  if (missing.length || images.length) throw new Error('还有缺译或缺图，补齐后即可生成 PDF。');
  byId('preview').disabled = true;
  const revision = work.id + ':' + work.revision;
  try {
    if (pdfFor !== revision) {
      byId('saved').textContent = '正在排版';
      const snapshot = structuredClone(work);
      const media = {};
      for (const row of snapshot.blocks.filter(item => item.asset)) {
        const response = await fetch('/api/assets/' + row.asset);
        if (!response.ok) throw new Error('有图片无法读取。');
        const file = await fileToBitmap(await response.blob());
        media[row.id] = { bytes: await file.arrayBuffer(), type: file.type };
      }
      const reply = await new Promise((resolve, reject) => {
        const worker = new Worker('/pdf-worker.js', { type:'module' });
        worker.onerror = () => { worker.terminate(); reject(new Error('PDF 排版进程异常。')); };
        worker.onmessage = ({ data }) => {
          if (data.total) { byId('saved').textContent = '正在排版 · ' + data.completed + ' / ' + data.total; return; }
          worker.terminate();
          if (data.error) reject(new Error(data.error)); else resolve(data);
        };
        worker.postMessage({ work:snapshot, images:media }, Object.values(media).map(item => item.bytes));
      });
      if (work.id + ':' + work.revision !== revision) throw new Error('稿件已更新，请重新预览。');
      invalidatePdf();
      pdfUrl = URL.createObjectURL(new Blob([reply.bytes], { type:'application/pdf' }));
      pdfFor = revision;
      for (const id of ['download','pdf-download']) {
        byId(id).href = pdfUrl;
        byId(id).download = work.title.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 80) + '.pdf';
        byId(id).hidden = false;
      }
    }
    const task = getDocument({ url:pdfUrl, useSystemFonts:false });
    const document = await task.promise;
    byId('pdf').showModal();
    const pages = byId('pdf-pages');
    pages.replaceChildren();
    const observer = new IntersectionObserver(entries => {
      for (const hit of entries.filter(entry => entry.isIntersecting)) {
        observer.unobserve(hit.target);
        void run(async () => {
          const page = await document.getPage(Number(hit.target.dataset.page));
          const canvas = node('canvas');
          const scale = Math.max(1, hit.target.clientWidth / 595) * Math.min(2, devicePixelRatio);
          const viewport = page.getViewport({ scale });
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          hit.target.append(canvas);
          await page.render({ canvas, canvasContext:canvas.getContext('2d'), viewport }).promise;
        });
      }
    }, { root:byId('pdf'), rootMargin:'240px' });
    for (let i = 1; i <= document.numPages; i++) {
      const sheet = node('div', undefined, 'pdf-page');
      sheet.dataset.page = i;
      sheet.setAttribute('aria-label', '第 ' + i + ' 页');
      pages.append(sheet);
      observer.observe(sheet);
    }
    byId('pdf').addEventListener('close', () => { observer.disconnect(); void task.destroy(); }, { once:true });
  } finally {
    byId('preview').disabled = false;
    byId('saved').textContent = '已保存';
  }
}

byId('entry').onsubmit = event => {
  event.preventDefault();
  void run(async () => {
    const control = event.submitter;
    control.disabled = true;
    control.textContent = '读取正文中…';
    try {
      await importLink(byId('source').value.trim());
    } finally { control.disabled = false; control.textContent = '生成双语 PDF'; }
  });
};
async function importLink(url, xConsent = false) {
  const result = await api('import',{url,xConsent});
  if (result.confirmX) {
    showDialog('读取 X 公开帖子',node('p','将作者名和帖子编号发送给 FxTwitter。公开正文中的图片由 X 媒体站点提供。'),
      [button('读取公开帖子',async () => { dialog.close(); await importLink(url,true); },'primary')]);
    return;
  }
  if (result.external) {
    showDialog('正文在外部网站', node('p',new URL(result.external).hostname),
      [button('读取原站',async () => { dialog.close(); await importLink(result.external); },'primary')]);
    return;
  }
  await create(result);
  const images = fillPictures();
  if (configured) await translateRows(counts().missing.map(row=>row.id));
  await images;
}
byId('paste').onclick = () => {
  const holder = node('div');
  const title = field('input','文章标题');
  const body = field('textarea','正文（段落之间留一行空白）');
  const check = node('input');
  check.type = 'checkbox';
  const pairOption = node('label', '原稿已按中英段落成对排列', 'pair-option');
  pairOption.prepend(check);
  holder.append(title.wrapper, body.wrapper, pairOption);
  showDialog('粘贴正文', holder, [button('创建作品', async () => {
    const blocks = pastedParagraphs(body.control.value, check.checked);
    await create({ title:title.control.value.trim() || '未命名文章', blocks });
    dialog.close();
    if (configured) await translateRows(counts().missing.map(row => row.id));
  }, 'primary')]);
};
byId('import').onclick = () => byId('file').click();
byId('sample').onclick = () => run(sample);
byId('file').onchange = () => run(async () => {
  const input = byId('file');
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > 4_000_000) throw new Error('请导入小于 4 MB 的文件。');
  const text = await file.text();
  if (/\.html?$/i.test(file.name)) {
    await create(await api('import', { markup:text }));
    await fillPictures();
  } else if (/\.json$/i.test(file.name)) {
    const data = JSON.parse(text);
    const old = data.doc || data;
    if (!Array.isArray(old.blocks)) throw new Error('没有找到旧稿的段落。');
    const blocks = old.blocks.filter(item => item.zh || item.en).map(item => {
      const value = item.en || item.zh;
      const row = paragraph(value, item.kind === 'title' ? 'heading' : item.kind === 'code' ? 'code' : 'text');
      if (item.zh && item.en && item.zh !== item.en) return { ...row, zh:item.zh, en:item.en, protected:['zh'] };
      return row;
    });
    await create({ title:typeof old.title === 'string' ? old.title : old.title?.zh || old.title?.en || file.name, blocks });
  } else await create({ title:file.name.replace(/\.[^.]+$/, ''), blocks:text.trim().split(/\n\s*\n/).filter(Boolean).map(value => paragraph(value)) });
});
byId('image-file').onchange = () => run(async () => {
  const control = byId('image-file');
  const photo = control.files[0];
  control.value = '';
  if (!photo || !imageTarget) return;
  const file = await fileToBitmap(photo);
  const result = await fetch('/api/assets', { method:'POST', headers:{ 'content-type':file.type }, body:file });
  if (!result.ok) throw new Error('图片没有保存成功。');
  const { asset } = await result.json();
  await patchBlock(imageTarget, row => ({ ...row, asset }));
});
byId('translate').onclick = () => run(() => {
  const missing = counts().missing;
  return translateRows((missing.length ? missing : work.blocks.filter(row => row.kind !== 'code')).map(row => row.id));
});
byId('retryImages').onclick = () => run(fillPictures);
byId('stop').onclick = () => { stop = true; byId('stop').textContent = '正在停止'; };
byId('preview').onclick = () => run(preview);
byId('pdf-close').onclick = () => byId('pdf').close();
byId('back').onclick = () => run(async () => {
  await pendingSave.catch(() => {});
  byId('workspace').hidden = true;
  byId('home').hidden = false;
  invalidatePdf();
  await recent();
});
byId('history').onclick = () => run(async () => {
  const list = node('div', undefined, 'recent-list');
  for (const item of (await api('works/' + work.id + '/versions')).items.slice(0, 60)) {
    list.append(button('版本 ' + item.revision + '　' + new Date(item.changed).toLocaleString('zh-CN'), async () => {
      const original = await api('works/' + work.id + '?rev=' + item.revision);
      const content = node('p', original.title + ' · ' + original.blocks.length + ' 个段落组。恢复会写入一个新版本。');
      showDialog('版本 ' + item.revision, content, [button('恢复此版本', async () => {
        update(await api('works/' + work.id + '/restore', { revision:item.revision, baseRev:work.revision }));
        dialog.close();
      }, 'primary')]);
    }, 'recent-entry'));
  }
  showDialog('历史版本', list);
});
byId('settings').onclick = () => {
  if (!local) {
    showDialog('站点设置', node('p', configured ? 'OpenAI 已配置。作品保存到当前私有站点。' : '在 Codex Sites 的站点设置中配置 OPENAI_API_KEY，即可翻译。'));
    return;
  }
  const holder = node('div');
  const fieldKey = field('input', 'OpenAI API Key');
  fieldKey.control.type = 'password';
  fieldKey.control.autocomplete = 'off';
  holder.append(node('p', configured ? '本次运行已配置 OpenAI。可以替换密钥。' : '可用自己的密钥开始翻译。密钥用于本次运行，也可在启动时通过环境变量配置。'), fieldKey.wrapper);
  showDialog('本机设置', holder, [button('用于本次运行', async () => {
    const status = await api('config', { key:fieldKey.control.value.trim() });
    configured = status.configured;
    fieldKey.control.value = '';
    dialog.close();
    notice('OpenAI 已配置。');
  }, 'primary')]);
};

void run(async () => {
  const status = await api('config');
  configured = status.configured;
  local = status.local;
  byId('storage').textContent = local ? '此电脑' : '私有云端';
  await recent();
});
