import { isOwnArticleUpload } from '../../supabase/functions/_shared/articleAiCore';

/** Auth failures never become a client-side permission bypass. Operational AI failures can frame. */
export function canFrameAfterAiError(code: string): boolean {
  return ['quota_exceeded', 'ai_credits', 'ai_unavailable', 'ai_busy', 'ai_failed', 'ai_not_configured', 'internal'].includes(code);
}
export function isRestylableUpload(src: string, expertId: string): boolean {
  return isOwnArticleUpload(src, import.meta.env.VITE_SUPABASE_URL, expertId) && !/\/(?:frame|ai|redraw)-[^/]+$/.test(src);
}
export function imageSources(html: string): string[] {
  return [...new Set(Array.from(new DOMParser().parseFromString(html, 'text/html').querySelectorAll('img')).map((im) => im.getAttribute('src') || '').filter(Boolean))];
}
/** Change image attributes only; never alter identical URL text in notes or links. */
export function replaceImageSource(html: string, oldSrc: string, newSrc: string): string {
  const escaped = newSrc.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  return html.replace(/<img\b[^>]*>/gi, (tag) => tag.replace(/(\ssrc\s*=\s*)(["'])(.*?)\2/i, (match, prefix, quote, src) => {
    const decoded = new DOMParser().parseFromString(`<img src=${quote}${src}${quote}>`, 'text/html').querySelector('img')?.getAttribute('src');
    return decoded === oldSrc ? `${prefix}${quote}${escaped}${quote}` : match;
  }));
}
