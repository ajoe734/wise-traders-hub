import { describe, expect, it } from 'vitest';
import { canFrameAfterAiError, imageSources, isRestylableUpload, replaceImageSource } from '@/lib/imageRestyle';

const base = `${import.meta.env.VITE_SUPABASE_URL}/storage/v1/object/public/signal-media/teacher/`;
describe('editorial image safety', () => {
  for (const code of ['quota_exceeded','ai_credits','ai_unavailable','ai_busy','ai_failed','ai_not_configured','internal']) {
    it(`${code} can fall back to framing`, () => expect(canFrameAfterAiError(code)).toBe(true));
  }
  for (const code of ['UNAUTHENTICATED','FORBIDDEN','FORBIDDEN_ADMIN','not_own_image','invalid_input']) {
    it(`${code} cannot bypass the server gate with framing`, () => expect(canFrameAfterAiError(code)).toBe(false));
  }
  it('only original own uploads can be processed', () => {
    expect(isRestylableUpload(`${base}shot.jpg`, 'teacher')).toBe(true);
    expect(isRestylableUpload(`${base}frame-123.png`, 'teacher')).toBe(false);
    expect(isRestylableUpload(`${base}redraw-123.png`, 'teacher')).toBe(false);
    expect(isRestylableUpload(`${base}ai-123.png`, 'teacher')).toBe(false);
    expect(isRestylableUpload(`${base}shot.jpg`, 'other')).toBe(false);
    expect(isRestylableUpload('https://evil.test/photo.png','teacher')).toBe(false);
  });
  it('deduplicates img sources without counting links or text', () => {
    expect(imageSources('<p>a.jpg</p><a href="b.jpg">link</a><img src="a.jpg"><img src="a.jpg"><img src="c.jpg">')).toEqual(['a.jpg','c.jpg']);
  });
  it('acceptance changes img src only, keeping words, alt and links identical', () => {
    const html = '<p>保留 a.jpg 價格 138.88</p><a href="a.jpg">證據</a><img src="a.jpg" alt="a.jpg"><img src="b.jpg">';
    expect(replaceImageSource(html, 'a.jpg', 'new.png')).toBe('<p>保留 a.jpg 價格 138.88</p><a href="a.jpg">證據</a><img src="new.png" alt="a.jpg"><img src="b.jpg">');
  });
  it('undo does not discard newer text edits', () => {
    const current = '<p>老師剛新增 200 元</p><img src="new.png">';
    expect(replaceImageSource(current,'new.png','old.png')).toBe('<p>老師剛新增 200 元</p><img src="old.png">');
  });
  it('missing old image cannot be reinserted by a delayed result', () => {
    expect(replaceImageSource('<p>圖片已刪除</p>', 'old.png','new.png')).toBe('<p>圖片已刪除</p>');
  });
  it('quotes and entities remain valid attributes', () => {
    expect(imageSources(replaceImageSource("<img src='old.png'>",'old.png','new.png?a=1&b="2"'))).toEqual(['new.png?a=1&b="2"']);
  });
});
