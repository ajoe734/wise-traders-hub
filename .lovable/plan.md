# 帳戶截圖辨識帶入週記持倉

## 老師會看到什麼

1. 週記編輯器的持倉區多一個「上傳帳戶截圖」按鈕，可選圖、拍照或直接貼上，一次可放多張（持倉超過一頁時）。
2. 系統辨識後列出一張核對表：代號、股數、單位成本，旁邊對照帳本目前的數量。老師可以逐格修改或取消勾選。
3. 按「帶入週記」後才寫進編輯器的持倉列；之後仍照原本流程由老師檢查並發布。沒按帶入、沒發布，都不會變成持倉紀錄。

## 帶入規則

- 帳本沒有的持倉：預填「買進」、股數、截圖上的單位成本作為價格，老師可改。
- 帳本已有、股數不同：只填股數差，方向與價格留空由老師填（截圖的平均成本不是這次的成交價）。
- 股數與帳本一致：不帶入。
- 帳本有、截圖沒有：只提示，不自動產生出場。
- 同一檔已在本次週記中：不重複帶入；重複上傳同一張圖也不會多出列。
- 辨識不確定的欄位（反光、被遮住、數字不合理）會標示「請核對」，且該列預設不勾選。
- 代號不符合美股格式、股數不是正數、成本不是正數的列不可帶入。

## 隱私

- 截圖只在辨識當下使用，不存檔、不寫進資料庫。
- 帳號號碼、現金與購買力餘額不辨識、不回傳、不記錄。
- 只有老師本人與管理員可以對該老師的週記使用此功能。

## 測試方式

- 用你上傳的這張截圖實測，預期辨識結果為：
  AEHR 800 股 $34.38、FORM 400 股 $138.88、GOOX 400 股 $61.88、NVDL 1,500 股 $24.55、NVTS 2,000 股 $8.66，且結果不含帳號 87882116。
- 以簡之隊帳號在預覽版走完整流程：上傳、核對表、帶入、編輯器出現 5 列「買進」；不發布，測完不留任何資料。
- 另測：重複上傳不重複、帳本已有持倉時只填股數差、非持倉圖片（例如風景照）回報「找不到持倉」、非老師本人被拒絕、手機寬度（390／380）版面。
- 自動測試涵蓋上述帶入規則與辨識結果的格式檢查。

## 技術細節

- 新 Edge Function `journal-holdings-ocr`：`requireCaller` + `requireExpertOwnerOrAdmin`，Zod 驗證（expert_id、最多 4 張、每張大小上限、僅 jpeg/png/webp 的 data URL）；透過 Lovable AI Gateway SDK 以預設文字模型（Responses、`input_image`、strict `json_schema`）輸出 `{rows:[{symbol, quantity, unit_cost, confidence}], is_positions_screen}`；不落地圖片、不寫 log 內容，逐老師簡單頻率限制。
- 純邏輯放 `supabase/functions/_shared/holdingsOcrCore.ts`（清洗、數字解析、合併多張重複代號、可信度門檻），Vitest 共用。
- 前端純規則 `src/lib/journalScreenshotImport.ts`：沿用 `journalImport.ts` 的帳本比對與去重（`brokerageSourceKey` 改用 `ocr:<symbol>`），只在狀態為「新持倉」時設 `action: 'buy'` 與 `priceHint`；Plaid 帶入規則不變。
- 新元件 `src/pages/_signalEditor/ScreenshotImportPanel.tsx`，掛在 `SignalEditor.tsx` 既有 `BrokerageImportPanel` 旁；上傳前在瀏覽器縮圖壓縮。持倉仍只來自 `useExpertHoldingsBundle`。
- `AGENTS.md` 補一則規則：截圖辨識只預填編輯器、不存圖、僅新持倉可預填買進與成本。
- 不改資料庫結構，不發布正式站。
