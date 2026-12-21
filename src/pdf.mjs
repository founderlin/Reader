import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

const pageSize = [595.28, 841.89];
const margin = 51;
const width = pageSize[0] - 2 * margin;
const height = pageSize[1] - 2 * margin;
const ink = rgb(0.13, 0.13, 0.12);
const muted = rgb(0.31, 0.32, 0.35);
const zhSize = 11.5, enSize = 10.5;
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' });

export function wrap(text, measure, maxWidth) {
  const result = [];
  for (const original of text.split('\n')) {
    let line = '';
    for (const { segment } of segmenter.segment(original)) {
      if (measure(line + segment) <= maxWidth) { line += segment; continue; }
      if (line.trim()) result.push(line.trimEnd());
      line = segment.trimStart();
      if (measure(line) <= maxWidth) continue;
      let remainder = '';
      for (const piece of graphemes.segment(line)) {
        if (remainder && measure(remainder + piece.segment) > maxWidth) {
          result.push(remainder); remainder = '';
        }
        remainder += piece.segment;
      }
      line = remainder;
    }
    result.push(line.trimEnd());
  }
  return result;
}

export async function makePdf(work, fontBytes, images = {}, progress = () => {}) {
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  const font = await document.embedFont(fontBytes, { subset: true });
  const allowed = new Set(font.getCharacterSet());
  const missing = new Set();
  const plan = [];
  const add = (text, size, color) => {
    for (const char of text) {
      if (!/[\r\n]/.test(char) && !allowed.has(char.codePointAt(0))) missing.add(char);
    }
    return wrap(text.replace(/\t/g, '    ').replace(/\r/g, ''), line => font.widthOfTextAtSize(line, size), width)
      .map(text => ({ text, size, color, height: size * 1.63 }));
  };
  for (const block of work.blocks) {
    if (block.kind !== 'code' && (block.kind !== 'image' || block.source) && (!block.zh?.trim() || !block.en?.trim())) {
      throw new Error('先补齐中文和英文段落，再生成 PDF。');
    }
    const lines = block.kind === 'code' ? add(block.source, 9.6, muted)
      : [...add(block.zh || '', block.kind === 'heading' ? 15 : zhSize, ink),
         ...(block.en ? [{ height: 3 }, ...add(block.en, enSize, muted)] : [])];
    if (block.kind === 'image') {
      const item = images[block.id];
      if (!item) throw new Error('有图片尚未保存，请先补图再生成 PDF。');
      const image = item.type === 'image/png' ? await document.embedPng(item.bytes) : await document.embedJpg(item.bytes);
      const scale = Math.min(width / image.width, (height - Math.min(height / 3, lines.reduce((sum, line) => sum + line.height, 0)) - 18) / image.height, 1);
      lines.unshift({ image, width: image.width * scale, height: image.height * scale + 8 });
    }
    plan.push({ id: block.id, lines });
  }
  if (missing.size) throw new Error('当前字体缺少以下字符，请在校对稿处理后重试：' + [...missing].slice(0, 18).join(' '));
  let page, y;
  const nextPage = () => { page = document.addPage(pageSize); y = pageSize[1] - margin; };
  nextPage();
  const pageMap = {};
  if (work.author || work.sourceUrl) {
    for (const line of add([work.author, work.sourceUrl].filter(Boolean).join('\n'), 8.5, muted)) {
      page.drawText(line.text, { x: margin, y: y - line.size, size: line.size, font, color: line.color });
      y -= line.height;
    }
    y -= 10;
  }
  for (const [index, group] of plan.entries()) {
    const total = group.lines.reduce((sum, line) => sum + line.height, 0);
    if (total <= height && total > y - margin && y < pageSize[1] - margin) nextPage();
    pageMap[group.id] = document.getPageCount();
    for (let i = 0; i < group.lines.length; i++) {
      const line = group.lines[i];
      const after = group.lines[i + 1];
      const lone = line.text && after?.text && y - margin >= line.height && y - margin < line.height + after.height && i === 0;
      if (line.height > y - margin || lone) nextPage();
      if (line.image) page.drawImage(line.image, { x: margin, y: y - line.height + 8, width: line.width, height: line.height - 8 });
      if (line.text) page.drawText(line.text, { x: margin, y: y - line.size, size: line.size, font, color: line.color });
      y -= line.height;
    }
    y -= 11;
    progress(index + 1, plan.length);
  }
  for (const [index, sheet] of document.getPages().entries()) {
    sheet.drawText(String(index + 1), { x: pageSize[0] / 2 - 4, y: 27, size: 9, font, color: muted });
  }
  document.setTitle(work.title || 'Reader');
  document.setCreator('Reader');
  return { bytes: await document.save(), count: document.getPageCount(), pageMap };
}
