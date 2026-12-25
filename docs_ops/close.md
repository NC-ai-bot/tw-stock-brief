# 每天 13:51 收盤追蹤

用今天收盤價對照早上公布的出場價，寄一封信。計算與信件由 `tools/brief.py close` 產生，不要自己算、不要自己拼信。

1. repo 已 clone 在 WD/app。Artifact read `pool.json`，存成 WD/pool.json。
2. 要抓的代號：app/docs/data/j1b_live.json 的 new、exits、holding，加上 pool.json 的 positions，去掉重複。全部都是空的就結束，不寄。
3. 每 8 檔一組，用 WebFetch 抓 `https://ws.api.cnyes.com/ws/api/v1/quote/quotes/TWS:CODE1:STOCK,TWS:CODE2:STOCK`（第一組最前面加 `TWS:TSE01:INDEX`，同時最多 3 個），prompt 逐字用：
   "Output CSV with header sym,ts,o,l,c,prev for EVERY item in data, in order, where sym=field 0 (symbol id), ts=200007, o=19, l=13, c=6, prev=21. Copy values exactly; empty if missing. All rows, no commentary."
   合併成一個 WD/quotes.csv（只留一列標題，不要 ``` 符號）。筆數不足或 SERVER_ERROR 重抓一次；429 等 30 秒再試，最多 3 次。
4. `python3 app/tools/brief.py close app/docs pool.json quotes.csv out`，看第一個字：
   - `CLOSED`：今天休市，不寄、不通知，結束。
   - `EARLY`：還不是收盤價。等 2 分鐘，網址後面加 `&r=2` 重抓全部，再跑一次；試三次仍是 EARLY 就推播說明，結束。
   - `OK`：接第 5 點。「沒有報價」超過一半時不寄，推播說明。
5. Gmail send_message，收件人與密件副本照排程說明。subject＝out/mail_subject.txt，htmlBody＝out/mail.html，body＝out/mail.txt，逐字照用，不改任何數字，不夾帶附件。
6. 成功時回覆一句（程式印出的那行），不推播。失敗才推播原因。
