import json, datetime, collections, time, urllib.request
now = int(time.time())
f = lambda x: (datetime.datetime.utcfromtimestamp(x) + datetime.timedelta(hours=8)).strftime('%m-%d %H:%M')
for s in ['TWS:2330:STOCK', 'TWS:TSE01:INDEX', 'TWS:OTC01:INDEX', 'TWS:6488:STOCK', 'TWS:0050:STOCK']:
    url = f'https://ws.api.cnyes.com/ws/api/v1/charting/history?symbol={s}&resolution=1&from={now}&to={now-5*86400}'
    r = urllib.request.urlopen(urllib.request.Request(url, headers={'user-agent': 'Mozilla/5.0', 'origin': 'https://nc-ai-bot.github.io'}), timeout=20)
    acao = r.headers.get('access-control-allow-origin'); d = (json.load(r).get('data') or {}); t = d.get('t') or []
    print('==', s, 'ACAO', acao, len(t), f(min(t)) if t else '', f(max(t)) if t else '', 'dup', len(t) - len(set(t)), {k: (len(v) if isinstance(v, list) else v) for k, v in d.items() if k != 'quote'})
    print('  days', dict(collections.Counter(f(x)[:5] for x in t)))
    z = sorted(zip(t, d.get('c', []), d.get('v', [])))
    print('  ', [(f(a), b, c) for a, b, c in z[:2]], [(f(a), b, c) for a, b, c in z[-2:]])
