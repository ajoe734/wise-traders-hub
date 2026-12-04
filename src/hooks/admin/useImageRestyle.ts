import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { frameImage } from '@/lib/articleImageFrame';
import { imageSize, redrawChart } from '@/lib/chartRedrawRender';
import type { ChartSpec } from '../../../supabase/functions/_shared/chartRedrawCore';
import { canFrameAfterAiError, isRestylableUpload } from '@/lib/imageRestyle';

export interface ImageSuggestion {
  oldSrc: string;
  newSrc?: string;
  blob?: Blob;
  how?: 'restyle' | 'frame' | 'redraw';
  status: 'queued' | 'working' | 'ready' | 'accepted' | 'kept' | 'failed';
  error?: string;
}
// All journal fields share one queue, preventing a four-image paste from firing four AI calls at once.
let tail: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const next = tail.then(job, job);
  tail = next.catch(() => undefined);
  return next;
}

export function useImageRestyle(expertId?: string) {
  const [items, setItems] = useState<ImageSuggestion[]>([]);
  const itemsRef = useRef<ImageSuggestion[]>([]);
  const mounted = useRef(true);
  const urls = useRef(new Set<string>());
  const generation = useRef(0);
  const update = useCallback((src: string, patch: Partial<ImageSuggestion>) => {
    itemsRef.current = itemsRef.current.map((i) => i.oldSrc === src ? { ...i, ...patch } : i);
    if (mounted.current) setItems(itemsRef.current);
  }, []);
  useEffect(() => {
    mounted.current = true;
    generation.current++;
    itemsRef.current = []; setItems([]);
    return () => {
      mounted.current = false; generation.current++;
      for (const url of urls.current) URL.revokeObjectURL(url);
      urls.current.clear();
    };
  }, [expertId]);

  const prepare = useCallback((src: string, forceFrame = false) => {
    if (!expertId || !isRestylableUpload(src, expertId)) return;
    const existing = itemsRef.current.find((i) => i.oldSrc === src);
    if (existing && !['kept', 'failed'].includes(existing.status)) return;
    const entry: ImageSuggestion = { oldSrc: src, status: 'queued' };
    itemsRef.current = [...itemsRef.current.filter((i) => i.oldSrc !== src), entry];
    setItems(itemsRef.current);
    const gen = generation.current;
    const current = () => mounted.current && gen === generation.current;
    void serial(async () => {
      if (!current()) return;
      update(src, { status: 'working' });
      try {
        let result: { route: 'frame' | 'restyle' | 'redraw'; url?: string; spec?: ChartSpec } = { route: 'frame' };
        if (!forceFrame) {
          const size = await imageSize(src).catch(() => null);
          const { data, error } = await supabase.functions.invoke('article-ai-image', { body: { expert_id: expertId, image_url: src, ...(size ? { image_width: size.w, image_height: size.h } : {}) } });
          if (error || data?.error) {
            let code = data?.error || 'ai_failed';
            if (error && 'context' in error && error.context instanceof Response) {
              code = (await error.context.json().catch(() => null))?.error || code;
              if ([401, 403].includes(error.context.status) && !canFrameAfterAiError(code)) throw new Error('not_own_image');
            }
            if (!canFrameAfterAiError(code)) throw new Error(code);
          } else result = data;
        }
        if (!current()) return;
        if (result?.route === 'restyle' && result.url) {
          update(src, { status: 'ready', how: 'restyle', newSrc: result.url });
        } else {
          // 重畫只在數字與標記都核對通過時採用；否則退回 1:1 相框
          const redrawn = result?.route === 'redraw' && result.spec ? await redrawChart(result.spec, src).catch(() => null) : null;
          if (!current()) return;
          if (redrawn) {
            const url = URL.createObjectURL(redrawn); urls.current.add(url);
            update(src, { status: 'ready', how: 'redraw', newSrc: url, blob: redrawn });
            return;
          }
          const blob = await frameImage(src);
          if (!current()) return;
          const url = URL.createObjectURL(blob); urls.current.add(url);
          update(src, { status: 'ready', how: 'frame', newSrc: url, blob });
        }
      } catch {
        if (current()) update(src, { status: 'failed', error: '圖片暫時無法處理，原圖保持不變。' });
      }
    });
  }, [expertId, update]);

  const materialize = useCallback(async (src: string): Promise<string | undefined> => {
    const entry = itemsRef.current.find((i) => i.oldSrc === src);
    if (!expertId || entry?.status !== 'ready' || !entry.newSrc) return;
    if (!entry.blob) return entry.newSrc;
    const path = `${expertId}/${entry.how === 'redraw' ? 'redraw' : 'frame'}-${Date.now()}-${crypto.randomUUID()}.png`;
    const { error } = await supabase.storage.from('signal-media').upload(path, entry.blob, { contentType: 'image/png', upsert: false });
    if (error) throw error;
    const url = supabase.storage.from('signal-media').getPublicUrl(path).data.publicUrl;
    update(src, { newSrc: url, blob: undefined });
    return url;
  }, [expertId, update]);
  return { items, prepare, materialize, update };
}
