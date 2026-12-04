import { SEO } from '@/components/SEO';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AdminLayout } from '@/components/layouts/AdminLayout';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { isPublishingWindowOpen, nextPublishMomentLabel } from '@/lib/publishingWindow';
import { useFormDraft } from '@/hooks/useFormDraft';
import { LazyRichTextEditor as RichTextEditor } from '@/components/admin/LazyRichTextEditor';
import { sanitizeRichHtml, htmlToPlainText } from '@/lib/sanitizeHtml';
import { cn } from '@/lib/utils';
import { Plus, Loader2, ArrowLeft, Eye } from 'lucide-react';
import { JournalPreviewDialog } from '@/pages/_signalEditor/JournalPreviewDialog';
import { ExpiringSubscribersBanner } from '@/components/admin/ExpiringSubscribersBanner';
import { toast } from 'sonner';
import {
  emptyTrade, newUid,
  type TradeDraft, type AIAssistFn,
} from '@/pages/_signalEditor/types';
import { CapitalPanel } from '@/pages/_signalEditor/CapitalPanel';
import { BrokerageImportPanel } from '@/pages/_signalEditor/BrokerageImportPanel';
import { ScreenshotImportPanel } from '@/pages/_signalEditor/ScreenshotImportPanel';
import { TradeCard } from '@/pages/_signalEditor/TradeCard';
import {
  buildPublishRows, buildTeachingOnlyRow, buildSimulatedPositions, computeCashSim, validateSignalBatch,
  collectTradeIssues,
  buildComboLegRows,
  validateJournalContentFields, buildPendingContentRows,
} from '@/pages/_signalEditor/derive';
import { evaluatePublishGate } from '@/pages/_signalEditor/publishGate';
import {
  submitPendingMentorEdit, type PendingMentorRpc,
} from '@/pages/_signalEditor/pendingMentorSubmit';

/** production RPC adapter：pending mentor 內容更新唯一的真實出口。 */
const supabasePendingMentorRpc: PendingMentorRpc = (args) =>
  (supabase as any).rpc('update_pending_mentor_journal_batch', args);

import { useSignalEditorData } from '@/hooks/admin/useSignalEditorData';
import { getAssetSpec, resolveAssetClass, sanitizeAssetQuantityUnit } from '@/lib/asset';

