/* 選股晨報 app — 只讀 data/*.json，所有選股邏輯都在排程裡算好 */
(function () {
  'use strict';
  const A = window.APP = {};
  // 所有連線都設時限。手機從背景切回來時，舊連線常卡著不回也不報錯，沒有時限的話報價會一直停住
  const rawFetch = window.fetch.bind(window);
  const fetch = A.fetch = (u, o) => { if (o && o.signal) return rawFetch(u, o); const c = new AbortController(), ms = /\.pdf(\?|$)/.test(String(u)) ? 90000 : /\/q\?|charting\/history/.test(String(u)) ? 9000 : 20000; setTimeout(() => c.abort(), ms); return rawFetch(u, Object.assign({}, o, { signal: c.signal })); };
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n, d) => (n == null || isNaN(n)) ? '—' : Number(n).toLocaleString('zh-TW', { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d });
  const fmtP = n => (n == null || isNaN(n)) ? '—' : fmt(n, n >= 1000 ? (Number.isInteger(n) ? 0 : 2) : 2);
  const pct = (n, d) => (n == null || isNaN(n)) ? '—' : (n > 0 ? '+' : '') + Number(n).toFixed(d == null ? 2 : d) + '%';
  const sgn = (n, d) => (n == null || isNaN(n)) ? '—' : (n > 0 ? '+' : '') + fmt(n, d);
  const cls = n => n > 0 ? 'pos' : n < 0 ? 'neg' : 'flat';
  const md = s => (s || '').replace(/^(\d{4})-(\d{2})-(\d{2})$/, (m, y, mo, d) => `${+mo}/${+d}`);
  const ymd8 = d => d && d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : d;
  const grp = g => `<span class="grp g-${esc(g)}">${esc(g)}</span>`;
  const WEB = 'https://claude.ai/artifact/WV3mXs9MbnsLWQxFYjcaHQ';

  const D = {};
  const FILES = ['meta', 'market', 'market_analysis', 'pool_out', 'pool', 'history', 'archive', 'i1', 'j1b', 'j1b_live', 'ext', 'quotes', 'changelog', 'flags'];

  async function load(force) {
    const res = await Promise.all(FILES.map(async f => {
      try {
        const r = await fetch(`data/${f}.json?t=${force ? Date.now() : Math.floor(Date.now() / 300000)}`, { cache: force ? 'reload' : 'default' });
        if (!r.ok) throw new Error(r.status);
        return [f, await r.json()];
      } catch (e) { return [f, null]; }
    }));
    res.forEach(([f, v]) => { if (f === 'quotes') D.quotes = mergeQuotes(v); else if (v != null || D[f] == null) D[f] = v; }); // 這次沒讀到就沿用手上的，不要變空白
    render(); clBadge();
  }

  function render() {
    renderHeader();
    renderToday();
    renderLive();
    renderPool();
    renderHistory();
    renderLab(); if (!$('#tab-more').hidden) { renderMore(); loadStatus(); dataStat(); }
    if (A.marketReload) A.marketReload();
    if (A.chart) A.chart.refresh();
  }

  // ---------- header ----------
  // 今天的即時指數（證交所回的日期是今天才算）
  function liveIdx(k) {
    const q = D.quotes; if (!q || !q.index) return null;
    const x = q.index[k === 'TSE01' ? 't00' : 'o00']; if (!x || x.last == null || !x.date) return null;
    const t = tpeNow(); const today = `${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}`;
    return x.date === today ? x : null;
  }
  // 上方固定列：加權即時、時鐘。日期與資料日放在「今日」
  function renderHeader() {
    const el = $('#mkt'), mk = D.market || {}; const lq = liveIdx('TSE01'), x = mk.TSE01; if (!x && !lq) return;
    const v = lq ? lq.last : x.close, c = lq ? lq.chg_pct : x.chg; el.innerHTML = `<b class="${cls(c)}">${fmt(v, 0)}</b><em class="${cls(c)}">${pct(c)}</em>`;
  }

  // ---------- 今日 ----------
  // ---------- 更新紀錄（data/changelog.json；看過的版本記在手機） ----------
  function clSeen() { try { return localStorage.getItem('cl-seen') || ''; } catch (e) { return ''; } }
  function clLatest() { const c = D.changelog; return c && c.entries && c.entries.length ? c.entries[0].ver : ''; }
  function clBadge() { const b = $('#clnew'); if (!b) return; const latest = clLatest(); b.hidden = !latest || clSeen() === latest; }
  function changelogSection() {
    const c = D.changelog; if (!c || !c.entries || !c.entries.length) return '';
    const latest = c.entries[0]; const unseen = clSeen() !== latest.ver;
    const entry = (e, open) => `<details class="clv" ${open ? 'open' : ''}><summary><b>v${esc(e.ver)}</b><span>${esc(e.title)}</span><small>${esc(e.date.slice(5).replace('-', '/'))}</small></summary><ul class="lead">${e.items.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>`;
    return `<section class="sec plain changelog" id="changelog"><h2>更新紀錄<span class="cnt">v${esc(latest.ver)}${unseen ? '<i class="newdot"></i>' : ''}</span></h2><div class="body">
      ${entry(latest, true)}
      ${c.entries.length > 1 ? `<details class="clmore"><summary>更早的版本<span class="am">${c.entries.length - 1} 筆</span></summary>${c.entries.slice(1).map(e => entry(e, false)).join('')}</details>` : ''}
      <p class="note">有新版本時，下方「更多」會出現圓點。</p></div></section>`;
  }
  document.addEventListener('click', e => {
    if (e.target.closest('#clnew')) { go('more'); const el = $('#changelog'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    if (e.target.closest('#changelog')) { try { localStorage.setItem('cl-seen', clLatest()); } catch (err) {} clBadge(); const dot = document.querySelector('#changelog .newdot'); if (dot) dot.remove(); }
  });
  // ---------- 美股四大指數（鉅亨，瀏覽器直接抓；美股盤中每 60 秒更新，收盤後顯示最後一個交易日） ----------
  const US = { list: [['GI:DJI:INDEX', '道瓊工業'], ['GI:INX:INDEX', 'S&P 500'], ['GI:IXIC:INDEX', 'NASDAQ'], ['GI:SOX:INDEX', '費城半導體']], data: {}, at: 0, busy: false };
  try { US.data = JSON.parse(localStorage.getItem('us-idx') || '{}') || {}; } catch (e) { US.data = {}; }
  function usSection() { return `<section class="sec us"><h2>美股四大指數<span class="cnt usnote"></span></h2><div class="usgrid"></div></section>`; }
  function usSpark(pts, prev, up) {
    if (!pts || pts.length < 2) return '';
    const W = 160, H = 44; let lo = Math.min(prev, ...pts), hi = Math.max(prev, ...pts); if (hi === lo) hi = lo + 1;
    const x = i => (i / (pts.length - 1)) * W, y = v => H - 2 - (v - lo) / (hi - lo) * (H - 4);
    const line = pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(''); const col = up ? 'var(--up)' : 'var(--down)';
    return `<svg class="usspark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${line}L${W} ${H}L0 ${H}Z" fill="${col}" opacity=".14"/><path d="${line}" fill="none" stroke="${col}" stroke-width="1.5"/><line x1="0" x2="${W}" y1="${y(prev).toFixed(1)}" y2="${y(prev).toFixed(1)}" stroke="var(--muted)" stroke-width=".6" stroke-dasharray="3 3"/></svg>`;
  }
  const usCode = k => 'US:' + k.split(':')[1];
  // 美東時間（含夏令）；開盤 9:30＝台灣 22:30，夏令 21:30
  const nyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function ny(sec) { const o = {}; nyFmt.formatToParts(new Date(sec * 1000)).forEach(x => { o[x.type] = x.value; }); return { date: `${o.year}-${o.month}-${o.day}`, hm: +o.hour * 60 + +o.minute }; }
  function usRender() {
    const has = US.list.some(([k]) => US.data[k]);
    const html = has ? US.list.map(([k, name]) => { const d = US.data[k]; if (!d) return `<div class="uscard" data-k="${usCode(k)}"><small>${name}</small><b>—</b></div>`; const c = cls(d.chg);
      return `<div class="uscard" data-k="${usCode(k)}" role="button" aria-label="看${name} K 線"><small>${name}${d.trading ? '<i class="lv">盤中</i>' : ''}<i class="go" aria-hidden="true"></i></small><b class="${c}">${d.last.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b><em class="${c}">${d.chg >= 0 ? '▲' : '▼'} ${Math.abs(d.chg).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}（${pct(d.pct)}）</em>${usSpark(d.pts, d.prev, d.chg >= 0)}</div>`; }).join('') : '<p class="empty">讀取中…</p>';
    const any = US.list.map(([k]) => US.data[k]).find(Boolean);
    const note = any ? `${any.day || ''}${any.trading ? '・盤中' : ' 收盤'}・鉅亨` : '';
    document.querySelectorAll('.usgrid').forEach(el => { el.innerHTML = html; }); document.querySelectorAll('.usnote').forEach(el => { el.textContent = note; });
  }
  async function usOne(k, now) {
    const r = await fetch(`https://ws.api.cnyes.com/ws/api/v1/charting/history?symbol=${k}&resolution=5&quote=1&from=${now}&to=${now - 5 * 86400}`, { cache: 'no-store' }); if (!r.ok) return;
    const d = ((await r.json()) || {}).data || {}; const q = d.quote || {}; if (q['6'] == null) return;
    const rows = (d.t || []).map((t, i) => [t, d.c[i], (d.o || d.c)[i], (d.h || d.c)[i], (d.l || d.c)[i]]).filter(x => x[1] > 0).sort((a, b) => a[0] - b[0]);
    const L = rows[rows.length - 1], date = L ? ny(L[0]).date : '', day = L ? rows.filter(x => { const z = ny(x[0]); return z.date === date && z.hm >= 565 && z.hm <= 960; }) : []; // 以美東日期切出最後一個交易日
    const last = q['6'], trading = !!q.isTrading, end = L ? L[0] + 300 : 0, at = trading ? now : Math.min(end, now);
    US.data[k] = { last, chg: q['11'], pct: q['56'], prev: q['21'], trading, pts: day.map(x => x[1]), day: date ? `${+date.slice(5, 7)}/${+date.slice(8, 10)}` : '', date,
      open: day.length ? day[0][2] : null, high: day.length ? Math.max(last, ...day.map(x => x[3])) : null, low: day.length ? Math.min(last, ...day.map(x => x[4])) : null, time: at ? new Date(at * 1000 + 288e5).toISOString().slice(11, 19) : '', t: day.map(x => [x[0], x[1], x[2]]) };
  }
  // 給 K 線頁用：US:DJI 這種代號的報價，欄位和台股一致
  function usQ(code) { const it = US.list.find(([k]) => usCode(k) === code), d = it && US.data[it[0]]; return d && d.date ? { code, name: it[1], last: d.last, prev: d.prev, open: d.open, high: d.high, low: d.low, date: d.date, time: d.time, est: false, src: 'cnyes', trading: d.trading, t: d.t || [] } : null; }
  // K 線頁開著美股時自己更新：盤中 15 秒，收盤後 5 分鐘確認一次
  let usAt = 0; async function usPoll(force) {
    const c = A.chart && A.chart.isOpen() && A.chart.K.code; if (!c || !/^US:/.test(c) || document.visibilityState !== 'visible') return; const it = US.list.find(([k]) => usCode(k) === c), x = usQ(c); if (!it) return;
    if (!force && Date.now() - usAt < (x && x.trading ? 15000 : 300000)) return; usAt = Date.now(); try { await usOne(it[0], Math.floor(Date.now() / 1000)); } catch (e) { return; } if (A.chart.isOpen() && A.chart.K.code === c) A.chart.onUS();
  }
  setInterval(() => usPoll(false), 5000);
  async function usLoad(force) {
    if (US.busy || document.visibilityState !== 'visible' || !document.querySelector('.usgrid')) return;
    const trading = Object.values(US.data).some(d => d && d.trading);
    if (!force && Date.now() - US.at < (trading ? 60000 : 600000)) { usRender(); return; }
    US.busy = true; US.at = Date.now();
    try {
      const now = Math.floor(Date.now() / 1000);
      await Promise.all(US.list.map(async ([k]) => {
        try { await usOne(k, now);
        } catch (e) {}
      }));
      try { localStorage.setItem('us-idx', JSON.stringify(US.data)); } catch (e) {}
    } finally { US.busy = false; }
    usRender();
  }
  setInterval(() => usLoad(false), 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') usLoad(false); });
  // ---------- 指數貢獻排行（哪些股票把加權／櫃買指數拉上去或拖下來） ----------
  // 貢獻點數 ≈ 指數昨收 × 個股權重 × 個股漲跌幅；權重來自 data/weights.json（發行股數 × 收盤價，GitHub Actions 每天更新），報價經 Worker 向證交所取前 149 大權值股。
  const CT = { mkt: 'tse', w: null, wAt: 0, q: {}, at: {}, busy: false, more: false };
  try { const m = localStorage.getItem('ct-mkt'); if (m === 'otc' || m === 'tse') CT.mkt = m; } catch (e) {}
  function contribSection() {
    return `<section class="sec ct" data-s="ct"><h2>誰在拉抬、誰在拖累<span class="cnt ctnote"></span></h2><div class="body">
      <div class="seg ctseg" role="group" aria-label="市場"><button type="button" data-ctm="tse" aria-pressed="${CT.mkt === 'tse'}">上市</button><button type="button" data-ctm="otc" aria-pressed="${CT.mkt === 'otc'}">上櫃</button></div>
      <div class="ctbody"><p class="empty">讀取中…</p></div></div></section>`;
  }
  function contribRender() {
    const box = document.querySelector('.ctbody'); if (!box) return;
    const W = CT.w && CT.w[CT.mkt], Q = CT.q[CT.mkt];
    if (!W) { box.innerHTML = `<p class="empty">${CT.w ? '還沒有權重資料。' : '讀取中…'}</p>`; return; }
    if (!Q) { box.innerHTML = '<p class="empty">讀取報價中…</p>'; return; }
    const idx = Q[CT.mkt === 'tse' ? 'TSE01' : 'OTC01']; const base = idx && idx.prev;
    if (!base) { box.innerHTML = '<p class="empty">取不到指數報價，稍後再試。</p>'; return; }
    const rows = []; let sum = 0, cover = 0;
    W.items.forEach(([c, name, w]) => { const x = Q[c]; if (!x || x.last == null || !x.prev || x.est) return; const pts = base * w / 100 * (x.last / x.prev - 1); sum += pts; cover += w; rows.push({ c, name, w, pts, last: x.last, chg: x.last - x.prev }); });
    const up = rows.filter(r => r.pts > 0).sort((a, b) => b.pts - a.pts), dn = rows.filter(r => r.pts < 0).sort((a, b) => a.pts - b.pts);
    const n = CT.more ? 20 : 10, mx = Math.max(up.length ? up[0].pts : 0, dn.length ? -dn[0].pts : 0, 1e-9);
    const px = v => v >= 1000 ? Math.round(v).toLocaleString('en-US') : String(+v.toFixed(2));
    const cell = (r, i, side) => r ? `<div class="ctc ${side}"${r.c ? ` data-k="${esc(r.c)}"` : ''}><i class="ctbar" style="width:${Math.max(2, Math.abs(r.pts) / mx * 100).toFixed(0)}%"></i>
        <div class="ctr"><span class="ctn">${i + 1}.${esc(r.name)}</span><span class="ctp">${r.pts >= 0 ? '+' : ''}${r.pts.toFixed(2)}</span></div>
        <div class="ctr"><span class="ctk">${esc(r.c)}</span><span class="ctx">${px(r.last)}（${r.chg >= 0 ? '▲' : '▼'}${px(Math.abs(r.chg))}）</span></div></div>` : '<div class="ctc none"></div>';
    let h = `<div class="cthead"><span class="${cls(1)}">拉抬</span><span class="${cls(-1)}">拖累</span></div><div class="ctgrid">`;
    for (let i = 0; i < n; i++) { if (!up[i] && !dn[i]) break; h += cell(up[i], i, 'up') + cell(dn[i], i, 'dn'); }
    h += `</div><button type="button" class="ctmore" data-ctmore="1">${CT.more ? '只看前 10 名' : '看前 20 名'}</button>`;
    const ichg = idx.last != null ? idx.last - base : null;
    h += `<p class="note">${CT.mkt === 'tse' ? '加權' : '櫃買'}指數 ${fmt(idx.last)}（${ichg != null ? (ichg >= 0 ? '+' : '') + ichg.toFixed(2) + ' 點' : '—'}）；這 ${rows.length} 檔權值股合計 ${(sum >= 0 ? '+' : '') + sum.toFixed(1)} 點、占指數權重 ${cover.toFixed(0)}%。貢獻點數＝指數昨收 × 權重 × 漲跌幅，是估算值，和各家看盤軟體會差一點。權重日 ${md(W.date)}。</p>`;
    box.innerHTML = h;
    const note = document.querySelector('.ctnote'); if (note) note.textContent = idx.time ? `${String(idx.time).slice(0, 5)}・${marketPhase() === 'open' ? '每 20 秒更新' : '收盤'}` : '';
  }
  async function contribLoad(force) {
    if (CT.busy || document.visibilityState !== 'visible' || ($('#tab-live').hidden && $('#tab-market').hidden && $('#tab-today').hidden)) return;
    const m = CT.mkt, open = marketPhase() === 'open';
    if (!force && CT.q[m] && Date.now() - (CT.at[m] || 0) < (open ? 20000 : 300000)) { contribRender(); return; }
    CT.busy = true;
    try {
      if (!CT.w || Date.now() - CT.wAt > 3600000) { try { const r = await fetch(`data/weights.json?t=${Math.floor(Date.now() / 300000)}`, { cache: 'no-store' }); if (r.ok) { CT.w = await r.json(); CT.wAt = Date.now(); } } catch (e) {} }
      const W = CT.w && CT.w[m]; if (!W) { CT.busy = false; contribRender(); return; }
      const codes = W.items.slice(0, 149).map(x => x[0]); const all = [m === 'tse' ? 'TSE01' : 'OTC01', ...codes];
      const r = await fetch(`${LIVE.url}/q?codes=${all.join(',')}${m === 'otc' ? '&otc=' + codes.join(',') : ''}`, { cache: 'no-store' }); if (!r.ok) throw new Error(r.status);
      const j = await r.json(); const map = {}; (j.items || []).forEach(x => { map[x.code] = x; }); if (Object.keys(map).length > 5) { CT.q[m] = map; CT.at[m] = Date.now(); (j.items || []).forEach(fixQuote); if (open) radarFeed(j.items || [], true); if (A.onMarketQuotes) A.onMarketQuotes(); heroDraw(); }
    } catch (e) { if (!CT.q[CT.mkt]) { const b = document.querySelector('.ctbody'); if (b) b.innerHTML = '<p class="empty">報價讀取失敗，稍後自動重試。</p>'; CT.busy = false; return; } }
    CT.busy = false; contribRender();
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-ctm]'); const mo = e.target.closest('[data-ctmore]');
    if (b) { CT.mkt = b.dataset.ctm; try { localStorage.setItem('ct-mkt', CT.mkt); } catch (e2) {} document.querySelectorAll('[data-ctm]').forEach(x => x.setAttribute('aria-pressed', x === b)); contribRender(); contribLoad(false); }
    if (mo) { CT.more = !CT.more; contribRender(); }
  });
  setInterval(() => contribLoad(false), 10000); setTimeout(() => contribLoad(false), 2500);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') contribLoad(false); });
  // ---------- 今日 ----------
  const tidy = s => String(s || '').replace(/（資料：[^（）]*）/g, ''); // 分析文字裡的內部來源註記不顯示
  function dateHead() {
    const m = D.meta || {}; const r = /(\d{4})\/(\d{2})\/(\d{2})（(.)）/.exec(m.report_date || ''); const eve = (m.notes || []).some(n => /晚上版/.test(n)); const dd = (m.data_date || '').replace(/^\d{4}\//, '').replace(/^0/, '').replace('/0', '/');
    return `<div class="dh">${r ? `<h1>${+r[2]}<i>月</i>${+r[3]}<i>日</i></h1><p><b>星期${esc(r[4])}</b><span>用 ${esc(dd)} 收盤算${eve ? '，晚上版（還沒算進美股與夜盤）' : ''}</span></p>` : '<h1>找不到晨報</h1><p><span>按右上角重新整理，或晚點再打開。</span></p>'}</div>`;
  }
  function renderToday() {
    const el = $('#tab-today'), po = D.pool_out, ma = D.market_analysis || {}, J = D.j1b_live; if (!po) { el.innerHTML = dateHead() + '<p class="empty">今天的晨報還沒產出。</p>'; return; }
    const jr = j1Rows(), jnew = jr.filter(x => x.status === 'pending'), jhold = jr.filter(x => x.status !== 'pending'), old = (D.pool && D.pool.positions || []).filter(x => x.status !== 'pending');
    const jex = (J && J.exits) || [], ex = po.exits || []; const nEx = jex.length + ex.length;
    const exRow = (x, j) => `<div class="stock" data-k="${esc(x.code)}"><span class="name">${esc(x.name)}<i>${esc(x.code)}</i></span><span class="num ${cls(x.ret)}">${pct(x.ret)}</span><span class="sub">${j ? `進場 ${fmt(x.entry)}，昨收 ${fmt(x.last)}。${x.exit_sig && x.exit_sig.why === 'hard' ? '虧損超過 10%，強制停損' : '收盤跌破出場線'}，今天開盤賣` : `舊 W4，進場 ${fmt(x.entry)}，出場 ${fmt(x.exit)}。${esc(why(x.why))}`}</span></div>`;
    // 先回答「今天要不要動」
    const say = !jnew.length && !nEx ? `今天不用買賣${jhold.length + old.length ? `，續抱 ${jhold.length + old.length} 檔` : ''}` : [nEx ? `開盤賣 ${nEx} 檔` : '', jnew.length ? `可以買 ${jnew.length} 檔` : ''].filter(Boolean).join('，');
    const fd = (D.meta || {}).file_date, nw = tpeNow(); const oldRep = isTradingDay(nw) && nw.getHours() * 60 + nw.getMinutes() >= 500 && nw.getHours() < 20 && fd && fd < tlKey().slice(3);
    let h = dateHead() + (oldRep ? `<p class="warnbar">今天的晨報還沒出，下面是 ${fmtD8(fd)} 的內容，先不要照著買賣。按右上角重新整理看看。</p>` : '') + `<section class="act ${jnew.length ? 'buy' : nEx ? 'sell' : 'calm'}"><h2>${oldRep ? `${fmtD8(fd)} 的內容：` : ''}${say}</h2>`;
    if (nEx) h += `<div class="grpbox"><h3>開盤賣出</h3>${jex.map(x => exRow(x, true)).join('')}${ex.map(x => exRow(x, false)).join('')}</div>`;
    if (jnew.length) h += `<div class="grpbox"><h3>可以買</h3>${jnew.map(pick).join('')}<p class="note">開盤在上限以內就買。開盤高於上限，等盤中回到上限再買；整天都在上限之上就不追。</p></div>`;
    h += j1Mode();
    const un = [].concat((J && J.filled || []).map(x => `${esc(x.name)} 昨天已買進 ${fmt(x.entry)}（${esc(x.how)}）`), (J && J.unfilled || []).map(u => `${esc(u.name)} 昨天沒買到（上限 ${fmt(u.cap)}${u.open != null ? '，開盤 ' + fmt(u.open) : ''}，${esc(u.why)}）`)); if (un.length) h += `<p class="note">${un.join('；')}</p>`;
    h += '</section>' + heroHTML();
    const lead = ma.summary || []; const sec = [['技術面', ma.tech], ['籌碼', ma.chips], ['國際盤與夜盤', ma.intl], ['今日觀察', ma.plan]].filter(([, a]) => a && a.length);
    if (lead.length || sec.length) h += `<section class="sec"><h2>盤勢</h2>${lead.length ? `<ul class="lead">${lead.map(s => `<li>${esc(tidy(s))}</li>`).join('')}</ul>` : ''}${sec.map(([t, a]) => `<details><summary>${t}</summary><ul class="lead">${a.map(x => `<li>${esc(tidy(x))}</li>`).join('')}</ul></details>`).join('')}</section>`;
    if (jhold.length || old.length) { const js = (J && J.stats) || {}; h += `<section class="sec hold"><h2>持股<span class="cnt">${jhold.length} 檔${old.length ? `，舊 W4 ${old.length} 檔` : ''}</span><button type="button" class="more" data-go="pool">看明細</button></h2><div class="rkey"><span><i class="k-stop"></i>出場線</span><span><i class="k-in"></i>進場</span><span><i class="k-now"></i>現價</span></div>${jhold.concat(old).map(x => posrow(x, true)).join('')}${js.start ? `<p class="note">正式帳本 ${md(js.start)} 起 ${pct(js.cum)}，同期 0050 ${pct(js.bench)}。${js.closed ? `已出場 ${js.closed} 筆，平均 ${pct(js.avg)}，勝率 ${js.hit}%。` : ''}</p>` : ''}</section>`; }
    h += flagSection();
    const risk = po.risk || []; if (risk.length) h += `<section class="sec"><h2>風險提示</h2><ul class="lead">${risk.map(r => `<li>${esc(r.name)} ${esc(r.code)}：${esc(r.text)}</li>`).join('')}</ul></section>`;
    h += usSection();
    h += `<section class="sec"><h2>完整報告</h2><div class="btnrow"><a class="btn primary" href="report.pdf" data-pdf="${esc((D.meta || {}).report_date || '')} 晨報">開啟今天的 PDF</a><button type="button" class="btn" data-go="history">過去的晨報</button></div>${(D.meta && D.meta.notes || []).length ? `<details><summary>資料備註<span class="am">${D.meta.notes.length} 則</span></summary><ul class="lead note">${D.meta.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></details>` : ''}</section>`;
    el.innerHTML = h; usRender(); usLoad(false); heroDraw(); contribLoad(false);
  }

  // ---------- 盤勢圖：上半是加權當天走勢，下半是「站位圖」——每一檔持股與自選今天落在漲跌幅的哪裡，背景是權值股分布 ----------
  function heroHTML() { return `<section class="hero"><div class="hero-h"><span class="hn">加權指數</span><b class="hv">—</b><em class="hc"></em><span class="hs"></span></div><canvas class="hc1" data-k="TSE01" aria-label="加權指數分時走勢"></canvas><div class="hero-b"><span>你的股票今天站在哪</span><span class="hb"></span></div><canvas class="hc2" aria-label="持股與自選股的漲跌幅位置"></canvas></section>`; }
  function heroDraw() { document.querySelectorAll('.hero').forEach(el => { if (el.offsetParent) heroOne(el); }); }
  function heroOne(el) {
    const css = getComputedStyle(document.documentElement), col = v => css.getPropertyValue(v).trim(), font = css.getPropertyValue('--num'); const dpr = Math.min(window.devicePixelRatio || 1, 3); const prep = (cv, H) => { const W = el.clientWidth; cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px'; const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); return [c, W]; };
    const x = (D.quotes && D.quotes.index || {}).t00, up = col('--up'), dn = col('--down'), mu = col('--muted'), ln = col('--line'), fg = col('--fg'); const T = (LIVE.ticks.TSE01 || []).filter(t => t[1] > 0);
    if (x && x.last != null) { el.querySelector('.hv').textContent = fmt(x.last, 2); el.querySelector('.hv').className = 'hv ' + cls(x.chg_pct); const h = el.querySelector('.hc'); h.textContent = `${x.chg > 0 ? '▲' : '▼'}${fmt(Math.abs(x.chg), 0)}  ${pct(x.chg_pct)}`; h.className = 'hc ' + cls(x.chg_pct); el.querySelector('.hs').textContent = `${fmtD8(x.date)} ${(x.time || '').slice(0, 5)}`; }
    const [c, W] = prep(el.querySelector('.hc1'), 132); const prev = x && x.prev; cnFill('TSE01');
    if (prev) {
      let lo = prev, hi = prev; T.forEach(t => { lo = Math.min(lo, t[1]); hi = Math.max(hi, t[1]); }); if (x.high) { hi = Math.max(hi, x.high); lo = Math.min(lo, x.low); } const pad = (hi - lo) * .1 || prev * .002; hi += pad; lo -= pad; const L = 16, R = W - 16, y = v => 6 + (hi - v) / (hi - lo) * 108, X = t => { const [h, m] = t.split(':').map(Number); return L + Math.min(1, Math.max(0, (h * 60 + m - 540) / 270)) * (R - L); };
      const P = new Path2D(); T.forEach((t, i) => i ? P.lineTo(X(t[0]), y(t[1])) : P.moveTo(X(t[0]), y(t[1]))); if (T.length > 1) { const Q = new Path2D(P); Q.lineTo(X(T[T.length - 1][0]), y(prev)); Q.lineTo(X(T[0][0]), y(prev)); Q.closePath(); [[0, y(prev), up], [y(prev), 132 - y(prev), dn]].forEach(([a, h, k]) => { c.save(); c.beginPath(); c.rect(0, a, W, h); c.clip(); c.fillStyle = k; c.globalAlpha = .2; c.fill(Q); c.globalAlpha = 1; c.strokeStyle = k; c.lineWidth = 2; c.lineJoin = 'round'; c.stroke(P); c.restore(); }); const E = T[T.length - 1]; c.fillStyle = E[1] >= prev ? up : dn; c.beginPath(); c.arc(X(E[0]), y(E[1]), 4, 0, 7); c.fill(); }
      c.strokeStyle = col('--now'); c.lineWidth = 1; c.beginPath(); c.moveTo(0, Math.round(y(prev)) + .5); c.lineTo(W, Math.round(y(prev)) + .5); c.stroke(); c.font = `600 10.5px ${font}`; c.fillStyle = col('--now'); c.textAlign = 'right'; c.textBaseline = y(prev) > 60 ? 'top' : 'bottom'; c.fillText(`昨收 ${fmt(prev, 0)}`, R, y(prev) + (y(prev) > 60 ? 3 : -3)); c.fillStyle = mu; c.textBaseline = 'bottom'; c.textAlign = 'center'; [9, 10, 11, 12, 13].forEach(h => c.fillText(h, Math.max(L + 3, X(`${h}:00`)), 131));
      if (T.length < 2) { c.font = `500 13px ${font}`; c.fillText(marketPhase() === 'pre' ? '九點開盤後開始畫線' : '走勢讀取中…', W / 2, 60); }
    }
    // 站位圖
    const S = []; const seen = new Set(); const add = (code, name, kind) => { if (seen.has(code)) return; const q = (D.quotes && D.quotes.items || []).find(i => i.code === code); if (!q || q.chg_pct == null) return; seen.add(code); S.push({ code, name, p: q.chg_pct, kind }); };
    j1Rows().filter(r => r.status !== 'pending').forEach(r => add(r.code, r.name, 'hold')); (D.pool && D.pool.positions || []).forEach(r => add(r.code, r.name, 'hold')); j1Rows().filter(r => r.status === 'pending').forEach(r => add(r.code, r.name, 'new')); MY.codes.forEach(c0 => add(c0, uniName(c0), 'my')); S.sort((a, b) => a.p - b.p);
    const rows = []; const cv2 = el.querySelector('.hc2'); const mc = cv2.getContext('2d'); const W2 = el.clientWidth, m = 16, X2 = p => m + (Math.max(-10, Math.min(10, p)) + 10) / 20 * (W2 - 2 * m); mc.font = `600 11.5px ${font}`; S.forEach(s => { s.t = `${s.name} ${(s.p > 0 ? '+' : '') + s.p.toFixed(1)}`; const w = mc.measureText(s.t).width + 12; const a0 = X2(s.p) - w / 2, fit = (r, a) => !rows[r] || !rows[r].some(q => a < q[1] + 4 && a + w > q[0] - 4); let best = null; // 擠在一起時往左右挪，用斜線連回真正的位置，最多排六列
      for (let r = 0; r < 14; r++) for (let dx = 0; dx <= 60; dx += 6) for (const sg of [1, -1]) { const a = Math.max(4, Math.min(W2 - w - 4, a0 + sg * dx)); const c = r * 21 + Math.abs(a - a0) * .8 + (r > 5 ? 400 : 0); if ((!best || c < best.c) && fit(r, a)) best = { c, r, a }; }
      const { r, a } = best || { r: rows.length, a: a0 }; (rows[r] = rows[r] || []).push([a, a + w]); s.a = a; s.w = w; s.r = r; });
    const BH = 34, H2 = BH + 16 + Math.max(1, rows.length) * 21 + 6; const [d] = prep(cv2, H2); const Q = CT.q.tse || {}; const bins = new Array(20).fill(0); let nU = 0, nD = 0; Object.values(Q).forEach(q => { if (!/^\d/.test(q.code) || q.pct == null) return; if (q.pct > 0) nU++; else if (q.pct < 0) nD++; bins[Math.max(0, Math.min(19, Math.floor(q.pct + 10)))]++; }); const mxb = Math.max(...bins, 1); const bw = (W2 - 2 * m) / 20;
    bins.forEach((n, i) => { if (!n) return; d.fillStyle = i < 10 ? dn : up; d.globalAlpha = .28; const h = n / mxb * (BH - 4); d.fillRect(m + i * bw + 1, BH - h, bw - 2, h); }); d.globalAlpha = 1; d.strokeStyle = ln; d.beginPath(); d.moveTo(m, BH + .5); d.lineTo(W2 - m, BH + .5); d.stroke(); d.font = `600 10.5px ${font}`; d.textAlign = 'center'; d.textBaseline = 'top'; [-10, -5, 0, 5, 10].forEach(p => { d.fillStyle = p > 0 ? up : p < 0 ? dn : mu; d.fillText((p > 0 ? '+' : '') + p + '%', Math.max(18, Math.min(W2 - 18, X2(p))), BH + 3); });
    d.font = `600 11.5px ${font}`; d.textBaseline = 'middle'; S.forEach(s => { const yy = BH + 17 + s.r * 21; const k = s.p > 0 ? up : s.p < 0 ? dn : mu; d.strokeStyle = k; d.globalAlpha = .32; d.beginPath(); d.moveTo(X2(s.p), BH); d.lineTo(s.a + s.w / 2, yy); d.stroke(); d.globalAlpha = 1; }); S.forEach(s => { const yy = BH + 17 + s.r * 21; const k = s.p > 0 ? up : s.p < 0 ? dn : mu; d.beginPath(); d.roundRect(s.a, yy, s.w, 18, 3); d.fillStyle = s.kind === 'my' ? col('--paper') : k; d.fill(); if (s.kind === 'my') { d.strokeStyle = k; d.stroke(); } d.fillStyle = s.kind === 'my' ? k : col('--paper'); d.textAlign = 'center'; d.fillText(s.t, s.a + s.w / 2, yy + 9.5); s.y = yy; });
    el._spots = S; el.querySelector('.hb').innerHTML = nU + nD ? `權值股 <b class="pos">${nU} 漲</b> <b class="neg">${nD} 跌</b>` : ''; if (!S.length) { d.fillStyle = mu; d.textAlign = 'left'; d.fillText('還沒有持股或自選股，用上方的搜尋加入自選。', m, BH + 28); }
  }
  document.addEventListener('click', e => { const cv = e.target.closest('.hc2'); if (!cv) return; const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top; const hit = (cv.closest('.hero')._spots || []).find(s => px >= s.a - 2 && px <= s.a + s.w + 2 && py >= s.y - 2 && py <= s.y + 20); if (hit && A.chart) A.chart.open(hit.code); });

  // J1b（11/23 起的主要模型）：正式帳本 j1b_live.json → 跟舊 W4 同格式的列，給今日／持股頁共用
  const OLDG = ['開始轉多', '強勢發動', '跌到支撐', '趨勢翻多', '開始轉空'];
  const jtag = t => t === 'I1' ? 'I1評分' : t === '反彈' ? '急跌反彈' : (t || 'J1b');
  function j1Rows() {
    const J = D.j1b_live; if (!J) return [];
    const leaving = new Set((J.exits || []).map(x => x.code));
    const pend = (J.new || []).map(x => ({ code: x.code, name: x.name, group: jtag(x.tag), sector: `建議占資金 ${Math.round(x.w * 100)}%`, entry_date: x.sig_date, ref: x.ref, cap: x.cap, entry: x.ref, stop_now: x.stop_now, days: 0, status: 'pending', lot: x.ref * 1000, j1: true }));
    const hold = (J.holding || []).filter(x => !leaving.has(x.code)).map(x => ({ code: x.code, name: x.name, group: jtag(x.tag), sector: `占資金 ${Math.round((x.w_real || x.w) * 100)}%`, entry_date: x.entry_date, entry: x.entry, last: x.last, ret: x.ret, stop_now: x.stop_now, stop_dist: x.stop_dist, days: x.days, status: 'filled', j1: true }));
    return pend.concat(hold);
  }
  // ---------- 地雷提醒（data/flags.json，tools/flags.py 每晚更新）：除權息、處置股、注意股 ----------
  const mdw = d => `${+d.slice(4, 6)}/${+d.slice(6)}（${'日一二三四五六'[new Date(ymd8(d) + 'T00:00:00Z').getUTCDay()]}）`, mdS = d => `${+d.slice(4, 6)}/${+d.slice(6)}`;
  // 回傳 [{k, t:短標, s:嚴重度 2 紅 1 黃 0 灰, x:說明, d:日期}]，重的排前面
  function flags(code) {
    const F = D.flags; if (!F || !code) return []; const T = tlKey().slice(3), out = []; const days = d => Math.round((Date.parse(ymd8(d)) - Date.parse(ymd8(T))) / 864e5);
    const p = (F.pun || {})[code]; if (p && p[1] >= T) out.push({ k: 'pun', s: 2, d: p[0], t: p[0] > T ? `${mdS(p[0])} 起處置` : '處置中', x: `${p[0] > T ? `${mdw(p[0])}開始處置，到 ${mdw(p[1])}` : `處置到 ${mdw(p[1])}`}。${p[2] ? `大約每 ${p[2]} 分鐘才撮合一次，不好成交、價格容易跳。` : ''}${p[4] ? '買賣都要先收足款券。' : '單筆 10 張以上，或當天累計 30 張以上，要先收足款券。'}` });
    const a = (F.att || {})[code]; const fresh = a && days(a[0]) >= -5; // 公告超過 5 天沒更新就不再提醒
    if (fresh && a[3] && !(p && p[1] >= T)) out.push({ k: 'near', s: 2, d: a[0], t: '快被處置', x: `最近一次列注意股是 ${mdw(a[0])}（${a[2]}）。${a[3] === 1 ? '再被列一次' : '再因為漲跌太大被列一次'}就達到處置標準。過去兩個多月有這種情況的股票，約一半隔天就被處置。` });
    else if (fresh && a[0] === F.date) out.push({ k: 'att', s: 1, d: a[0], t: '注意股', x: `${mdw(a[0])}被列注意股：${a[2]}。近 10 個交易日第 ${a[1]} 次。` });
    ((F.ex || {})[code] || []).filter(e => e[0] >= T && days(e[0]) <= 14).slice(0, 1).forEach(e => { const n = days(e[0]), cash = e[2], w = e[1]; const q = [cash ? `配現金 ${fmtP(cash)} 元` : w.includes('息') ? '金額還沒公告' : '', e[3] ? `每張配股 ${fmt(e[3], e[3] % 1 ? 1 : 0)} 股` : '', w.includes('權') && !e[3] ? '現金增資認股' + (e[4] ? `，認購價 ${fmtP(e[4])}` : '') : ''].filter(Boolean).join('，');
      out.push({ k: 'ex', s: n <= 3 ? 1 : 0, d: e[0], today: n === 0, cash: cash || 0, t: n === 0 ? `今天除${w}` : `${mdS(e[0])} 除${w}`, x: `${mdw(e[0])}除${w}，${q}。${cash ? `當天開盤的參考價會先少 ${fmtP(cash)} 元，看起來像跌，其實是配給你了。` : '當天參考價會往下調，看起來像跌，不是真的賠。'}` }); });
    return out.sort((x, y) => y.s - x.s);
  }
  const ftag = f => `<em class="ftag s${f.s}">${esc(f.t)}</em>`, ftags = (code, n) => flags(code).slice(0, n || 1).map(ftag).join('');
  // 除息當天：昨晚算的出場線還沒扣息，直接拿來比會誤判成跌破
  function exStop(code, stop) { const f = stop && flags(code).find(q => q.k === 'ex' && q.today && q.cash); return f ? { stop: +(stop - f.cash).toFixed(2), cash: f.cash } : { stop, cash: 0 }; }
  function dueNote() { const t = tpeNow(), m = t.getMonth() + 1, d = t.getDate(), o = []; if (d <= 10) o.push(`${m === 1 ? 12 : m - 1} 月營收最晚 ${m}/10 公布`); [[3, 31, '去年全年'], [5, 15, '第一季'], [8, 14, '第二季'], [11, 14, '第三季']].forEach(([a, b, n]) => { const g = Math.ceil((new Date(t.getFullYear(), a - 1, b) - t) / 864e5); if (g >= 0 && g <= 14) o.push(`${n}財報最晚 ${a}/${b} 公布`); }); return o.join('；'); }
  function flagSection() {
    const F = D.flags; if (!F || !F.date) return ''; const mine = new Map(); j1Rows().forEach(x => mine.set(x.code, [x.name, x.status === 'pending' ? '可以買' : '持股'])); (D.pool && D.pool.positions || []).forEach(x => mine.has(x.code) || mine.set(x.code, [x.name, x.status === 'pending' ? '可以買' : '持股'])); MY.codes.forEach(c => mine.has(c) || mine.set(c, [uniName(c), '自選']));
    const L = []; mine.forEach(([n, k], c) => { const f = flags(c); if (f.length) L.push({ c, n, k, f }); }); L.sort((a, b) => b.f[0].s - a.f[0].s || (a.f[0].d < b.f[0].d ? -1 : 1)); const due = dueNote();
    const row = (c, n, k, f) => `<li data-k="${esc(c)}"><div><b>${esc(n)}</b><i>${esc(c)}${k ? '　' + k : ''}</i><span>${f.map(ftag).join('')}</span></div>${f.map(q => `<p>${esc(q.x)}</p>`).join('')}</li>`; const all = (ks, cs) => cs.map(c => [c, flags(c).find(f => ks.includes(f.k))]).filter(x => x[1]).sort((a, b) => a[1].d < b[1].d ? -1 : 1);
    const box = (t, A) => A.length ? `<details><summary>${t}<span class="am">${A.length} 檔</span></summary><ul class="fl">${A.map(([c, f]) => row(c, uniName(c), '', [f])).join('')}</ul></details>` : ''; const stock = Object.keys(F.ex || {});
    if (!UNI.list.length) uniLoad().then(() => { const o = $('.flsec'); if (o && UNI.list.length) { const t = document.createElement('div'); t.innerHTML = flagSection(); if (t.firstElementChild) o.replaceWith(t.firstElementChild); } });
    return `<section class="sec flsec"><h2>地雷提醒<span class="cnt">公告到 ${mdS(F.date)}</span></h2>${L.length ? `<ul class="fl">${L.map(x => row(x.c, x.n, x.k, x.f)).join('')}</ul>` : `<p class="flok">你的持股${MY.codes.length ? '和自選股' : ''}沒有處置、注意股，兩週內也不會除權息。</p>`}${due ? `<p class="note">${due}，公布前後股價容易跳動。</p>` : ''}${box('全市場：處置股', all(['pun'], Object.keys(F.pun || {})))}${box('全市場：快被處置', all(['near'], Object.keys(F.att || {})))}${box('全市場：兩週內除權息', all(['ex'], stock))}</section>`;
  }
  function j1Mode() {
    const J = D.j1b_live; if (!J) return '<p class="note">J1b 的資料還沒產出，請先看 PDF。</p>'; const g = J.gate || {}; const late = J.date && D.meta && D.meta.data_date && J.date !== D.meta.data_date.slice(0, 10).replace(/\//g, '-');
    return `<details class="mode"><summary>J1b 模式：${esc(J.mode || '')}</summary><p>加權 ${fmt(g.close, 0)}，季線 ${fmt(g.ma60, 0)}，5 日線 ${fmt(g.ma5, 0)}，近 10 日離月線最遠 ${pct(g.minb, 1)}。</p><p>大盤在季線上，才用 I1 評分選股。在季線下，要先跌到離月線 −7% 以下、又站回 5 日線，才買急跌反彈股；其他時候空手。</p></details>${late ? `<p class="note"><b>J1b 用的是 ${md(J.date)} 的資料，和晨報不同天，請以 PDF 為準。</b></p>` : ''}`;
  }
  function pick(x) {
    const ref = x.ref != null ? x.ref : x.entry; return `<div class="pick" data-k="${esc(x.code)}"><div class="hd"><span class="name">${esc(x.name)}<i>${esc(x.code)}</i></span><span class="sub">${esc(x.group)}</span></div>${flags(x.code).map(f => `<p class="flp s${f.s}">${ftag(f)}${esc(f.x)}</p>`).join('')}
      <div class="cap"><small>可買入上限</small><b>${fmtP(x.cap)}</b></div>${ruler(x.stop_now, null, ref, x.cap)}
      <p class="lot">昨收 ${fmtP(ref)}，出場線 ${fmtP(x.stop_now)}${x.j1 ? `，${esc(x.sector)}` : ''}。${x.lot ? `一張約 ${Math.round(x.lot / 10000)} 萬元${x.lot >= 1000000 ? '，可以買零股' : ''}。` : ''}</p></div>`;
  }
  // 出場線：超級趨勢線（會隨股價上移）；在進場價之上＝鎖利、之下＝停損
  function exitTag(stop, base) { if (stop == null || !base) return ''; const d = (stop / base - 1) * 100; return d >= 0 ? `鎖利 ${pct(d, 1)}` : `停損 ${pct(d, 1)}`; }
  function exitStr(stop, base, short) { if (stop == null) return ''; const t = exitTag(stop, base); return `出場線 ${fmt(stop)}${t && !short ? `（${t}）` : ''}`; }
  function why(w) { return { stop: '跌破出場線', hard: '強制停損（虧損逾 10%）', hold: '持有期滿', st: '跌破趨勢線', time: '持有期滿' }[w] || w || ''; }

  // ---------- 盤中（報價板） ----------
  function tpeNow() { return new Date(Date.now() + (new Date().getTimezoneOffset() + 480) * 60000); }
  const FORCE_LIVE = new URLSearchParams(location.search).get('live') === '1';
  function marketPhase() {
    if (FORCE_LIVE) return 'open';
    const t = tpeNow(), hm = t.getHours() * 60 + t.getMinutes();
    if (!isTradingDay(t)) return 'closed'; // 週末與休市日
    if (hm < 9 * 60) return 'pre';
    if (hm <= 13 * 60 + 35) return 'open';
    return 'after';
  }
  const OPEN5 = new Set(); // 展開「五檔／分時」的卡片
  // ---------- 台北時鐘與開收盤倒數 ----------
  let OFFDAY = null;
  let HOLIDAYS = ['2026-12-25', '2027-01-01', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', '2027-02-10', '2027-02-28', '2027-03-01', '2027-04-04', '2027-04-05', '2027-04-06', '2027-04-30', '2027-05-01', '2027-06-09', '2027-09-15', '2027-09-28', '2027-10-10', '2027-10-11', '2027-10-25', '2027-12-24', '2027-12-25', '2027-12-31']; // 證交所公告的休市日；data/holidays.json 每週更新，連不上時用這份
  fetch('data/holidays.json').then(r => r.ok ? r.json() : null).then(j => { if (j && j.days && j.days.length > 5) HOLIDAYS = j.days; }).catch(() => {});
  const pad2 = n => String(n).padStart(2, '0');
  function isTradingDay(d) { const wd = d.getDay(); if (wd === 0 || wd === 6) return false; const k = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; return !HOLIDAYS.includes(k) && OFFDAY !== k; } // OFFDAY：颱風等臨時休市，盤中發現指數一直沒有今天的報價就記下來
  function nextOpen(t) { const d = new Date(t); d.setHours(9, 0, 0, 0); if (d <= t || !isTradingDay(d)) { do { d.setDate(d.getDate() + 1); } while (!isTradingDay(d)); } return d; }
  function dur(ms) { const s = Math.max(0, Math.floor(ms / 1000)); const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60; return (d ? d + ' 天 ' : '') + `${pad2(h)}:${pad2(m)}:${pad2(ss)}`; }
  function tickClock() {
    const t = tpeNow(); const clk = $('#clk'), cd = $('#cd'); if (!clk) return;
    clk.innerHTML = `<span class="dt">${t.getFullYear()}/${pad2(t.getMonth() + 1)}/${pad2(t.getDate())}</span>${pad2(t.getHours())}:${pad2(t.getMinutes())}:${pad2(t.getSeconds())}`;
    const hm = t.getHours() * 60 + t.getMinutes();
    if (isTradingDay(t) && hm >= 9 * 60 && hm < 13 * 60 + 30) { const close = new Date(t); close.setHours(13, 30, 0, 0); cd.textContent = '距收盤 ' + dur(close - t); cd.className = 'on'; }
    else { const o = nextOpen(t); const same = o.toDateString() === t.toDateString(); cd.textContent = (same ? '距開盤 ' : (isTradingDay(t) && hm >= 13 * 60 + 30 ? '已收盤・距開盤 ' : '休市・距開盤 ')) + dur(o - t); cd.className = ''; }
  }
  tickClock(); setInterval(tickClock, 1000);

  // ---------- 台指期（近月；日盤 08:45–13:45、夜盤 15:00–05:00） ----------
  const FUT = { data: null, at: 0, ok: null };
  function futSession() { const t = tpeNow(), hm = t.getHours() * 60 + t.getMinutes(); if (hm >= 8 * 60 + 45 && hm <= 13 * 60 + 45) return isTradingDay(t) ? 'day' : null; if (hm >= 15 * 60) return isTradingDay(t) ? 'night' : null; if (hm < 5 * 60) { const y = new Date(t); y.setDate(y.getDate() - 1); return isTradingDay(y) ? 'night' : null; } return null; }
  function futShow() { const s = futSession(); if (s) return s; const hm = tpeNow().getHours() * 60 + tpeNow().getMinutes(); return hm > 13 * 60 + 45 && hm < 15 * 60 ? 'day' : 'night'; }
  // 鉅亨 台指期連續月 K 線：1 分 K 不管 from/to 都只回「目前這一節」約 640 根（已實測），所以分時只拿得到現在這一節；
  // 參考價另外用 15 分 K（可回溯約一週）取各日盤最後一根的收盤當結算價的近似值。
  async function cnyesBars(res) {
    const now = Math.floor(Date.now() / 1000);
    const r = await fetch(`https://ws.api.cnyes.com/ws/api/v1/charting/history?symbol=TWF:TXF:FUT&resolution=${res}&from=${now}&to=${now - 10 * 86400}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('cnyes ' + r.status);
    const d = ((await r.json()) || {}).data || {}; const T = d.t || [];
    const rows = T.map((t, i) => ({ t, o: d.o[i], h: d.h[i], l: d.l[i], c: d.c[i], v: (d.v || [])[i] })).filter(x => x.c != null);
    // 11/23 起鉅亨的日 K 會把台指期、加權現貨、匯率、黃金等好幾個商品混在同一串（同一個時間好幾筆）：只留像台指期的那一筆
    // 台指期：價格 5,000～200,000、成交量 1～500 萬口（加權現貨的量是上千萬、匯率十億、其他商品沒有量）
    const txf = x => x.c > 5000 && x.c < 200000 && x.v > 0 && x.v < 5e6;
    const byT = new Map(); rows.forEach(x => { const a = byT.get(x.t); if (a) a.push(x); else byT.set(x.t, [x]); });
    const out = []; byT.forEach(a => { const ok = a.length > 1 ? a.filter(txf) : a.filter(x => x.c > 5000 && x.c < 200000); if (ok.length === 1) out.push(ok[0]); });
    return out.map(x => Object.assign(x, { v: x.v || 0 })).sort((a, b) => a.t - b.t);
  }
  function futBucket(x, barSec) { // 以 K 棒「結束時間」判定屬於哪一節；回 {k:'day'|'night', date, stamp}
    const te = new Date((x.t + barSec) * 1000 + 8 * 3600000); const hh = te.getUTCHours(), mm = te.getUTCMinutes(), m = hh * 60 + mm;
    let ds = te.toISOString().slice(0, 10).replace(/-/g, ''); const stamp = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`;
    if (m >= 8 * 60 + 45 && m <= 13 * 60 + 45) return { k: 'day', date: ds, stamp };
    if (m >= 15 * 60 || m <= 5 * 60) { if (m <= 5 * 60) ds = new Date(te.getTime() - 86400000).toISOString().slice(0, 10).replace(/-/g, ''); return { k: 'night', date: ds, stamp }; }
    return null;
  }
  async function cnyesFut() {
    const tp = tpeNow(); const hm = tp.getHours() * 60 + tp.getMinutes();
    const sessDay = new Date(tp); if (hm < 5 * 60 + 10) sessDay.setDate(sessDay.getDate() - 1);
    const prevDay = new Date(sessDay); do { prevDay.setDate(prevDay.getDate() - 1); } while (prevDay.getDay() === 0 || prevDay.getDay() === 6);
    const key = d => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const [m1, mD] = await Promise.all([cnyesBars(1), cnyesBars('D').catch(() => [])]);
    const mk = () => ({ date: null, ticks: [], o: null, h: null, l: null, cum: 0 });
    const S = { day: {}, night: {} };
    m1.forEach(x => { const b = futBucket(x, 60); if (!b) return; const q = S[b.k][b.date] = S[b.k][b.date] || Object.assign(mk(), { date: b.date, o: x.o }); q.cum += x.v; q.h = q.h == null ? x.h : Math.max(q.h, x.h); q.l = q.l == null ? x.l : Math.min(q.l, x.l); q.ticks.push([b.stamp, x.c, q.cum]); });
    const dayClose = {}; const dayDone = hm > 13 * 60 + 45 || hm < 5 * 60 + 10; // 日 K 的收盤＝當天日盤結算價（已和期交所對過）；日盤還沒收的那一根是即時價，不能當結算
    mD.forEach(x => { const dk = new Date(x.t * 1000 + 8 * 3600000).toISOString().slice(0, 10).replace(/-/g, ''); if (dk < key(sessDay) || (dk === key(sessDay) && dayDone)) dayClose[dk] = x.c; });
    const pick = o => Object.values(o).sort((a, b) => a.date < b.date ? 1 : -1)[0] || mk();
    return { day: S.day[key(sessDay)] || pick(S.day), night: S.night[key(sessDay)] || pick(S.night), dayClose, sessDay: key(sessDay), prevDayLast: dayClose[key(prevDay)] || null };
  }
  // 期交所日盤收盤摘要（GitHub Actions 每交易日收盤後存 data/fut/YYYYMMDD.json：結算價、收盤、日盤分時）
  const FUTD = {};
  async function futDayFile(dateKey) {
    if (!dateKey) return null; const c = FUTD[dateKey]; if (c && Date.now() - c.at < (c.v ? 600000 : 60000)) return c.v;
    let v = null; try { const r = await fetch(`data/fut/${dateKey}.json?t=${Math.floor(Date.now() / 60000)}`, { cache: 'no-store' }); if (r.ok) v = await r.json(); } catch (e) {}
    FUTD[dateKey] = { v, at: Date.now() }; return v;
  }
  async function futPrevDayFile(dateKey) { // dateKey 之前最近一個有檔的交易日
    const d = new Date(Date.parse(`${dateKey.slice(0, 4)}-${dateKey.slice(4, 6)}-${dateKey.slice(6)}T00:00:00Z`));
    for (let i = 0; i < 6; i++) { d.setUTCDate(d.getUTCDate() - 1); if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue; const f = await futDayFile(d.toISOString().slice(0, 10).replace(/-/g, '')); if (f) return f; }
    return null;
  }
  // 台指期直接問鉅亨（瀏覽器可以直連）；鉅亨失敗才問中繼站，而且最多一分鐘一次。
  // 以前每 3～5 秒問一次中繼站，中繼站每次都寫 Cloudflare KV，免費額度一天 1,000 次很快用完，之後推播和分時存檔都會失敗
  async function futPoll() {
    if (document.visibilityState !== 'visible' || (FUT.busy && Date.now() - FUT.busy < 15000)) return;
    const s = futSession(); const every = s ? (s === 'day' ? 10000 : 15000) : FUT.data ? 600000 : 30000;
    if (Date.now() - FUT.at < every) return; FUT.at = Date.now(); FUT.busy = Date.now(); let good = false; const today = tlKey().slice(3);
    try {
      const cn = await cnyesFut();
      for (const k of s ? [s] : ['day', 'night']) {
        const sess = cn[k]; if (!sess || !sess.ticks.length || (s === 'day' && sess.date !== today)) continue;
        const cur = FUT.data && FUT.data[k], prevNear = cur && cur.near; const dayLast = cn.day.ticks.length ? cn.day.ticks[cn.day.ticks.length - 1][1] : null;
        const fd = k === 'night' ? await futDayFile(sess.date) : await futPrevDayFile(sess.date); const fileRef = fd ? (fd.settle || fd.last) : null;
        let ref = fileRef || (k === 'night' ? (cn.dayClose[sess.date] != null ? cn.dayClose[sess.date] : (cn.day.date === sess.date && dayLast != null ? dayLast : (prevNear && prevNear.ref) || null)) : ((prevNear && prevNear.ref) || cn.prevDayLast || null));
        const L = sess.ticks[sess.ticks.length - 1], last = L[1]; if (ref != null && Math.abs(last / ref - 1) > 0.106) ref = null; // 漲跌幅上限 10%，差更多就是參考價抓錯了，寧可不顯示
        const near = { sym: 'TXF', name: '台指期近月', last, ref, chg: ref != null ? last - ref : null, pct: ref ? (last / ref - 1) * 100 : null, open: sess.o, high: sess.h, low: sess.l, vol: L[2], bid: null, ask: null, date: sess.date, time: L[0], src: 'cnyes' };
        FUT.data = FUT.data || {}; FUT.data[k] = { spot: null, near, src: 'cnyes' }; if (k === 'day') { if (tkOpen('FUT', sess.date)) mergeTicks('FUT', sess.ticks); } else nightPut(sess.date, sess.ticks); saveTicks(); good = true;
      }
      FUT.ok = good || FUT.ok; FUT.err = '';
    } catch (e) { FUT.err = String(e && e.message || e).slice(0, 120); }
    if (!good && Date.now() - (FUT.wkAt || 0) > (s ? 60000 : 600000)) {
      FUT.wkAt = Date.now();
      try { const r = await fetch(`${LIVE.url}/fut`, { cache: 'no-store' }); if (!r.ok) throw new Error(r.status); const j = await r.json(); const o = FUT.data || {}; FUT.data = { day: j.day || o.day || null, night: j.night || o.night || null }; FUT.ok = true;
        const f = s && j[s] && !j[s].stale && j[s].near; if (f && f.last != null && f.time) { const k = s === 'day' ? 'FUT' : 'FUTN'; if (k === 'FUTN' && LIVE.tlNightDate !== nightWant()) { LIVE.ticks.FUTN = []; nightSet(nightWant()); } if (k === 'FUT') tkOpen('FUT', today); const arr = LIVE.ticks[k] = LIVE.ticks[k] || []; if (!arr.length || arr[arr.length - 1][0] !== f.time) { arr.push([f.time, f.last, f.vol]); saveTicks(); } } }
      catch (e) { if (!FUT.data) FUT.ok = false; }
    }
    FUT.busy = 0;
    if (!$('#tab-live').hidden) { const old = document.querySelector('.qc-fut'), html = futCard(); if (old && html) { const t = document.createElement('div'); t.innerHTML = html; const nu = t.firstElementChild; if (nu.outerHTML !== old.outerHTML) { old.replaceWith(nu); drawAllTL(nu); } } }
    if (A.chart && A.chart.isOpen() && A.chart.K.code === 'FUT') A.chart.onQuote();
  }
  function futLate(f, live) { if (!live || !f.time) return ''; const t = tpeNow(), [h, m] = f.time.split(':').map(Number); let d = t.getHours() * 60 + t.getMinutes() - h * 60 - m; if (d < -720) d += 1440; return d >= 4 ? `停在 ${h}:${pad2(m)}，會自動再試` : ''; }
  function futCard() {
    const d = FUT.data; const wrap = (c, body) => `<div class="fut qc-fut ${c}" data-s="now" data-k="FUT">${body}</div>`;
    if (!d) return FUT.ok === false ? wrap('', `<div class="qn"><b>台指期</b><span>連不到期交所與備援報價，會自動再試</span></div>`) : '';
    const which = futShow(), sess = d[which] || d.day || {}, f = sess.near; const nm = which === 'night' ? '夜盤' : '日盤'; if (!f || f.last == null) return wrap('', `<div class="qn"><b>台指期</b><span>目前沒有${nm}報價</span></div>`);
    const live = futSession() === which, spot = (d.day && d.day.spot && d.day.spot.last) || ((D.quotes && D.quotes.index || {}).t00 || {}).last || null, basis = spot != null ? f.last - spot : null; const mon = (f.sym || '').match(/^TXF([A-L])(\d)/);
    const src = sess.stale ? `連不上，顯示 ${new Date(sess.stale + 8 * 3600000).toISOString().slice(11, 16)} 的報價` : f.src === 'yahoo' ? 'Yahoo 備援' : futLate(f, live);
    return wrap(cls(f.chg), `<div class="qn"><b>台指期${mon ? ` ${'ABCDEFGHIJKL'.indexOf(mon[1]) + 1} 月` : ''}</b><span>${nm}${live ? '' : '收盤'} ${f.time ? esc(f.time.slice(0, 5)) : ''}</span></div><canvas class="tl sp" data-tl="${which === 'day' ? 'FUT' : 'FUTN'}"></canvas><div class="qp"><b>${fmt(f.last, 0)}</b><span>${sgn(f.chg, 0)}　${pct(f.pct)}</span></div><div class="qx"><span>${basis == null ? '' : `比加權${basis >= 0 ? '高' : '低'} ${fmt(Math.abs(basis), 0)} 點`}</span><span>高 ${fmt(f.high, 0)}　低 ${fmt(f.low, 0)}</span>${src ? `<i class="late">${src}</i>` : ''}</div>`);
  }
  setInterval(futPoll, 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { FUT.at = 0; futPoll(); } });
  // 報價列：名稱、當天走勢小圖、現價與漲跌；點一下看 K 線，右邊箭頭展開五檔
  function limTag(x) { if (x.last == null || !x.prev || x.est) return ''; const l = limits(x.prev, x.code); return !l ? '' : x.last === l.up ? '<em class="lim up">漲停</em>' : x.last === l.dn ? '<em class="lim dn">跌停</em>' : ''; }
  function quoteCard(x, opts) {
    const o = opts || {}, big = o.index, code = o.code || x.code, last = x.last, chg = x.chg != null ? x.chg : (last != null && x.prev ? last - x.prev : null), c = cls(chg), op = OPEN5.has(code);
    if (big) return `<div class="ix ${c}" data-k="${esc(code)}"><small>${esc(x.name.replace('指數', ''))}</small><b>${fmt(last, code === 'TSE01' ? 0 : 2)}</b><em>${pct(x.chg_pct)}</em><canvas class="tl sp" data-tl="${esc(code)}"></canvas></div>`;
    const age = ageText(x, code);
    return `<div class="qc ${c} ${op ? 'open5' : ''}" data-k="${esc(code)}"><div class="qn"><b>${esc(x.name || uniName(x.code))}</b><span>${esc(x.code)}${o.flag || ''}${ftags(code)}${limTag(x)}</span></div><canvas class="tl sp" data-tl="${esc(code)}"></canvas><div class="qp"><b>${last == null ? '—' : fmtP(last)}${x.est ? '<i title="目前沒有新成交，用買賣價推算">*</i>' : ''}</b><span>${sgn(chg == null ? null : +chg.toFixed(2), 2)}　${pct(x.chg_pct)}</span></div><button type="button" class="qx5" data-five="${esc(code)}" aria-expanded="${op}" aria-label="展開五檔與走勢"></button>
      ${o.ctx || age ? `<div class="qx">${o.ctx || ''}${age ? `<i class="late">${age}</i>` : ''}</div>` : ''}${op ? `<div class="q5"><div class="qg"><span><small>開</small>${fmtP(x.open)}</span><span><small>高</small>${fmtP(x.high)}</span><span><small>低</small>${fmtP(x.low)}</span><span><small>昨收</small>${fmtP(x.prev)}</span><span><small>量</small>${x.vol != null ? fmt(x.vol, 0) : '—'}</span></div>${fiveHTML(x)}<canvas class="tl" data-tl="${esc(code)}"></canvas></div>` : ''}</div>`;
  }
  function fiveHTML(x) {
    if (isEsb(x.code)) return '<p class="empty">興櫃是議價交易，沒有五檔。</p>';
    const b = x.bid5 || [], a = x.ask5 || [], bv = x.bidv5 || [], av = x.askv5 || []; if (!b.length && !a.length) return `<p class="empty">${LIVE.ok ? '目前沒有五檔掛單' : '五檔要連上即時報價才有'}</p>`;
    const mx = Math.max(1, ...bv, ...av), sb = bv.reduce((p, q) => p + q, 0), sa = av.reduce((p, q) => p + q, 0); const row = (v, p, s) => `<div class="l5 ${s}"><span class="v" style="--w:${(v / mx * 100 || 0).toFixed(0)}%">${v != null ? fmt(v, 0) : ''}</span><span class="p ${x.prev && p ? cls(p - x.prev) : ''}">${p === 0 ? '市價' : p != null ? fmtP(p) : ''}</span></div>`;
    return `<div class="five"><div>${[0, 1, 2, 3, 4].map(i => row(bv[i], b[i], 'b')).join('')}</div><div>${[0, 1, 2, 3, 4].map(i => row(av[i], a[i], 'a')).join('')}</div></div>${sb + sa ? `<div class="fsum" title="委買委賣張數"><span>委買 ${fmt(sb, 0)}</span><i><u style="width:${(sb / (sb + sa) * 100).toFixed(1)}%"></u></i><span>委賣 ${fmt(sa, 0)}</span></div>` : ''}`;
  }
  // 分時時間軸：股票 09:00–13:30；台指期日盤 08:45–13:45；夜盤 15:00–05:00（跨日，凌晨時間加 24 小時）
  const SESS = {
    stock: { tmin: 9 * 3600, tmax: 13.5 * 3600, grid: [9, 10, 11, 12, 13, 13.5].map(h => h * 3600), labels: [[9 * 3600, '9'], [10 * 3600, '10'], [11 * 3600, '11'], [12 * 3600, '12'], [13 * 3600, '13'], [13.5 * 3600, '13:30']] },
    futday: { tmin: 8.75 * 3600, tmax: 13.75 * 3600, grid: [8.75, 9, 10, 11, 12, 13, 13.75].map(h => h * 3600), labels: [[8.75 * 3600, '8:45'], [10 * 3600, '10'], [11 * 3600, '11'], [12 * 3600, '12'], [13 * 3600, '13'], [13.75 * 3600, '13:45']] },
    futnight: { tmin: 15 * 3600, tmax: 29 * 3600, wrap: true, grid: [15, 17, 19, 21, 23, 25, 27, 29].map(h => h * 3600), labels: [[15 * 3600, '15'], [17 * 3600, '17'], [19 * 3600, '19'], [21 * 3600, '21'], [23 * 3600, '23'], [25 * 3600, '1'], [27 * 3600, '3'], [29 * 3600, '5']] },
  };
  // 分時走勢：y 軸以昨收為基準
  function drawTL(cv) {
    const code = cv.dataset.tl; if (cv.classList.contains('sp')) return drawSpark(cv, code); const wrap = cv.parentElement; const W = wrap.clientWidth - 2, H = 120; if (W < 40) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3); cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px';
    const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(document.documentElement), col = v => css.getPropertyValue(v).trim();
    const isFut = code === 'FUT' || code === 'FUTN';
    const item = isFut ? (FUT.data && FUT.data[code === 'FUT' ? 'day' : 'night'] && FUT.data[code === 'FUT' ? 'day' : 'night'].near) : code === 'TSE01' ? (D.quotes.index || {}).t00 : code === 'OTC01' ? (D.quotes.index || {}).o00 : (D.quotes.items || []).find(i => i.code === code);
    const ticks = tks(code).slice(); // 伺服器舊版在漲停（賣方五檔 '-'）時存過 null 的分時，畫圖時略過
    if (!ticks.length && item && item.last != null && item.time) ticks.push([item.time, item.last]);
    let prev = item && (isFut ? item.ref : item.prev); const noRef = !prev; if (!prev) { if (!ticks.length) return; prev = isFut && item && item.open ? item.open : ticks[0][1]; } // 沒有參考價（例如鉅亨備援）時以開盤價當基準，不留白
    const padL = 4, padR = 44, padT = 8, padB = 16, pw = W - padL - padR, ph = H - padT - padB;
    const S = SESS[code === 'FUT' ? 'futday' : code === 'FUTN' ? 'futnight' : 'stock'];
    const tmin = S.tmin, tmax = S.tmax;
    const sec = t => { const [h, m, s] = t.split(':').map(Number); let v = h * 3600 + m * 60 + (s || 0); if (S.wrap && v < 12 * 3600) v += 86400; return v; };
    let lo = prev, hi = prev; ticks.forEach(t => { lo = Math.min(lo, t[1]); hi = Math.max(hi, t[1]); });
    const span = Math.max(hi - prev, prev - lo, prev * 0.005); lo = prev - span * 1.05; hi = prev + span * 1.05;
    const x = t => padL + (Math.min(tmax, Math.max(tmin, sec(t))) - tmin) / (tmax - tmin) * pw, y = v => padT + (hi - v) / (hi - lo) * ph;
    ctx.clearRect(0, 0, W, H); ctx.font = '10px ' + css.getPropertyValue('--sans'); ctx.textBaseline = 'middle';
    ctx.strokeStyle = col('--line'); ctx.lineWidth = 1; S.grid.forEach(s => { const px = padL + (s - tmin) / (tmax - tmin) * pw; ctx.beginPath(); ctx.moveTo(px, padT); ctx.lineTo(px, padT + ph); ctx.stroke(); });
    ctx.fillStyle = col('--muted'); ctx.textAlign = 'center'; ctx.textBaseline = 'top'; { let lastR = -1e9; S.labels.forEach(([sv, t], i) => { const x = Math.min(padL + pw - 10, Math.max(padL + 10, padL + (sv - tmin) / (tmax - tmin) * pw)); const w = ctx.measureText(t).width; const isLast = i === S.labels.length - 1; if (!isLast && i + 1 < S.labels.length) { const [sv2, t2] = S.labels[S.labels.length - 1]; const xl = Math.min(padL + pw - 10, Math.max(padL + 10, padL + (sv2 - tmin) / (tmax - tmin) * pw)); if (x + w / 2 + 4 > xl - ctx.measureText(t2).width / 2) return; } if (x - w / 2 < lastR + 4) return; ctx.fillText(t, x, padT + ph + 3); lastR = x + w / 2; }); } // 窄的時候略過會跟最後一個標籤（13:30）撞在一起的
    ctx.setLineDash([3, 3]); ctx.strokeStyle = '#d4a017'; ctx.beginPath(); ctx.moveTo(padL, y(prev)); ctx.lineTo(padL + pw, y(prev)); ctx.stroke(); ctx.setLineDash([]);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#d4a017'; ctx.fillText(fmtP(prev), padL + pw + 3, y(prev));
    ctx.fillStyle = col('--up'); ctx.fillText('+' + (span / prev * 100).toFixed(1) + '%', padL + pw + 3, padT + 4); ctx.fillStyle = col('--down'); ctx.fillText('-' + (span / prev * 100).toFixed(1) + '%', padL + pw + 3, padT + ph - 4);
    if (!ticks.length) return;
    const last = ticks[ticks.length - 1][1]; const color = last >= prev ? col('--up') : col('--down');
    ctx.beginPath(); ticks.forEach((t, i) => { const px = x(t[0]), py = y(t[1]); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
    const lx = x(ticks[ticks.length - 1][0]);
    ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.lineTo(lx, y(prev)); ctx.lineTo(x(ticks[0][0]), y(prev)); ctx.closePath(); ctx.fillStyle = color; ctx.globalAlpha = 0.12; ctx.fill(); ctx.globalAlpha = 1;
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(lx, y(last), 2.5, 0, Math.PI * 2); ctx.fill();
  }
  // 列表裡的小走勢圖：只畫線與昨收
  function drawSpark(cv, code) {
    const W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return; const dpr = Math.min(window.devicePixelRatio || 1, 3); cv.width = W * dpr; cv.height = H * dpr; const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const fut = code === 'FUT' || code === 'FUTN', q = D.quotes || {}, x = fut ? futNear() : code === 'TSE01' ? (q.index || {}).t00 : code === 'OTC01' ? (q.index || {}).o00 : (q.items || []).find(i => i.code === code); const T = tks(code), prev = x && (fut ? x.ref : x.prev) || (T[0] || [])[1]; if (!prev) return;
    const S = SESS[code === 'FUT' ? 'futday' : code === 'FUTN' ? 'futnight' : 'stock'], sec = t => { const [h, m] = t.split(':').map(Number); let v = h * 3600 + m * 60; if (S.wrap && v < 43200) v += 86400; return v; }; let lo = prev, hi = prev; T.forEach(t => { lo = Math.min(lo, t[1]); hi = Math.max(hi, t[1]); }); const p = (hi - lo) * .08 || prev * .002; lo -= p; hi += p;
    const X = t => Math.min(1, Math.max(0, (sec(t) - S.tmin) / (S.tmax - S.tmin))) * (W - 2) + 1, Y = v => 2 + (hi - v) / (hi - lo) * (H - 4), css = getComputedStyle(document.documentElement), col = v => css.getPropertyValue(v).trim(); c.strokeStyle = col('--line2'); c.setLineDash([2, 2]); c.beginPath(); c.moveTo(0, Y(prev)); c.lineTo(W, Y(prev)); c.stroke(); c.setLineDash([]); if (T.length < 2) return;
    const P = new Path2D(); T.forEach((t, i) => i ? P.lineTo(X(t[0]), Y(t[1])) : P.moveTo(X(t[0]), Y(t[1]))); c.lineWidth = 1.4; c.lineJoin = 'round'; [[0, Y(prev), '--up'], [Y(prev), H - Y(prev), '--down']].forEach(([a, h, k]) => { c.save(); c.beginPath(); c.rect(0, a, W, h); c.clip(); c.strokeStyle = col(k); c.stroke(P); c.restore(); });
  }
  function drawAllTL(root) { (root || document).querySelectorAll('canvas.tl').forEach(cv => { if (!cv.clientWidth) return; drawTL(cv); if (vis(cv)) cnFill(cv.dataset.tl); }); }
  // ---------- 分時備援：鉅亨 1 分 K（瀏覽器直接抓，鉅亨允許跨網域） ----------
  // 12 月起伺服器（Cloudflare 免費方案）每分鐘存分時常常失敗，12/5 整天沒有、12/8 只剩 4 筆。分時不足時改用鉅亨的 1 分 K 補齊。
  const CN = { at: {}, busy: new Set(), q: [] };
  function tlExpected() { const t = tpeNow(); const hm = t.getHours() * 60 + t.getMinutes(); return tlWantDay() !== 'last' && hm < 13 * 60 + 30 ? Math.max(0, hm - 9 * 60) : 270; }
  function cnFill(code, force) {
    if (isEsb(code)) return;
    if (!code || code === 'FUT' || code === 'FUTN' || /^US:/.test(code)) return;
    const have = new Set((LIVE.ticks[code] || []).filter(t => t[3] !== 1).map(t => t[0].slice(0, 5))).size, exp = tlExpected();
    if (exp < 5 || (!force && have >= exp * 0.8)) return;
    const tn = tpeNow(); const open = tlWantDay() !== 'last' && tn.getHours() * 60 + tn.getMinutes() < 13 * 60 + 35;
    if (Date.now() - (CN.at[code] || 0) < (open ? (A.chart && A.chart.isOpen() && A.chart.K.code === code ? 55000 : 120000) : 600000) || CN.busy.has(code) || CN.q.includes(code)) return;
    CN.q.push(code); cnPump();
  }
  function cnPump() {
    while (CN.busy.size < 4 && CN.q.length) {
      const code = CN.q.shift(); CN.busy.add(code); CN.at[code] = Date.now();
      cnTicks(code).then(r => { if (r) cnMerge(code, r); }).catch(() => {}).finally(() => { CN.busy.delete(code); cnPump(); });
    }
  }
  async function cnTicks(code) {
    const idx = code === 'TSE01' || code === 'OTC01'; const sym = idx ? `TWS:${code}:INDEX` : `TWS:${code}:STOCK`;
    const now = Math.floor(Date.now() / 1000);
    const r = await fetch(`https://ws.api.cnyes.com/ws/api/v1/charting/history?symbol=${sym}&resolution=1&from=${now}&to=${now - 6 * 86400}`, { cache: 'no-store' });
    if (!r.ok) return null; const d = ((await r.json()) || {}).data || {}; const T = d.t || [];
    if (!T.length || new Set(T).size !== T.length) return null; // 混到別的商品（同一時間好幾筆）就不用
    const rows = T.map((t, i) => ({ t, c: d.c[i], v: (d.v || [])[i] })).filter(x => x.c != null && x.c > 0).sort((a, b) => a.t - b.t);
    if (!rows.length) return null;
    const ds = x => new Date(x.t * 1000 + 8 * 3600000).toISOString();
    const date = ds(rows[rows.length - 1]).slice(0, 10).replace(/-/g, '');
    let cum = 0; const ticks = [];
    rows.forEach(x => { const iso = ds(x); if (iso.slice(0, 10).replace(/-/g, '') !== date) return; const hm = iso.slice(11, 16); if (hm < '09:00' || hm > '13:33') return; cum += x.v || 0; ticks.push([hm + ':00', x.c, idx ? null : cum, 2]); });
    return ticks.length ? { date, ticks } : null;
  }
  function cnMerge(code, r) {
    const want = tlWantDay();
    if (want !== 'last' && r.date !== want) return;            // 今天的走勢只收今天的
    if (!tkOpen(code, r.date)) return;
    // 鉅亨每分鐘一筆、時間是那一分鐘的開始；跟伺服器的成交時間（含秒）混在一起時，同一分鐘只留一筆
    const m = new Map(); r.ticks.forEach(t => m.set(t[0].slice(0, 5), t)); const end = r.ticks[r.ticks.length - 1][0]; (LIVE.ticks[code] || []).forEach(t => { const k = t[0].slice(0, 5); if (!m.has(k) && !(t[3] === 1 && t[0] <= end)) m.set(k, t); });
    const n0 = JSON.stringify(LIVE.ticks[code] || []);
    LIVE.ticks[code] = [...m.values()].sort((a, b) => a[0] < b[0] ? -1 : 1); if (code === 'TSE01') heroDraw();
    if (JSON.stringify(LIVE.ticks[code]) === n0) return;
    tlSaved = 0; saveTicks();
    document.querySelectorAll(`canvas.tl[data-tl="${code}"]`).forEach(cv => { drawTL(cv); const cap = cv.nextElementSibling; if (cap && cap.classList.contains('tlcap')) cap.textContent = `${tlDayLabel(code)}分時走勢（${LIVE.ticks[code].length} 筆）`; });
    if (A.chart) A.chart.onTicks(code); if (A.cmp) A.cmp.onTicks();
  }
  // ---------- 自選股（存在這支手機的 localStorage，每個使用者各自一份，不經過伺服器） ----------
  const MY = { codes: [] };
  function myLoad() { try { const a = JSON.parse(localStorage.getItem('my-watch') || '[]'); MY.codes = Array.isArray(a) ? a.filter(c => typeof c === 'string').slice(0, 40) : []; } catch (e) { MY.codes = []; } }
  function mySave() { try { localStorage.setItem('my-watch', JSON.stringify(MY.codes)); } catch (e) {} }
  myLoad();
  function myItem(code) { uniLoad();
    const q = D.quotes || {}; const x = (q.items || []).find(i => i.code === code);
    if (x) return x;
    const k = (KL || []).find(i => i.code === code); return { code, name: k ? k.name : uniName(code), kinds: [], placeholder: true };
  }
  function myCard(code) {
    const x = myItem(code);
    const flag = '';
    const ctx = x.placeholder ? '讀取報價中…' : '';
    return quoteCard(x, { ctx, flag });
  }
  function mySection() {
    return `<section class="sec my" data-s="my"><h2>自選股<span class="cnt">${MY.codes.length ? MY.codes.length + ' 檔' : ''}</span><button type="button" class="more" data-find="1">加股票</button>${MY.codes.length ? '<button type="button" class="more" data-cmp="my">比強弱</button>' : ''}</h2>${MY.codes.length ? `<div class="qlist">${MY.codes.map(myCard).join('')}</div><p class="note">自選股只存在這支手機。要移除，點開股票按「已自選」。</p>` : '<p class="empty">還沒有自選股。按「加股票」輸入代號或名稱，上市、上櫃、興櫃和 ETF 都可以加，最多 40 檔。</p>'}</section>`;
  }
  function myToggle(c) { if (MY.codes.includes(c)) MY.codes = MY.codes.filter(x => x !== c); else { if (MY.codes.length >= 40) { alert('自選股最多 40 檔，先移除一檔再加。'); return; } MY.codes.push(c); } mySave(); myRefresh(); }
  function myRefresh() { const el = $('#tab-live'), old = el && el.querySelector('.sec.my'); if (!old) return; const t = document.createElement('div'); t.innerHTML = mySection(); const nu = t.firstElementChild; old.replaceWith(nu); if (!el.hidden) drawAllTL(nu); livePoll(true); loadServerTicks(); heroDraw(); }
  let SEG = 'now'; try { SEG = localStorage.getItem('live-seg') || 'now'; } catch (e) {}
  function renderLive() {
    const el = $('#tab-live'), q = D.quotes, it = q && q.items || [], phase = marketPhase(), idx = q && q.index || {};
    let h = `<div class="lstat">${q ? statLine(q, phase) : ''}</div><div class="seg" role="tablist">${[['now', '盤面'], ['my', '自選'], ['radar', '雷達'], ['ct', '誰在拉']].map(([k, t]) => `<button type="button" role="tab" data-seg="${k}" aria-selected="${SEG === k}">${t}</button>`).join('')}</div>`;
    h += `<div class="ixs" data-s="now">${[['t00', 'TSE01'], ['o00', 'OTC01']].filter(([k]) => idx[k]).map(([k, code]) => quoteCard(idx[k], { index: true, code })).join('')}</div>${futCard() || '<div class="qc-fut" data-s="now"></div>'}`;
    LGROUPS.forEach(([k, title]) => { const list = it.filter(x => x.kinds.includes(k) || (k === 'ext' && x.kinds.includes('extopen') && !x.kinds.includes('ext'))); if (list.length) h += `<section class="sec" data-s="now"><h2>${title}<span class="cnt">${list.length} 檔</span></h2><div class="qlist">${list.map(x => { const { ctx, flag } = ctxFor(x, k); return quoteCard(x, { ctx, flag }); }).join('')}</div></section>`; });
    h += mySection() + `<section class="sec" data-s="radar" id="radar"></section>` + contribSection() ;
    el.innerHTML = h; el.dataset.seg = SEG; usRender(); contribRender(); contribLoad(false); drawAllTL(el); radarRender();
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-seg]'); if (!b || b.id === 'tab-live') return; SEG = b.dataset.seg; try { localStorage.setItem('live-seg', SEG); } catch (e2) {} const el = $('#tab-live'); el.dataset.seg = SEG; el.querySelectorAll('.seg [data-seg]').forEach(x => x.setAttribute('aria-selected', x === b)); drawAllTL(el); if (SEG === 'radar') radarRender(); if (SEG === 'ct') contribRender(); });

  // ---------- 盤中雷達：app 開著時，比對前後兩次報價，抓創高破低、漲跌停、大單、連續外盤內盤、急拉急殺 ----------
  const RD = { s: {}, ev: [], key: '' };
  function rdKey() { const k = 'radar-' + tlKey().slice(3); if (RD.key !== k) { RD.key = k; RD.s = {}; try { RD.ev = JSON.parse(localStorage.getItem(k) || '[]'); Object.keys(localStorage).forEach(x => { if (x.startsWith('radar-') && x !== k) localStorage.removeItem(x); }); } catch (e) { RD.ev = []; } } return k; }
  function radarFeed(items, wide) {
    const key = rdKey(); const n0 = RD.ev.length ? RD.ev[0].id : ''; const now = tpeNow(), hm = now.getHours() * 60 + now.getMinutes(); if (hm < 540 || hm > 811) return;
    items.forEach(x => {
      if (!/^\d/.test(x.code || '') || x.last == null || !x.time || x.src === 'cnyes') return; const id = x.code + (wide ? 'w' : ''); const p = RD.s[id]; const out = p && p.ask && x.last >= p.ask, inn = p && p.bid && x.last <= p.bid; const traded = p && x.vol > p.vol; const n = { last: x.last, high: x.high, low: x.low, vol: x.vol || 0, bid: x.bid && x.bid[0], ask: x.ask && x.ask[0], o: 0, i: 0, h: (p ? p.h : []).concat([[Date.now(), x.last]]).slice(-80), t: p ? p.t : {}, lim: null };
      const L = limits(x.prev, x.code); if (L) n.lim = x.last === L.up ? 'up' : x.last === L.dn ? 'dn' : null; RD.s[id] = n; if (!p || x.est) { if (p) { n.o = p.o; n.i = p.i; n.lim = p.lim; } return; } if (wide && RD.s[x.code] && MYSET().has(x.code)) return;
      if (traded) { n.o = out ? p.o + 1 : 0; n.i = inn ? p.i + 1 : 0; } else { n.o = p.o; n.i = p.i; }
      const say = (k, t, d, gap) => { if (n.t[k] && Date.now() - n.t[k] < (gap || 300000)) return; n.t[k] = Date.now(); RD.ev.unshift({ id: x.code + k + x.time, tm: x.time.slice(0, 5), c: x.code, n: x.name || uniName(x.code), k: t, d, p: x.last, g: x.pct }); };
      if (n.lim === 'up' && p.lim !== 'up') say('lu', '漲停', 1); if (n.lim === 'dn' && p.lim !== 'dn') say('ld', '跌停', -1); if (p.lim === 'up' && n.lim !== 'up') say('lo', '漲停打開', -1); if (p.lim === 'dn' && n.lim !== 'dn') say('lx', '跌停打開', 1);
      if (hm > 545) { if (x.high > p.high && n.lim !== 'up') say('hi', '創今天新高', 1, 600000); if (x.low < p.low && n.lim !== 'dn') say('lw', '破今天新低', -1, 600000); }
      const amt = traded ? (x.vol - p.vol) * x.last * 1000 : 0; if (amt >= (wide ? 2e8 : 2e7)) say('big', `大單 ${amt >= 1e8 ? (amt / 1e8).toFixed(1) + ' 億' : Math.round(amt / 1e4).toLocaleString() + ' 萬'}`, out ? 1 : inn ? -1 : 0, 60000);
      if (!wide) { if (n.o === 5) say('o5', '連 5 筆外盤', 1); if (n.i === 5) say('i5', '連 5 筆內盤', -1); }
      const old = n.h.find(q => Date.now() - q[0] < 185000); if (old && Date.now() - old[0] > 60000) { const g = (x.last / old[1] - 1) * 100; if (g >= 1.5) say('jump', `3 分鐘急拉 ${g.toFixed(1)}%`, 1); if (g <= -1.5) say('drop', `3 分鐘急殺 ${(-g).toFixed(1)}%`, -1); }
    });
    RD.ev = RD.ev.slice(0, 120); if (RD.ev.length && RD.ev[0].id !== n0) { try { localStorage.setItem(key, JSON.stringify(RD.ev)); } catch (e) {} radarRender(); }
  }
  const MYSET = () => new Set(MY.codes.concat(j1Rows().map(x => x.code), (D.pool && D.pool.positions || []).map(x => x.code)));
  let RDF = 'all';
  function radarRender() {
    const el = $('#radar'); if (!el) return; rdKey(); const m = MYSET(); const L = RD.ev.filter(e => RDF === 'all' || m.has(e.c)); const open = marketPhase() === 'open';
    el.innerHTML = `<h2>盤中雷達<span class="cnt">${L.length ? L.length + ' 則' : ''}</span><button type="button" class="more" data-rdf="1">${RDF === 'all' ? '只看我的' : '看全部'}</button></h2>${L.length ? `<ol class="rd">${L.slice(0, 80).map(e => `<li data-k="${esc(e.c)}"><time>${esc(e.tm)}</time><b>${esc(e.n)}</b><span class="${cls(e.d)}">${esc(e.k)}</span><em class="${cls(e.g)}">${fmtP(e.p)} ${pct(e.g)}</em></li>`).join('')}</ol>` : `<p class="empty">${open ? '還沒有訊號。app 開著時才會比對，放著讓它跑。' : '開盤後把 app 開著，這裡會列出創高、破低、漲跌停、大單與急拉急殺。'}</p>`}<p class="note">比對你的持股、自選，以及上市前 149 大權值股。大單的門檻：自己的股票 2,000 萬，權值股 2 億（20 秒內合計）。關掉 app 的時段不會有紀錄。</p>`;
  }
  document.addEventListener('click', e => { if (e.target.closest('[data-rdf]')) { RDF = RDF === 'all' ? 'my' : 'all'; radarRender(); } });
  async function loadStatus() {
    const el = $('#svstat'); if (!el) return;
    try { const r = await fetch(`${LIVE.url}/`, { cache: 'no-store' }); const j = await r.json(); el.textContent = JSON.stringify(j, null, 1); } catch (e) { el.textContent = '連不到伺服器：' + e; }
  }
  const LGROUPS = [['new', '今天可以買'], ['pool', '持股'], ['exit', '今天賣出'], ['i1new', '測試：I1 新增'], ['i1', '測試：I1 持股'], ['ext', '測試：趨勢延續']];
  function statLine(q, phase) {
    const fresh = LIVE.bk && Date.now() - LIVE.bk < 60000; if (phase === 'open') {
      if (LIVE.ok) return `<span class="dot on"></span>即時・${esc(LIVE.at || '')}<small>證交所，每 ${LIVE.every / 1000} 秒更新</small>`;
      if (LIVE.ok === null) return '<span class="dot"></span>連線中…';
      if (fresh) return `<span class="dot"></span>備援報價 ${new Date(LIVE.bk + 8 * 3600000).toISOString().slice(11, 19)}<small>證交所${LIVE.stuck ? '報價停住' : '連不上'}，改用鉅亨，每 20 秒更新</small>`;
      return `<span class="dot"></span>報價中斷<small>顯示 ${esc((q.updated || '').slice(5, 16).replace('-', '/') || fmtD8(q.data_date))} 的價格，正在自動重連</small>`;
    }
    return `<span class="dot"></span>${esc(fmtD8(q.data_date))} 收盤<small>${OFFDAY ? '今天臨時休市' : phase === 'closed' ? '今天休市' : LIVE.ok === false ? '目前連不上證交所，會自動重連' : '連線正常，開盤後每 3 秒更新'}</small>`;
  }
  // 只換掉有變化的列（不整頁重畫，捲動位置不會跳）
  const vis = el => { const r = el.getBoundingClientRect(); return r.bottom > -200 && r.top < innerHeight + 200; };
  function patchLive() {
    const el = $('#tab-live'), q = D.quotes; if (!q || !q.items) return; if (!$('#tab-today').hidden || !el.hidden) heroDraw();
    const st = el.querySelector('.lstat'); if (st) st.innerHTML = statLine(q, marketPhase()); const nc = document.querySelector('.notify'); if (nc) { const t = document.createElement('div'); t.innerHTML = notifyCard(); if (t.firstElementChild && t.firstElementChild.outerHTML !== nc.outerHTML) nc.replaceWith(t.firstElementChild); }
    const swap = (old, html) => { const t = document.createElement('div'); t.innerHTML = html; const nu = t.firstElementChild; if (old.outerHTML === nu.outerHTML) return; old.replaceWith(nu); if (vis(nu)) drawAllTL(nu); };
    el.querySelectorAll('.sec.my .qc').forEach(o => swap(o, myCard(o.dataset.k))); const idx = q.index || {}; el.querySelectorAll('.ix').forEach(o => { const c = o.dataset.k, x = c === 'TSE01' ? idx.t00 : idx.o00; if (x) swap(o, quoteCard(x, { index: true, code: c })); });
    el.querySelectorAll('.sec:not(.my) .qc').forEach(o => { const x = q.items.find(i => i.code === o.dataset.k); if (!x) return; const k = LGROUPS.map(g => g[0]).find(k => (x.kinds || []).includes(k) || (k === 'ext' && (x.kinds || []).includes('extopen'))); if (!k) return; const { ctx, flag } = ctxFor(x, k); swap(o, quoteCard(x, { ctx, flag })); });
  }
  // 展開／收合五檔與分時
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-five]'); if (!b) return; e.stopPropagation(); e.preventDefault(); const code = b.dataset.five; OPEN5.has(code) ? OPEN5.delete(code) : OPEN5.add(code);
    if (code === 'FUT') { const old = document.querySelector('#tab-live .qc-fut'); const html = futCard(); if (old && html) { const t = document.createElement('div'); t.innerHTML = html; const nu = t.firstElementChild; old.replaceWith(nu); drawAllTL(nu); } return; }
    patchLive(code);
  }, true);

  // ---------- 即時報價（Cloudflare Worker 中繼證交所報價，交易時段每 3 秒） ----------
  const LIVE = { url: 'https://tw-quotes.nickchen358.workers.dev', every: 3000, ok: null, at: '', ticks: {}, busy: false, busyAt: 0, timer: null, uni: null, miss: {}, flip: new Set(), fail: 0, stuck: 0 };
  async function universe() { if (LIVE.uni) return LIVE.uni; try { LIVE.uni = await getJSON('data/universe.json'); } catch (e) { LIVE.uni = {}; } return LIVE.uni; }
  function liveCodes() {
    const q = D.quotes || {}; const set = new Set(['TSE01', 'OTC01']);
    (q.items || []).forEach(x => set.add(x.code));
    MY.codes.forEach(c => set.add(c));
    j1Rows().forEach(x => set.add(x.code)); ((D.j1b_live || {}).exits || []).forEach(x => set.add(x.code));
    { const c = A.chart && A.chart.isOpen() && A.chart.K.code; if (c && c !== 'FUT' && !/^US:/.test(c)) set.add(c); } if (A.cmp && A.cmp.isOpen()) A.cmp.codes().forEach(c => { if (!/^US:/.test(c)) set.add(c); });
    return [...set];
  }
  function tlDayLabel(c) { const d = LIVE.td[c || 'TSE01']; return d && d !== tlKey().slice(3) ? fmtD8(d) + ' ' : ''; }
  function tlKey() { const t = tpeNow(); return `tl-${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}`; }
  // 當日參考價（昨收／除權息參考價）：盤中從證交所報價抓到就依「報價日期」記下來，收盤後（含跨過午夜）畫分時仍用同一個基準，不會變成當天收盤
  let REF = {};
  function loadRef() { try { REF = JSON.parse(localStorage.getItem('tlref') || '{}') || {}; const ds = Object.keys(REF).sort(); ds.slice(0, -2).forEach(d => delete REF[d]); } catch (e) { REF = {}; } }
  function noteRef(q) { if (!q) return; let ch = false; const put = (code, x) => { if (!x || !x.prev || !x.date) return; const d = ymd8(x.date).replace(/-/g, ''); REF[d] = REF[d] || {}; if (REF[d][code] !== x.prev) { REF[d][code] = x.prev; ch = true; } }; (q.items || []).forEach(x => put(x.code, x)); if (q.index) { put('TSE01', q.index.t00); put('OTC01', q.index.o00); } if (ch) { const ds = Object.keys(REF).sort(); ds.slice(0, -2).forEach(d => delete REF[d]); try { localStorage.setItem('tlref', JSON.stringify(REF)); } catch (e) {} } }
  loadRef();
  // 走勢一律綁日期：LIVE.td[代號]＝這串走勢是哪一天的。寫入前先 tkOpen(代號, 日期)：日期較新就清掉重來，較舊就不收。
  // 12/23 的錯：半夜開 app 時抓到前一天的走勢，卻用「今天」當鑰匙存起來，開盤後兩天就疊在一起畫成鋸齒
  LIVE.td = {};
  function tkOpen(code, date) { if (!date) return false; const c = LIVE.td[code]; if (c && date < c) return false; if (c !== date) { LIVE.ticks[code] = []; LIVE.td[code] = date; } return true; }
  function tkPurge() { const w = tlWantDay(); LIVE.tkWant = w; Object.keys(LIVE.ticks).forEach(c => { if (c === 'FUTN') return; if (!LIVE.td[c] || (w !== 'last' && LIVE.td[c] !== w)) { delete LIVE.ticks[c]; delete LIVE.td[c]; } }); }
  function loadTicks() { try { Object.keys(localStorage).forEach(k => { if (/^tl-/.test(k) || k === 'ticks2') localStorage.removeItem(k); }); const o = JSON.parse(localStorage.getItem('ticks3') || 'null'); if (o) { LIVE.ticks = o.t || {}; LIVE.td = o.d || {}; } const nd = localStorage.getItem('futn-d'); if (nd) LIVE.tlNightDate = nd; else delete LIVE.ticks.FUTN; } catch (e) {} tkPurge(); }
  // 畫圖、分價量一律從這裡拿走勢，不直接讀 LIVE.ticks。每筆＝[時間, 價, 累計量, 來源]，來源 1＝伺服器用買賣價估的、2＝鉅亨 1 分 K、沒有＝證交所成交
  // 12/23 的錯：13:25 起收盤集合競價沒有成交，買一賣一是失真的試撮掛單，伺服器取中間價存進來，圖上就衝出當天根本沒有的價位
  // 所以：估的在 13:25 之後、還沒開盤成交前都不收；超出當天最高最低的不收；其餘估價貼回上一筆成交價
  // 累計量：鉅亨和證交所各算各的增量，不能直接混著相減（以前會一段空白、一段暴衝，均價也跟著歪）
  function tks(code, bare) {
    const raw = (LIVE.ticks[code] || []).filter(t => isFinite(t[1]) && t[1] > 0); if (code === 'FUT' || code === 'FUTN' || code === 'TSE01' || code === 'OTC01') return raw;
    const x = ((D.quotes || {}).items || []).find(i => i.code === code), d8 = v => String(v || '').replace(/-/g, ''), same = x && x.date && d8(x.date) === LIVE.td[code], hi = same ? x.high : null, lo = same ? x.low : null;
    const out = []; let cum = 0, m0 = null, cn0 = 0, cnS = 0, p = null;
    raw.forEach(t => {
      const est = t[3] === 1, cn = t[3] === 2; if (t[0] < '09:00' || (est && (t[0] >= '13:25' || !t[2]))) return;
      if (hi && lo && (t[1] > hi + 1e-6 || t[1] < lo - 1e-6) && (est || (x.time || '') >= t[0])) return;
      let v = t[1]; if (est) v = p != null && Math.abs(p - v) <= tick(v, code) + 1e-6 ? p : toTick(v, code); p = v;
      if (cn) { const a = Math.max(0, (t[2] || 0) - cn0); cn0 = Math.max(cn0, t[2] || 0); cum += a; cnS += a; }
      else if (t[2] != null) { cum += m0 == null ? (t[0] < '09:02' ? Math.max(0, t[2] - cum) : 0) : Math.max(0, t[2] - m0 - cnS); m0 = Math.max(m0 || 0, t[2]); cnS = 0; }
      out.push([t[0], v, cum]);
    });
    // 收盤那一筆用正式收盤價
    if (!bare && same && !x.est && x.last > 0 && (x.time || '') >= '13:30' && out.length) { const L = out[out.length - 1]; const a = m0 != null && x.vol ? Math.max(0, x.vol - m0 - cnS) : 0; if (L[0] < '13:30') out.push(['13:30:00', x.last, cum + a]); else L[1] = x.last; }
    return out;
  }
  let tlSaved = 0;
  function saveTicks() { const now = Date.now(); if (now - tlSaved < 15000) return; tlSaved = now; try { localStorage.setItem('ticks3', JSON.stringify({ d: LIVE.td, t: LIVE.ticks })); } catch (e) { try { localStorage.removeItem('ticks3'); } catch (e2) {} } }
  let liveLast = 0;
  async function livePoll(force) {
    if (document.visibilityState !== 'visible' || (LIVE.busy && Date.now() - LIVE.busyAt < 12000)) return; // 超過 12 秒還沒回就當它斷了，重新來
    const open = marketPhase() === 'open';
    if (!force && Date.now() - liveLast < (!open ? 60000 : LIVE.fail >= 5 ? 9000 : 0)) return; // 非交易時段每 60 秒確認一次；連續失敗就放慢，恢復後自動加快
    const q = D.quotes = D.quotes || { index: {}, items: [] }; // 開盤前的報價檔讀不到也照樣抓即時
    liveLast = Date.now(); const my = LIVE.busy = LIVE.busyAt = Date.now(); let lack = [];
    try {
      const un = await universe(); await uniLoad();
      const all = liveCodes(), codes = all.filter(c => !isEsb(c)); await esbSeed(all.filter(isEsb)); const items = await pull(codes, un); if (my !== LIVE.busy) return;
      const got = new Set(items.filter(x => x.last != null || x.prev != null).map(x => x.code)); if (!got.size) throw new Error('empty');
      // 有要沒給的：先換另一個市場再問一次（上市櫃轉換），還是沒有就改問鉅亨
      codes.forEach(c => { if (got.has(c)) { delete LIVE.miss[c]; return; } const n = LIVE.miss[c] = (LIVE.miss[c] || 0) + 1; if (n % 2) LIVE.flip.has(c) ? LIVE.flip.delete(c) : LIVE.flip.add(c); if (n >= 2) lack.push(c); });
      items.forEach(it => applyQuote(it, open));
      const now = tpeNow(), sec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds(), td = tlKey().slice(3), ix = items.find(x => x.code === 'TSE01'); LIVE.at = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
      // 證交所有回、但內容停住：加權指數每 5 秒一定會動，超過 150 秒沒動就是來源卡住
      const its = ix && ix.time ? ix.time.split(':').reduce((a, b) => a * 60 + +b, 0) : 0; const stuck = open && sec > 32520 && sec < 48540 && (!ix || ix.date !== td || sec - its > 150);
      LIVE.stuck = stuck ? (LIVE.stuck || 0) + 1 : 0; LIVE.fail = 0; LIVE.ok = LIVE.stuck < 3;
      q.data_date = (items.find(i => i.date) || {}).date || q.data_date; if (open) { q.market_open = true; q.updated = `${tlKey().slice(3, 7)}-${tlKey().slice(7, 9)}-${tlKey().slice(9)} ${LIVE.at}`; }
      noteRef(q); if (open && LIVE.ok) radarFeed(items, false); if (LIVE.tkWant !== tlWantDay()) { tkPurge(); loadServerTicks(); } saveTicks();
      if (LIVE.stuck >= 3) backupQuotes(); else if (lack.length && open) backupQuotes(lack);
    } catch (e) { if (my !== LIVE.busy) return; LIVE.fail = (LIVE.fail || 0) + 1; if (LIVE.fail >= 2) LIVE.ok = false; if (LIVE.fail >= 2 || force) backupQuotes(); }
    finally { if (my === LIVE.busy) LIVE.busy = false; }
    patchLive(); patchPool(); renderHeader(); if (A.chart) A.chart.onQuote();
  }
  // 寫進報價表；比手上更舊的不蓋（兩個來源輪流時才不會倒退）
  function applyQuote(it, open) {
    if (!it.code) return; const q = D.quotes; fixQuote(it); if (it.last == null) return; q.index = q.index || {}; q.items = q.items || [];
    const t = it.code === 'TSE01' ? (q.index.t00 = q.index.t00 || { code: 't00', name: '加權指數' }) : it.code === 'OTC01' ? (q.index.o00 = q.index.o00 || { code: 'o00', name: '櫃買指數' }) : (q.items.find(x => x.code === it.code) || (q.items.push({ code: it.code, name: it.name || uniName(it.code), kinds: [] }), q.items[q.items.length - 1]));
    if (t.src === 'cnyes' && t.date && it.date && `${it.date}${it.time || ''}` < `${t.date}${t.time || ''}` && Date.now() - (LIVE.bk || 0) < 60000) return;
    const bid = it.bid || [], ask = it.ask || []; Object.assign(t, { last: it.last, est: it.est, chg: it.chg, chg_pct: it.pct, open: it.open, high: it.high, low: it.low, prev: it.prev, vol: it.vol, bid: bid[0] != null ? bid[0] : null, ask: ask[0] != null ? ask[0] : null, bid5: bid, ask5: ask, bidv5: it.bidv, askv5: it.askv, date: it.date, time: it.time, src: it.src || '' }); if (it.name && !t.name) t.name = it.name;
    if (open && it.time && !it.est && it.date === tlKey().slice(3) && tkOpen(it.code, it.date)) { const arr = LIVE.ticks[it.code] = LIVE.ticks[it.code] || [], L = arr[arr.length - 1]; if (!L || L[0] < it.time) { arr.push([it.time, it.last, it.vol]); if (arr.length > 2000) arr.shift(); } }
  }
  loadTicks();
  // 伺服器端每分鐘累積的整天分時（Worker Cron → KV）：打開 app 就先載回來，之後本機 3 秒一筆接著畫
  let tlServerDay = null;
  // 顯示哪一天的分時：交易時段＝今天（本機 3 秒累積＋伺服器 1 分鐘）；非交易時段＝最近一個交易日（伺服器）
  // 交易日 08:00 起清掉前一天的分時、改顯示今天（開盤前是空的，台指期夜盤仍顯示昨晚到 08:45 換日盤）；其他時間顯示最近一個交易日
  function tlWantDay() { const t = tpeNow(); const hm = t.getHours() * 60 + t.getMinutes(); return (FORCE_LIVE || (isTradingDay(t) && hm >= 8 * 60 + 30)) ? tlKey().slice(3) : 'last'; } // 當日走勢只在交易日 08:30 重置，之後到隔天 08:30 前都維持當天的畫面
  async function loadServerTicks() {
    const want = tlWantDay();
    if (LIVE.tkWant !== want) tkPurge();
    if (tlServerDay !== want) LIVE.tlLoaded = new Set();
    if (tlServerDay === want && liveCodes().every(c => LIVE.tlLoaded && LIVE.tlLoaded.has(c))) return;
    try {
      const codes = liveCodes().concat(['FUT', 'FUTN']);
      let j = null;
      try { const r = await fetch(`${LIVE.url}/tl?date=${want}&codes=${codes.join(',')}`, { cache: 'no-store' }); if (r.ok) j = await r.json(); } catch (e) {}
      const hasTicks = o => !!o && Object.keys(o).some(k => !k.startsWith('_') && Array.isArray(o[k]) && o[k].length);
      if (!hasTicks(j)) j = j && Array.isArray(j.FUTN) ? j : null; // 沒有就讓 cnFill 向鉅亨補（以前會退回一份十月的舊備份，畫出過期的走勢）
      if (!j) return;
      tlServerDay = want; LIVE.tlDay = want; const jd = j._date || (want === 'last' ? null : want); const qd = (((D.quotes || {}).index || {}).t00 || {}).date; (LIVE.tlLoaded = LIVE.tlLoaded || new Set()); codes.forEach(c => LIVE.tlLoaded.add(c));
      Object.keys(j).filter(k => !k.startsWith('_')).forEach(code => { if (code === 'FUTN') { nightPut(j._nightDate || null, j.FUTN); return; } if (!(j[code] || []).length || (want !== 'last' && jd !== want) || (want === 'last' && qd && jd < qd) || !tkOpen(code, jd)) return; const m = new Map(); (LIVE.ticks[code] || []).forEach(t => m.set(t[0], t)); (j[code] || []).forEach(t => { if (!m.has(t[0])) m.set(t[0], t); }); const key = t => (code === 'FUTN' && t < '12') ? '2' + t : '1' + t; LIVE.ticks[code] = [...m.values()].sort((a, b) => key(a[0]) < key(b[0]) ? -1 : 1); }); // 夜盤跨午夜：凌晨排在後面
      tlSaved = 0; saveTicks();
      if (!$('#tab-live').hidden) drawAllTL($('#tab-live'));
      if (A.chart) A.chart.onTicks(); if (A.cmp) A.cmp.onTicks();
    } catch (e) {}
  }
  setTimeout(loadServerTicks, 800);
  // 台指期分時：伺服器每 1–2 分鐘累積一筆，app 開著時每 60 秒把伺服器的補進來（本機 3／10 秒一筆只在 app 開著時才有，夜盤常是零星幾筆）
  function nightWant() { const d = tpeNow(); const hm = d.getHours() * 60 + d.getMinutes(); if (!(d.getDay() >= 1 && d.getDay() <= 5 && hm >= 15 * 60)) { do { d.setDate(d.getDate() - 1); } while (d.getDay() === 0 || d.getDay() === 6); } return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; } // 現在該是哪一節夜盤（以開始那天表示）
  function nightSet(date) { LIVE.tlNightDate = date || null; try { localStorage.setItem('futn-d', date || ''); } catch (e) {} }
  // 夜盤分時進來時一定帶著「哪一天開始的那一節」：同一節才合併，比手上新就整批換掉，比手上舊就丟掉（之前會把上一節和這一節混在一起畫成鋸齒）
  function nightPut(date, rows) {
    if (!rows || !rows.length) return false;
    const cur = LIVE.tlNightDate || null; const have = (LIVE.ticks.FUTN || []).length;
    if (have && !date) return false;
    if (have && cur && date < cur) return false;
    if (have && date !== cur) LIVE.ticks.FUTN = [];
    const n0 = (LIVE.ticks.FUTN || []).length; mergeTicks('FUTN', rows); nightSet(date);
    return (LIVE.ticks.FUTN || []).length !== n0 || date !== cur;
  }
  function mergeTicks(code, rows) { const m = new Map(); (LIVE.ticks[code] || []).forEach(t => m.set(t[0], t)); (rows || []).forEach(t => { if (!m.has(t[0])) m.set(t[0], t); }); const key = t => (code === 'FUTN' && t < '12') ? '2' + t : '1' + t; LIVE.ticks[code] = [...m.values()].sort((a, b) => key(a[0]) < key(b[0]) ? -1 : 1); }
  // 日盤分時在夜盤時段用收盤後存的檔補上（鉅亨只給目前這一節）
  async function refreshFutTicks() {
    if (document.visibilityState !== 'visible' || futSession() !== 'night') return;
    try { const sd = tpeNow().getHours() < 12 ? (LIVE.tlNightDate || null) : tlKey().slice(3), fd = await futDayFile(sd); if (fd && fd.ticks && fd.ticks.length && tkOpen('FUT', sd)) { const n0 = (LIVE.ticks.FUT || []).length; mergeTicks('FUT', fd.ticks); if ((LIVE.ticks.FUT || []).length !== n0) { saveTicks(); if (A.chart) A.chart.onTicks('FUT'); } } } catch (e) {}
  }
  setInterval(refreshFutTicks, 60000); setTimeout(refreshFutTicks, 3000);
  setInterval(() => { if (document.visibilityState === 'visible') loadServerTicks(); }, 120000); // 盤中每 2 分鐘補一次（別台裝置開著時也能同步）
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { tlServerDay = null; loadServerTicks(); } });
  setInterval(livePoll, LIVE.every);
  { let t = 0; window.addEventListener('scroll', () => { if (t) return; t = setTimeout(() => { t = 0; if (!$('#tab-live').hidden) drawAllTL($('#tab-live')); }, 250); }, { passive: true }); } // 捲到哪、走勢小圖就補到哪
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') livePoll(true); });
  setTimeout(() => livePoll(true), 1500);
  setTimeout(() => { FUT.at = 0; futPoll(); }, 1200);
  // ---------- 推播通知（Web Push；訂閱資料存在 Worker 的 KV） ----------
  const PUSH = { prefs: { stop: true, buy: true, close: true, morning: true }, state: 'unknown', msg: '' };
  try { const p = JSON.parse(localStorage.getItem('push-prefs') || 'null'); if (p) Object.assign(PUSH.prefs, p); } catch (e) {}
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent);
  function pushSupported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
  async function swReg(ms) { const reg = await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), ms || 4000))]); return reg || (await navigator.serviceWorker.getRegistration()); }
  async function pushSub() { try { const reg = await swReg(); return reg ? await reg.pushManager.getSubscription() : null; } catch (e) { return null; } }
  async function pushInit() {
    if (!pushSupported()) { PUSH.state = isIOS() && !standalone() ? 'needinstall' : 'unsupported'; return; }
    if (Notification.permission === 'denied') { PUSH.state = 'denied'; return; }
    const sub = await pushSub();
    PUSH.state = sub ? 'on' : 'off';
    if (sub) { try { const k = 'push-synced'; const today = tlKey().slice(3); if (localStorage.getItem(k) !== today) { await pushSend('/sub', { sub: sub.toJSON(), prefs: PUSH.prefs }); localStorage.setItem(k, today); } } catch (e) {} }
  }
  async function pushSend(path, body) { const r = await fetch(LIVE.url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.status); return j; }
  function u8(b64) { const s = (b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/'); const raw = atob(s); return Uint8Array.from(raw, c => c.charCodeAt(0)); }
  async function pushEnable() {
    PUSH.msg = ''; 
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { PUSH.state = perm === 'denied' ? 'denied' : 'off'; PUSH.msg = '沒有取得通知權限。'; return; }
      const reg = await swReg(8000); if (!reg) throw new Error('離線快取尚未就緒，請重新整理後再試');
      const { publicKey } = await (await fetch(LIVE.url + '/vapid')).json();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(publicKey) });
      await pushSend('/sub', { sub: sub.toJSON(), prefs: PUSH.prefs });
      try { localStorage.setItem('push-synced', tlKey().slice(3)); } catch (e) {}
      PUSH.state = 'on'; PUSH.msg = '已開啟。按「測試」確認手機收得到。';
    } catch (e) { PUSH.msg = '開啟失敗：' + (e.message || e); }
  }
  async function pushDisable() {
    try { const sub = await pushSub(); if (sub) { await pushSend('/unsub', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); } } catch (e) {}
    PUSH.state = 'off'; PUSH.msg = '已關閉。';
  }
  async function pushTest() { try { const sub = await pushSub(); if (!sub) throw new Error('尚未開啟'); await pushSend('/test', { endpoint: sub.endpoint }); PUSH.msg = '已送出測試通知，幾秒內應該會跳出來。'; } catch (e) { PUSH.msg = '測試失敗：' + (e.message || e); } }
  async function pushPrefs(k, v) { PUSH.prefs[k] = v; try { localStorage.setItem('push-prefs', JSON.stringify(PUSH.prefs)); } catch (e) {} const sub = await pushSub(); if (sub) pushSend('/sub', { sub: sub.toJSON(), prefs: PUSH.prefs }).catch(() => {}); }
  function notifyCard() {
    const st = PUSH.state;
    const row = (k, label, desc) => `<label class="pref"><input type="checkbox" data-pref="${k}" ${PUSH.prefs[k] ? 'checked' : ''}><span><b>${label}</b><small>${desc}</small></span></label>`;
    let body = '';
    if (st === 'needinstall') body = `<p class="note">iPhone 要先把 app 加到主畫面（Safari 分享鈕 → 加入主畫面），再從主畫面打開才能開啟通知。</p>`;
    else if (st === 'unsupported') body = `<p class="note">這個瀏覽器不支援推播通知。</p>`;
    else if (st === 'denied') body = `<p class="note">通知權限被拒絕了。到手機「設定 → 通知 → 選股晨報」打開後，重新開啟 app。</p>`;
    else if (st === 'unknown') body = `<p class="note">檢查中…</p>`;
    else body = `<div class="prefs">${row('stop', '出場線提醒', '持股跌破或接近出場線（2% 內）；出場線＝超級趨勢線，在進場價上方時是鎖利')}${row('buy', '可買提醒', '今日新增股回到可買入上限以下／開盤超過上限')}${row('close', '收盤摘要', '13:31 加權、持股與新增股的狀態')}${row('morning', '晨報出刊', '早上晨報產出時通知')}</div>
      <div class="btnrow">${st === 'on' ? `<button type="button" class="btn" data-push="test">測試</button><button type="button" class="btn ghost" data-push="off">關閉通知</button>` : `<button type="button" class="btn" data-push="on">開啟通知</button>`}</div>`;
    return `<details class="notify sec plain" ${(st !== 'on' && st !== 'unknown') || PUSH.msg ? 'open' : ''}><summary><h2>盤中提醒 <span class="cnt">${st === 'on' ? '已開啟' : st === 'off' ? '未開啟' : ''}</span></h2></summary><div class="body">${body}${PUSH.msg ? `<p class="note pmsg">${esc(PUSH.msg)}</p>` : ''}<p class="note">通知由伺服器每分鐘依證交所報價判斷，不用開著 app；每檔每天同一種提醒只送一次。技術面提醒，不是買賣指令。</p></div></details>`;
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-push]'); if (!b) return;
    e.preventDefault(); b.disabled = true;
    if (b.dataset.push === 'on') await pushEnable(); else if (b.dataset.push === 'off') await pushDisable(); else await pushTest();
    patchLive();
  });
  document.addEventListener('change', e => { const c = e.target.closest('[data-pref]'); if (c) pushPrefs(c.dataset.pref, c.checked); });
  pushInit().then(() => { if (!$('#tab-live').hidden && D.quotes) patchLive(); });
  function ctxFor(x, kind) {
      const last = x.last; let ctx = '', flag = '';
      if (kind === 'new' || kind === 'i1new') {
        const cap = x[kind + '_cap'], stop = x[kind + '_stop'];
        if (cap != null && last != null) {
          const d = (last / cap - 1) * 100;
          if (last <= cap) { ctx = `上限 ${fmtP(cap)}，低 ${(-d).toFixed(1)}%`; flag = '<span class="lflag ok">可買</span>'; }
          else { ctx = `上限 ${fmtP(cap)}，高 ${d.toFixed(1)}%`; flag = '<span class="lflag over">超過上限</span>'; }
        } else if (cap != null) ctx = `上限 ${fmt(cap)}`;
        if (stop != null) ctx += `<i>出場線 ${fmt(stop)}</i>`;
      } else if (kind === 'ext' || kind === 'extopen') {
        if (x.extopen_entry != null && last != null) ctx = `模擬進場 ${fmt(x.extopen_entry)} → <b class="${cls(last / x.extopen_entry - 1)}">${pct((last / x.extopen_entry - 1) * 100)}</b>`;
        else if (x.ext_close != null) ctx = `昨收 ${fmt(x.ext_close)}`;
      } else if (kind === 'exit') {
        ctx = `晨報出場 ${fmt(x.exit_exit)}（${pct(x.exit_ret)}）`;
      } else {
        const stop = x[kind + '_stop'], entry = x[kind + '_entry'];
        if (entry != null && last != null) ctx = `進場 ${fmt(entry)} → <b class="${cls(last / entry - 1)}">${pct((last / entry - 1) * 100)}</b>`;
        if (stop != null && last != null) {
          const d = (last / stop - 1) * 100;
          ctx += `<i>出場線 ${fmtP(stop)}，還有 ${d.toFixed(1)}%</i>`;
          if (last < stop) flag = '<span class="lflag over">跌破出場線</span>';
          else if (d < 2) flag = '<span class="lflag warn">接近出場線</span>';
        }
      }
      return { ctx, flag };
  }
  function fmtD8(d) { return d && d.length === 8 ? `${+d.slice(4, 6)}/${+d.slice(6)}` : (d || ''); }
  // 報價檔（GitHub 定時存的，可能是幾小時前）只提供名單與底稿；手上已經有更新的報價就留著，不能被它蓋回舊價
  function mergeQuotes(file) {
    const old = D.quotes; if (!file) return old || null; if (!old) return file; const nw = (a, b) => a && a.last != null && a.date && (!b || !b.date || `${a.date}${a.time || ''}` > `${b.date}${b.time || ''}`); const out = Object.assign({}, file, { index: Object.assign({}, file.index), items: (file.items || []).slice() });
    ['t00', 'o00'].forEach(k => { const a = old.index && old.index[k]; if (nw(a, out.index[k])) { out.index[k] = a; out.updated = old.updated; out.data_date = old.data_date; out.market_open = old.market_open; } });
    (old.items || []).forEach(a => { const i = out.items.findIndex(x => x.code === a.code); if (i < 0) out.items.push(Object.assign({}, a, { kinds: [] })); else if (nw(a, out.items[i])) out.items[i] = Object.assign({}, a, { kinds: out.items[i].kinds, name: out.items[i].name || a.name }); }); return out;
  }
  // 自動更新：連不上即時報價時每 60 秒看一次 quotes.json
  setInterval(() => {
    if (document.visibilityState !== 'visible' || marketPhase() !== 'open' || LIVE.ok) return;
    fetch(`data/quotes.json?t=${Date.now()}`, { cache: 'reload' }).then(r => r.ok ? r.json() : null).then(j => { if (j) { D.quotes = mergeQuotes(j); noteRef(D.quotes); patchLive(); if (A.chart) A.chart.onQuote(); } }).catch(() => {});
  }, 60000);

  // 搜尋（股票池清單從 kl/index.json 取）
  let KL = null;
  async function klIndex() {
    if (KL) return KL;
    try { const r = await fetch(`data/kl/index.json?t=${Math.floor(Date.now() / 300000)}`); KL = r.ok ? (await r.json()).items : []; } catch (e) { KL = []; } // 帶 5 分鐘一變的 query，避免瀏覽器 HTTP 快取拿到舊清單（10/29 加 ETF 後搜不到）
    return KL;
  }
  // ---------- 持股 ----------
  function renderPool() {
    const el = $('#tab-pool');
    const p = D.pool || {}, J = D.j1b_live;
    const pos = p.positions || [], closed = (p.closed || []).slice().reverse();
    const s = (D.pool_out || {}).summary || {};
    let h = '';
    const jr = j1Rows(), js = (J && J.stats) || {};
    h += `<section class="sec support"><h2>J1b 持股<span class="cnt">${jr.filter(x => x.status !== 'pending').length}／${(J && J.params && J.params.pool_max) || 10} 檔${jr.some(x => x.status === 'pending') ? '・今日可買 ' + jr.filter(x => x.status === 'pending').length : ''}</span></h2><div class="body">
      ${jr.length ? jr.map(posrow).join('') : '<p class="empty">目前沒有 J1b 持股</p>'}
      ${J && (J.exits || []).length ? `<p class="note">今天開盤賣出：${J.exits.map(x => `${esc(x.code)} ${esc(x.name)}（${x.exit_sig && x.exit_sig.why === 'hard' ? '強制停損' : '跌破出場線'}）`).join('、')}</p>` : ''}
      <p class="note pool-note">${poolNote()}</p></div></section>`;
    if (J) {
      const jc = J.closed || [], jeq = (J.curve || []).map(([d, v]) => ({ date: d, eq: v }));
      h += `<section class="sec plain"><h2>J1b 績效<span class="cnt">${md(js.start)} 起・正式帳本</span></h2><div class="body">
        <div class="stats">
          <div><span class="k">累積</span><span class="v ${cls(js.cum)}">${pct(js.cum)}</span></div>
          <div><span class="k">同期 0050</span><span class="v ${cls(js.bench)}">${pct(js.bench)}</span></div>
          <div><span class="k">已出場</span><span class="v">${js.closed || 0} 筆</span></div>
          <div><span class="k">平均每筆</span><span class="v ${cls(js.avg)}">${pct(js.avg)}</span></div>
          <div><span class="k">勝率</span><span class="v">${js.hit == null ? '—' : js.hit + '%'}</span></div>
        </div>${spark(jeq)}
        ${jc.length ? `<details style="margin-top:8px"><summary>已出場<span class="am">${jc.length} 筆</span></summary>${jc.map(x => `<div class="stock" data-k="${esc(x.code)}"><span class="code">${esc(x.code)}</span><span class="name">${esc(x.name)}</span><span class="num ${cls(x.ret)}">${pct(x.ret)}</span><span class="sub">${esc(jtag(x.tag))}・${md(x.entry_date)} ${fmt(x.entry)} → ${md(x.exit_date)} ${fmt(x.exit)}・${x.days} 天・${x.why === 'hard' ? '強制停損' : '跌破出場線'}</span></div>`).join('')}</details>` : ''}
        <p class="note">依每檔「建議占資金」配置、扣手續費與證交稅；11/23 晨報起從空手開始記錄，只計晨報實際公布過的新增。</p></div></section>`;
    }
    if (pos.length) h += `<section class="sec plain"><h2>舊 W4 持股<span class="cnt">${pos.length} 檔・停止新增</span></h2><div class="body">
      ${pos.map(posrow).join('')}</div></section>`;
    const eq = p.equity || [];
    const last = eq.length ? (eq[eq.length - 1].eq - 1) * 100 : null;
    if (eq.length) h += `<section class="sec plain"><h2>舊 W4 觀察池績效<span class="cnt">${md(p.start)} 起</span></h2><div class="body">
      <div class="stats">
        <div><span class="k">累積</span><span class="v ${cls(last)}">${pct(last)}</span></div>
        <div><span class="k">同期 0050</span><span class="v ${cls(s.bench)}">${pct(s.bench)}</span></div>
        <div><span class="k">已結算</span><span class="v">${closed.length} 筆</span></div>
        <div><span class="k">平均每筆</span><span class="v ${cls(s.avg)}">${pct(s.avg)}</span></div>
        <div><span class="k">勝率</span><span class="v">${s.hit == null ? '—' : s.hit + '%'}</span></div>
        <div><span class="k">跌破出場線</span><span class="v">${s.stop_rate == null ? '—' : s.stop_rate + '%'}</span></div>
      </div>${spark(eq)}</div></section>`;
    if (closed.length) h += `<section class="sec down"><h2>舊 W4 已結算<span class="cnt">${closed.length} 筆</span></h2><div class="body">${closed.length ? closed.map(x => `
      <div class="stock" data-k="${esc(x.code)}"><span class="code">${esc(x.code)}</span><span class="name">${esc(x.name)}</span><span class="num ${cls(x.ret)}">${pct(x.ret)}</span>
      <span class="sub">${grp(x.group)}・${md(x.entry_date)} ${fmt(x.entry)} → ${md(x.exit_date)} ${fmt(x.exit)}・${x.days} 天・${esc(why(x.why))}</span></div>`).join('') : '<p class="empty">尚無結算</p>'}</div></section>`;
    el.innerHTML = h;
  }
  // 今天的即時報價（只在交易日、證交所回的是今天的成交時才算；開盤前與休市日回 null，改用資料日收盤）
  function liveQ(code) {
    const q = D.quotes; if (!q || !q.items) return null;
    const x = q.items.find(i => i.code === code); if (!x || x.last == null || !x.date) return null;
    const t = tpeNow(); const today = `${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}`;
    return x.date === today ? x : null;
  }
  // 出場尺：把出場線、進場價、現價畫在同一把尺上，一眼看離出場多遠、鎖住多少
  function ruler(stop, entry, last, cap) {
    const v = [stop, entry, last, cap].filter(x => x != null && x > 0); if (v.length < 2) return ''; let lo = Math.min(...v), hi = Math.max(...v); const p = (hi - lo) * .06 || hi * .01; lo -= p; hi += p; const X = x => ((x - lo) / (hi - lo) * 100).toFixed(2); const seg = (a, b, c) => `<i class="${c}" style="left:${X(Math.min(a, b))}%;width:${(Math.abs(b - a) / (hi - lo) * 100).toFixed(2)}%"></i>`;
    return `<div class="ruler">${stop && last ? seg(stop, last, last >= stop ? 'room' : 'broke') : ''}${entry && last ? seg(entry, last, last >= entry ? 'gain' : 'loss') : ''}${stop ? `<u class="k-stop" style="left:${X(stop)}%"></u>` : ''}${cap ? `<u class="k-cap" style="left:${X(cap)}%"></u>` : ''}${entry ? `<u class="k-in" style="left:${X(entry)}%"></u>` : ''}${last ? `<u class="k-now" style="left:${X(last)}%"></u>` : ''}</div>`;
  }
  function posrow(x, brief) {
    const pend = x.status === 'pending', lq = liveQ(x.code), last = lq ? lq.last : x.last != null ? x.last : x.ref, xs = lq ? exStop(x.code, x.stop_now) : { stop: x.stop_now, cash: 0 }, stop0 = xs.stop, ret = lq && x.entry ? (last / x.entry - 1) * 100 : x.ret, dist = last && stop0 ? (last / stop0 - 1) * 100 : x.stop_dist; const day = lq && lq.chg_pct != null ? lq.chg_pct : null; const hurt = !pend && dist != null && dist < 0, near = !pend && dist != null && dist >= 0 && dist < 2;
    return `<div class="posrow${brief === true ? ' brief' : ''}" data-k="${esc(x.code)}"><div class="hd"><span class="name">${esc(x.name)}<i>${esc(x.code)}</i></span>${hurt ? '<em class="flag bad">跌破出場線</em>' : near ? '<em class="flag warn">快到出場線</em>' : ''}<span class="px">${fmtP(last)}${day != null ? `<small class="${cls(day)}">今天 ${pct(day, 1)}</small>` : ''}</span><span class="ret ${pend ? '' : cls(ret)}">${pend ? '待買' : pct(ret, 1)}</span></div>
      ${ruler(stop0, pend ? null : x.entry, last, pend ? x.cap : null)}
      <div class="meta"><span>出場線 <b>${fmtP(stop0)}</b>${xs.cash ? `（已扣息 ${fmtP(xs.cash)}）` : ''}${dist != null ? `，${dist >= 0 ? `還有 ${dist.toFixed(1)}%` : `低 ${(-dist).toFixed(1)}%`}` : ''}</span>${pend ? `<span>上限 <b>${fmtP(x.cap)}</b></span>` : `<span>進場 <b>${fmtP(x.entry)}</b></span>`}${brief === true ? '' : `<span>${esc(exitTag(x.stop_now, pend ? x.ref : x.entry))}</span><span>${md(x.entry_date)} 入選${pend ? '' : `，抱 ${x.days}${OLDG.includes(x.group) ? '／20' : ''} 天`}</span><span>${esc(x.group)}${x.sector ? '，' + esc(x.sector) : ''}</span>`}</div>${brief === true ? (flags(x.code).length ? `<div class="fls">${ftags(x.code, 3)}</div>` : '') : flags(x.code).map(f => `<p class="flp s${f.s}">${ftag(f)}${esc(f.x)}</p>`).join('')}</div>`;
  }
  // 盤中每次拿到新報價就把持股列換成最新值（只換列，不重畫整頁，捲動位置不動）
  function patchPool() {
    if (!D.pool) return; const all = j1Rows().concat(D.pool.positions || []); [['#tab-pool', false], ['#tab-today', true]].forEach(([sel, brief]) => { const el = $(sel); if (!el || el.hidden) return; el.querySelectorAll('.posrow').forEach(old => { const x = all.find(q => q.code === old.dataset.k); if (!x) return; const t = document.createElement('div'); t.innerHTML = posrow(x, brief); if (t.firstElementChild.outerHTML !== old.outerHTML) old.replaceWith(t.firstElementChild); }); });
    const n = $('#tab-pool .pool-note'); if (n) n.textContent = poolNote();
  }
  function poolNote() { return (D.quotes && D.quotes.market_open && marketPhase() === 'open' ? '盤中損益以即時報價計算（約 5 秒延遲），收盤後改為收盤價。' : '損益以資料日收盤計算。') + '出場線只升不降：在進場價之上時是鎖住獲利的移動停利，之下才是停損；另有虧損逾 10% 的強制停損，都是收盤跌破、隔天開盤賣。J1b 的出場線＝進場後最高收盤 − 3 倍 ATR；舊 W4 持股的出場線是超級趨勢線。'; }
  function spark(eq) {
    if (!eq || eq.length < 2) return '';
    const v = eq.map(e => e.eq), lo = Math.min(...v, 1), hi = Math.max(...v, 1);
    const W = 600, H = 60, pad = 4;
    const X = i => pad + i * (W - 2 * pad) / (v.length - 1), Y = y => H - pad - (y - lo) / ((hi - lo) || 1) * (H - 2 * pad);
    const d = v.map((y, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(y).toFixed(1)).join(' ');
    const base = Y(1).toFixed(1);
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="觀察池權益曲線">
      <line x1="0" x2="${W}" y1="${base}" y2="${base}" stroke="var(--line)" stroke-dasharray="4 4"/>
      <path d="${d}" stroke="${v[v.length - 1] >= 1 ? 'var(--up)' : 'var(--down)'}"/></svg>
      <p class="note" style="margin-top:2px">${md(eq[0].date)} → ${md(eq[eq.length - 1].date)}，虛線為起點（每檔固定資金、已扣成本）</p>`;
  }

  // ---------- 歷史 ----------
  function renderHistory() {
    const el = $('#tab-history');
    const arch = D.archive || [], hist = D.history || [];
    let h = '';
    h += `<section class="sec plain"><h2>歷史晨報<span class="cnt">保留最近 60 份</span></h2><div class="body">
      ${arch.length ? `<ul class="arch">${arch.map((a, i) => { const short = s => (s || '').replace(/^\d{4}\/0?/, '').replace(/\/0?/, '/'); return `<li><a href="archive/${esc(a.file_date)}.pdf" data-pdf="${esc(a.report_date)} 晨報（資料日 ${esc(a.data_date)}）" data-date="${esc(a.file_date)}" ${i ? 'data-hist' : ''}>${esc(short(a.report_date))}</a>${i ? '' : '<span class="today">今日</span>'}<span class="am">資料日 ${esc(short(a.data_date).replace(/（.）/, ''))}・${a.n} 檔</span></li>`; }).join('')}</ul>` : '<p class="empty">尚無歸檔</p>'}
      <p class="note">點日期看當天 PDF。</p></div></section>`;
    const byDate = {};
    hist.forEach(x => { (byDate[x.date] = byDate[x.date] || []).push(x); });
    const dates = Object.keys(byDate).sort().reverse();
    h += `<section class="sec plain"><h2>歷史入選<span class="cnt">${hist.length} 筆</span></h2><div class="body">
      ${dates.map((d, i) => `<details ${i < 2 ? 'open' : ''}><summary>${md(d)}（資料日）<span class="am">${byDate[d].length} 檔</span></summary>
        ${byDate[d].map(x => `<div class="stock" data-k="${esc(x.code)}"><span class="code">${esc(x.code)}</span><span class="name">${esc(x.name)}</span><span class="num">${fmt(x.entry)}</span><span class="sub">${esc(x.sector || '')}・${grp(x.group)}${x.ver ? '・第 ' + x.ver + ' 版' : ''}</span></div>`).join('')}
      </details>`).join('')}</div></section>`;
    el.innerHTML = h;
  }

  // ---------- 測試 ----------
  function renderLab() {
    const el = $('#tab-lab');
    const i1 = D.i1, ext = D.ext;
    let h = `<p class="note" style="margin:0">這一頁是「只記錄」的測試與參考名單，不是建議買的名單。11/23 起晨報的主要模型是 J1b（見「今日」與「持股」）；下面的 J1b 紙上模型是接續 2018 年回測的部位，用來對照。</p>`;
    const j1 = D.j1b;
    if (j1) {
      const st = j1.stats || {}, g = j1.gate || {};
      const tagOf = x => x.tag ? `<i class="jtag ${x.tag === 'I1' ? 'a' : 'b'}">${esc(x.tag)}</i>` : '';
      const row = x => `<div class="stock" data-k="${esc(x.code)}"><span class="code">${esc(x.code)}</span><span class="name">${esc(x.name)}${tagOf(x)}</span><span class="num ${cls(x.ret)}">${x.ret != null ? pct(x.ret) : ''}</span>
        <span class="sub">${x.exit_date ? `${md(x.entry_date)} → ${md(x.exit_date)}・${x.days} 天・${x.why === 'hard' ? '強制停損' : '跌破出場線'}` : `${x.ref != null ? `參考 ${fmt(x.ref)}` : x.entry != null ? `進場 ${fmt(x.entry)}` : ''}${x.cap != null ? `・上限 ${fmt(x.cap)}` : ''}${x.last != null && x.ref == null ? ` → ${fmt(x.last)}` : ''}${x.stop_now != null ? `・出場線 ${fmt(x.stop_now)}` : ''}${x.w != null ? `・權重 ${(x.w * 100).toFixed(0)}%` : ''}${x.days != null ? `・${x.days} 天` : ''}`}</span></div>`;
      h += `<section class="sec w4"><h2>J1b 紙上模型<span class="cnt">接續回測的部位・資料日 ${md(j1.date)}</span></h2><div class="body">
        <p class="note" style="margin-top:0"><b>目前模式：${esc(j1.mode || '')}</b>。加權 ${fmt(g.close)}、季線 ${fmt(g.ma60)}、5 日線 ${fmt(g.ma5)}；近 10 日對月線乖離最低 ${pct(g.minb, 1)}（低於 −7% 且站上 5 日線才開閘門）。</p>
        <h3>今日新增<span class="cnt">隔天依上限買</span></h3>${(j1.new || []).length ? j1.new.map(row).join('') : '<p class="empty">無</p>'}
        ${(j1.exits || []).length ? `<h3 style="margin-top:10px">今日出場<span class="cnt">隔天開盤賣</span></h3>${j1.exits.map(row).join('')}` : ''}
        <h3 style="margin-top:10px">模擬持股<span class="cnt">${(j1.holding || []).length} 檔・占資金 ${st.expo != null ? st.expo : '—'}%</span></h3>${(j1.holding || []).length ? j1.holding.map(row).join('') : '<p class="empty">無</p>'}
        <div class="stats" style="margin-top:10px">
          <div><span class="k">${md(st.start)} 起累積</span><span class="v ${cls(st.cum)}">${pct(st.cum)}</span></div>
          <div><span class="k">同期 0050</span><span class="v ${cls(st.bench)}">${pct(st.bench)}</span></div>
          <div><span class="k">已結算</span><span class="v">${st.closed || 0} 筆</span></div></div>
        ${(j1.closed || []).length ? `<details style="margin-top:8px"><summary>最近結算的 ${j1.closed.length} 筆（含追蹤前的回測）</summary>${j1.closed.map(row).join('')}</details>` : ''}
        ${j1.backtest ? `<p class="note">${esc(j1.backtest)}</p>` : ''}
        <p class="note">持股是接續回測的部位（不是從空手開始），${md(st.start)} 起紙上追蹤；每晚更新。晨報實際公布的 J1b 新增與持股以「今日」「持股」分頁為準。</p></div></section>`;
    }
    if (i1) {
      const st = i1.stats || {};
      const row = x => `<div class="stock" data-k="${esc(x.code)}"><span class="code">${esc(x.code)}</span><span class="name">${esc(x.name)}</span><span class="num ${cls(x.ret)}">${x.ret != null ? pct(x.ret) : ''}</span>
        <span class="sub">${x.entry != null ? `進場 ${fmt(x.entry)}` : ''}${x.cap != null ? `・上限 ${fmt(x.cap)}` : ''}${x.stop_now != null ? `・出場線 ${fmt(x.stop_now)}` : ''}${x.w != null ? `・權重 ${(x.w * 100).toFixed(0)}%` : ''}${x.days != null ? `・${x.days} 天` : ''}</span></div>`;
      h += `<section class="sec i1"><h2>I1 測試名單<span class="cnt">評分選股＋移動出場線</span></h2><div class="body">
        <h3>今日新增${i1.bull === false ? '<span class="cnt">大盤非多頭，不新增</span>' : ''}</h3>${(i1.new || []).length ? i1.new.map(row).join('') : '<p class="empty">無</p>'}
        ${(i1.exits || []).length ? `<h3 style="margin-top:10px">今日出場</h3>${i1.exits.map(row).join('')}` : ''}
        <h3 style="margin-top:10px">模擬持股<span class="cnt">${(i1.holding || []).length} 檔</span></h3>${(i1.holding || []).length ? i1.holding.map(row).join('') : '<p class="empty">無</p>'}
        <div class="stats" style="margin-top:10px">
          <div><span class="k">累積</span><span class="v ${cls(st.cum)}">${pct(st.cum)}</span></div>
          <div><span class="k">同期 0050</span><span class="v ${cls(st.bench)}">${pct(st.bench)}</span></div>
          <div><span class="k">已結算</span><span class="v">${st.closed || 0} 筆</span></div></div>
        ${(i1.top || []).length ? `<details style="margin-top:8px"><summary>今日評分前 ${i1.top.length} 名</summary>${i1.top.map(t => `<div class="stock" data-k="${esc(t.code)}"><span class="code">${esc(t.code)}</span><span class="name">${esc(t.name)}</span><span class="num">${fmt(t.close)}</span><span class="sub">評分 ${t.score}・ADX ${t.adx}・120 日 ${pct(t.ret120, 1)}</span></div>`).join('')}</details>` : ''}
        ${i1.backtest ? `<p class="note">${esc(i1.backtest)}</p>` : ''}
        <p class="note">${md(st.start)} 起紙上追蹤一個月，之後再決定是否納入。</p></div></section>`;
    }
    if (ext) {
      const st = ext.stats || {};
      h += `<section class="sec strong"><h2>趨勢延續觀察<span class="cnt">測試中</span></h2><div class="body">
        ${(ext.list || []).length ? ext.list.map(x => `<div class="stock" data-k="${esc(x.code)}"><span class="code">${esc(x.code)}</span><span class="name">${esc(x.name)}</span><span class="num">${fmt(x.close)}</span><span class="sub">20 日 ${pct(x.mom20, 1)}・離月線 ${pct(x.ext20, 1)}・ADX ${x.adx}</span></div>`).join('') : '<p class="empty">今日無符合條件的股票</p>'}
        ${(ext.opens || []).length ? `<details style="margin-top:8px"><summary>模擬持有<span class="am">${ext.opens.length} 檔・平均 ${pct(st.open_avg)}</span></summary>${ext.opens.map(x => `<div class="stock" data-k="${esc(x.code)}"><span class="code">${esc(x.code)}</span><span class="name">${esc(x.name)}</span><span class="num ${cls(x.ret)}">${pct(x.ret)}</span><span class="sub">${md(x.date)} 進場 ${fmt(x.entry)} → ${fmt(x.last)}・${x.days} 天</span></div>`).join('')}</details>` : ''}
        <p class="note">已結算 ${st.closed || 0} 筆、平均 ${pct(st.avg)}。${esc(ext.backtest || '')}</p></div></section>`;
    }
    if (!i1 && !ext && !j1) h += '<p class="empty">尚無測試資料。</p>';
    el.innerHTML = h;
  }

  // ---------- 全市場清單、升降單位、漲跌停、報價修正 ----------
  const UNI = { list: [], map: new Map(), p: null };
  function uniLoad() {
    if (!UNI.p) UNI.p = (async () => {
      let L = []; try { const j = await getJSON('data/x/uni.json'); L = j.items.map(([code, name, ex, g, cap]) => ({ code, name, ex: ['tse', 'otc', 'esb'][ex] || 'tse', g: ex === 2 ? '興櫃 ' + g : g, cap })); } catch (e) { UNI.p = null; }
      const base = [{ code: 'TSE01', name: '加權指數', g: '指數' }, { code: 'OTC01', name: '櫃買指數', g: '指數' }, { code: 'FUT', name: '台指期', g: '期貨近月' }]; const have = new Set(L.map(x => x.code)); (await klIndex()).forEach(x => { if (!have.has(x.code) && !['TSE01', 'OTC01'].includes(x.code)) L.push({ code: x.code, name: x.name, g: '' }); });
      UNI.list = base.concat(L); UNI.map = new Map(UNI.list.map(x => [x.code, x])); return UNI.list;
    })(); return UNI.p;
  }
  function uni(c) { return UNI.map.get(c) || null; }
  function isEsb(c) { return (uni(c) || {}).ex === 'esb'; }
  // 興櫃沒有盤中報價來源（證交所、鉅亨都沒有）：用當天收盤的靜態檔補進報價表，自選、卡片、K 線頁才有價格
  const ESB = {};
  async function esbSeed(codes) {
    for (const c of codes) { if (ESB[c] && Date.now() - ESB[c] < 600000) continue; const z = A.chart && await A.chart.xinfo(c).catch(() => null), B = z && z.bars; if (!B || !B.length) continue; ESB[c] = Date.now();
      const b = B[B.length - 1], prev = z.ref || (B.length > 1 ? B[B.length - 2][4] : null), chg = prev ? +(b[4] - prev).toFixed(2) : null;
      applyQuote({ code: c, name: z.name, last: b[4], prev, chg, pct: prev ? +((b[4] / prev - 1) * 100).toFixed(2) : null, open: null, high: b[2], low: b[3], vol: b[5], date: b[0].replace(/-/g, ''), time: '15:00:00', src: 'esb' }, false); }
  }
  function uniName(c) { const x = uni(c) || (KL || []).find(i => i.code === c); return x ? x.name : c; }
  // 升降單位（證交所）：10 元以下 0.01、50 以下 0.05、100 以下 0.1、500 以下 0.5、1000 以下 1、以上 5；ETF 50 元以下 0.01、以上 0.05
  function tick(p, code) { if (/^0/.test(code || '')) return p < 50 ? .01 : .05; return p < 10 ? .01 : p < 50 ? .05 : p < 100 ? .1 : p < 500 ? .5 : p < 1000 ? 1 : 5; }
  function toTick(p, code) { const t = tick(p, code); return +(Math.round(p / t) * t).toFixed(2); }
  function limits(prev, code) { if (!prev || !code || /^0/.test(code) || isEsb(code) || code === 'TSE01' || code === 'OTC01' || code === 'FUT') return null; const u = prev * 1.1, d = prev * .9, tu = tick(u, code), td = tick(d, code); return { up: +(Math.floor(u / tu + 1e-7) * tu).toFixed(2), dn: +(Math.ceil(d / td - 1e-7) * td).toFixed(2) }; } // ETF 的漲跌幅限制各檔不同，不判斷
  // 證交所每 5 秒一次快照，那 5 秒沒有成交時成交價會是空的。以前用買一賣一的中間價頂替，會出現不存在的價位；
  // 現在改用「今天最後一筆真的成交價」，只有當它已經落在買賣價之外時才靠到買一或賣一。
  const LT = {};
  function fixQuote(it) {
    if (!it || !it.code || it._fx) return it; it._fx = 1; const k = it.code + it.date; if (!it.est) { if (it.last != null) LT[k] = it.last; return it; }
    const b = it.bid && it.bid[0], a = it.ask && it.ask[0]; let v = LT[k]; const T = tks(it.code, true), au = (it.time || '') >= '13:25'; if (v == null && T.length && LIVE.td[it.code] === it.date) v = T[T.length - 1][1];
    if (v == null) { if (!it.vol) { it.last = b || a ? toTick(b && a ? (a + b) / 2 : b || a, it.code) : null; } else { it.last = b && a ? (Math.abs(b - it.prev) < Math.abs(a - it.prev) ? b : a) : b || a || it.last; cnFill(it.code, true); } } else { it.last = v; it.est = false; if (!au && a && v > a) { it.last = a; it.est = true; } if (!au && b && v < b) { it.last = b; it.est = true; } }
    if (it.vol && it.high && it.low && it.last != null) it.last = Math.min(it.high, Math.max(it.low, it.last));
    if (it.last != null && it.prev) { it.chg = +(it.last - it.prev).toFixed(2); it.pct = +((it.last / it.prev - 1) * 100).toFixed(2); } return it;
  }
  async function pull(codes, un) { const o = c => { const x = uni(c) && uni(c).ex || (un[c] || {}).ex; return (x === 'otc') !== LIVE.flip.has(c); }; const parts = []; for (let i = 0; i < codes.length; i += 120) parts.push(codes.slice(i, i + 120)); const R = await Promise.all(parts.map(async p => { const otc = p.filter(o); const r = await fetch(`${LIVE.url}/q?codes=${p.join(',')}${otc.length ? '&otc=' + otc.join(',') : ''}`, { cache: 'no-store' }); if (!r.ok) throw new Error(r.status); const j = await r.json(); if (!j.items) throw new Error('bad'); return j.items; })); return R.flat(); }
  // 中繼站連不上時：重要的幾檔直接問鉅亨（一檔一次，所以只問畫面上最重要的 24 檔，20 秒一輪）
  let bkAt = 0;
  async function backupQuotes(only) {
    if (Date.now() - bkAt < (only ? 30000 : 20000)) return; bkAt = Date.now(); const q = D.quotes; if (!q) return; const L = only ? only.slice(0, 12) : [...new Set([].concat(A.chart && A.chart.isOpen() && A.chart.K.code !== 'FUT' && !/^US:/.test(A.chart.K.code) ? A.chart.K.code : [], ['TSE01', 'OTC01'], j1Rows().map(x => x.code), MY.codes))].filter(c => !isEsb(c)).slice(0, 24); let ok = 0;
    for (let i = 0; i < L.length; i += 6) await Promise.all(L.slice(i, i + 6).map(async c => { try { const ix = c === 'TSE01' || c === 'OTC01', now = Math.floor(Date.now() / 1000); const r = await fetch(`https://ws.api.cnyes.com/ws/api/v1/charting/history?symbol=TWS:${c}:${ix ? 'INDEX' : 'STOCK'}&resolution=1&quote=1&from=${now}&to=${now - 3 * 86400}`, { cache: 'no-store' }); if (!r.ok) return; const z = (((await r.json()) || {}).data || {}).quote || {}; if (z['6'] == null || !z['200007']) return; const iso = new Date(z['200007'] * 1000 + 8 * 3600000).toISOString(); q.index = q.index || {}; q.items = q.items || []; const t = c === 'TSE01' ? (q.index.t00 = q.index.t00 || { name: '加權指數' }) : c === 'OTC01' ? (q.index.o00 = q.index.o00 || { name: '櫃買指數' }) : (q.items.find(x => x.code === c) || (q.items.push({ code: c, name: uniName(c), kinds: [] }), q.items[q.items.length - 1])); const d = iso.slice(0, 10).replace(/-/g, ''); if (t.date > d) return; ok++; if (t.date === d && (t.time || '') > iso.slice(11, 19)) return; Object.assign(t, { last: z['6'], chg: z['11'], chg_pct: z['56'], prev: z['21'], open: z['19'], high: z['12'], low: z['13'], est: false, date: d, time: iso.slice(11, 19), src: 'cnyes' }); } catch (e) {} }));
    // 開盤 20 分鐘後，兩個來源的加權指數都還停在前一天＝臨時休市（颱風假），今天就不再當開盤日
    const tn = tpeNow(), hm = tn.getHours() * 60 + tn.getMinutes(), t0 = q.index && q.index.t00; if (!only && ok && t0 && t0.src === 'cnyes' && t0.date && t0.date < tlKey().slice(3) && LIVE.stuck >= 3 && hm > 560 && hm < 810) { OFFDAY = `${tlKey().slice(3, 7)}-${tlKey().slice(7, 9)}-${tlKey().slice(9)}`; renderLive(); }
    if (ok) { if (!only) LIVE.bk = Date.now(); if (!$('#tab-live').hidden || !$('#tab-today').hidden) patchLive(); patchPool(); renderHeader(); if (A.chart) A.chart.onQuote(); }
  }
  // 開盤中，報價超過 3 分鐘沒動就講出來（冷門股沒成交時很正常，但要看得出來是舊的）
  function ageText(x, code) { if (x && isEsb(x.code)) return '興櫃沒有盤中報價'; if (!x || !x.time || !x.date || marketPhase() !== 'open' || code === 'FUT' || /^US:/.test(code || '')) return ''; const t = tpeNow(); if (x.date !== tlKey().slice(3)) return '還沒有今天的報價'; const [h, m, s] = x.time.split(':').map(Number); const d = t.getHours() * 3600 + t.getMinutes() * 60 + t.getSeconds() - (h * 3600 + m * 60 + (s || 0)); if (h * 60 + m >= 810 || d < 180) return ''; return d < 3600 ? `${Math.floor(d / 60)} 分鐘前的報價` : `${h}:${pad2(m)} 之後沒成交`; }
  function futNear() { const d = FUT.data; if (!d) return null; const z = d[futShow()] || {}; const f = z.near; return f ? Object.assign({ src: z.src }, f, { chg_pct: f.pct }) : null; }
  document.addEventListener('click', e => { if (e.target.closest('a,summary,input,[data-five],[data-fk],[data-go],#chart')) return; const k = e.target.closest('[data-k]'); if (k && !e.target.closest('#cmp') && A.chart) A.chart.open(k.dataset.k); });
  async function getJSON(url) { const r = await fetch(url + (url.includes('?') ? '&' : '?') + 't=' + Math.floor(Date.now() / 300000)); if (!r.ok) throw new Error(r.status); return r.json(); }
  Object.assign(A, { uniList: () => UNI.list, flags, ftag, ftags, exStop, usQ, usPoll, ny, US, $, esc, fmt, fmtP, pct, sgn, cls, md, ymd8, fmtD8, D, LIVE, CT, MY, SESS, tpeNow, marketPhase, j1Rows, getJSON, tick, toTick, tks, limits, klIndex, uniLoad, uni, uniName, isEsb, ageText, futNear, futShow, futSession, cnyesBars, tlKey, REF: () => REF, cnFill: c => cnFill(c), liveQ, livePoll, loadServerTicks, myToggle, fiveHTML, tlDayLabel, contribLoad, standalone: () => standalone() });

  // ---------- 分頁 ----------
  const TABS = ['today', 'live', 'market', 'pool', 'more', 'history', 'lab'];
  function go(name, push) {
    document.querySelectorAll('.tab').forEach(t => { t.hidden = t.dataset.tab !== name; }); const nav = name === 'history' || name === 'lab' ? 'more' : name;
    document.querySelectorAll('.tabbtn').forEach(b => { const on = b.dataset.go === nav; b.classList.toggle('active', on); b.setAttribute('aria-current', on ? 'page' : 'false'); });
    if (push !== false) history.replaceState(null, '', '#' + name); window.scrollTo({ top: 0 });
    if (name === 'live' && D.quotes) { drawAllTL($('#tab-live')); patchLive(); livePoll(true); } if (name === 'today') heroDraw(); if (name === 'pool') patchPool(); if (name === 'market' && A.marketShow) A.marketShow(); if (name === 'more') { renderMore(); loadStatus(); dataStat(); try { localStorage.setItem('cl-seen', clLatest()); } catch (e) {} clBadge(); } setTimeout(() => { contribLoad(false); usLoad(false); }, 50);
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) go(b.dataset.go); });
  function renderMore() {
    const el = $('#tab-more'); let th = 'auto'; try { th = localStorage.getItem('theme') || 'auto'; } catch (e) {}
    el.innerHTML = `<section class="sec links"><h2>更多</h2><button type="button" data-go="history"><b>過去的晨報</b><span>最近 60 份 PDF 與入選紀錄</span></button><button type="button" data-go="lab"><b>測試名單</b><span>只記錄、不建議買的模型</span></button><a href="guide.pdf" data-pdf="晨報 App 使用說明"><b>使用說明</b><span>PDF</span></a><a href="${WEB}" target="_blank" rel="noopener"><b>晨報網頁版</b><span>用電腦看比較方便</span></a></section>
      <section class="sec"><h2>外觀</h2><div class="seg" role="group">${[['auto', '跟手機'], ['light', '淺色'], ['dark', '深色']].map(([k, t]) => `<button type="button" data-theme-set="${k}" aria-selected="${th === k}">${t}</button>`).join('')}</div></section>
      <section class="sec"><h2>資料狀態</h2><div id="dstat" class="dstat"><p class="empty">檢查中…</p></div></section>${notifyCard()}${changelogSection()}<section class="sec"><details><summary>伺服器狀態</summary><pre id="svstat" class="svstat">讀取中…</pre><p class="note">即時報價中繼的版本與排程狀態。last_cron 是盤中每分鐘分時，last_morning 是晨報出刊推播，last_night 是台指期夜盤分時。</p></details></section>`;
  }
  // 每一種資料現在到哪一天、該不該更新了
  async function dataStat() {
    const el = $('#dstat'); if (!el) return; const t = tpeNow(), hm = t.getHours() * 60 + t.getMinutes(); const key = d => `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`; const back = d => { const x = new Date(d); do { x.setDate(x.getDate() - 1); } while (!isTradingDay(x)); return x; };
    const want = m => key(isTradingDay(t) && hm >= m ? t : back(t)); let mk = null; try { mk = await getJSON('data/x/market.json'); } catch (e) {} const q = D.quotes || {}, f = futNear(), open = marketPhase() === 'open', d8 = v => String(v || '').replace(/\D/g, '').slice(0, 8);
    const row = (n, v, ok, w) => `<div class="${ok ? '' : 'bad'}"><i>${ok ? '✓' : '!'}</i><b>${n}</b><span>${v}</span>${ok ? '' : `<small>${w}</small>`}</div>`; const rep = isTradingDay(t) && hm >= 475 ? key(t) : null, fd = (D.meta || {}).file_date;
    el.innerHTML = row('即時報價', open ? (LIVE.ok ? `證交所 ${LIVE.at}` : LIVE.bk && Date.now() - LIVE.bk < 60000 ? '鉅亨備援' : '中斷') : `${fmtD8(q.data_date)} 收盤`, open ? LIVE.ok || (LIVE.bk && Date.now() - LIVE.bk < 60000) : d8(q.data_date) >= want(815), '正在自動重連')
      + row('台指期', f ? `${f.date ? fmtD8(f.date) : ''} ${(f.time || '').slice(0, 5)}` : '沒有資料', !!f && !futLate(f, !!futSession()), '鉅亨這一節停住了，會自動再試') + row('晨報', fmtD8(fd), !rep || fd >= rep, '今天的還沒出，通常早上 7:55 前')
      + (mk ? row('全市場收盤', fmtD8(d8(mk.date)), d8(mk.date) >= want(1350), '晚上 10 點半前會補上') + row('三大法人', fmtD8(d8(mk.inst)), d8(mk.inst) >= want(1350), '晚上 10 點半前會補上') + row('融資融券', fmtD8(d8(mk.margin)), d8(mk.margin) >= want(1350), '晚上 10 點半前會補上') + row('處置、注意、除權息', D.flags && D.flags.date ? fmtD8(D.flags.date) : '沒有資料', !!D.flags && D.flags.date >= want(1350), '晚上 10 點半前會補上') : row('全市場資料', '讀不到', false, '按右上角重新整理'));
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-theme-set]'); if (!b) return; const t = b.dataset.themeSet; try { localStorage.setItem('theme', t); } catch (e2) {} if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; renderMore(); loadStatus(); dataStat(); });

  { const f = (location.hash || '#today').slice(1); go(TABS.includes(f) ? f : 'today', false); }

  // ---------- 找股票（全市場） ----------
  (function () {
    const box = $('#find'), inp = $('#fq'), out = $('#fr'); let hist = []; try { hist = JSON.parse(localStorage.getItem('find-h') || '[]'); } catch (e) {}
    const row = x => `<div class="fr" role="button" tabindex="0" data-fk="${esc(x.code)}"><span class="name">${esc(x.name)}<i>${esc(x.code)}</i></span><span class="am">${esc(x.g || '')}</span>${/^\d/.test(x.code) ? `<button type="button" class="star" data-fstar="${esc(x.code)}" aria-pressed="${MY.codes.includes(x.code)}" aria-label="加入自選">${MY.codes.includes(x.code) ? '★' : '☆'}</button>` : ''}</div>`;
    async function paint() { await uniLoad(); const nz = t => String(t || '').normalize('NFKC').toLowerCase().replace(/臺/g, '台').replace(/\s+/g, ''), q = nz(inp.value); if (!q) { const L = hist.map(uni).filter(Boolean); out.innerHTML = `<p class="note">${L.length ? '最近看過' : '輸入代號或名稱，上市、上櫃、興櫃、ETF、加權、櫃買、台指期都找得到。'}</p>${(L.length ? L : ['TSE01', 'OTC01', 'FUT', '2330', '0050'].map(uni).filter(Boolean)).map(row).join('')}`; return; } const at = x => { const c = nz(x.code), n = nz(x.name); return c === q || n === q ? 0 : c.startsWith(q) ? 1 : n.startsWith(q) ? 2 : n.includes(q) || c.includes(q) ? 3 : 9; }; const F = UNI.list.map((x, i) => [at(x), i, x]).filter(r => r[0] < 9).sort((a, b) => a[0] - b[0] || a[1] - b[1]), L = F.slice(0, 100).map(r => r[2]); out.innerHTML = L.length ? L.map(row).join('') + (F.length > 100 ? `<p class="note">共 ${F.length} 檔符合，先列 100 檔，多打一個字會更準。</p>` : '') : '<p class="empty">找不到。確認代號，或用公司簡稱再試一次。</p>'; }
    const show = () => { box.hidden = false; document.body.classList.add('vopen'); inp.value = ''; inp.focus(); paint(); }, hide = () => { if (box.hidden) return; box.hidden = true; if (!A.chart || !A.chart.isOpen()) document.body.classList.remove('vopen'); };
    inp.addEventListener('input', paint); $('#fclose').addEventListener('click', hide); document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
    document.addEventListener('click', e => { if (e.target.closest('[data-find]')) { show(); return; } const s = e.target.closest('[data-fstar]'); if (s) { myToggle(s.dataset.fstar); const on = MY.codes.includes(s.dataset.fstar); s.textContent = on ? '★' : '☆'; s.setAttribute('aria-pressed', on); return; } const r = e.target.closest('[data-fk]'); if (r) { const c = r.dataset.fk; hist = [c].concat(hist.filter(x => x !== c)).slice(0, 12); try { localStorage.setItem('find-h', JSON.stringify(hist)); } catch (e2) {} hide(); A.chart.open(c); } });
  })();

  $('#refresh').addEventListener('click', () => { $('#refresh').classList.add('spin'); load(true).finally(() => { setTimeout(() => $('#refresh').classList.remove('spin'), 400); }); });

  // ---------- PDF 檢視 ----------
  (function () {
    const V = $('#viewer'), P = $('#vpages'), T = $('#vtitle'), S = $('#vstat'), W = $('#vwarn');
    let job = 0, opener = null;
    function close() { job++; V.hidden = true; P.innerHTML = ''; document.body.classList.remove('vopen'); if (opener) opener.focus(); }
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !V.hidden) close(); });
    $('#vclose').addEventListener('click', close);
    async function show(href, label, hist) {
      const my = ++job; V.hidden = false; P.innerHTML = ''; T.textContent = label; S.textContent = '載入中…';
      document.body.classList.add('vopen'); V.scrollTop = 0; $('#vclose').focus();
      W.hidden = !hist; W.textContent = hist ? '這是過去的晨報，不是今天的名單。' : '';
      try {
        if (!window.pdfjsLib) throw new Error('PDF 元件沒有載入成功，請檢查網路');
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        const r = await fetch(href);
        if (!r.ok) throw new Error(r.status === 404 ? `這份 PDF 還沒同步到 app，請先到<a href="${WEB}" target="_blank" rel="noopener">晨報網頁</a>的「歷史晨報」查看` : `找不到檔案（${r.status}）`);
        const buf = await r.arrayBuffer(); if (my !== job) return;
        const pdf = await pdfjsLib.getDocument({ data: buf, isEvalSupported: false }).promise;
        const w = Math.min(P.clientWidth || 800, 1000) * Math.min(window.devicePixelRatio || 1, 2);
        for (let i = 1; i <= pdf.numPages; i++) {
          if (my !== job) return;
          S.textContent = `第 ${i}／${pdf.numPages} 頁`;
          const pg = await pdf.getPage(i), vp0 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: w / vp0.width });
          const c = document.createElement('canvas'); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
          c.setAttribute('aria-label', `${label} 第 ${i} 頁`); P.appendChild(c);
          await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        }
        S.textContent = `共 ${pdf.numPages} 頁`;
      } catch (e) { if (my === job) S.innerHTML = '無法顯示：' + e.message; }
    }
    document.addEventListener('click', ev => {
      const a = ev.target.closest && ev.target.closest('a[data-pdf]'); if (!a) return;
      ev.preventDefault(); opener = a; show(a.getAttribute('href'), a.getAttribute('data-pdf'), a.hasAttribute('data-hist'));
    });
  })();

  // ---------- 安裝提示 ----------
  (function () {
    const tip = $('#install'), how = $('#installhow'), btn = $('#installbtn');
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    let hidden = false; try { hidden = localStorage.getItem('installtip') === 'no'; } catch (e) {}
    if (standalone || hidden) return;
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) && !window.MSStream;
    let deferred = null;
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; btn.hidden = false; how.textContent = '按「安裝」即可。'; tip.hidden = false; });
    if (ios) {
      const safari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
      how.textContent = safari ? 'Safari 下方「分享」→「加入主畫面」。' : '請用 Safari 開啟這個網址，再「分享」→「加入主畫面」。';
      tip.hidden = false;
    } else {
      setTimeout(() => { if (!deferred) { how.textContent = '瀏覽器選單 →「加到主畫面」或「安裝應用程式」。'; tip.hidden = false; } }, 1500);
    }
    btn.addEventListener('click', async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; tip.hidden = true; });
    $('#installclose').addEventListener('click', () => { tip.hidden = true; try { localStorage.setItem('installtip', 'no'); } catch (e) {} });
  })();

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(false); });
  uniLoad(); load(false);
})();
