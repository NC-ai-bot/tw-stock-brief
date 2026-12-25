# 每週六 11:50 週報

檢討 J1b 正式帳本這一週。數字、PDF、信件由 `tools/brief.py weekly` 產生；你只寫檢討文字。W4 的每週回測、參數優化、超級趨勢研究在 2026/12/25 停止，不要再跑 pool.py weekly、supertrend.py，也不要改 strategy.json。J1b 的規則只有使用者能改，週報不自動調整規則。

1. repo 已 clone 在 WD/app。`mkdir -p src`。Artifact read `pipeline/eve/pool_out.json` 存到 src/pool_out.json。
2. `python3 app/tools/brief.py status app/docs`。`ledger_ok` 是 false 時先 `python3 app/tools/brief.py catchup app/docs`；仍是 false 就推播說明帳本停在哪一天，結束（週報不推送 repo）。這一週完全沒有交易日就不做週報。
3. 讀 app/docs/data/j1b_live.json：`curve`（每天淨值，從 1 起算）、`state.published`（每天公布的新增）、`state.positions`、`state.closed`、`state.unfilled`、`gate`。寫 src/weekly_notes.json：`{"review": [...], "market": [...], "outlook": [...]}`，每句不超過 60 字，只根據實際數字，寫給一般人看：
   - review：3 到 5 句。這週買了什麼、賣了什麼、賺賠主要來自哪幾檔、和 0050 差在哪裡。虧錢就直接說虧在哪。
   - market：2 句。加權這週漲跌、和季線 5 日線的關係。外資動向可用 WebSearch 查，只引用能確認日期的。
   - outlook：2 到 3 句。離出場價最近的是哪幾檔、反彈閘門或季線還差多少。
   不寫投資建議或保證。每月第一個週六多寫一句：規則這個月有沒有改（以 docs/data/changelog.json 與 j1b_live.json 的 rules 為準）。
4. `python3 app/tools/brief.py weekly app/docs src`，產出在 src/out/。`pdftoppm -r 60 -png src/out/weekly.pdf pg` 後用 Read 看每一頁。
5. 更新網頁：Artifact read `pipeline/index_src.html` 存成 WD/site/index.html（內容不改）當 file_path；files：`weekly.pdf` 與 `weekly/YYYYMMDD.pdf`（今天日期）→ src/out/weekly.pdf。網址固定，不建立新的 artifact，不傳 icon，不把任何檔案設成 null，不動其他檔案。
6. Gmail send_message，收件人與密件副本照排程說明。subject＝src/out/mail_subject.txt，htmlBody＝src/out/mail.html，body＝src/out/mail.txt，逐字照用，不夾帶附件。
7. SendUserFile 交付 PDF，caption＝mail_subject.txt 的內容。成功不推播，失敗才推播原因。回覆兩行內。