const SignalEditor = () => {
  const { expertSlug, batchId: editBatchId } = useParams<{ expertSlug: string; batchId?: string }>();
  const isEditing = !!editBatchId;
  const navigate = useNavigate();
  const { user, hasRole } = useAuth();

  const isCompanyAdmin = hasRole('company_admin');
  const isOwner = !!user?.expertSlug && user.expertSlug === expertSlug;
  const canEdit = isCompanyAdmin || isOwner;

  // ── Form state ────────────────────────────────────────────────────────
  const [teachingTopic, setTeachingTopic] = useState('');
  const [overallSummary, setOverallSummary] = useState('');
  const [learningPoints, setLearningPoints] = useState('');
  const [trades, setTrades] = useState<TradeDraft[]>([emptyTrade()]);
  const [showHistory, setShowHistory] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  /** mentor 本週類型：'trades' = 交易週記（預設）； 'teaching' = 純教學週記，無交易 */
  const [weekType, setWeekType] = useState<'trades' | 'teaching'>('trades');
  const [previewOpen, setPreviewOpen] = useState(false);
  /** 編輯既有批次時：已載入的「已儲存版本」快照，用來判斷有沒有未儲存修改 */
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  /** 編輯既有批次時：這批週記在伺服器上的狀態（pending = 尚未公開） */
  const [batchStatus, setBatchStatus] = useState<string | null>(null);
  const savedStateRef = useRef<{
    teachingTopic: string; overallSummary: string; learningPoints: string; trades: TradeDraft[];
  } | null>(null);
  /** 這批次原本的時間，重存時沿用，避免週記被推到別週 */
  const batchTimesRef = useRef<{ publishedAt: string | null; createdAt: string | null }>({
    publishedAt: null, createdAt: null,
  });

  // ── Data (expert / templates / open positions / capital) ──────────────
  const {
    expert, signalTemplates, openPositions, capital, currency, loading, reloadCapital,
  } = useSignalEditorData({
    expertSlug,
    editBatchId,
    isEditing,
    onBatchLoaded: ({ teachingTopic: tt, overallSummary: os, learningPoints: lp, trades: ts, publishedAt, createdAt, status: st }) => {
      setBatchStatus(st);
      setTeachingTopic(tt);
      setOverallSummary(os);
      setLearningPoints(lp);
      setTrades(ts);
      batchTimesRef.current = { publishedAt, createdAt };
      savedStateRef.current = { teachingTopic: tt, overallSummary: os, learningPoints: lp, trades: ts };
      setSavedSnapshot(JSON.stringify({ teachingTopic: tt, overallSummary: os, learningPoints: lp, trades: ts }));
      // 編輯既有批次：若所有 trade 都是 teaching action，視為純教學週記
      if (ts.length > 0 && ts.every((t: any) => t.action === 'teaching')) {
        setWeekType('teaching');
      }
    },
    onMissingBatch: () => {
      toast.error('找不到要編輯的批次');
      navigate(`/admin/${expertSlug}/signals`, { replace: true });
    },
  });

  const assetClass = resolveAssetClass(expert);
  const assetSpec = getAssetSpec(assetClass);

  // 當 expert 的 asset_class 載入後，校正草稿殘留單位；確保 us_stock 永遠為「股」。
  useEffect(() => {
    if (!expert) return;
    setTrades((prev) => {
      if (prev.length !== 1) return prev;
      const t = prev[0];
      const isEmpty = !t.stockCode && !t.quantity && !t.priceHint && !t.reasonSummary && !t.action;
      if (isEmpty) {
        const fresh = emptyTrade(assetClass);
        if (fresh.quantityUnit === t.quantityUnit) return prev;
        return [{ ...fresh, uid: t.uid }];
      }
      const safeUnit = sanitizeAssetQuantityUnit(t.quantityUnit, assetClass);
      if (safeUnit === t.quantityUnit) return prev;
      return [{ ...t, quantityUnit: safeUnit }];
    });
  }, [expert, assetClass]);

  useEffect(() => {
    if (!expert) return;
    setTrades((prev) => {
      let changed = false;
      const next = prev.map((t) => {
        const safeUnit = sanitizeAssetQuantityUnit(t.quantityUnit, assetClass);
        if (safeUnit === t.quantityUnit) return t;
        changed = true;
        return { ...t, quantityUnit: safeUnit };
      });
      return changed ? next : prev;
    });
  }, [expert, assetClass]);

  const isMentor = expert?.role === 'mentor';
  const publishWindow = isPublishingWindowOpen(assetClass);
  const stockCacheRef = useRef<Map<string, string>>(new Map());

  // ── Draft persistence ────────────────────────────────────────────────
  // 編輯既有批次時，暫存 key 綁該篇週記，避免與「新增」或別篇互相覆蓋。
  const DRAFT_KEY = isEditing ? `signal-editor-${expertSlug}-${editBatchId}` : `signal-editor-${expertSlug}`;
  const draftValue = useMemo(
    () => ({ teachingTopic, overallSummary, learningPoints, trades }),
    [teachingTopic, overallSummary, learningPoints, trades],
  );
  const { discard: discardDraft } = useFormDraft(
    DRAFT_KEY,
    draftValue,
    (saved) => {
      if (typeof saved.teachingTopic === 'string') setTeachingTopic(saved.teachingTopic);
      if (typeof saved.overallSummary === 'string') setOverallSummary(saved.overallSummary);
      if (typeof saved.learningPoints === 'string') setLearningPoints(saved.learningPoints);
      if (Array.isArray(saved.trades) && saved.trades.length > 0) {
        setTrades(saved.trades.map((t: any) => {
          const merged = { ...emptyTrade(assetClass), ...t, uid: t.uid || newUid() };
          return { ...merged, quantityUnit: sanitizeAssetQuantityUnit(merged.quantityUnit, assetClass) };
        }));
      }
    },
    // 編輯模式要等已儲存版本載入完成才開始暫存／還原，否則會被伺服器資料蓋掉
    { enabled: !isEditing || savedSnapshot !== null },
  );

  /** 編輯既有週記時，是否有尚未按「更新週記」的修改 */
  const hasUnsavedChanges = isEditing && savedSnapshot !== null
    && JSON.stringify(draftValue) !== savedSnapshot;

  const revertToSaved = useCallback(() => {
    const snap = savedStateRef.current;
    if (!snap) return;
    setTeachingTopic(snap.teachingTopic);
    setOverallSummary(snap.overallSummary);
    setLearningPoints(snap.learningPoints);
    setTrades(snap.trades);
    discardDraft();
  }, [discardDraft]);

  // 有未儲存修改時，離開頁面前提醒
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedChanges]);

  // ── Permission guard ─────────────────────────────────────────────────
  if (!loading && expert && !canEdit) {
    toast.error('沒有編輯權限');
    navigate(`/admin/${expertSlug}/signals`, { replace: true });
  }

  // ── Trade-row mutators ───────────────────────────────────────────────
  const updateTrade = useCallback((idx: number, patch: Partial<TradeDraft>) =>
    setTrades((prev) => prev.map((t, i) => (i === idx ? { ...t, ...patch } : t))), []);
  const addTrade = useCallback(() => setTrades((prev) => [...prev, emptyTrade(assetClass)]), [assetClass]);
  const removeTrade = useCallback(
    (idx: number) => setTrades((prev) => (prev.length === 1 ? prev : prev.filter((_, i) => i !== idx))),
    [],
  );
  const moveTrade = useCallback((idx: number, dir: -1 | 1) => {
    setTrades((prev) => {
      const next = [...prev];
      const j = idx + dir;
      if (j < 0 || j >= next.length) return prev;
      [next[idx], next[j]] = [next[j], next[idx]];
      return next;
    });
  }, []);

  // ── Stock-name lookup ────────────────────────────────────────────────
  const fetchStockInfo = useCallback(async (idx: number, code: string) => {
    // uppercase 確保台股 ETF 字尾（如 00631L）與大小寫快取一致
    const c = code.trim().toUpperCase();
    const minLen = assetSpec.minSymbolLen;
    if (!c || c.length < minLen) return;
    if (stockCacheRef.current.has(c)) {
      const name = stockCacheRef.current.get(c)!;
      setTrades((prev) => prev.map((t, i) => (i === idx && !t.stockName ? { ...t, stockName: name } : t)));
      return;
    }
    try {
      const { resolveStockName } = await import('@/lib/stockNameResolver');
      const name = await resolveStockName(c);
      if (name) {
        stockCacheRef.current.set(c, name);
        setTrades((prev) => prev.map((t, i) => (i === idx && !t.stockName ? { ...t, stockName: name } : t)));
      }
    } catch { /* ignore */ }
  }, [assetSpec.minSymbolLen]);

  // ── AI assist passthrough ────────────────────────────────────────────
  const callAIAssist = useCallback<AIAssistFn>(async (field, mode, currentHtml, instruction, context) => {
    try {
      const { data, error } = await supabase.functions.invoke('signal-ai-assist', {
        body: { mode, field, content: currentHtml, instruction, context },
      });
      if (error) {
        const msg = (error as any)?.context?.error || error.message || 'AI 助寫失敗';
        toast.error(typeof msg === 'string' ? msg : 'AI 助寫失敗');
        return '';
      }
      if ((data as any)?.error) {
        toast.error((data as any).error);
        return '';
      }
      return sanitizeRichHtml((data as any)?.html || '');
    } catch (e: any) {
      toast.error(e?.message || 'AI 助寫呼叫失敗');
      return '';
    }
  }, []);

  // ── Simulation ───────────────────────────────────────────────────────
  const cashSim = useMemo(() => {
    return computeCashSim(trades, capital);
  }, [capital, trades]);

  const simulatedPositions = useMemo(
    () => buildSimulatedPositions(trades, capital),
    [trades, capital],
  );

  // B2：輸入當下就回報單位／方向／資金問題（送出前不必先存檔）
  const tradeIssues = useMemo(
    () => collectTradeIssues({ expert, trades, capital }),
    [expert, trades, capital],
  );

  // ── Publish ──────────────────────────────────────────────────────────
  const isTeachingOnly = isMentor && weekType === 'teaching';

  /**
   * P0_UNPUBLISHED_JOURNAL_EDIT_ISOLATION_V1
   * 只有「編輯 + 週記老師 + 整批仍是 pending」才屬於內容版本更新：
   * 不重跑資金／持倉驗證，也不走會重建交易帳本的 save_signal_batch。
   */
  const isPendingMentorEdit = isEditing && isMentor && batchStatus === 'pending';

  const handlePublish = async () => {
    // P8：守門順序由 evaluatePublishGate 這個純函式決定（可單測），元件只負責顯示。
    const gate = evaluatePublishGate({
      canEdit,
      assetClass: expert?.asset_class,
      isTeachingOnly,
      teachingTopic,
      validateBatch: () => (isPendingMentorEdit
        ? validateJournalContentFields({ expert, trades })
        : validateSignalBatch({ expert, trades, openPositions, capital })),
    });
    if (gate.blocked) {
      if (!gate.silent && gate.reason) toast.error(gate.reason);
      return;
    }
    if (!expert) return;

    // ── 尚未公開週記：純內容更新，完全不碰交易帳本／資金 ──
    if (isPendingMentorEdit) {
      setSubmitting(true);
      try {
        const contentRows = buildPendingContentRows({
          assetClass, isMentor, teachingOnly: isTeachingOnly,
          teachingTopic, overallSummary, learningPoints, trades,
        });
        const result = await submitPendingMentorEdit({
          expertId: expert.id,
          batchId: editBatchId as string,
          rows: contentRows,
          rpc: supabasePendingMentorRpc,
        });
        if (result.ok === false) {
          toast.error(result.message);
          return;
        }
        toast.success(`已更新 ${result.count} 檔週記`);
        discardDraft();
        navigate(`/admin/${expertSlug}/signals`);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      const batchId = isEditing ? (editBatchId as string) : crypto.randomUUID();
      const status = isMentor ? 'pending' : 'published';

      // 重存既有週記：沿用原本的建立／發布時間，否則會被算成「這一刻」而換到別週。
      const keepTimes = isEditing ? batchTimesRef.current : { publishedAt: null, createdAt: null };

      const rows = isTeachingOnly
        ? buildTeachingOnlyRow({
            expertId: expert.id, batchId, status,
            teachingTopic, overallSummary, learningPoints,
            publishedAt: keepTimes.publishedAt, createdAt: keepTimes.createdAt,
          })
        : buildPublishRows({
            expertId: expert.id, batchId, status, assetClass, isMentor,
            teachingTopic, overallSummary, learningPoints, trades,
            publishedAt: keepTimes.publishedAt, createdAt: keepTimes.createdAt,
          });

      // 原子化寫入：刪舊 trade_records / legs / signals + 插入新資料在同一交易內完成，
      // 任一步失敗整批 rollback，不會出現「舊資料已刪、新資料沒寫進去」的整週遺失。
      const legRows = isTeachingOnly ? [] : buildComboLegRows(rows as any[], trades);
      const { error } = await supabase.rpc('save_signal_batch', {
        _expert_id: expert.id,
        _batch_id: batchId,
        _signals: rows as any,
        _legs: legRows as any,
        _is_editing: isEditing,
      });
      if (error) {
        const msg = error.message || '';
        toast.error(
          msg.includes('forbidden') ? '沒有權限儲存此分析師的資料'
            : msg.includes('empty_signals') ? '沒有可儲存的內容'
            : msg,
        );
        return;
      }


      if (!isMentor) {
        try {
          const { data: pushData, error: pushErr } = await supabase.functions.invoke('line-push-signal', {
            body: { expert_id: expert.id, batch_id: batchId, type: 'publish', is_update: isEditing },
          });
          if (pushErr) console.warn('LINE push (batch) failed:', pushErr);
          else if (pushData?.pushed) console.log('LINE batch pushed:', pushData);
        } catch (e) {
          console.warn('LINE push exception:', e);
        }
      }

      toast.success(
        isEditing
          ? `已更新 ${rows.length} 檔${isMentor ? '週記' : '訊號'}`
          : isMentor ? `週記已儲存，將於本${nextPublishMomentLabel(assetClass)}` : `已發布 ${rows.length} 檔訊號`,
      );
      discardDraft();
      if (expert?.id) reloadCapital();
      navigate(`/admin/${expertSlug}/signals`);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <AdminLayout>
        <div className="flex items-center justify-center h-64 text-muted-foreground">載入中...</div>
      </AdminLayout>
    );
  }

  const contentLabel = isMentor ? '週記' : '訊號';

  return (
    <AdminLayout>
      <SEO title={`${expertSlug || ''} 訊號編輯 | legendflow`} description={'撰寫或編輯策略訊號。'} path={`/admin/${expertSlug || ''}/signals/edit`} noindex />
      <div className="space-y-6 max-w-4xl mx-auto pb-20">
        <ExpiringSubscribersBanner expertId={expert?.id} expertSlug={expert?.slug} enabled={canEdit} />
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => navigate(`/admin/${expertSlug}/signals`)}>
              <ArrowLeft className="h-4 w-4 mr-1" /> 返回列表
            </Button>
            <h1 className="text-2xl font-bold">{isEditing ? '編輯' : '發布新'}{contentLabel}</h1>
          </div>
          <div className="flex items-center gap-2">
            {!publishWindow.open && (
              <span className={cn('text-xs', isMentor ? 'text-muted-foreground' : 'text-destructive')}>
                {isMentor ? '目前先存為待發布，仍可完成週記' : publishWindow.reason}
              </span>
            )}
            <Button
              variant="outline"
              onClick={() => {
                if (hasUnsavedChanges && !window.confirm('有尚未儲存的修改，離開就會消失，確定要離開嗎？')) return;
                navigate(`/admin/${expertSlug}/signals`);
              }}
            >取消</Button>
            {isMentor && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setPreviewOpen(true)}
                title="以前台版型預覽（不會送出）"
              >
                <Eye className="h-4 w-4 mr-1" /> 預覽
              </Button>
            )}
            <Button
              onClick={handlePublish}
              disabled={submitting || (!isMentor && !publishWindow.open)}
              className={cn(isMentor ? 'bg-mentor hover:bg-mentor/90' : 'bg-primary hover:bg-primary/90')}
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              {isEditing ? (isMentor ? '更新週記' : '更新') : (isMentor ? '儲存週記' : '立即發布')}
            </Button>
          </div>
        </div>

        {hasUnsavedChanges && (
          <div
            data-testid="unsaved-changes-bar"
            className="flex items-center justify-between gap-3 flex-wrap rounded-md border border-mentor/50 bg-mentor/5 px-3 py-2"
          >
            <p className="text-xs text-foreground">
              有尚未儲存的修改 — 按「{isMentor ? '更新週記' : '更新'}」才會正式寫入。內容會暫存在這台裝置上。
            </p>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={revertToSaved}>
              還原成已儲存版本
            </Button>
          </div>
        )}


        {isMentor && (
          <Card>
            <CardContent className="p-4 space-y-3">
              <Label className="text-sm">本週類型</Label>
              <div className="flex gap-2 flex-wrap">
                <Button
                  type="button"
                  variant={weekType === 'trades' ? 'default' : 'outline'}
                  size="sm"
                  className={cn(weekType === 'trades' && 'bg-mentor hover:bg-mentor/90')}
                  onClick={() => setWeekType('trades')}
                >交易週記（含進出場 / 觀察）</Button>
                <Button
                  type="button"
                  variant={weekType === 'teaching' ? 'default' : 'outline'}
                  size="sm"
                  className={cn(weekType === 'teaching' && 'bg-mentor hover:bg-mentor/90')}
                  onClick={() => setWeekType('teaching')}
                >純教學週記（無交易）</Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {weekType === 'teaching'
                  ? '本週不會帶任何進出場紀錄，只發布教學主題、整體摘要、教學重點。'
                  : '本週至少有一檔股票操作；若只是想對既有持倉做觀察，可在操作方向選「觀察」。'}
              </p>
            </CardContent>
          </Card>
        )}

        {!isTeachingOnly && capital && (
          <CapitalPanel
            capital={capital}
            cashSim={cashSim}
            simulatedPositions={simulatedPositions}
            trades={trades}
            showHistory={showHistory}
            setShowHistory={setShowHistory}
            addTrade={addTrade}
            updateTrade={updateTrade}
            currency={currency}
            assetClass={assetClass}
          />
        )}

        {!isTeachingOnly && (
          <ScreenshotImportPanel
            expertId={expert?.id}
            assetClass={assetClass}
            openPositions={openPositions}
            trades={trades}
            setTrades={setTrades}
          />
        )}

        {!isTeachingOnly && (
          <BrokerageImportPanel
            expertId={expert?.id}
            expertSlug={expertSlug}
            assetClass={assetClass}
            openPositions={openPositions}
            trades={trades}
            setTrades={setTrades}
          />
        )}

        {isMentor && (
          <Card>
            <CardContent className="p-4 space-y-4">
              <div className="space-y-2">
                <Label>教學主題{isTeachingOnly && <span className="text-destructive ml-1">*</span>}</Label>
                <Input value={teachingTopic} onChange={(e) => setTeachingTopic(e.target.value)} placeholder="例：本週主題 — 強勢股的進場時機" />
              </div>
              <div className="space-y-2">
                <Label>整體摘要</Label>
                <RichTextEditor
                  uploadFolder={expert?.id}
                  restyleExpertId={expert?.id}
                  value={overallSummary}
                  onChange={setOverallSummary}
                  placeholder="這週的市場觀察與整體想法⋯"
                  minHeight={80}
                  aiField="overall_summary"
                  onAIAssist={(mode, html, ins) => callAIAssist('overall_summary', mode, htmlToPlainText(html), ins)}
                />
              </div>
            </CardContent>
          </Card>
        )}

        {!isTeachingOnly && trades.map((t, idx) => (
          <TradeCard
            key={t.uid}
            idx={idx}
            trade={t}
            totalTrades={trades.length}
            signalTemplates={signalTemplates}
            capital={capital}
            cashSim={cashSim}
            simulatedPositions={simulatedPositions}
            expertId={expert?.id}
            currency={currency}
            assetClass={assetClass}
            allowHold={isMentor}
            issues={tradeIssues.filter((i) => i.index === idx)}
            updateTrade={updateTrade}
            removeTrade={removeTrade}
            moveTrade={moveTrade}
            fetchStockInfo={fetchStockInfo}
            callAIAssist={callAIAssist}
          />
        ))}

        {!isTeachingOnly && (
          <Button type="button" variant="outline" className="w-full border-dashed" onClick={addTrade}>
            <Plus className="h-4 w-4 mr-2" /> 新增另一檔股票
          </Button>
        )}

        {isMentor && (
          <Card>
            <CardContent className="p-4 space-y-2">
              <Label>本週教學重點</Label>
              <RichTextEditor
                uploadFolder={expert?.id}
                  restyleExpertId={expert?.id}
                value={learningPoints}
                onChange={setLearningPoints}
                placeholder="老師對學生的歸納，可條列⋯"
                minHeight={120}
                aiField="learning_points"
                onAIAssist={(mode, html, ins) => callAIAssist('learning_points', mode, htmlToPlainText(html), ins)}
              />
            </CardContent>
          </Card>
        )}

        <div className="flex justify-end gap-2 flex-wrap">
          <Button variant="outline" onClick={() => navigate(`/admin/${expertSlug}/signals`)}>取消</Button>
          {isMentor && (
            <Button type="button" variant="outline" onClick={() => setPreviewOpen(true)}>
              <Eye className="h-4 w-4 mr-1" /> 預覽
            </Button>
          )}
          <Button
            onClick={handlePublish}
            disabled={submitting || (!isMentor && !publishWindow.open)}
            className={cn(isMentor ? 'bg-mentor hover:bg-mentor/90' : 'bg-primary hover:bg-primary/90')}
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            {isEditing ? '更新' : (isMentor ? '儲存週記' : '立即發布')}
          </Button>
        </div>
      </div>

      <JournalPreviewDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        expert={expert as any}
        isTeachingOnly={isTeachingOnly}
        teachingTopic={teachingTopic}
        overallSummary={overallSummary}
        learningPoints={learningPoints}
        trades={trades}
      />
    </AdminLayout>
  );
};

export default SignalEditor;
