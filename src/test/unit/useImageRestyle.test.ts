import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useImageRestyle } from '@/hooks/admin/useImageRestyle';
const m = vi.hoisted(() => ({ invoke: vi.fn(), upload: vi.fn(), frame: vi.fn(), redraw: vi.fn(), create: vi.fn(), revoke: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: m.invoke }, storage: { from: () => ({ upload: m.upload, getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn/${path}` } }) }) } } }));
vi.mock('@/lib/articleImageFrame', () => ({ frameImage: m.frame }));
vi.mock('@/lib/chartRedrawRender', () => ({ imageSize: async () => ({ w: 1320, h: 573 }), redrawChart: m.redraw }));
const base = `${import.meta.env.VITE_SUPABASE_URL}/storage/v1/object/public/signal-media/teacher/`;
const a = `${base}a.png`, b = `${base}b.png`;
beforeEach(() => {
  vi.clearAllMocks(); m.invoke.mockResolvedValue({ data: { route: 'frame' }, error: null });
  m.frame.mockResolvedValue(new Blob(['png'])); m.redraw.mockResolvedValue(new Blob(['redraw'])); m.upload.mockResolvedValue({ error: null });
  m.create.mockImplementation(() => `blob:${Math.random()}`);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: m.create, revokeObjectURL: m.revoke }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
async function ready(result: { current: ReturnType<typeof useImageRestyle> }, n = 1) {
  await waitFor(() => expect(result.current.items.filter((i) => i.status === 'ready')).toHaveLength(n));
}
describe('shared image suggestion lifecycle', () => {
  it('prepares a local frame preview; uploads only on acceptance', async () => {
    const { result } = renderHook(() => useImageRestyle('teacher'));
    act(() => result.current.prepare(a)); await ready(result);
    expect(result.current.items[0].how).toBe('frame'); expect(m.upload).not.toHaveBeenCalled();
    let url; await act(async () => { url = await result.current.materialize(a); });
    expect(url).toContain('https://cdn/teacher/frame-'); expect(m.upload).toHaveBeenCalledTimes(1);
    expect(result.current.items[0].status).toBe('ready'); // generating/uploading cannot imply acceptance
  });
  it('all fields share a serial queue, duplicate submissions do not consume quota again', async () => {
    let resolve: ((v: unknown) => void) | undefined;
    m.invoke.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    const first = renderHook(() => useImageRestyle('teacher')), second = renderHook(() => useImageRestyle('teacher'));
    act(() => { first.result.current.prepare(a); first.result.current.prepare(a); second.result.current.prepare(b); });
    await waitFor(() => expect(m.invoke).toHaveBeenCalledTimes(1));
    expect(second.result.current.items[0].status).toBe('queued');
    await act(async () => { resolve?.({ data: { route: 'frame' }, error: null }); });
    await ready(first.result); await ready(second.result); expect(m.invoke).toHaveBeenCalledTimes(2);
  });
  for (const code of ['quota_exceeded','ai_busy','ai_credits','ai_failed']) it(`${code} yields a frame`, async () => {
    m.invoke.mockResolvedValue({ data: { error: code }, error: null });
    const { result } = renderHook(() => useImageRestyle('teacher')); act(() => result.current.prepare(a));
    await ready(result); expect(result.current.items[0].how).toBe('frame');
  });
  it('owner/auth rejection cannot frame', async () => {
    m.invoke.mockResolvedValue({ data: { error: 'FORBIDDEN' }, error: null });
    const { result } = renderHook(() => useImageRestyle('teacher')); act(() => result.current.prepare(a));
    await waitFor(() => expect(result.current.items[0].status).toBe('failed')); expect(m.frame).not.toHaveBeenCalled();
  });
  it('forced data screenshot skips AI and keeps values in deterministic frame', async () => {
    const { result } = renderHook(() => useImageRestyle('teacher')); act(() => result.current.prepare(a,true));
    await ready(result); expect(m.invoke).not.toHaveBeenCalled(); expect(m.frame).toHaveBeenCalledWith(a);
  });
  it('text-free illustration uses the generated image, never auto-accepts', async () => {
    m.invoke.mockResolvedValue({ data: { route: 'restyle', url: `${base}ai-result.png` }, error: null });
    const { result } = renderHook(() => useImageRestyle('teacher')); act(() => result.current.prepare(a));
    await ready(result); expect(result.current.items[0]).toMatchObject({ status:'ready', how:'restyle', newSrc:`${base}ai-result.png` });
    expect(m.frame).not.toHaveBeenCalled();
  });
  it('failed frame uploads keep the suggestion retryable', async () => {
    const { result } = renderHook(() => useImageRestyle('teacher')); act(() => result.current.prepare(a)); await ready(result);
    m.upload.mockResolvedValue({ error: new Error('failed') });
    await expect(result.current.materialize(a)).rejects.toThrow('failed'); expect(result.current.items[0].status).toBe('ready');
  });
  it('unmount invalidates queued work and releases local previews', async () => {
    const { result, unmount } = renderHook(() => useImageRestyle('teacher')); act(() => result.current.prepare(a)); await ready(result);
    const url=result.current.items[0].newSrc; unmount(); expect(m.revoke).toHaveBeenCalledWith(url);
  });
  it('redraw route: local preview first, uploads as redraw- only on acceptance, never auto-accepted', async () => {
    m.invoke.mockResolvedValue({ data: { route: 'redraw', spec: { v: 1 } }, error: null });
    const { result } = renderHook(() => useImageRestyle('teacher')); act(() => result.current.prepare(a)); await ready(result);
    expect(result.current.items[0].how).toBe('redraw'); expect(m.frame).not.toHaveBeenCalled(); expect(m.upload).not.toHaveBeenCalled();
    expect(m.invoke.mock.calls[0][1].body).toMatchObject({ image_width: 1320, image_height: 573 });
    let url; await act(async () => { url = await result.current.materialize(a); });
    expect(url).toContain('https://cdn/teacher/redraw-'); expect(result.current.items[0].status).toBe('ready');
  });
  it('redraw whose marks cannot be verified on the original falls back to the 1:1 frame', async () => {
    m.invoke.mockResolvedValue({ data: { route: 'redraw', spec: { v: 1 } }, error: null }); m.redraw.mockResolvedValue(null);
    const { result } = renderHook(() => useImageRestyle('teacher')); act(() => result.current.prepare(a)); await ready(result);
    expect(result.current.items[0].how).toBe('frame'); expect(m.frame).toHaveBeenCalledTimes(1);
  });
  it('teacher-marked data screenshot skips AI and redraw entirely', async () => {
    const { result } = renderHook(() => useImageRestyle('teacher')); act(() => result.current.prepare(a, true)); await ready(result);
    expect(m.invoke).not.toHaveBeenCalled(); expect(m.redraw).not.toHaveBeenCalled(); expect(result.current.items[0].how).toBe('frame');
  });
});
