#!/usr/bin/env bash
# 全市場資料：抓 → 推送 → 部署；下午啟動時守到法人資料齊了才結束（GitHub 的定時排程常晚 5～7 小時，不能指望它在 14:50、16:45 準時各跑一次）
set -u
BR=claude/morning-report-migration-74bldm
git config user.name "盤中報價"; git config user.email "noreply@anthropic.com"
END=$(( $(date +%s) + 230*60 )); first=1
while :; do
  hm=$((10#$(TZ=Asia/Taipei date +%H%M)))
  if [ $first = 1 ] || [ $hm -ge 1405 ]; then
    python3 tools/mkt_day.py --fix 3 $([ $first = 1 ] && echo --all)
    [ $first = 1 ] && { timeout 400 python3 tools/us_day.py --wait || true; }   # 美股四大指數日K；抓不到就下次再補
    timeout 300 python3 tools/flags.py || true   # 除權息、處置股、注意股
    git add mkt docs/data/holidays.json docs/data/us docs/data/flags.json
    if ! git diff --cached --quiet; then
      git commit -qm "全市場資料 $(TZ=Asia/Taipei date '+%m/%d %H:%M')"; ok=0
      for i in 1 2 3 4 5; do git pull -q --rebase origin $BR && git push -q origin HEAD:$BR && ok=1 && break; sleep $((i*6)); done
      [ $ok = 1 ] || { echo "推送失敗"; exit 1; }
      for i in 1 2 3; do gh workflow run pages.yml --ref $BR && break; sleep 10; done
    fi
  fi
  first=0
  python3 tools/mkt_day.py --done && break
  # 只有中午 12:30 到晚上 23:00 之間才等；其他時間補完漏的就結束
  hm=$((10#$(TZ=Asia/Taipei date +%H%M)))
  { [ $hm -ge 1230 ] && [ $hm -lt 2300 ] && [ $(date +%s) -lt $END ]; } || break
  sleep 600
done
