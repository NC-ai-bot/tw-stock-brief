"""晨報產生器（第 6 版，2026/12/25 改版）：PDF、網頁、信件都由這支程式從同一份 J1b 正式帳本產生。

    python3 tools/brief.py status  docs [src]          # 上一個交易日是哪天、帳本與晚上版的資料有沒有跟上（只看不改）
    python3 tools/brief.py catchup docs                # 晚上沒更新成功時補跑：用 mkt/ 全市場行情補日K，再重算 J1b 帳本
    python3 tools/brief.py prep    docs src            # 從日K與帳本自己算出 meta/market/market_analysis/pool_out（src 要有 pool.json），晚上版不能用時接在 catchup 後面
    python3 tools/brief.py build   docs src [--eve|--fallback]   # 晨報：src 放 meta/market/market_analysis/pool_out/archive.json → src/out/
    python3 tools/brief.py close   docs pool.json quotes.csv out # 收盤追蹤信（quotes.csv 欄位 sym,ts,o,l,c,prev）
    python3 tools/brief.py weekly  docs src            # 週報：src 放 weekly_notes.json、pool.json → src/out/

只讀帳本，不選股、不改規則。用詞：會上移的叫「出場線」；虧損逾 10% 叫「強制停損」；兩者先碰到的那個叫「出場價」。
漲紅跌綠。頁首色塊代表模式：藍＝空手等待、橙＝反彈閘門開啟、紅＝大盤在季線上。
"""
import csv, datetime as dt, gzip, html, json, os, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__)); TPE = dt.timezone(dt.timedelta(hours=8))
WEB = 'https://claude.ai/artifact/WV3mXs9MbnsLWQxFYjcaHQ'; APP = 'https://nc-ai-bot.github.io/tw-stock-brief/'
MODE = {'wait': ('空手等待', '#1f4e79'), 'gate': ('反彈閘門開啟', '#a85a00'), 'bull': ('大盤在季線上', '#b3202c')}
TAG = {'I1': '評分選股', '反彈': '急跌反彈'}; WHY = {'line': '跌破出場線', 'hard': '強制停損'}
WD = '一二三四五六日'; UP, DN, INK, MUTE = '#c8202f', '#0b7a53', '#14181d', '#5b646e'
# 用當年真實名單（成交金額前 200、含已下市）重考的成績，專案文件「J1b擴池與持股數回測_20261224」
BT = ('用當年真實名單重考（2017 到 2026/12，扣成本）：年化約 21%、最大回撤 −41.5%、勝率約四成；同期 0050 年化約 21%、最大回撤 −34%。'
      '以前寫的「年化 50% 以上」是拿現在的成分股往回測，偏高，12/28 起更正。')
RULE = [('什麼時候選股', '加權在季線上，每天依評分挑強勢股。加權在季線下，平常空手；只有近 10 日對月線乖離曾低於 −7%、收盤又站回 5 日線，才買急跌反彈股。'),
        ('怎麼買', '一天最多 3 檔，總共最多 10 檔。隔天開盤在可買入上限以內就買，盤中回到上限以內就用上限價買，整天都在上限之上就不追。'),
        ('怎麼賣', '收盤跌破出場線，或虧損超過 10%（強制停損），隔天開盤賣。出場線是進場後最高收盤減 3 倍 ATR，股價創新高就往上移；波動突然變大時可能略降。沒有持有天數限制。'),
        ('買多少', '每檔占資金 5% 到 15%，波動大的買少一點。')]
esc = lambda s: html.escape(str(s))
J = lambda p, d=None: json.load(open(p, encoding='utf-8')) if os.path.exists(p) else d
n0 = lambda v: f'{v:,.0f}'
minus = lambda s: s.replace('-', '−')
pct = lambda v, k=2: '—' if v is None else minus(f'{v:+.{k}f}%')
col = lambda v: MUTE if not v else UP if v > 0 else DN
cls = lambda v: '' if not v else 'up' if v > 0 else 'dn'
iso = lambda s: s[:10].replace('/', '-')
md = lambda s: f'{int(s[5:7])}/{int(s[8:10])}'
wd = lambda s: WD[dt.date.fromisoformat(s[:10]).weekday()]


def px(v):
    return f'{v:,.0f}' if v >= 1000 and abs(v - round(v)) < .005 else f'{v:,.2f}' if v < 1000 else f'{v:,.1f}'


# ---------------------------------------------------------------- 資料
class Data:
    def __init__(s, docs):
        s.docs = docs; s.d = os.path.join(docs, 'data'); s.j = J(os.path.join(s.d, 'j1b_live.json')); s.divs = J(os.path.join(s.d, 'divs_all.json'))['data']; s._b = {}

    def bars(s, code):
        """還原日K（向後還原，最新一天＝實際價）：[日期,開,高,低,收,量]"""
        if code not in s._b:
            raw = J(os.path.join(s.d, 'kl', code + '.json'), {'bars': []})['bars']; ev = [e for e in s.divs.get(code, []) if 0 < e[1] < 1.5]; out = []
            for b in raw:
                f = 1.0
                for e in ev:
                    if e[0] > b[0] and e[0] <= raw[-1][0]: f *= e[1]
                out.append([b[0]] + [x * f for x in b[1:5]] + [b[5]])
            s._b[code] = [b for b in out if b[4] > 0]
        return s._b[code]

    def mode(s):
        g = s.j['gate']; return 'bull' if g['above60'] else 'gate' if g['open'] else 'wait'


def position(p, legacy=False):
    """整理一檔持股：實際會先碰到的出場價＝出場線與強制停損取高的那個"""
    last, ret = p['last'], p['ret']; ea = last / (1 + ret / 100); ea = p['entry'] if abs(ea / p['entry'] - 1) < .0015 else ea; hard = ea * .9; line = p['stop_now']; act = max(line, hard)
    return dict(code=p['code'], name=p['name'], tag='舊 W4' if legacy else TAG.get(p['tag'], p['tag']), legacy=legacy, date=p.get('fill_date') or p['entry_date'], entry=p['entry'], ea=ea, last=last, ret=ret, days=p['days'], line=line,
                exit=act, kind='出場線' if line >= hard else '強制停損', exit_pct=(act / ea - 1) * 100, room=(act / last - 1) * 100, w=None if legacy else p.get('w_real', p['w']))


def positions(D, po):
    a = sorted((position(p) for p in D.j['holding']), key=lambda x: -x['room'])
    return a + [position(p, True) for p in (po or {}).get('holding', []) if p.get('status', 'filled') == 'filled']


def gate_days(D):
    """反彈閘門的負乖離條件還有效幾個交易日（近 10 日內曾低於 −7%）"""
    b = [x for x in D.bars('TSE01') if x[0] <= D.j['date']]; c = [x[4] for x in b]
    for k in range(10):
        i = len(c) - 1 - k
        if c[i] / (sum(c[i - 19:i + 1]) / 20) - 1 < -.07: return 9 - k, b[i][0]
    return None, None


def verdict(D, hold):
    j, g, m = D.j, D.j['gate'], D.mode(); n, x, k = len(j['new']), len(j['exits']), len([h for h in hold if not h['legacy']])
    act = '，'.join(([f'今天可買 {n} 檔'] if n else []) + ([f'開盤先賣 {x} 檔'] if x else []))
    head = act or (f'今天不買不賣，{k} 檔續抱' if k else '今天不買不賣，手上沒有股票')
    if act and k: head += f'，{k} 檔續抱'
    full = k + n >= j['params']['pool_max']
    if m == 'wait':
        left, _ = gate_days(D); d5 = g['ma5'] - g['close']
        why = f"加權 {n0(g['close'])}，還在季線 {n0(g['ma60'])} 之下，照規則不買新股票。"
        if left is not None and d5 > 0: why += f"離 5 日線還差 {n0(d5)} 點，收盤站回去就會開始挑急跌反彈股。" if left else f"離 5 日線還差 {n0(d5)} 點。"
    elif m == 'gate': why = f"加權 {n0(g['close'])} 站回 5 日線 {n0(g['ma5'])}，這是急跌後的反彈閘門，可以買反彈股。" + ('' if n else '持股已滿 10 檔，今天不加買。' if full else '今天沒有符合條件的股票。')
    else: why = f"加權 {n0(g['close'])} 在季線 {n0(g['ma60'])} 之上，照評分挑強勢股。" + ('' if n else '持股已滿 10 檔，今天不加買。' if full else '今天沒有符合條件的股票。')
    return head, why


def gate_rows(D):
    g = D.j['gate']; left, last = gate_days(D)
    r = [(g['above60'], '加權站上季線', f"收 {n0(g['close'])}，季線 {n0(g['ma60'])}，" + ('在上面' if g['above60'] else f"還差 {n0(g['ma60'] - g['close'])} 點"), '站上就每天照評分選股'),
         (left is not None, '近 10 日對月線乖離曾低於 −7%', f"最低 {pct(g['minb'], 1)}" + (f"，{md(last)} 那天，" + (f'條件還有效 {left} 個交易日' if left else '明天就過期') if last else ''), '這兩項同時成立，才買急跌反彈股'),
         (g['close'] > g['ma5'], '收盤站上 5 日線', f"5 日線 {n0(g['ma5'])}，" + ('已站上' if g['close'] > g['ma5'] else f"還差 {n0(g['ma5'] - g['close'])} 點"), '')]
    return r


def published(D):
    """帳本公布過的每一檔，含已出場、未成交"""
    j = D.j; st = j['state']; out = []
    for p in st['positions']:
        if p['status'] == 'open': out.append((p['sig_date'], p['code'], p['name'], p['entry'], p['last'], p['ret'], '今天開盤賣' if p.get('exit_sig') else '持有', p['days']))
    for c in st['closed']: out.append((c['sig_date'], c['code'], c['name'], c['entry'], c['exit'], c['ret'], f"{md(c['exit_date'])} {WHY[c['why']]}", c['days']))
    for u in st['unfilled']: out.append((u['sig_date'], u['code'], u['name'], None, None, None, '沒買到，' + u['why'], None))
    return sorted(out, key=lambda r: (r[0], r[1]), reverse=True)


