# 週記貼圖自動建議驗證

## 已通過
- 管理員登入 `/admin/sharkgu/signals/new`，5 個編輯欄位全部貼入真實 K 線，自動產生相框建議，不先換圖。
- 4 張不同原圖（其中 1 張跨欄位重用）內容區逐像素比較：全部 0 差。
- 保留原圖、換圖讀回、復原保留最新文字；舊圖手動、不因開頁消耗 AI。
- 選檔、貼上、拖放；4 張排隊；純教學模式；文章仍手動但共用處理。
- quota_exceeded/ai_credits/ai_busy/ai_failed 模擬退回相框；FORBIDDEN_ADMIN 不繞過。
- 真實無字照片 AI 回 restyle；新圖讀取 200、完整載入。生成結果再次用回應模擬重用（非另一次生成），驗證接受後編輯器 src 相符。
- 560/390/380 無橫向溢出；手機圖片 decode 完成後截圖確認兩張完整顯示。
- 6 個相關測試檔 84 項通過；最新預覽 build OK。

## 限制與未完成
- 指定彥愷本人工作階段遭平台拒絕：Only workspace admins and owners can mint a session as a specific auth user。測試為管理員代編，不能宣稱老師本人測過。
- 所有測試未儲存或發布週記；裝置 signal-editor-sharkgu 暫存已清除。
- 測試圖片仍在 storage：既有 INSERT/DELETE 權限存在但缺 SELECT policy，client remove 回 removed=0/error=null；資料庫確認未刪。未改 DB/RLS，需可用的服務端刪檔入口清除。
- 本輪執行反覆確認照片時最後一次未走 restyle（先前成功生成一次，重複測試可能耗盡既有額度）；不改額度設定。已驗證先前成功產物讀回與接受。
- 截圖保存在 /tmp/browser/restyle，原始圖仍在既有週記位置，未修改。

## 結構
`ImageRestylePanel` → `useImageRestyle` → 既有 article-ai-image／frameImage。
相框預覽留在裝置，接受才上傳；原圖不刪；不修改金融、訂閱、已發布內容或正式站。
