import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { paragraph, applyTranslation, parseArticle, pastedParagraphs } from '../src/article.mjs';
import { makePdf } from '../src/pdf.mjs';
import { xTarget, parsePost } from '../src/x-post.mjs';

test('retains manual edits when a late translation proposes a replacement', () => {
  const row = { ...paragraph('Yield rose.', 'text', 'en'), zh:'良率提高。', protected:['zh'] };
  const next = applyTranslation(row, '产量提高。');
  assert.equal(next.zh, '良率提高。');
  assert.equal(next.suggestion.value, '产量提高。');
});
test('already bilingual source is grouped without retranslating either paragraph', () => {
  const [row] = pastedParagraphs('Yield rose.\n\n良率提高。', true);
  assert.equal(row.zh,'良率提高。');
  assert.equal(row.en,'Yield rose.');
  assert.throws(() => pastedParagraphs('只有中文版。', true));
});
test('public X shape preserves article and separates external post links', () => {
  const target = xTarget('https://x.com/example/status/123456789');
  const tweet = {id:'123456789',author:{screen_name:'example'},article:{title:'Inspection',content:{
    blocks:[{type:'unstyled',text:'The inspection still uses the first image.'}]
  }}};
  assert.equal(parsePost({tweet},target).blocks[0].en,'The inspection still uses the first image.');
  assert.throws(() => parsePost({tweet:{...tweet,id:'99999'}},target));
  assert.equal(parsePost({tweet:{...tweet,article:null,external:{url:'https://example.org/article'}}},target).external,'https://example.org/article');
});
test('sanitizes imported HTML and preserves figure order and caption', () => {
  const result = parseArticle('<article><p>这是一段超过二十个字符的自制测试文字，用于验证插图顺序。</p><script>private_marker()</script><figure><img src="/fixture.png"><figcaption>光源</figcaption></figure><p>末段。</p></article>', 'https://example.org/a', false);
  assert.deepEqual(result.blocks.map(item => item.kind), ['text','image','text']);
  assert.equal(result.blocks[1].imageUrl, 'https://example.org/fixture.png');
  assert.equal(result.blocks[1].source, '光源');
});
test('exports searchable Chinese then corresponding English over 30 pages with an image', async () => {
  const font = await readFile('public/noto-sc.ttf');
  const image = await readFile('public/mascot.png');
  const rows = Array.from({ length: 132 }, (_, index) => ({
    ...paragraph('试验编号' + (index + 101) + '。良率和生产节拍分别记录。光源位置调整后保留每一次测量的原始结果。'.repeat(4)),
    en: 'English fixture ' + (index + 101) + '. ' + 'Yield and cycle time were recorded separately. Repeat the inspection with the same lighting setup. '.repeat(4)
  }));
  rows.splice(2, 0, { ...paragraph('插图位置。', 'image'), en:'Figure caption.' });
  const { bytes, count } = await makePdf({ title:'长文验收', blocks:rows }, font, { [rows[2].id]:{ type:'image/png', bytes:image } });
  assert.ok(count >= 30, String(count));
  const task = getDocument({ data:Uint8Array.from(bytes), useSystemFonts:false });
  const doc = await task.promise;
  const pages = [];
  for (let number = 1; number <= doc.numPages; number++) {
    const page = await doc.getPage(number);
    pages.push((await page.getTextContent()).items.map(item => item.str).join(' '));
  }
  const compact = pages.join(' ').replace(/\s/g,'');
  assert.ok(compact.includes('良率'));
  let cursor = 0;
  for (let id = 101; id < 233; id++) {
    const zh = compact.indexOf('试验编号' + id + '。', cursor);
    const en = compact.indexOf('Englishfixture' + id + '.', zh);
    assert.ok(zh >= cursor && en > zh, 'pair ' + id);
    cursor = en + 1;
  }
  await task.destroy();
  if (process.env.QA_PDF) await writeFile(process.env.QA_PDF, bytes);
  console.log('Verified pages:', count, 'bytes:', bytes.length);
});