# ---------------------------------------------------------------- 圖
def candles(bars, n=70, mas=(), hl=(), vol=True, dates=True):
    """K 線：圖形用可伸縮的 SVG，文字用 HTML 疊上去，手機和 A4 都不會變形。hl＝[(價格, 類別, 標籤)]"""
    c = [b[4] for b in bars]; M = {k: [sum(c[i - k + 1:i + 1]) / k if i >= k - 1 else None for i in range(len(c))][-n:] for k in mas}; B = bars[-n:]; n = len(B)
    vals = [b[2] for b in B] + [b[3] for b in B] + [v for m in M.values() for v in m if v] + [x[0] for x in hl]; lo, hi = min(vals), max(vals); pad = (hi - lo) * .06 or 1; lo -= pad; hi += pad
    H = 800 if vol else 1000; y = lambda v: (hi - v) / (hi - lo) * H; W = n * 10; s = []
    top = lambda v: y(v) / 10
    if vol:
        mv = max(b[5] for b in B) or 1
        for i, b in enumerate(B): s.append(f'<rect x="{i * 10 + 2}" y="{1000 - b[5] / mv * 160:.0f}" width="6" height="{b[5] / mv * 160:.0f}" class="{"u" if b[4] >= b[1] else "d"}" opacity=".3"/>')
    for i, b in enumerate(B):
        k = 'u' if b[4] >= b[1] else 'd'; a, z = y(max(b[1], b[4])), y(min(b[1], b[4]))
        s.append(f'<line x1="{i * 10 + 5}" x2="{i * 10 + 5}" y1="{y(b[2]):.1f}" y2="{y(b[3]):.1f}" class="{k}"/><rect x="{i * 10 + 1.5}" y="{a:.1f}" width="7" height="{max(z - a, 3):.1f}" class="{k}"/>')
    for k, m in M.items(): s.append(f'<polyline class="m{k}" points="' + ' '.join(f'{i * 10 + 5},{y(v):.1f}' for i, v in enumerate(m) if v) + '"/>')
    for v, k, _ in hl: s.append(f'<line x1="0" x2="{W}" y1="{y(v):.1f}" y2="{y(v):.1f}" class="{k}"/>')
    t = ''; used = []
    lab = [(top(v), k, tx) for v, k, tx in hl] + [(top(m[-1]), f'm{k}', f'{k} 日 {n0(m[-1])}') for k, m in M.items() if m[-1]]
    for a, k, tx in sorted(lab):
        while any(abs(a - z) < (6.5 if vol else 12) for z in used): a += 1
        used.append(a); t += f'<span class="{k}" style="top:{a:.1f}%">{esc(tx)}</span>'
    d = ''
    if dates:
        last = None
        for i, b in enumerate(B):
            if b[0][:7] != last and last is not None and 3 < i < n - 3: d += f'<i style="left:{(i + .5) / n * 100:.1f}%">{int(b[0][5:7])} 月</i>'
            last = b[0][:7]
    return f'<div class="k"><div class="kp"><svg viewBox="0 0 {W} 1000" preserveAspectRatio="none" aria-hidden="true">{"".join(s)}</svg><div class="kl">{t}</div></div>' + (f'<div class="kd">{d}</div>' if dates else '') + '</div>'


def ruler(H):
    """持股標尺：全部以進場價為 0，左邊黑線是出場價，圓點是現價"""
    if not H: return '<p class="none">目前沒有持股。</p>'
    lo = min(-12, min(h['ret'] for h in H) - 2); hi = max(15, max(h['ret'] for h in H) + 3); x = lambda v: (v - lo) / (hi - lo) * 100
    ax = ''.join(f'<i style="left:{x(v):.2f}%"{" class=z" if v == 0 else ""}>{"進場價" if v == 0 else pct(v, 0)}</i>' for v in range(-10, int(hi) + 1, 10))
    o = f'<div class="rl"><div class="rr rh"><span>離出場價近的排前面</span><div class="ax">{ax}</div><span>報酬</span><span>現價</span><span>出場價</span><span>還能跌</span></div>'
    sep = False
    for h in H:
        if h['legacy'] and not sep: o += '<p class="sep">舊 W4 留下的，不再新增，照原本的出場線走</p>'; sep = True
        a, b = sorted((0, h['ret'])); k = cls(h['ret'])
        o += (f'<div class="rr"><span class="nm"><b>{esc(h["name"])}</b> <em>{h["code"]}</em></span><div class="tr"><i class="z" style="left:{x(0):.2f}%"></i><i class="b {k}" style="left:{x(a):.2f}%;width:{x(b) - x(a):.2f}%"></i>'
              f'<i class="x" style="left:{x(h["exit_pct"]):.2f}%"></i><i class="p {k}" style="left:{x(h["ret"]):.2f}%"></i></div><span class="r {k}">{pct(h["ret"], 1)}</span><span class="c">{px(h["last"])}</span>'
              f'<span class="e"><b>{px(h["exit"])}</b> <em>{h["kind"]}</em></span><span class="d{" near" if h["room"] > -4 else ""}">{abs(h["room"]):.1f}%</span></div>')
    return o + '</div>'


def curve(D):
    """正式帳本與 0050 含息，同一天從 0 起算"""
    c = D.j['curve']; b = {x[0]: x[4] for x in D.bars('0050')}; base = b[D.j['start']]
    A = [(d, (v - 1) * 100) for d, v in c]; Z = [(d, (b[d] / base - 1) * 100) for d, _ in c if d in b]
    v = [x[1] for x in A + Z]; lo, hi = min(v), max(v); p = (hi - lo) * .1 or 1; lo -= p; hi += p; y = lambda q: (hi - q) / (hi - lo) * 1000; n = max(len(A) - 1, 1)
    ln = lambda S, k: f'<polyline class="{k}" points="' + ' '.join(f'{i / n * 1000:.1f},{y(q):.1f}' for i, (_, q) in enumerate(S)) + '"/>'
    ya, yb = y(A[-1][1]) / 10, y(Z[-1][1]) / 10
    if abs(ya - yb) < 11: yb = ya + (11 if yb > ya else -11)
    return (f'<div class="k eq"><div class="kp"><svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"><line class="zero" x1="0" x2="1000" y1="{y(0):.1f}" y2="{y(0):.1f}"/>{ln(Z, "e5")}{ln(A, "ej")}</svg>'
            f'<div class="kl"><span class="ej" style="top:{ya:.1f}%">J1b {pct(A[-1][1], 1)}</span><span class="e5" style="top:{yb:.1f}%">0050 {pct(Z[-1][1], 1)}</span></div></div>'
            f'<div class="kd"><i style="left:0;transform:none">{md(A[0][0])}</i><i style="left:100%;transform:translateX(-100%)">{md(A[-1][0])}</i></div></div>')


