/* 市場頁：熱力圖、類股、法人、選股。資料是 data/x/（部署時由證交所／櫃買每日報表整理），盤中的權值股用即時報價蓋上去 */
(function () {
  'use strict';
  const A = window.APP, fetch = A.fetch; const { $, esc, fmt, fmtP, pct, sgn, cls, md, getJSON, marketPhase, CT } = A;
  const el = $('#tab-market'); const S = { seg: 'heat', span: 'chg', data: null, scr: null, busy: false, ind: null, flow: 'fb', pick: new Set(['ded20', 'liq', 'stock']), sort: 'amt', n: 40 };
  try { Object.assign(S, JSON.parse(localStorage.getItem('mk') || '{}')); S.pick = new Set(S.pick && S.pick.length ? S.pick : ['ded20', 'liq', 'stock']); } catch (e) {}
  const keep = () => { try { localStorage.setItem('mk', JSON.stringify({ seg: S.seg, span: S.span, flow: S.flow, pick: [...S.pick], sort: S.sort })); } catch (e) {} };
  let C = {}, R = [];
  async function load() {
    if (S.busy) return; S.busy = true; try { await A.uniLoad(); const [m, s] = await Promise.all([getJSON('data/x/market.json'), getJSON('data/x/screen.json')]); S.data = m; S.scr = s; C = {}; s.cols.forEach((c, i) => C[c] = i); R = s.rows; S.err = ''; } catch (e) { S.err = '市場資料讀不到，檢查網路後按右上角重新整理。'; } S.busy = false;
  }
  const g = (r, k) => r[C[k]];
  // 盤中：權值股（上市、上櫃各前 149 大）用即時報價
  function live(code) { if (marketPhase() !== 'open' && !CT.q.tse) return null; const x = (CT.q.tse && CT.q.tse[code]) || (CT.q.otc && CT.q.otc[code]); return x && x.last != null && x.prev && S.scr && x.date > S.scr.date.replace(/-/g, '') ? x : null; }
  const chgOf = r => { if (S.span !== 'chg') return g(r, S.span); const x = live(r[0]); return x ? x.pct : g(r, 'chg'); };
  async function show() { if (!S.scr) { el.innerHTML = '<p class="empty">讀取全市場資料…</p>'; await load(); } render(); }
  function render() {
    if (S.err || !S.scr) { el.innerHTML = `<p class="empty">${esc(S.err || '讀取中…')}</p>`; return; }
    el.innerHTML = `<div class="seg" role="tablist">${[['heat', '熱力圖'], ['ind', '類股'], ['flow', '法人'], ['scr', '選股']].map(([k, t]) => `<button type="button" role="tab" data-mseg="${k}" aria-selected="${S.seg === k}">${t}</button>`).join('')}</div><div id="mbody"></div>`; ({ heat, ind, flow, scr })[S.seg]();
  }
  const spanSeg = () => `<div class="seg sm">${[['chg', '今天'], ['r5', '5 日'], ['r20', '20 日'], ['r60', '60 日']].map(([k, t]) => `<button type="button" data-mspan="${k}" aria-selected="${S.span === k}">${t}</button>`).join('')}</div>`;
  // ---- 熱力圖：面積＝市值，顏色＝漲跌幅，依產業分塊 ----
  function squarify(items, x, y, w, h) { // items:[{v,...}] 由大到小
    const out = []; let L = items.slice(), tot = L.reduce((a, b) => a + b.v, 0); while (L.length && w > 0 && h > 0) { const k = w * h / tot, side = Math.min(w, h); let row = [], s = 0, best = Infinity; for (const it of L) { const n = s + it.v, a = n * k / side; const mx = Math.max(...row.concat(it).map(q => { const b = q.v * k / a; return Math.max(a / b, b / a); })); if (row.length && mx > best) break; row.push(it); s = n; best = mx; } const a = s * k / side; let o = 0; row.forEach(q => { const b = q.v * k / a; out.push(w >= h ? { ...q, x, y: y + o, w: a, h: b } : { ...q, x: x + o, y, w: b, h: a }); o += b; }); if (w >= h) { x += a; w -= a; } else { y += a; h -= a; } L = L.slice(row.length); tot -= s; } return out;
  }
  function heat() {
    const b = $('#mbody'), B = S.data.breadth, L = B[B.length - 1]; const [, u, d, f, lu, ld, a20, n20, a60, n60, nh, nl] = L; const t = u + d + f; const liveOn = S.span === 'chg' && ((CT.q.tse && live('2330')) || null);
    b.innerHTML = `<section class="sec"><div class="brd" role="img" aria-label="上漲 ${u}、平盤 ${f}、下跌 ${d}"><i class="u" style="flex:${u}"></i><i class="f" style="flex:${f}"></i><i class="d" style="flex:${d}"></i></div><p class="line brdt"><span><b class="pos">${u} 漲</b>${lu ? `，漲停 ${lu}` : ''}</span><span>${f} 平</span><span><b class="neg">${d} 跌</b>${ld ? `，跌停 ${ld}` : ''}</span></p></section>
      <div class="hmh">${spanSeg()}<span>${liveOn ? `權值股即時 ${esc((live('2330') || {}).time || '').slice(0, 5)}` : `${esc(md(S.data.date))} 收盤`}</span></div><canvas id="hm" aria-label="市值熱力圖"></canvas>
      <section class="sec"><h2>市場體質</h2><div class="facts"><span><small>站上月線</small><b>${(a20 / n20 * 100).toFixed(0)}%</b></span><span><small>站上季線</small><b>${(a60 / n60 * 100).toFixed(0)}%</b></span><span><small>創 60 日新高／新低</small><b><i class="pos">${nh}</i>／<i class="neg">${nl}</i></b></span></div>${breadthSVG(B)}<p class="note">上市櫃個股中，收盤站上月線（粗線）與季線（細線）的比例，近 ${B.length} 個交易日。</p></section>`; drawHeat();
  }
  function breadthSVG(B) { const W = 340, H = 110, X = i => i / (B.length - 1) * W, Y = v => 6 + (100 - v) / 100 * (H - 22); const L = (a, n) => B.map((r, i) => r[n] ? `${X(i).toFixed(1)},${Y(r[a] / r[n] * 100).toFixed(1)}` : null).filter(Boolean).join(' '); return `<svg class="chipsvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="站上均線比例走勢">${[20, 50, 80].map(v => `<line x1="0" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${W}" y="${Y(v) - 2}" text-anchor="end" class="ct m">${v}%</text>`).join('')}<polyline points="${L(8, 9)}" fill="none" stroke="var(--ma4)" stroke-width="1.2"/><polyline points="${L(6, 7)}" fill="none" stroke="var(--ma3)" stroke-width="2.2"/><text x="0" y="${H - 2}" class="ct m">${md(B[0][0])}</text><text x="${W}" y="${H - 2}" text-anchor="end" class="ct m">${md(B[B.length - 1][0])}</text></svg>`; }
  let boxes = [];
  function shade(p, css) { const m = { chg: 5, r5: 10, r20: 20, r60: 35 }[S.span]; const k = Math.max(-1, Math.min(1, (p || 0) / m)); const base = css.getPropertyValue(k >= 0 ? '--heatup' : '--heatdn').trim(), z = css.getPropertyValue('--heat0').trim(); const h = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)); const a = h(z), b = h(base), q = Math.pow(Math.abs(k), .7); return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * q)).join(',')})`; }
  function drawHeat() {
    const cv = $('#hm'); if (!cv) return; const W = cv.parentElement.clientWidth, H = Math.round(W * (W > 560 ? .8 : 1.32)), dpr = Math.min(devicePixelRatio || 1, 3); cv.width = W * dpr; cv.height = H * dpr; cv.style.height = H + 'px'; const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); const css = getComputedStyle(document.documentElement), font = css.getPropertyValue('--num');
    // 面積用市值的 0.6 次方：台積電一檔就占四成，用原始市值其他股票會看不到
    const top = R.filter(r => g(r, 'cap') && !/^0/.test(r[0])).sort((a, b) => g(b, 'cap') - g(a, 'cap')).slice(0, 150); const G = new Map(); top.forEach(r => { const u = A.uni(r[0]) || {}; const k = u.g || '其他'; if (!G.has(k)) G.set(k, { name: k, v: 0, L: [] }); const q = G.get(k), v = Math.pow(g(r, 'cap'), .6); q.v += v; q.L.push({ v, r, name: u.name || r[0] }); });
    boxes = []; squarify([...G.values()].sort((a, b) => b.v - a.v), 0, 0, W, H).forEach(q => { const hh = q.h > 34 && q.w > 40 ? 14 : 0; squarify(q.L, q.x + 1, q.y + hh, q.w - 2, q.h - hh - 1).forEach(z => { const p = chgOf(z.r); c.fillStyle = shade(p, css); c.fillRect(z.x + .5, z.y + .5, Math.max(0, z.w - 1), Math.max(0, z.h - 1)); boxes.push([z.x, z.y, z.w, z.h, z.r[0]]); const fs = Math.min(17, Math.max(9, Math.min(z.w / (z.name.length + .6), z.h / 2.5))); if (z.w > 22 && z.h > 15 && z.w / (z.name.length + .4) >= 7.6) { c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `700 ${fs}px ${font}`; const two = z.h > fs * 2.3; c.fillText(z.name, z.x + z.w / 2, z.y + z.h / 2 - (two ? fs * .55 : 0), z.w - 3); if (two) { c.font = `600 ${fs * .86}px ${font}`; c.fillText(pct(p, S.span === 'chg' ? 2 : 1), z.x + z.w / 2, z.y + z.h / 2 + fs * .6, z.w - 3); } } }); if (hh) { c.fillStyle = css.getPropertyValue('--muted').trim(); c.font = `600 10px ${font}`; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(q.name, q.x + 3, q.y + 7.5, q.w - 5); } });
  }
  // ---- 類股 ----
  function ind() {
    const L = S.data.inds.slice(), k = { chg: 4, r5: 5, r20: 6 }[S.span] || 4; L.sort((a, b) => b[k] - a[k]); const mx = Math.max(...L.map(r => Math.abs(r[k])), .1);
    $('#mbody').innerHTML = `<div class="hmh">${spanSeg().replace(/<button[^>]*r60.*?<\/button>/, '')}<span>${esc(md(S.data.date))} 收盤，市值加權</span></div><section class="sec"><div class="inds">${L.map(r => `<button type="button" class="indr" data-ind="${esc(r[0])}" aria-expanded="${S.ind === r[0]}"><b>${esc(r[0])}</b><i class="ib"><u class="${r[k] >= 0 ? 'p' : 'n'}" style="width:${(Math.abs(r[k]) / mx * 50).toFixed(1)}%"></u></i><span class="${cls(r[k])}">${pct(r[k])}</span><small>${r[2]}／${r[1]} 家漲，成交 ${fmt(r[7], 0)} 億，法人 <em class="${cls(r[8])}">${sgn(r[8], 1)}</em> 億</small></button>${S.ind === r[0] ? `<div class="indl">${R.filter(q => (A.uni(q[0]) || {}).g === r[0]).sort((a, b) => g(b, 'cap') - g(a, 'cap')).slice(0, 25).map(q => srow(q, S.span === 'r60' ? 'chg' : S.span)).join('')}</div>` : ''}`).join('')}</div><p class="note">法人是外資加投信當天買賣超張數乘收盤價的估計值。點產業看成分股（市值前 25 大）。</p></section>`;
  }
  const name = c => (A.uni(c) || {}).name || c;
  const mtag = c => window.APP.flags(c).filter(f => f.s === 2).slice(0, 1).map(window.APP.ftag).join('');
  function srow(r, k, extra) { const x = live(r[0]), c = x ? x.last : g(r, 'c'), p = k && k !== 'chg' ? g(r, k) : x ? x.pct : g(r, 'chg'); return `<div class="srow" data-k="${esc(r[0])}"><span class="name">${esc(name(r[0]))}<i>${esc(r[0])}</i>${mtag(r[0])}</span><span class="px">${fmtP(c)}</span><span class="${cls(p)} pc">${pct(p)}</span>${extra ? `<small>${extra}</small>` : ''}</div>`; }
  // ---- 法人 ----
  function flow() {
    const T = [['fb', '外資買'], ['fs', '外資賣'], ['tb', '投信買'], ['ts', '投信賣']], five = S.flow.endsWith('5'), base = S.flow.replace('5', ''); const L = S.data.top[S.flow] || []; const mx = Math.max(...L.map(r => Math.abs(r[3])), .1), tot = L.reduce((a, r) => a + r[3], 0);
    $('#mbody').innerHTML = `<div class="hmh"><div class="seg sm">${T.map(([k, t]) => `<button type="button" data-flow="${k + (five ? '5' : '')}" aria-selected="${k === base}">${t}</button>`).join('')}</div><div class="seg sm">${[['', '當天'], ['5', '5 日']].map(([k, t]) => `<button type="button" data-flow="${base + k}" aria-selected="${(k === '5') === five}">${t}</button>`).join('')}</div></div><section class="sec"><h2>${T.find(t => t[0] === base)[1]}超前 ${L.length} 名<span class="cnt">${esc(md(S.data.date))}</span></h2>${L.length ? L.map((r, i) => `<div class="flr" data-k="${esc(r[0])}"><span class="rk">${i + 1}</span><span class="name">${esc(r[1])}<i>${esc(r[0])}</i></span><i class="fb"><u class="${r[3] >= 0 ? 'p' : 'n'}" style="width:${(Math.abs(r[3]) / mx * 100).toFixed(1)}%"></u></i><span class="amt"><b>${fmt(Math.abs(r[3]), 1)} 億</b><small>${fmt(Math.abs(r[2]), 0)} 張</small></span><span class="pc ${cls(r[4])}">${pct(r[4])}</span></div>`).join('') : '<p class="empty">今天的法人資料還沒整理好，晚上 10 點半前會補上。</p>'}<p class="note">依金額排序，金額是買賣超張數乘收盤價的估計值，不含 ETF。</p></section>`;
  }
  // ---- 選股 ----
  const bit = (v, n) => !!(v & (1 << [5, 10, 20, 60, 120, 240].indexOf(n)));
  const COND = {
    '均線扣抵': { ded20: ['月線將上揚', r => bit(g(r, 'du'), 20)], ded60: ['季線將上揚', r => bit(g(r, 'du'), 60)], dedlow: ['月季線連 5 天扣低', r => bit(g(r, 'dn'), 20) && bit(g(r, 'dn'), 60)], dedall: ['六條均線都上揚', r => g(r, 'du') === 63], turn: ['月線由下彎轉揚', r => bit(g(r, 'du'), 20) && !g(r, 'up20')] },
    '趨勢': { ma: ['站上所有均線', r => g(r, 'ma') === 63], gc: ['月線剛穿越季線', r => g(r, 'gc') === 1], hi60: ['創 60 日新高', r => g(r, 'hi60') >= 0], hi250: ['離一年高點 5% 內', r => g(r, 'hi250') >= -5], back: ['季線上揚、回到月線附近', r => g(r, 'up60') && Math.abs(g(r, 'b20')) <= 2] },
    '量價': { vol: ['量增 1.5 倍以上', r => g(r, 'vr') >= 1.5], up3: ['今天漲 3% 以上', r => g(r, 'chg') >= 3], sq: ['布林帶寬 8% 以下', r => g(r, 'sq') <= 8], kd: ['KD 黃金交叉', r => g(r, 'kd') === 1], over: ['離月線 −10% 以下', r => g(r, 'b20') <= -10] },
    '籌碼': { f3: ['外資連買 3 天以上', r => g(r, 'fs') >= 3], t3: ['投信連買 3 天以上', r => g(r, 'ts') >= 3], both: ['外資投信同天買', r => g(r, 'f1') > 0 && g(r, 't1') > 0], mg: ['股價漲、融資減', r => g(r, 'r5') > 0 && g(r, 'm5') < -2] },
    '條件': { liq: ['成交 1 億以上', r => g(r, 'amt') >= 1], big: ['市值 500 億以上', r => g(r, 'cap') >= 500], pe: ['本益比 15 以下', r => g(r, 'pe') > 0 && g(r, 'pe') <= 15], dy: ['殖利率 5% 以上', r => g(r, 'dy') >= 5], stock: ['不含 ETF', r => !/^00/.test(r[0])] },
  };
  const ALL = Object.assign({}, ...Object.values(COND));
  const SORT = { amt: ['成交金額', r => g(r, 'amt'), r => `成交 ${fmt(g(r, 'amt'), 1)} 億`], chg: ['今天漲幅', r => g(r, 'chg'), r => `量比 ${fmt(g(r, 'vr'), 1)}`], r20: ['20 日漲幅', r => g(r, 'r20'), r => `20 日 ${pct(g(r, 'r20'), 1)}`], vr: ['量比', r => g(r, 'vr'), r => `量是 20 日均量 ${fmt(g(r, 'vr'), 1)} 倍`], ts: ['投信連買天數', r => g(r, 'ts'), r => `投信連買 ${Math.max(0, g(r, 'ts') || 0)} 天，5 日 ${sgn(g(r, 't5'), 0)} 張`], fs: ['外資連買天數', r => g(r, 'fs'), r => `外資連買 ${Math.max(0, g(r, 'fs') || 0)} 天，5 日 ${sgn(g(r, 'f5'), 0)} 張`], b20: ['離月線由近到遠', r => -Math.abs(g(r, 'b20')), r => `離月線 ${pct(g(r, 'b20'), 1)}`] };
  function scr() {
    const P = [...S.pick].filter(k => ALL[k]); const L = R.filter(r => P.every(k => { try { return ALL[k][1](r); } catch (e) { return false; } })), so = SORT[S.sort] || SORT.amt; L.sort((a, b) => (so[1](b) ?? -1e9) - (so[1](a) ?? -1e9));
    $('#mbody').innerHTML = `<section class="sec cond">${Object.entries(COND).map(([t, o]) => `<div class="cr"><h3>${t}</h3><div>${Object.entries(o).map(([k, [n]]) => `<button type="button" class="chip" data-cond="${k}" aria-pressed="${S.pick.has(k)}">${n}</button>`).join('')}</div></div>`).join('')}</section>
      <section class="sec"><h2>${P.length ? `${L.length} 檔符合` : '選一個以上的條件'}<label class="more">排序 <select id="msort">${Object.entries(SORT).map(([k, v]) => `<option value="${k}" ${k === S.sort ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></label></h2>${P.length ? (L.length ? L.slice(0, S.n).map(r => srow(r, 'chg', so[2](r) + (g(r, 'cap') ? `，市值 ${fmt(g(r, 'cap'), 0)} 億` : ''))).join('') + (L.length > S.n ? `<button type="button" class="btn wide" data-mmore="1">再看 40 檔</button>` : '') : '<p class="empty">沒有股票同時符合這些條件，少選一個試試。</p>') : ''}<p class="note">用 ${esc(md(S.scr.date))} 收盤、還原價計算。這是自己篩的名單，和晨報的 J1b 模型無關，沒有回測過。</p></section>`;
  }
  el.addEventListener('click', e => {
    const q = s => e.target.closest(s); let b;
    if (b = q('[data-mseg]')) { S.seg = b.dataset.mseg; keep(); render(); } else if (b = q('[data-mspan]')) { S.span = b.dataset.mspan; keep(); S.seg === 'ind' ? ind() : heat(); } else if (b = q('[data-flow]')) { S.flow = b.dataset.flow; keep(); flow(); } else if (b = q('[data-cond]')) { const k = b.dataset.cond; S.pick.has(k) ? S.pick.delete(k) : S.pick.add(k); S.n = 40; keep(); scr(); } else if (q('[data-mmore]')) { S.n += 40; scr(); } else if (b = q('[data-ind]')) { S.ind = S.ind === b.dataset.ind ? null : b.dataset.ind; ind(); }
    else if (q('#hm')) { const r = $('#hm').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, h = boxes.find(k => x >= k[0] && x < k[0] + k[2] && y >= k[1] && y < k[1] + k[3]); if (h) A.chart.open(h[4]); }
  });
  el.addEventListener('change', e => { if (e.target.id === 'msort') { S.sort = e.target.value; keep(); scr(); } });
  window.addEventListener('resize', () => { if (!el.hidden && S.seg === 'heat') drawHeat(); });
  A.marketShow = show; A.marketReload = () => { S.scr = null; if (!el.hidden) show(); }; A.onMarketQuotes = () => { if (!el.hidden && S.seg === 'heat' && S.scr) { S.span === 'chg' && drawHeat(); } };
  if (!el.hidden) show();
})();
