"""晚上版排程的入口（檔名沿用，排程不用改）：用 brief.py 產生整份新版晨報，直接取代傳進來的 PDF。

    python3 j1b_page.py <app docs 目錄> <晨報 PDF>     # 在放 meta.json、market.json、market_analysis.json、pool_out.json、archive.json 的目錄執行
新版產不出來時，退回第 5 版的做法（把 J1b 頁插進原本的 PDF）。
"""
import os, shutil, subprocess, sys
here = os.path.dirname(os.path.abspath(__file__)); docs, pdf = sys.argv[1], sys.argv[2]
r = subprocess.run([sys.executable, os.path.join(here, 'brief.py'), 'build', docs, '.', '--eve'], capture_output=True, text=True); print(r.stdout.strip())
if r.returncode == 0 and os.path.exists('out/report.pdf'):
    shutil.copy('out/report.pdf', pdf); print('已換成第 6 版晨報（12/25 使用者改版）：整份重做，第 1 頁是總覽與 J1b 持股，不再插頁，也沒有 W4、趨勢延續、I1 測試名單的頁面。這是正常的，不用重跑 pipe.py build。')
else:
    print('第 6 版產生失敗，改用第 5 版插頁：', r.stderr.strip()[-600:]); sys.exit(subprocess.run([sys.executable, os.path.join(here, 'j1b_page_v5.py'), docs, pdf]).returncode)