# ---------------------------------------------------------------- 共用版面
CSS = '''
:root{--bg:#fff;--ink:#14181d;--mute:#5b646e;--line:#d5dade;--soft:#eef1f3;--up:#c8202f;--dn:#0b7a53;--m5:#d08700;--m20:#2f6fb7;--m60:#7a4bb0;--on:#fff}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font-family:"Noto Sans TC","Noto Sans CJK TC","PingFang TC","Microsoft JhengHei",sans-serif;font-variant-numeric:tabular-nums;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h1,h2,h3,p,ul{margin:0}em{font-style:normal;color:var(--mute);font-weight:400}.up{color:var(--up)}.dn{color:var(--dn)}
.band{background:var(--mode);color:var(--on)}.band h1{font-weight:900;line-height:1.16;text-wrap:balance}.band h1 span{display:inline-block}.band .why{line-height:1.6}.band .dt{display:flex;justify-content:space-between;gap:1em;flex-wrap:wrap}
.acts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}.acts div{border-left:1px solid rgba(255,255,255,.4);padding-left:.8em}.acts b{display:block;font-weight:900;line-height:1.15}
h2{font-weight:900;line-height:1.25}h3{font-weight:700}
.rr{display:grid;grid-template-columns:8.6em minmax(0,1fr) 4em 4.6em 8.4em 4em;gap:0 .8em;align-items:center;border-top:1px solid var(--line)}.rr>span:nth-child(n+3){text-align:right;white-space:nowrap}
.rh{border-top:0;color:var(--mute)}.rh>span{font-size:.86em}.rh span:first-child{white-space:nowrap}.nm{white-space:nowrap}.nm em,.e em{font-size:.82em}.r{font-weight:700}.near{font-weight:900;text-decoration:underline;text-underline-offset:.2em}
.ax,.tr{position:relative;height:1.9em}.ax i{position:absolute;bottom:0;transform:translateX(-50%);font-style:normal;font-size:.86em;white-space:nowrap}
.tr i{position:absolute;top:0;bottom:0}.tr .z{border-left:1px solid var(--line)}.tr .b{top:calc(50% - .16em);bottom:auto;height:.32em;background:currentColor;opacity:.38}.tr .x{top:18%;bottom:18%;width:3px;margin-left:-1.5px;background:var(--ink)}.tr .p{top:calc(50% - .36em);bottom:auto;width:.72em;height:.72em;margin-left:-.36em;border-radius:50%;background:currentColor}
.sep{color:var(--mute);border-top:1px solid var(--line);padding:.7em 0 .3em}.none{color:var(--mute)}
.k .kp{position:relative}.k svg{position:absolute;inset:0 5.6em 0 0;width:calc(100% - 5.6em);height:100%;overflow:visible}.k .kl{position:absolute;inset:0;pointer-events:none}.k .kl span{position:absolute;right:0;width:5.3em;transform:translateY(-50%);white-space:nowrap;font-size:.9em;font-weight:500}
.kd{position:relative;height:1.6em;margin-right:5.6em;color:var(--mute)}.kd i{position:absolute;top:.2em;transform:translateX(-50%);font-style:normal;font-size:.9em;white-space:nowrap}
svg .u{fill:var(--up);stroke:var(--up)}svg .d{fill:var(--dn);stroke:var(--dn)}svg rect{stroke:none!important}svg line,svg polyline{vector-effect:non-scaling-stroke;stroke-width:1}svg polyline{fill:none;stroke-width:1.4}
svg .m5{stroke:var(--m5)}svg .m20{stroke:var(--m20)}svg .m60{stroke:var(--m60)}.kl .m5{color:var(--m5)}.kl .m20{color:var(--m20)}.kl .m60{color:var(--m60)}
svg .ent{stroke:var(--mute);stroke-dasharray:3 3}svg .out{stroke:var(--ink);stroke-width:1.6}.kl .ent{color:var(--mute)}.kl .out{color:var(--ink);font-weight:700}
svg .zero{stroke:var(--line)}svg .ej{stroke:var(--mode);stroke-width:3}svg .e5{stroke:var(--mute);stroke-width:1.6}.kl .ej{color:var(--mode);font-weight:900}.kl .e5{color:var(--mute)}
.gate{border-top:2px solid var(--ink)}.gate li{display:grid;grid-template-columns:3.4em minmax(0,1fr);border-bottom:1px solid var(--line);padding:.55em 0;list-style:none}.gate{padding:0}.gate .s{font-weight:900}.gate .ok{color:var(--mode)}.gate .no{color:var(--mute)}.gate b{display:block}
.notes{padding:0;list-style:none}.notes li{line-height:1.65;padding:.22em 0}
table{border-collapse:collapse;width:100%}th{font-weight:500;color:var(--mute);text-align:left;border-bottom:2px solid var(--ink)}td,th{padding:.42em .7em .42em 0;white-space:nowrap}td{border-bottom:1px solid var(--line)}td.n,th.n{text-align:right}td:last-child,th:last-child{padding-right:0}
.minis{display:grid}.mini .t{display:flex;justify-content:space-between;align-items:baseline;gap:.5em}.mini .s{color:var(--mute)}
.pick{display:grid}.pick dl{display:grid;grid-template-columns:auto 1fr;gap:.35em 1em;margin:0}.pick dt{color:var(--mute)}.pick dd{margin:0;font-weight:700;text-align:right}
'''
PRINT = '''
@page{size:A4;margin:0}body{font-size:9.4pt;line-height:1.5}.page{width:210mm;min-height:297mm;break-after:page;display:flex;flex-direction:column}.page:last-child{break-after:auto}
.in{padding:0 14mm}.band{padding:12mm 14mm 9mm}.band h1{font-size:29pt;margin:6mm 0 3mm}.band .why{font-size:11pt;max-width:165mm}.band .dt{font-size:10pt}.acts{margin-top:8mm}.acts b{font-size:19pt}.acts span{font-size:9pt}
h2{font-size:15pt;margin:9mm 0 3.5mm}h3{font-size:10.5pt;margin:0 0 1.5mm}.rr{padding:1.05mm 0}.foot{margin-top:auto;padding:5mm 14mm 8mm;color:var(--mute);font-size:7.8pt;display:flex;justify-content:space-between}
.big .kp{height:78mm!important}.two{display:grid;grid-template-columns:1fr 1fr;gap:0 9mm}.minis{grid-template-columns:1fr 1fr;gap:4.6mm 9mm}.mini .kp{height:25mm!important}.mini{font-size:8.6pt}.mini .t b{font-size:10.5pt}.eq .kp{height:50mm!important}.lead{font-size:10.6pt;line-height:1.7}
.hd{display:flex;justify-content:space-between;align-items:baseline;padding:11mm 14mm 0;font-size:8.6pt;color:var(--mute)}.hd+.in h2:first-child{margin-top:4mm}.pick{grid-template-columns:62mm 1fr;gap:8mm;padding:4mm 0;border-top:1px solid var(--line)}.pick .kp{height:44mm!important}
.small{font-size:8.6pt;line-height:1.65}table.led{font-size:8.6pt}table.led td,table.led th{padding-top:.95mm;padding-bottom:.95mm}
'''


def clause(t): return ''.join(f'<span>{esc(x)}</span>' for x in t.replace('，', '，|').split('|'))


def notes(L): return '<ul class="notes">' + ''.join(f'<li>{esc(x)}</li>' for x in L or []) + '</ul>'


def band(D, meta, hold, extra='', h='h1'):
    j = D.j; head, why = verdict(D, hold); st = j['stats']; k = len([x for x in hold if not x['legacy']]); used = sum(x['w'] or 0 for x in hold) * 100
    return (f'<header class="band"><div class="dt"><b>台股晨報</b><span>{esc(meta["report_date"])}，用 {md(iso(meta["data_date"]))} 收盤算的</span></div><{h}>{clause(head)}</{h}><p class="why">{esc(why)}</p>{extra}'
            f'<div class="acts"><div><b>{len(j["new"])} 檔</b><span>今天可以買</span></div><div><b>{len(j["exits"])} 檔</b><span>今天開盤賣</span></div><div><b>{k}／{j["params"]["pool_max"]}</b><span>持有，用掉約 {used:.0f}% 資金</span></div>'
            f'<div><b>{pct(st["cum"], 1)}</b><span>{md(j["start"])} 起累積，<span style="white-space:nowrap">0050 {pct(st["bench"], 1)}</span></span></div></div></header>')


def market_line(mk):
    return '，'.join(f'{m["name"]} {m["close"]:,.0f}（<span class="{cls(m["chg"])}">{pct(m["chg"])}</span>）' for m in mk.values())


def picks(D):
    j = D.j; o = ''
    for n in j['new']:
        lot = n['ref'] * 1000; lt = f'約 {lot / 10000:.0f} 萬元' + ('，可買零股' if lot >= 1e6 else '')
        o += (f'<div class="pick"><div><h3>{esc(n["name"])} <em>{n["code"]}　{TAG.get(n["tag"], n["tag"])}</em></h3><dl><dt>最高買到</dt><dd>{px(n["cap"])}</dd><dt>昨天收盤</dt><dd>{px(n["ref"])}</dd><dt>出場線</dt><dd>{px(n["stop_now"])}</dd>'
              f'<dt>占資金</dt><dd>{n["w"] * 100:.0f}%</dd><dt>一張</dt><dd>{lt}</dd></dl></div>{candles(D.bars(n["code"]), 60, (20, 60), [(n["cap"], "out", "上限 " + px(n["cap"]))])}</div>')
    return o


def exits(D):
    return '<table><tr><th>股票<th class=n>進場<th class=n>昨收<th class=n>報酬<th>原因</tr>' + ''.join(f'<tr><td><b>{esc(p["name"])}</b> <em>{p["code"]}</em><td class=n>{px(p["entry"])}<td class=n>{px(p["last"])}<td class="n {cls(p["ret"])}">{pct(p["ret"])}<td>{WHY[p["exit_sig"]["why"]]}</tr>' for p in D.j['exits']) + '</table>'


def yesterday(D):
    j = D.j; a = [f'{p["name"]} {px(p["entry"])} 買到（{p["how"]}）' for p in j['filled']] + [f'{u["name"]} 沒買到（{u["why"]}）' for u in j['unfilled']] + [f'{s["name"]} {px(s["exit"])} 賣出，{pct(s["ret"])}' for s in j['sold']]
    return '上一個交易日成交：' + '、'.join(a) + '。' if a else ''


def minis(D, hold):
    o = ''
    for h in hold:
        o += (f'<div class="mini"><div class="t"><span><b>{esc(h["name"])}</b> <em>{h["code"]}</em></span><b class="{cls(h["ret"])}">{pct(h["ret"], 1)}</b></div><div class="s">{md(h["date"])} 買進，抱 {h["days"]} 天' + (f'，占資金 {h["w"] * 100:.0f}%' if h['w'] else '，舊 W4') + '</div>'
              + candles(D.bars(h['code']), 55, (20,), [(h['ea'], 'ent', '進場 ' + px(h['ea'])), (h['exit'], 'out', '出場 ' + px(h['exit']))], vol=False, dates=False) + '</div>')
    return f'<div class="minis">{o}</div>'


def ledger(D, k=30):
    R = published(D)
    return '<table class="led"><tr><th>公布日<th>股票<th class=n>進場<th class=n>現價或賣價<th class=n>報酬<th class=n>天數<th>現在</tr>' + ''.join(
        f'<tr><td>{md(r[0])}<td><b>{esc(r[2])}</b> <em>{r[1]}</em><td class=n>{px(r[3]) if r[3] else "—"}<td class=n>{px(r[4]) if r[4] else "—"}<td class="n {cls(r[5])}">{pct(r[5])}<td class=n>{r[7] if r[7] is not None else "—"}<td>{esc(r[6])}</tr>' for r in R[:k]) + '</table>'


def record_text(D, po):
    s = D.j['stats']; C = D.j['state']['closed']; w = [c for c in C if c['ret'] > 0]
    t = f'{md(s["start"])} 從空手開始記，照公布的占資金比例、扣掉手續費和稅。已賣出 {s["closed"]} 筆' + (f'，{len(w)} 筆賺錢，平均 {pct(s["avg"])}。' if C else '。')
    sm = (po or {}).get('summary') or {}
    if sm.get('open'): t += f'舊 W4 從 {md(sm["start"])} 起累積 {pct(sm["cum"])}（同期 0050 {pct(sm.get("bench"))}），賣出 {sm["closed"]} 筆，剩 {sm["open"]} 檔。'
    return t


