import { paragraph, publicUrl } from './article.mjs';
import { failure } from './responses.mjs';

const hosts = new Set(['x.com','www.x.com','twitter.com','www.twitter.com']);
export function xTarget(raw) {
  const checked = publicUrl(raw);
  if (!checked) return null;
  const url = new URL(checked);
  if (!hosts.has(url.hostname)) return null;
  const parts = /^\/(?:([A-Za-z0-9_]{1,15})\/status|i\/web\/status)\/(\d{5,22})(?:\/.*)?$/.exec(url.pathname);
  if (!parts) throw failure(422,'请使用带帖子编号的 X 原帖链接。');
  const handle = parts[1] || 'i', id = parts[2];
  return { handle,id, sourceUrl:'https://x.com/'+handle+'/status/'+id, api:'https://api.fxtwitter.com/'+handle+'/status/'+id };
}

export function parsePost(payload,target) {
  const tweet = payload?.tweet;
  if (!tweet || String(tweet.id) !== target.id ||
    target.handle.toLowerCase() !== 'i' && tweet.author?.screen_name?.toLowerCase() !== target.handle.toLowerCase()) {
    throw failure(422,'返回的帖子或作者和原链接不符，无法导入。');
  }
  const article = tweet.article;
  const source = article?.content?.blocks;
  if (!Array.isArray(source) || !source.length) {
    const external = publicUrl(tweet.external?.url || tweet.external?.expanded_url);
    if (external && !hosts.has(new URL(external).hostname)) return { external };
    throw failure(422,'只读取到帖子预览。请粘贴正文，或保存网页后导入。');
  }
  if (!article.title?.trim() || source.length > 3400) throw failure(422,'X 长文标题缺失，或段落过多。');
  const entities = article.content.entityMap || {};
  const index = new Map(Array.isArray(entities) ? entities.map(item=>[String(item.key),item.value]) : Object.entries(entities));
  const assets = new Map((article.media_entities || []).map(item=>[String(item.media_id),item.media_info]));
  const blocks = [];
  for (const unit of source) {
    if (unit.type === 'atomic') {
      let handled = false;
      for (const range of unit.entityRanges || []) {
        const entity = index.get(String(range.key));
        if (entity?.type === 'MARKDOWN' && entity.data?.markdown) {
          blocks.push(paragraph(String(entity.data.markdown),'code'));
          handled = true;
        } else if (entity?.type === 'MEDIA') {
          for (const item of entity.data?.mediaItems || []) {
            const asset = assets.get(String(item.mediaId));
            const preview = asset?.preview_image || asset;
            const url = publicUrl(preview?.original_img_url);
            if (!url || new URL(url).hostname !== 'pbs.twimg.com') throw failure(422,'X 正文的插图索引不完整。请导入已保存网页。');
            const caption = preview?.alt_text || '';
            blocks.push({...paragraph(caption,'image'),imageUrl:url,alt:caption || (asset.preview_image?'动图静态预览':'正文插图')});
            handled = true;
          }
        }
      }
      if (!handled) throw failure(422,'原文有未能识别的嵌入内容。请导入已保存网页。');
    } else {
      const text = String(unit.text || '').trim();
      if (text) blocks.push(paragraph(text,unit.type?.startsWith('header')?'heading':unit.type==='code-block'?'code':'text'));
    }
  }
  if (!blocks.some(item=>item.kind==='text' && item.source.length>14)) throw failure(422,'没有读取到完整长文正文。');
  return { title:article.title,author:tweet.author?.name || '@'+target.handle,sourceUrl:target.sourceUrl,blocks };
}
