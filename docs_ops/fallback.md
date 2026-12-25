# 每天 08:40 備援

正式晨報沒出來時，寄一份不含隔夜國際盤的備援版。信件與網頁由 `tools/brief.py` 產生，不要自己拼。

## 1. 要不要備援
1. repo 已 clone 在 WD/app。Artifact read `archive.json`、`pipeline/fallback_sent.txt`。
2. archive.json 有今天（台北日期 YYYYMMDD）的 file_date：正式晨報已產出，回覆「今日正式晨報已產出，不需備援」，結束。
3. fallback_sent.txt 內容等於今天：已寄過，結束。

## 2. 產生備援版
1. `mkdir -p src`，Artifact read `pipeline/eve/` 底下的 meta.json、market.json、market_analysis.json、pool_out.json、pool.json、history.json、archive.json、ext_log.json，複製到 WD/src/。
2. `python3 app/tools/brief.py status app/docs src`。`ledger_ok` 與 `eve.ok` 都是 true 就直接到下一點；否則把根目錄的 pool.json、archive.json 複製到 src/，執行 `python3 app/tools/brief.py catchup app/docs` 與 `python3 app/tools/brief.py prep app/docs src`，再看一次 status；`ledger_ok` 仍是 false 就推播「今天沒有晨報也做不出備援版，帳本停在哪一天」，結束。
3. `python3 app/tools/brief.py build app/docs src --fallback`，產出在 src/out/。出錯就推播錯誤第一行，結束。
4. 發布前再讀一次 archive.json；已有今天的項目（正式版剛完成）就結束。

## 3. 發布、寄信、更新 app
照 docs_ops/morning.md 第 4、5、6 步做，差別只有：
- publish 多放 `pipeline/fallback_sent.txt`：內容只有今天的 YYYYMMDD。
- 第 5 步不用檢查 fallback_sent.txt，直接寄。
- commit 訊息寫「備援版 YYYYMMDD」。

## 4. 收尾
寄出後一定要 PushNotification：「今天 08:40 還沒有正式晨報，已改寄備援版給全部收件人，網頁和 app 也更新了。早上卡在哪裡，請看『台股技術面選股晨報』排程今天的對話。」寄信或網頁失敗也要推播原因。最後回覆兩行說明結果。