def pdf_html(D, meta, mk, ma, po, hold):
    foot = lambda n: f'<div class="foot"><span>技術面整理，不構成投資建議。價格為證交所、櫃買中心收盤價。</span><span>{n}</span></div>'; hd = f'<div class="hd"><b>台股晨報</b><span>{esc(meta["report_date"])}</span></div>'
    P = []; j = D.j; y = yesterday(D)
    P.append(band(D, meta, hold) + f'<div class="in"><h2>手上的股票，離出場價還有多遠</h2>{ruler(hold)}<p class="small" style="margin-top:3mm;color:var(--mute)">黑線是出場價，圓點是現價。收盤低於出場價，隔天開盤賣。出場價取「出場線」和「虧 10% 強制停損」先碰到的那個，每天收盤後重算。</p>'
             + (f'<p style="margin-top:3mm">{esc(y)}</p>' if y else '') + f'<h2>{md(j["date"])} 的盤</h2><p class="lead">{market_line(mk)}</p><div class="lead" style="margin-top:1mm">{notes((ma.get("summary") or [])[:3])}</div></div>')
    if j['new'] or j['exits']:
        P.append(hd + '<div class="in">' + (f'<h2>今天可以買</h2>{picks(D)}<p class="small" style="color:var(--mute)">開盤在「最高買到」以內就買；開盤太高但盤中回到上限以內，用上限價買；整天都在上限之上就不追。</p>' if j['new'] else '') + (f'<h2>今天開盤賣</h2>{exits(D)}' if j['exits'] else '') + '</div>')
    g = ''.join(f'<li><span class="s {"ok" if a else "no"}">{"成立" if a else "未到"}</span><span><b>{b}</b>{c}{"。" + d if d else ""}</span></li>' for a, b, c, d in gate_rows(D))
    P.append(hd + f'<div class="in"><h2>大盤：{esc({"wait": "還沒站回季線", "gate": "急跌後反彈，站回 5 日線", "bull": "在季線上"}[D.mode()])}</h2><div class="big">{candles(D.bars("TSE01"), 80, (5, 20, 60))}</div>'
             f'<div class="two" style="margin-top:6mm"><div><h3>什麼時候會開始買</h3><ul class="gate">{g}</ul></div><div><h3>今天留意</h3>{notes(ma.get("plan"))}</div></div>'
             f'<div class="two small" style="margin-top:6mm"><div><h3>技術面</h3>{notes(ma.get("tech"))}</div><div><h3>籌碼面</h3>{notes(ma.get("chips"))}<h3 style="margin-top:3mm">國際股市與夜盤</h3>{notes(ma.get("intl"))}</div></div></div>')
    for i in range(0, len(hold), 12):
        P.append(hd + f'<div class="in"><h2>持股 K 線</h2>{minis(D, hold[i:i + 12])}</div>')
    P.append(hd + f'<div class="in"><h2>J1b 到目前為止{"贏" if j["stats"]["cum"] > j["stats"]["bench"] else "輸"} 0050 {abs(j["stats"]["cum"] - j["stats"]["bench"]):.1f} 個百分點</h2>{curve(D)}<p class="small" style="margin:2mm 0 0">{esc(record_text(D, po))}</p>'
             f'<h3 style="margin-top:7mm">公布過的每一檔</h3>{ledger(D, 18)}</div>')
    P.append(hd + '<div class="in"><h2>規則</h2><div class="two">' + ''.join(f'<div style="margin-bottom:4mm"><h3>{a}</h3><p>{b}</p></div>' for a, b in RULE) + f'</div><h2>這套規則的底細</h2><p>{BT}</p><p style="margin-top:2mm">多數交易會小賠出場，獲利靠少數大波段。像 2008 年那種一路探底的空頭，反彈閘門會反覆開、反覆停損，回測裡最多賠掉五成以上。</p>'
             f'<h2>這份資料的說明</h2><div class="small">{notes(meta.get("notes"))}</div></div>')
    for i in range(len(P)): P[i] = f'<section class="page">{P[i]}{foot(f"{i + 1}／{len(P)}")}</section>'
    return f'<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>台股晨報 {esc(meta["report_date"])}</title><style>{CSS}{PRINT}:root{{--mode:{MODE[D.mode()][1]}}}</style><body>{"".join(P)}</body></html>'


def to_pdf(doc, path):
    from playwright.sync_api import sync_playwright
    src = os.path.abspath(path + '.html'); open(src, 'w', encoding='utf-8').write(doc)
    with sync_playwright() as p:
        b = p.chromium.launch(); g = b.new_page(viewport={'width': 794, 'height': 1123}); g.goto('file://' + src); g.emulate_media(media='print'); g.wait_for_timeout(200)
        g.evaluate('''()=>{const H=297/25.4*96+1;for(const p of document.querySelectorAll('.page')){const b=[...p.querySelectorAll('.in')];for(let z=.98;p.getBoundingClientRect().height>H&&z>=.84;z-=.02)b.forEach(e=>e.style.zoom=z)}}''')
        long = g.evaluate("[...document.querySelectorAll('.page')].map((e,i)=>[i+1,Math.round(e.getBoundingClientRect().height/96*25.4)]).filter(x=>x[1]>298)")
        g.pdf(path=path, print_background=True, prefer_css_page_size=True); b.close()
    os.remove(src)
    if long: print('提醒：這幾頁的字太多，溢到下一頁（頁, 高度 mm）：', long, '→ 刪短 market_analysis.json 或 notes 再跑一次')
    return long


# ---------------------------------------------------------------- 網頁
WEBCSS = '''
:root{color-scheme:light dark}
@media(prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#12161a;--ink:#e9edf0;--mute:#9da7b0;--line:#323a42;--soft:#1c2228;--up:#ff6b6b;--dn:#3fc48d;--m5:#e5a93a;--m20:#6ea8e8;--m60:#b48be6}:root:not([data-theme=light]) .ej{--mode:var(--mode-d)}:root:not([data-theme=light]) .gate{--mode:var(--mode-d)}}
:root[data-theme=dark]{color-scheme:dark;--bg:#12161a;--ink:#e9edf0;--mute:#9da7b0;--line:#323a42;--soft:#1c2228;--up:#ff6b6b;--dn:#3fc48d;--m5:#e5a93a;--m20:#6ea8e8;--m60:#b48be6}:root[data-theme=dark] .ej,:root[data-theme=dark] .gate{--mode:var(--mode-d)}:root[data-theme=light]{color-scheme:light}
body{font-size:16px;line-height:1.6;overflow-x:clip}.wrap{max-width:1040px;margin:0 auto;padding:0 20px}.band{padding:max(22px,env(safe-area-inset-top)) 0 30px}.band .dt{font-size:15px}.band h1{font-size:clamp(32px,6vw,52px);margin:26px 0 12px}.band .why{font-size:17px;max-width:40em}.acts{margin-top:28px;gap:14px 0}.acts b{font-size:27px}.acts span{font-size:14px}
.go{display:flex;flex-wrap:wrap;gap:10px;margin-top:24px}.go a{min-height:44px;display:inline-flex;align-items:center;padding:0 16px;border:1px solid rgba(255,255,255,.65);color:#fff;text-decoration:none;font-weight:500}.go a:hover{background:#fff;color:var(--mode)}a:focus-visible,button:focus-visible{outline:3px solid var(--ink);outline-offset:2px}.band a:focus-visible{outline-color:#fff}
main section{padding:40px 0 0}h2{font-size:26px;margin:0 0 14px;text-wrap:balance}h3{font-size:17px;margin:0 0 6px}.rr{padding:7px 0;font-size:15px}.big .kp{height:340px!important}.big,.mini,.eq{font-size:14px}.two{display:grid;grid-template-columns:1fr 1fr;gap:28px 40px;margin-top:26px}.minis{grid-template-columns:repeat(3,minmax(0,1fr));gap:30px 34px}.mini .kp{height:130px!important}.mini .t b{font-size:16px}.eq .kp{height:240px!important}
.pick{grid-template-columns:260px minmax(0,1fr);gap:28px;padding:18px 0;border-top:1px solid var(--line)}.pick .kp{height:200px!important}.sub{color:var(--mute);font-size:14px;margin-top:10px;max-width:46em}.scroll{overflow-x:auto}table{font-size:15px}
summary{cursor:pointer;padding:12px 0;font-weight:700;min-height:44px}.arch{margin:0;list-style:none;padding:0;columns:3;column-gap:34px}.arch a{display:flex;justify-content:space-between;color:inherit;text-decoration:none;border-bottom:1px solid var(--line);padding:9px 0;break-inside:avoid}.arch a:hover b{text-decoration:underline}.arch li{break-inside:avoid}footer{color:var(--mute);font-size:14px;padding:44px 0 60px}
.warn{background:#fff3cd;color:#4d3800;padding:12px 0}
@media(max-width:760px){.rr{grid-template-columns:minmax(0,1fr) auto;gap:0 10px;padding:12px 0}.rr>span:nth-child(3){grid-column:2;grid-row:1;font-size:18px}.rr>.tr{grid-column:1/3;grid-row:2;height:26px}.rr>span:nth-child(4){grid-column:1;grid-row:3;text-align:left}.rr>span:nth-child(5){grid-column:2;grid-row:3}.rr>span:nth-child(6){grid-column:1/3;grid-row:4;color:var(--mute)}.rr .c::before{content:"現價 "}.rr .e::before{content:"出場價 "}.rr .d::before{content:"再跌 "}.rr .d::after{content:" 就要賣"}.nm b{font-size:17px}
.rh{display:block;padding:0}.rh>span{display:none}.rh>.ax{display:block}.acts{grid-template-columns:1fr 1fr}.two,.minis,.pick{grid-template-columns:minmax(0,1fr)}.arch{columns:1}.big .kp{height:260px!important}h2{font-size:23px}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
#viewer{position:fixed;inset:0;z-index:9;background:var(--bg);overflow-y:auto;padding:env(safe-area-inset-top) 0 30px}#viewer[hidden]{display:none}#viewer .bar{position:sticky;top:0;background:var(--bg);border-bottom:2px solid var(--ink);display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 20px}#viewer button{min-height:44px;padding:0 16px;font:inherit;font-weight:700;background:var(--ink);color:var(--bg);border:0;cursor:pointer}#vp{max-width:900px;margin:0 auto;padding:12px}#vp canvas{width:100%;height:auto;display:block;margin-bottom:10px}#vw{max-width:900px;margin:10px auto 0;padding:0 14px;font-weight:700}
'''
VIEW = '''<div id="viewer" hidden role="dialog" aria-modal="true" aria-labelledby="vt"><div class="bar"><span><b id="vt"></b> <em id="vs"></em></span><button type="button" id="vc">關閉</button></div><p id="vw"></p><div id="vp"></div></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js" defer></script>
<script>{const $=i=>document.getElementById(i),V=$('viewer');let job=0,from=null;
const shut=()=>{job++;V.hidden=true;$('vp').replaceChildren();document.body.style.overflow='';from&&from.focus()};$('vc').addEventListener('click',shut);addEventListener('keydown',e=>{if(e.key==='Escape'&&!V.hidden)shut()});
let wk;const worker=()=>wk||(wk=fetch('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js').catch(()=>0));
const load=()=>window.pdfjsWorker?Promise.resolve():new Promise((ok,no)=>{const s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';s.onload=ok;s.onerror=()=>no(new Error('PDF 元件載入失敗，請重新整理'));document.body.append(s)});
document.addEventListener('click',async e=>{const a=e.target.closest('a[data-pdf]');if(!a)return;e.preventDefault();from=a;const my=++job;V.hidden=false;document.body.style.overflow='hidden';V.scrollTop=0;$('vp').replaceChildren();$('vt').textContent=a.dataset.pdf;$('vs').textContent='載入中';$('vw').textContent=a.dataset.old?'這是過去的內容，不是今天的名單。':'';$('vc').focus();
try{await load();const r=await fetch(a.getAttribute('href'));if(!r.ok)throw new Error('找不到這份檔案');const pdf=await pdfjsLib.getDocument({data:await r.arrayBuffer(),isEvalSupported:false}).promise,w=Math.min($('vp').clientWidth,900)*Math.min(devicePixelRatio||1,2);
for(let i=1;i<=pdf.numPages;i++){if(my!==job)return;const p=await pdf.getPage(i),v=p.getViewport({scale:w/p.getViewport({scale:1}).width}),c=document.createElement('canvas');c.width=v.width;c.height=v.height;$('vp').append(c);await p.render({canvasContext:c.getContext('2d'),viewport:v}).promise;$('vs').textContent=i+'／'+pdf.numPages+' 頁'}}catch(x){if(my===job)$('vs').textContent='無法顯示：'+x.message}})}</script>'''


