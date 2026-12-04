# 01 — 週記貼圖自動產生統一風格對照
Status: ready-for-agent
Priority: P1
Category: bug
Blocked by: None — can start immediately

## What to build
老師貼上、拖放、上傳圖片後看到原圖／新圖；選擇才替換，可復原。既有圖手動產生。

## 驗收標準
- [ ] 全部五種週記欄位上傳後自動準備、不自動換圖
- [ ] 保留、換圖、復原不更改文字；排隊與重複去重
- [ ] K 線內容像素一致；無文字照片才 AI 重畫
- [ ] AI 錯誤／額度用完提供相框；權限失敗不繞過
- [ ] 560/390/380 無溢出，相關測試通過

## 頁面／路由清單
| 路由 | 新增／修改 | 准入條件 | 說明 |
| --- | --- | --- | --- |
| /admin/:expertSlug/signals/new | 修改 | 老師或管理員 | 所有文字欄位圖片對照 |
| /admin/:expertSlug/signals/:batchId/edit | 修改 | 老師或管理員 | 舊圖手動準備 |
| /admin/:expertSlug/articles/new、既有文章編輯頁 | 修改 | 老師或管理員 | 共用圖片規則，仍手動 |
進入點：原編輯頁；無新增路由／通知／sitemap。

## 資料來源
讀取：article-ai-image（老師本人／管理員，既有每日額度）、原 signal-media 圖片、當前編輯 HTML。
寫入：signal-media/{expertId}/frame-*（既有老師／管理員儲存權限）；接受相框時才上傳。
衍生：含文字數字只相框 1:1；背景準備不寫週記，金融欄位不變。

## Out of scope
不改已發布圖、不改權限或 DB、不發布正式站。
