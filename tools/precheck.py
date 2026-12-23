"""部署前檢查：必要檔案在不在、JSON 能不能讀、版本號有沒有一致。有錯就回傳 1，Pages 不部署，線上維持上一版。"""
import json, os, re, sys
D = sys.argv[1] if len(sys.argv) > 1 else 'docs'; bad = []
for f in ('index.html', 'app.js', 'kline.js', 'market.js', 'compare.js', 'style.css', 'sw.js', 'report.pdf'):
    p = os.path.join(D, f); (os.path.exists(p) and os.path.getsize(p) > 500) or bad.append(f'{f} 不見或太小')
for n in ('meta', 'market', 'pool_out', 'pool', 'history', 'archive', 'j1b_live', 'quotes', 'changelog', 'universe', 'weights', 'holidays', 'kl/index'):
    try: json.load(open(os.path.join(D, 'data', n + '.json'), encoding='utf-8'))
    except Exception as e: bad.append(f'data/{n}.json：{e}')
h = open(os.path.join(D, 'index.html'), encoding='utf-8').read(); w = open(os.path.join(D, 'sw.js'), encoding='utf-8').read(); v = set(re.findall(r'\?v=(\d+)', h) + re.findall(r'\?v=(\d+)', w) + re.findall(r"VER = 'v(\d+)'", w))
if len(v) != 1: bad.append(f'版本號不一致：{sorted(v)}')
for f in ('app.js', 'kline.js', 'market.js', 'compare.js'):
    if '<<<<<<<' in open(os.path.join(D, f), encoding='utf-8').read(): bad.append(f'{f} 有合併衝突')
x = os.path.join(D, 'data', 'x', 'market.json'); print('::warning::全市場資料沒有產生，市場頁會讀不到') if not os.path.exists(x) else print('全市場資料', json.load(open(x))['date'])
print('\n'.join('::error::' + b for b in bad) or '檢查通過'); sys.exit(1 if bad else 0)