def web_html(D, meta, mk, ma, po, hold, arch, fallback, eve=False):
    j = D.j; m = D.mode(); y = yesterday(D); dark = {'wait': '#7db4e6', 'gate': '#f0a64a', 'bull': '#ff7b7b'}[m]
    go = f'<div class="go" id="pdf"><a href="report.pdf" data-pdf="{esc(meta["report_date"])} 晨報">開啟今天的 PDF</a><a id="weekly" href="weekly.pdf" data-pdf="最新週報">最新週報</a><a href="{APP}">開啟晨報 app</a><a href="#archive">過去的晨報</a></div>'
    b = band(D, meta, hold).replace('<header class="band">', '<header class="band"><div class="wrap">').replace('</header>', go + '</div></header>')
    g = ''.join(f'<li><span class="s {"ok" if a else "no"}">{"成立" if a else "未到"}</span><span><b>{x}</b>{c}{"。" + d if d else ""}</span></li>' for a, x, c, d in gate_rows(D))
    s = ''
    if fallback or eve: s += f'<div class="warn"><div class="wrap">{esc(FB if fallback else "這是 " + md(iso(meta["data_date"])) + " 收盤後先算好的版本，" + meta["report_date"] + "早上會換成正式版，補上國際股市與夜盤。")}</div></div>'
    s += '<main class="wrap">'
    if j['new']: s += f'<section><h2>今天可以買</h2>{picks(D)}<p class="sub">開盤在「最高買到」以內就買；開盤太高但盤中回到上限以內，用上限價買；整天都在上限之上就不追。</p></section>'
    if j['exits']: s += f'<section><h2>今天開盤賣</h2><div class="scroll">{exits(D)}</div></section>'
    s += f'<section><h2>手上的股票，離出場價還有多遠</h2>{ruler(hold)}<p class="sub">黑線是出場價，圓點是現價。收盤低於出場價，隔天開盤賣。出場價取「出場線」和「虧 10% 強制停損」先碰到的那個，每天收盤後重算。{esc(y)}</p></section>'
    s += (f'<section><h2>大盤：{esc({"wait": "還沒站回季線", "gate": "急跌後反彈，站回 5 日線", "bull": "在季線上"}[m])}</h2><p>{market_line(mk)}</p><div class="big" style="margin-top:14px">{candles(D.bars("TSE01"), 80, (5, 20, 60))}</div>'
          f'<div class="two"><div><h3>什麼時候會開始買</h3><ul class="gate">{g}</ul></div><div><h3>盤勢重點</h3>{notes(ma.get("summary"))}<h3 style="margin-top:14px">今天留意</h3>{notes(ma.get("plan"))}</div><div><h3>籌碼面</h3>{notes(ma.get("chips"))}</div><div><h3>國際股市與夜盤</h3>{notes(ma.get("intl"))}</div></div></section>')
    if hold: s += f'<section><h2>持股 K 線</h2>{minis(D, hold)}</section>'
    s += f'<section><h2>J1b 到目前為止{"贏" if j["stats"]["cum"] > j["stats"]["bench"] else "輸"} 0050 {abs(j["stats"]["cum"] - j["stats"]["bench"]):.1f} 個百分點</h2>{curve(D)}<p class="sub">{esc(record_text(D, po))}</p><h3 style="margin-top:26px">公布過的每一檔</h3><div class="scroll">{ledger(D)}</div></section>'
    s += '<section><h2>規則</h2><div class="two" style="margin-top:0">' + ''.join(f'<div><h3>{a}</h3><p>{x}</p></div>' for a, x in RULE) + f'</div><h3 style="margin-top:26px">這套規則的底細</h3><p style="max-width:46em">{BT}</p></section>'
    s += '<section id="archive"><h2>過去的晨報</h2><ul class="arch">' + ''.join(f'<li id="d{a["file_date"]}"><a href="archive/{a["file_date"]}.pdf" data-pdf="{esc(a["report_date"])} 晨報"{"" if a["file_date"] == meta["file_date"] else " data-old=1"}><b>{esc(a["report_date"])}</b><em>新增 {a["n"]} 檔</em></a></li>' for a in arch) + '</ul></section>'
    k = [q for q in range(len(s)) if s.startswith('<li id="d', q)]
    if len(k) > 12: s = s[:k[12]] + '</ul><details><summary>更早的 ' + str(len(k) - 12) + ' 份</summary><ul class="arch">' + s[k[12]:].replace('</ul></section>', '</ul></details></section>')
    s += '<footer>技術面整理，不構成投資建議。資料來源：證交所、櫃買中心、FinMind。</footer></main>'
    d = 'J1b 選股模型的每日晨報：今天可以買賣哪些台股、持股離出場價多遠、大盤狀態、持股 K 線、正式帳本績效與過去的 PDF。'
    return (f'<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>台股技術面選股晨報</title><meta name="claude:search" content="{d}"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
            f'<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400;500;700;900&display=swap"><style>{CSS}{WEBCSS}:root{{--mode:{MODE[m][1]};--mode-d:{dark}}}</style></head><body>{b}{s}{VIEW}</body></html>')


# ---------------------------------------------------------------- 信件
FB = '備援版：今天早上的正式晨報沒有順利產出，先寄這份備援版。名單和出場價一樣是用前一個交易日的收盤算的，但不含隔夜美股與台指期夜盤。'
F = "font-family:'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif;"


def mail_wrap(color, dt_, head, why, body):
    return (f'<div style="{F}max-width:600px;margin:0 auto;color:{INK};font-size:15px;line-height:1.6"><div style="background:{color};color:#fff;padding:20px 20px 22px"><div style="font-size:13px">{esc(dt_)}</div><div style="font-size:25px;line-height:1.25;font-weight:900;margin:10px 0 8px">{esc(head)}</div><div style="font-size:15px">{esc(why)}</div></div>'
            f'<div style="padding:4px 20px 24px">{body}</div></div>')


def mh(t): return f'<div style="font-size:18px;font-weight:900;margin:24px 0 6px">{esc(t)}</div>'
def mp(t, c=INK, s=15): return f'<div style="font-size:{s}px;color:{c};margin:4px 0">{t}</div>'


def mbtn(L): return '<div style="margin:24px 0 6px">' + ''.join(f'<a href="{u}" style="display:inline-block;margin:0 8px 8px 0;padding:11px 16px;background:{c};color:#fff;text-decoration:none;font-weight:700;font-size:15px">{esc(t)}</a>' for t, u, c in L) + '</div>'


def mail_hold(H, tag=None):
    """每檔兩行，手機不用左右滑"""
    o = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:15px">'
    for h in H:
        t = (tag or {}).get(h['code']); room = '已跌破' if h['room'] > 0 else f'還差 {abs(h["room"]):.1f}%'
        o += (f'<tr><td style="border-top:1px solid #d5dade;padding:9px 0"><b>{esc(h["name"])}</b> <span style="color:{MUTE};font-size:13px">{h["code"]}{"　舊 W4" if h["legacy"] else ""}{"　" + esc(t) if t else ""}</span><br><span style="color:{MUTE};font-size:13px">{px(h["ea"])} 買，{h["days"]} 天</span></td>'
              f'<td align="right" style="border-top:1px solid #d5dade;padding:9px 0"><b style="color:{col(h["ret"])}">{pct(h["ret"])}</b>　{px(h["last"])}<br><span style="font-size:13px;color:{INK if h["room"] > -4 else MUTE};{"font-weight:700" if h["room"] > -4 else ""}">出場價 {px(h["exit"])}，{room}</span></td></tr>')
    return o + '</table>'


