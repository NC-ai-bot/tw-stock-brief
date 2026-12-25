# 每天 07:29 晨報

版面、數字、信件全部由 `tools/brief.py` 產生。你只負責：查隔夜國際盤、寫幾句盤勢、看成品、發布、寄信。不要自己改名單、出場價或信件內容。

用詞：會上移的叫「出場線」，虧損逾 10% 叫「強制停損」，先碰到的那個叫「出場價」。寫給一般人看，不用術語縮寫。

## 1. 資料
在工作目錄 WD（`pwd`；Artifact 只能發布 WD 底下的檔案）：
1. repo 已 clone 在 WD/app。`mkdir -p src`。
2. Artifact read（url 見排程說明）paths：`pipeline/eve/` 底下的 meta.json、market.json、market_analysis.json、pool_out.json、pool.json、history.json、archive.json、ext_log.json。複製到 WD/src/（去掉路徑）。讀不到 archive.json、pool.json 時改讀根目錄的同名檔。
3. `python3 app/tools/brief.py status app/docs src`，看印出的 JSON：
   - `open_today` 是 false：今天休市，什麼都不做，結束。
   - `ledger_ok` 與 `eve.ok` 都是 true：**正常流程**，接第 2 步。
   - 其他：**補跑**。根目錄的 pool.json、archive.json 複製到 src/，然後 `python3 app/tools/brief.py catchup app/docs`（補日K、重算 J1b 帳本），再 `python3 app/tools/brief.py prep app/docs src`。補跑後再跑一次 status，`ledger_ok` 仍是 false 就停止，推播說明「J1b 帳本停在哪一天、上一個交易日是哪天」。臨時休市（颱風）時 status 會照證交所的實際交易日判斷。

## 2. 盤勢文字
改 WD/src/market_analysis.json（tech、chips 沿用原本的，補跑時也不動），每句不超過 45 字，數字都要有來源、標日期，查不到就寫查不到，不推估：
- `intl`：3 句。用 WebSearch 查上一個美股交易日的道瓊、標普 500、那斯達克、費城半導體、台積電 ADR，以及台指期夜盤收盤。先用 standard，找不到再用 extended。
- `summary`：2 句。昨天大盤怎麼走、隔夜消息對今天的影響。
- `plan`：2 到 3 句。今天看哪些點位。不要重複頁首已有的「今天買幾檔、賣幾檔」，不要寫 W4，不寫成投資建議或保證。
改 WD/src/meta.json 的 `notes`：刪掉「晚上版」那句；資料有缺漏就用一般人看得懂的話加一句。

## 3. 產出
1. `python3 app/tools/brief.py build app/docs src`（補跑也用這行）。產出在 src/out/。
2. 印出「字太多」時，刪短 market_analysis.json 或 notes 再 build。
3. `pdftoppm -r 60 -png src/out/report.pdf pg`，用 Read 看第 1、2 頁：中文正常、沒有缺字、數字和 src/out/mail.txt 一致。
4. 程式出錯時不要手工拼晨報。推播說明錯誤第一行；08:40 的備援排程會再試一次。

## 4. 更新網頁
先 Artifact read（不帶 paths）再 publish，網址固定，絕不建立新的 artifact，不傳 icon。file_path 是 WD/src/out/index.html，files：
- report.pdf、archive.json → src/out/ 同名檔；`archive/YYYYMMDD.pdf`（meta.json 的 file_date）→ src/out/archive/ 同名檔；`pipeline/index_src.html` → src/out/index.html
- 正常流程才放：pool.json、history.json → src/ 同名檔；`pipeline/ext_log.json` → src/ext_log.json。補跑時不要放這三個。
- src/out/archive_prune.txt 列出的每個日期，`archive/日期.pdf` 設為 null。
其他檔案一律不動。publish 被拒並回傳最新版本時，再 publish 一次。

## 5. 寄信
1. 先 Artifact read `pipeline/fallback_sent.txt`。內容等於今天的 file_date，代表備援版已寄出：不再寄信，推播「正式晨報已完成並更新網頁，但 08:40 已寄出備援版，沒有再寄」，跳到第 6 步。
2. Gmail send_message，收件人與密件副本照排程說明。subject＝src/out/mail_subject.txt，htmlBody＝src/out/mail.html，body＝src/out/mail.txt，**逐字照用，一個數字都不要改、不要增刪**。不夾帶附件。

## 6. 更新 app
複製 src/ 的 meta.json、market.json、market_analysis.json、pool_out.json 到 app/docs/data/；src/out/archive.json → app/docs/data/archive.json；src/out/report.pdf → app/docs/report.pdf 與 app/docs/archive/YYYYMMDD.pdf；archive_prune.txt 的日期刪掉 app/docs/archive/日期.pdf。然後在 app 執行：
`git add -A docs && git -c user.name="晨報排程" -c user.email="noreply@anthropic.com" commit -m "晨報 YYYY/MM/DD（資料日 MM/DD）" && git pull --rebase origin claude/morning-report-migration-74bldm && git push origin HEAD:claude/morning-report-migration-74bldm`
正常流程不要動 docs/data/ 底下的 j1b*.json、kl/；補跑時它們會跟著提交，這是對的。

## 7. 收尾
SendUserFile 交付 PDF（src/out/ 裡中文檔名那份），caption＝mail_subject.txt 的內容。回覆三行內：標題、走正常流程還是補跑、信件與 app 有沒有更新、有什麼缺漏。
