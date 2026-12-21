import { makePdf } from './pdf.mjs';

let font;
self.onmessage = async ({ data }) => {
  try {
    font ||= await fetch('/noto-sc.ttf').then(response => {
      if (!response.ok) throw new Error('未能加载 PDF 字体。');
      return response.arrayBuffer();
    });
    const result = await makePdf(data.work, font, data.images, (completed, total) => self.postMessage({ completed, total }));
    self.postMessage(result, [result.bytes.buffer]);
  } catch (error) { self.postMessage({ error: error.message }); }
};