def text_hold(H): return '\n'.join(f'{h["code"]} {h["name"]}{"（舊 W4）" if h["legacy"] else ""}　{px(h["ea"])} → {px(h["last"])}（{pct(h["ret"])}）　出場價 {px(h["exit"])}（{h["kind"]}），' + ('已低於出場價，下個交易日開盤賣' if h['room'] > 0 else f'再跌 {abs(h["room"]):.1f}% 就要賣') for h in H)


def mail(D, meta, mk, ma, po, hold, fallback, late=False):
    j = D.j; head, why = verdict(D, hold); c = MODE[D.mode()][1]; b = ''; T = [f'台股晨報 {meta["report_date"]}（用 {meta["data_date"]} 收盤算的）', head, why, '']
    today = dt.datetime.now(TPE).strftime('%Y%m%d')
    if fallback: b += f'<div style="background:#fff3cd;padding:10px 12px;margin-top:14px;font-size:14px">{esc(FB)}</div>'; T += [FB, '']
    if meta['file_date'] <= '20270108':
        n = '晨報改版了：版面重做，內容全部改用 J1b 的正式帳本，不再混著舊的 W4 和測試名單。每檔直接寫「出場價」，也就是出場線和虧 10% 強制停損先碰到的那個。選股規則沒有變。' + BT
        b += f'<div style="background:#eef1f3;padding:12px 14px;margin-top:14px;font-size:14px">{esc(n)}</div>'; T += [n, '']
    if j['new']:
        b += mh('今天可以買') + ''.join(mp(f'<b>{esc(n["name"])}</b> {n["code"]}　最高買到 <b>{px(n["cap"])}</b>，昨收 {px(n["ref"])}，占資金 {n["w"] * 100:.0f}%' + (f'（一張約 {n["ref"] / 10:.0f} 萬元，可買零股）' if n['ref'] >= 1000 else '')) for n in j['new']) + mp('開盤在上限以內就買；盤中回到上限以內用上限價買；整天都在上限之上就不追。', MUTE, 13)
        T += ['【今天可以買】'] + [f'{n["code"]} {n["name"]}　最高買到 {px(n["cap"])}，昨收 {px(n["ref"])}，占資金 {n["w"] * 100:.0f}%' for n in j['new']] + ['開盤在上限以內就買；盤中回到上限以內用上限價買；整天都在上限之上就不追。', '']
    if j['exits'] or (po or {}).get('exits'):
        X = [(p['code'], p['name'], p['ret'], WHY[p['exit_sig']['why']]) for p in j['exits']] + [(p['code'], p['name'] + '（舊 W4）', p['ret'], WHY.get(p.get('why'), '跌破出場線')) for p in (po or {}).get('exits', [])]
        b += mh('今天開盤賣') + ''.join(mp(f'<b>{esc(n)}</b> {k}　<b style="color:{col(r)}">{pct(r)}</b>，{w}') for k, n, r, w in X); T += ['【今天開盤賣】'] + [f'{k} {n}　{pct(r)}，{w}' for k, n, r, w in X] + ['']
    y = yesterday(D)
    if y: b += mp(esc(y)); T += [y, '']
    if hold: b += mh(f'持股，離出場價近的排前面') + mail_hold(hold) + mp('收盤低於出場價，隔天開盤賣。「還差」是現價離出場價的距離。', MUTE, 13); T += ['【持股，離出場價近的排前面】', text_hold(hold), '收盤低於出場價，隔天開盤賣。', '']
    b += mh('大盤') + mp(market_line(mk).replace('class="up"', f'style="color:{UP}"').replace('class="dn"', f'style="color:{DN}"')) + ''.join(mp(esc(x)) for x in (ma.get('summary') or [])[:3]) + ''.join(mp(esc(x), MUTE, 14) for x in (ma.get('intl') or [])[:3])
    T += ['【大盤】', '，'.join(f'{m["name"]} {m["close"]:,.0f}（{pct(m["chg"])}）' for m in mk.values())] + (ma.get('summary') or [])[:3] + (ma.get('intl') or [])[:3] + ['']
    s = j['stats']; r = f'J1b 從 {md(j["start"])} 起累積 {pct(s["cum"])}，同期 0050 {pct(s["bench"])}。' + record_text(D, po)
    b += mh('成績') + mp(esc(r)) + mbtn([('看今天的晨報', WEB, c), ('開啟 app', APP, INK)]) + mp('技術面整理，不構成投資建議。', MUTE, 13); T += ['【成績】', r, '', f'今天的晨報：{WEB}', f'晨報 app：{APP}', '', '技術面整理，不構成投資建議。']
    sub = f'台股晨報 {meta["file_date"][4:6]}/{meta["file_date"][6:]}｜{head}' + ('（備援版）' if fallback else '（延後發送）' if late else '')
    return dict(subject=sub, html=mail_wrap(c, f'台股晨報　{meta["report_date"]}，用 {md(iso(meta["data_date"]))} 收盤算的', head, why, b), text='\n'.join(T))


def save_mail(out, m):
    open(os.path.join(out, 'mail.html'), 'w', encoding='utf-8').write(m['html']); open(os.path.join(out, 'mail.txt'), 'w', encoding='utf-8').write(m['text']); open(os.path.join(out, 'mail_subject.txt'), 'w', encoding='utf-8').write(m['subject'])


# ---------------------------------------------------------------- 指令
def fix_archive(D, arch):
    """11/23 起的新增檔數改用 J1b 公布的數字（以前寫的是 W4，一律 0）"""
    P = D.j['state']['published']
    for a in arch:
        k = iso(a['data_date'])
        if k in P: a['n'] = len(P[k])
    return arch


def build(docs, src, eve=False, fallback=False):
    D = Data(docs); g = lambda n, d=None: J(os.path.join(src, n), d); meta = g('meta.json'); mk = g('market.json', {}); ma = g('market_analysis.json', {}); po = g('pool_out.json', {}); out = os.path.join(src, 'out')
    if D.j['date'] != iso(meta['data_date']): sys.exit(f'停止：J1b 帳本是 {D.j["date"]}，晨報資料日是 {iso(meta["data_date"])}，日期不同')
    for h in D.j['holding'] + D.j['new']:
        b = D.bars(h['code'])
        if not b or b[-1][0] != D.j['date']: print(f'提醒：{h["code"]} {h["name"]} 的日K停在 {b[-1][0] if b else "無"}')
    drop = ('primary', 'backup', '停止新增') + (() if eve or fallback else ('晚上版',)); meta['notes'] = [x for x in meta.get('notes') or [] if not any(k in x for k in drop)]
    for k in ('summary', 'plan'): ma[k] = [x for x in ma.get(k) or [] if 'W4' not in x and 'J1b 今日模式' not in x]   # 這些頁首和標尺已經寫了
    hold = positions(D, po); shutil.rmtree(out, ignore_errors=True); os.makedirs(os.path.join(out, 'archive'))
    name = f'台股技術面選股晨報_{meta["file_date"]}.pdf'; long = to_pdf(pdf_html(D, meta, mk, ma, po, hold), os.path.join(out, name))
    shutil.copy(os.path.join(out, name), os.path.join(out, 'report.pdf')); shutil.copy(os.path.join(out, name), os.path.join(out, 'archive', meta['file_date'] + '.pdf'))
    A = [a for a in g('archive.json', []) if a['file_date'] != meta['file_date']] + [] if eve else [a for a in g('archive.json', []) if a['file_date'] != meta['file_date']] + [dict(file_date=meta['file_date'], report_date=meta['report_date'], data_date=meta['data_date'], n=0)]
    A = sorted(fix_archive(D, A), key=lambda a: a['file_date'], reverse=True); json.dump(A[:60], open(os.path.join(out, 'archive.json'), 'w', encoding='utf-8'), ensure_ascii=False); open(os.path.join(out, 'archive_prune.txt'), 'w').write('\n'.join(a['file_date'] for a in A[60:]))
    open(os.path.join(out, 'index.html'), 'w', encoding='utf-8').write(web_html(D, meta, mk, ma, po, hold, A[:60], fallback, eve))
    now = dt.datetime.now(TPE); m = mail(D, meta, mk, ma, po, hold, fallback, late=now.strftime('%Y%m%d') == meta['file_date'] and now.hour * 60 + now.minute > 510); save_mail(out, m)
    print(f'{name}；{m["subject"]}；持股 {len(hold)}、新增 {len(D.j["new"])}、賣出 {len(D.j["exits"])}'); return long


def trading_days(docs, n=6):
    """最近已收盤的交易日（證交所大盤日報；連不到就用休市日曆推）"""
    import urllib.request
    now = dt.datetime.now(TPE); D = set()
    for back in (0, 1):
        m = (now.replace(day=1) - dt.timedelta(days=back)).strftime('%Y%m01')
        try:
            r = json.load(urllib.request.urlopen(urllib.request.Request(f'https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date={m}&response=json', headers={'User-Agent': 'Mozilla/5.0'}), timeout=20))
            for x in r.get('data', []): y, a, b = x[0].split('/'); D.add(f'{int(y) + 1911}-{a}-{b}')
        except Exception as e: print('證交所連不上，改用休市日曆：', e); D = set(); break
    if not D:
        H = J(os.path.join(docs, 'data', 'holidays.json'))['days']; d = now.date() if now.hour >= 14 else now.date() - dt.timedelta(days=1)
        while len(D) < n:
            if d.weekday() < 5 and str(d) not in H: D.add(str(d))
            d -= dt.timedelta(days=1)
    return sorted(D)[-n:]


def is_open_day(docs):
    H = J(os.path.join(docs, 'data', 'holidays.json'))['days']; d = dt.datetime.now(TPE).date(); return d.weekday() < 5 and str(d) not in H


def status(docs, src=None):
    T = trading_days(docs); d = T[-1]; D = Data(docs); today = dt.datetime.now(TPE).strftime('%Y%m%d')
    print(json.dumps(dict(today=today, open_today=is_open_day(docs), last_trading_day=d, ledger=D.j['date'], ledger_ok=D.j['date'] == d,
                          eve=(lambda m: dict(file_date=m.get('file_date'), data_date=iso(m['data_date']), ok=iso(m['data_date']) == d and m.get('file_date') == today) if m else None)(J(os.path.join(src, 'meta.json')) if src else None)), ensure_ascii=False))


def catchup(docs):
    """晚上的更新沒做完時：用 mkt/YYYYMMDD.csv.gz（GitHub 每天抓的全市場行情）補日K，指數用證交所，再重算帳本"""
    import urllib.request
    root = os.path.join(os.path.dirname(os.path.abspath(docs))); T = trading_days(docs, 6); kd = os.path.join(docs, 'data', 'kl'); miss = {}
    for d in T:
        p = os.path.join(root, 'mkt', d.replace('-', '') + '.csv.gz')
        if not os.path.exists(p): print('沒有全市場行情：', d); continue
        R = {r['code']: r for r in csv.DictReader(gzip.open(p, 'rt', encoding='utf-8'))}
        for f in os.listdir(kd):
            c = f[:-5]
            if c not in R or not R[c]['c']: continue
            q = os.path.join(kd, f); K = J(q)
            if K['bars'][-1][0] < d: K['bars'].append([d] + [float(R[c][x]) for x in 'ohlc'] + [float(R[c]['v'])]); json.dump(K, open(q, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':')); miss[d] = miss.get(d, 0) + 1
    q = os.path.join(kd, 'TSE01.json'); K = J(q)
    if K['bars'][-1][0] < T[-1]:
        ok = lambda u: json.load(urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0'}), timeout=20)).get('data', [])
        for m in sorted({t[:7].replace('-', '') + '01' for t in T}):
            for r in ok(f'https://www.twse.com.tw/rwd/zh/TAIEX/MI_5MINS_HIST?date={m}&response=json'):
                y, a, b = r[0].split('/'); d = f'{int(y) + 1911}-{a.strip()}-{b.strip()}'
                if d > K['bars'][-1][0]: K['bars'].append([d] + [float(x.replace(',', '')) for x in r[1:5]] + [K['bars'][-1][5]])
        json.dump(K, open(q, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print('補了日K：', miss or '不用補', '；加權到', K['bars'][-1][0])
    for t in ('j1b_track.py', 'j1b_live.py'): subprocess.run([sys.executable, os.path.join(HERE, t), docs], check=True)


def st_line(b, period=10, mult=3.0):
    """超級趨勢線（ATR 10 日 × 3 倍），和 pipeline/pool.py 相同；回傳最後一天的（線, 方向）"""
    atr = fu = fl = None; d = 1
    for i, (_, o, h, l, c, v) in enumerate(b):
        pc = b[i - 1][4] if i else c; tr = max(h - l, abs(h - pc), abs(l - pc)); atr = tr if atr is None else atr + (tr - atr) / period; m = (h + l) / 2; u, w = m + mult * atr, m - mult * atr
        if i: fl, fu = (w if w > fl or pc < fl else fl), (u if u < fu or pc > fu else fu); d = (-1 if c < fl else 1) if d == 1 else (1 if c > fu else -1)
        else: fl, fu = w, u
    return (fl if d == 1 else fu), d


def prep(docs, src):
    D = Data(docs); d = D.j['date']; now = dt.datetime.now(TPE); H = J(os.path.join(D.d, 'holidays.json'))['days']; t = now.date(); f = lambda x: f'{x:%Y/%m/%d}（{WD[x.weekday()]}）'; W = lambda n, o: json.dump(o, open(os.path.join(src, n), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    while t.weekday() > 4 or str(t) in H or str(t) <= d: t += dt.timedelta(days=1)
    mk = {}
    for c, n in (('TSE01', '加權指數'), ('OTC01', '櫃買指數')):
        b = D.bars(c)
        if b[-1][0] != d: print(n, '停在', b[-1][0], '，這次不列'); continue
        x = [q[4] for q in b]; ma = lambda k, e=0: sum(x[len(x) - e - k:len(x) - e]) / k; K = Z = 50
        for i in range(max(8, len(b) - 250), len(b)):
            lo, hi = min(q[3] for q in b[i - 8:i + 1]), max(q[2] for q in b[i - 8:i + 1]); K = K * 2 / 3 + ((x[i] - lo) / (hi - lo) * 100 if hi > lo else 50) / 3; Z = Z * 2 / 3 + K / 3
        s60 = (ma(60) / ma(60, 5) - 1) * 100; mk[c] = dict(name=n, close=x[-1], chg=round((x[-1] / x[-2] - 1) * 100, 2), ma20=round(ma(20), 2), ma60=round(ma(60), 2), s60=round(s60, 2), K=round(K, 1), D=round(Z, 1), state='多頭' if x[-1] > ma(60) and s60 > 0 else '空頭' if x[-1] < ma(60) and s60 < 0 else '盤整')
        if c == 'TSE01':
            hi, lo = max(b[-20:], key=lambda q: q[2]), min(b[-20:], key=lambda q: q[3]); pos = lambda k: '之上' if x[-1] > ma(k) else '之下'
            tech = [f'收盤在 5 日線 {n0(ma(5))} {pos(5)}、20 日線 {n0(ma(20))} {pos(20)}、60 日線 {n0(ma(60))} {pos(60)}。', f'KD：K {K:.1f}、D {Z:.1f}。', f'近 20 日高點 {n0(hi[2])}（{md(hi[0])}），低點 {n0(lo[3])}（{md(lo[0])}）。']
    w = mk['TSE01']; W('meta.json', dict(report_date=f(t), data_date=f(dt.date.fromisoformat(d)), file_date=f'{t:%Y%m%d}', notes=[f'股票池 198 檔，價格已還原除權息。資料到 {md(d)} 收盤。'])); W('market.json', mk)
    W('market_analysis.json', dict(summary=[f'加權 {md(d)} 收 {n0(w["close"])}（{pct(w["chg"])}）。'], tech=tech, chips=['這份沒有籌碼資料。'], intl=['這份沒有隔夜美股與台指期夜盤。'], plan=[]))
    P = J(os.path.join(src, 'pool.json'), {'positions': []}); hold, ex = [], []
    for p in P['positions']:
        b = D.bars(p['code'])
        if p.get('status') == 'pending' or not b: continue
        line, up = st_line(b[-400:]); c = b[-1][4]; q = dict(p, last=c, ret=round((c / p['entry'] - 1) * 100, 2), stop_now=round(line, 2), days=sum(1 for z in b if z[0] > p['entry_date']) , status='filled')
        why = 'hard' if c / p['entry'] < .9 else 'line' if up == -1 or c < line else None; (ex if why else hold).append(dict(q, why=why))
    old = J(os.path.join(src, 'pool_out.json'), {}); W('pool_out.json', dict(date=d, new=[], exits=ex, holding=hold, risk=[], unfilled=[], summary=old.get('summary', {})))
    print('prep：', f(t), '資料日', d, mk.get('TSE01', {}).get('state'), '舊 W4', [(q['code'], q['stop_now']) for q in hold + ex])


def close(docs, poolp, quotes, out):
    """收盤追蹤：今天收盤價對照早上公布的出場價"""
    D = Data(docs); j = D.j; pool = J(poolp, {'positions': []}); os.makedirs(out, exist_ok=True); Q = {}
    for r in csv.DictReader(l for l in open(quotes, encoding='utf-8') if l.strip() and not l.startswith('`')):
        k = (r.get('sym') or '').split(':')
        if len(k) < 2 or k[1] == 'sym': continue
        f = lambda n: float(r[n].replace(',', '')) if r.get(n) not in (None, '', 'null') else None
        Q[k[1]] = dict(o=f('o'), l=f('l'), c=f('c'), prev=f('prev'), day=dt.datetime.fromtimestamp(int(float(r['ts'])), TPE).strftime('%Y-%m-%d %H:%M') if r.get('ts') else '')
    today = dt.datetime.now(TPE).strftime('%Y-%m-%d'); I = Q.get('TSE01')
    if not I or I['day'][:10] != today: print('CLOSED：加權指數沒有今天的報價，今天休市，不寄'); return
    if I['day'][11:] < '13:30': print('EARLY：報價時間是', I['day'], '還不是收盤價，等 2 分鐘重抓'); return
    H, tag, miss, bought, skipped = [], {}, [], [], []
    def q(c):
        x = Q.get(c); return x if x and x['c'] and x['day'][:10] == today else None
    for p in j['holding']:
        x = q(p['code'])
        if not x: miss.append(p['name']); continue
        ea = p['last'] / (1 + p['ret'] / 100); k = 1.0
        H.append(position(dict(p, last=x['c'], ret=(x['c'] / ea - 1) * 100, days=p['days'] + 1)))
    for n in j['new']:
        x = q(n['code'])
        if not x: miss.append(n['name']); continue
        e = x['o'] if x['o'] <= n['cap'] else n['cap'] if x['l'] <= n['cap'] else None
        if e is None: skipped.append(f'{n["name"]} 開盤 {px(x["o"])}，整天都在上限 {px(n["cap"])} 之上，不追'); continue
        bought.append(n['name']); tag[n['code']] = '今天買進'; H.append(position(dict(n, entry=e, entry_date=today, last=x['c'], ret=(x['c'] / e - 1) * 100, days=0)))
    sold = []
    for p in j['exits']:
        x = q(p['code']); ea = p['last'] / (1 + p['ret'] / 100)
        if x: sold.append((p['name'], x['o'], (x['o'] / ea - 1) * 100))
    for p in pool.get('positions', []):
        x = q(p['code'])
        if not x: miss.append(p['name']); continue
        H.append(position(dict(p, tag='', last=x['c'], ret=(x['c'] / p['entry'] - 1) * 100, days=p['days'] + 1), True))
    H.sort(key=lambda h: (h['legacy'], -h['room'])); hit = [h for h in H if h['room'] > 0]; near = [h for h in H if -4 < h['room'] <= 0]; chg = (I['c'] / I['prev'] - 1) * 100
    A = [h for h in H if not h['legacy']]; day = sum((h['w'] or 0) * (Q[h['code']]['c'] / Q[h['code']]['prev'] - 1) * 100 for h in A if h['code'] not in tag)
    head = f'{len(hit)} 檔跌破出場價，下個交易日開盤賣' if hit else '沒有股票跌破出場價'; why = f'加權收 {n0(I["c"])}（{pct(chg)}）。J1b 持股今天約影響總資金 {pct(day)}。' + ('快碰到的有 ' + '、'.join(h['name'] for h in near) + '。' if near else '')
    c = '#8a1c1c' if hit else INK; b = ''; T = [f'收盤追蹤 {md(today)}（{wd(today)}）', head, why, '']
    if hit: L = [f'{h["name"]} 收 {px(h["last"])}，低於出場價 {px(h["exit"])}（{h["kind"]}），{pct(h["ret"])}' for h in hit]; b += mh('下個交易日開盤賣') + ''.join(mp(esc(x)) for x in L); T += ['【下個交易日開盤賣】'] + L + ['']
    if bought or skipped or sold:
        L = ([f'買進：{"、".join(bought)}'] if bought else []) + skipped + [f'{n} 開盤 {px(o)} 賣出，{pct(r)}' for n, o, r in sold]; b += mh('今天的買賣') + ''.join(mp(esc(x)) for x in L); T += ['【今天的買賣】'] + L + ['']
    b += mh('持股，離出場價近的排前面') + mail_hold(H, tag) + mp('出場價是早上公布的，今晚收盤後會重算，正式結果看下一份晨報。' + (f'沒有報價：{"、".join(miss)}。' if miss else ''), MUTE, 13) + mbtn([('開啟 app', APP, INK), ('看今天的晨報', WEB, MODE[D.mode()][1])]) + mp('技術面整理，不構成投資建議。', MUTE, 13)
    T += ['【持股，離出場價近的排前面】', text_hold(H), '出場價是早上公布的，今晚收盤後會重算，正式結果看下一份晨報。' + (f'沒有報價：{"、".join(miss)}。' if miss else ''), '', f'晨報 app：{APP}', f'今天的晨報：{WEB}', '', '技術面整理，不構成投資建議。']
    save_mail(out, dict(subject=f'收盤追蹤 {today[5:7]}/{today[8:]}｜{head}', html=mail_wrap(c, f'收盤追蹤　{today.replace("-", "/")}（{wd(today)}）', head, why, b), text='\n'.join(T)))
    print(f'OK：持股 {len(H)}、跌破 {len(hit)}、沒有報價 {len(miss)}；{head}')


def weekly(docs, src):
    D = Data(docs); j = D.j; out = os.path.join(src, 'out'); shutil.rmtree(out, ignore_errors=True); os.makedirs(out); N = J(os.path.join(src, 'weekly_notes.json'), {}); d1 = dt.date.fromisoformat(j['date']); mon = str(d1 - dt.timedelta(days=d1.weekday()))
    po = J(os.path.join(src, 'pool_out.json'), {}); hold = positions(D, po)
    def wk(code): b = [x for x in D.bars(code) if x[0] <= j['date']]; p = [x for x in b if x[0] < mon]; return (b[-1][4] / p[-1][4] - 1) * 100, b[-1][4]
    C = j['curve']; p = [v for d, v in C if d < mon]; me = (C[-1][1] / (p[-1] if p else 1) - 1) * 100; e5, _ = wk('0050'); tw, tc = wk('TSE01')
    st = j['state']; sold = [c for c in st['closed'] if c['exit_date'] >= mon]; buy = [x for x in st['positions'] if x['status'] == 'open' and x['entry_date'] >= mon]; buy += [c for c in sold if c['entry_date'] >= mon]
    per = f'{md(mon)} 到 {md(j["date"])}'; head = f'本週 J1b {pct(me, 1)}，' + ('贏' if me > e5 else '輸') + f' 0050 {abs(me - e5):.1f} 個百分點'; s = j['stats']
    why = f'加權這週 {pct(tw)}，收 {n0(tc)}。買進 {len(buy)} 檔，賣出 {len(sold)} 檔，手上 {len([h for h in hold if not h["legacy"]])} 檔。'
    sell = '<table><tr><th>股票<th class=n>進場<th class=n>賣出<th class=n>報酬<th class=n>抱幾天<th>原因</tr>' + ''.join(f'<tr><td><b>{esc(c["name"])}</b> <em>{c["code"]}</em><td class=n>{px(c["entry"])}<td class=n>{px(c["exit"])}<td class="n {cls(c["ret"])}">{pct(c["ret"])}<td class=n>{c["days"]}<td>{md(c["exit_date"])} {WHY[c["why"]]}</tr>' for c in sold) + '</table>' if sold else '<p class="none">這週沒有賣出。</p>'
    bs = '、'.join(f'{x["name"]} {px(x["entry"])}（{md(x["entry_date"])}）' for x in buy) or '這週沒有買進'
    foot = lambda n: f'<div class="foot"><span>技術面整理，不構成投資建議。</span><span>{n}</span></div>'; hd = f'<div class="hd"><b>晨報週報</b><span>{per}</span></div>'; cell = lambda v, t: f'<div><b>{v}</b><span>{t}</span></div>'
    P = [f'<header class="band"><div class="dt"><b>晨報週報</b><span>{per}</span></div><h1>{esc(head)}</h1><p class="why">{esc(why)}</p><div class="acts">{cell(pct(me, 1), "J1b 這週")}{cell(pct(e5, 1), "0050 這週，含息")}{cell(pct(s["cum"], 1), md(j["start"]) + " 起累積")}{cell(pct(s["bench"], 1), "同期 0050")}</div></header>'
         f'<div class="in"><h2>帳本走勢</h2>{curve(D)}<div class="two"><div><h2>這週賣出</h2>{sell}</div><div><h2>這週買進</h2><p>{esc(bs)}</p></div></div><h2>這週發生什麼事</h2><div class="lead">{notes(N.get("review"))}</div></div>',
         hd + f'<div class="in"><h2>手上的股票，離出場價還有多遠</h2>{ruler(hold)}<h2>下週留意</h2><div class="lead">{notes((N.get("market") or []) + (N.get("outlook") or []))}</div><h2>到目前為止</h2><p>{esc(record_text(D, po))}</p><p style="margin-top:2mm">{BT}</p></div>', hd + f'<div class="in"><h2>公布過的每一檔</h2>{ledger(D, 40)}</div>']
    P = ''.join(f'<section class="page">{x}{foot(f"{i + 1}／{len(P)}")}</section>' for i, x in enumerate(P)); c = MODE[D.mode()][1]
    name = f'晨報週報_{j["date"].replace("-", "")}.pdf'; to_pdf(f'<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>晨報週報 {per}</title><style>{CSS}{PRINT}:root{{--mode:{c}}}</style><body>{P}</body></html>', os.path.join(out, name)); shutil.copy(os.path.join(out, name), os.path.join(out, 'weekly.pdf'))
    L = [f'{x["name"]} {px(x["entry"])} → {px(x["exit"])}（{pct(x["ret"])}），{WHY[x["why"]]}' for x in sold]
    b = mh('這週的買賣') + mp('買進：' + esc(bs)) + ''.join(mp('賣出：' + esc(x)) for x in L) + mh('這週發生什麼事') + ''.join(mp(esc(x)) for x in N.get('review') or []) + mh('持股，離出場價近的排前面') + mail_hold(hold) + mh('下週留意') + ''.join(mp(esc(x)) for x in N.get('outlook') or [])
    b += mh('成績') + mp(f'J1b 從 {md(j["start"])} 起累積 {pct(s["cum"])}，同期 0050 {pct(s["bench"])}。' + esc(record_text(D, po))) + mbtn([('看週報 PDF', WEB + '#weekly', c), ('開啟 app', APP, INK)]) + mp('技術面整理，不構成投資建議。', MUTE, 13)
    T = [f'晨報週報 {per}', head, why, '', '【這週的買賣】', '買進：' + bs] + ['賣出：' + x for x in L] + ['', '【這週發生什麼事】'] + (N.get('review') or []) + ['', '【持股，離出場價近的排前面】', text_hold(hold), '', '【下週留意】'] + (N.get('outlook') or []) + ['', record_text(D, po), '', f'週報 PDF：{WEB}#weekly', f'晨報 app：{APP}', '', '技術面整理，不構成投資建議。']
    save_mail(out, dict(subject=f'晨報週報 {per.replace(" 到 ", "～")}｜{head}', html=mail_wrap(c, f'晨報週報　{per}', head, why, b), text='\n'.join(T))); print(name, '；', head, '；', why)


if __name__ == '__main__':
    a = [x for x in sys.argv[1:] if not x.startswith('--')]; o = sys.argv
    if not a: print(__doc__); sys.exit(1)
    if a[0] == 'status': status(*a[1:])
    elif a[0] == 'catchup': catchup(a[1])
    elif a[0] == 'prep': prep(*a[1:3])
    elif a[0] == 'build': build(a[1], a[2], '--eve' in o, '--fallback' in o)
    elif a[0] == 'close': close(*a[1:5])
    elif a[0] == 'weekly': weekly(*a[1:3])
