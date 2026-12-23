/* 強弱比較：最多六檔疊在同一張圖，起點都當 0%，看誰漲得多、誰比大盤強 */
(function () {
  'use strict';
  const A = window.APP, { $, esc, fmt, pct, cls, D, LIVE, CT, MY, tpeNow, marketPhase } = A;
  const IDX = { TSE01: '加權指數', OTC01: '櫃買指數', 'US:DJI': '道瓊工業', 'US:INX': 'S&P 500', 'US:IXIC': 'NASDAQ', 'US:SOX': '費城半導體' }, isUS = c => /^US:/.test(c), MAX = 6;
  const RANGE = [['T', '今天'], ['5', '一週'], ['1M', '一個月'], ['3M', '三個月'], ['6M', '半年'], ['YTD', '今年'], ['1Y', '一年'], ['3Y', '三年']], WORD = { T: '今天', 5: '近一週', '1M': '近一個月', '3M': '近三個月', '6M': '近半年', YTD: '今年以來', '1Y': '近一年', '3Y': '近三年' };
  const C = { codes: [], range: '3M', S: [], hi: null, cur: null, geo: null, col: {}, job: 0 }; try { const r = localStorage.getItem('cmp-range'); if (RANGE.some(x => x[0] === r)) C.range = r; } catch (e) {}
  const name = c => IDX[c] || A.uniName(c), qOf = c => { const q = D.quotes || {}; return c === 'TSE01' ? (q.index || {}).t00 : c === 'OTC01' ? (q.index || {}).o00 : (q.items || []).find(x => x.code === c); };
  const COL = ['--ma1', '--ma2', '--ma3', '--ma4', '--ma5', '--ma6']; // 顏色跟著股票走，移掉別檔不會換色；加權固定用灰色當基準
  function paintCol(c) { if (C.col[c]) return C.col[c]; if (c === 'TSE01') return C.col[c] = '--muted'; const used = new Set(C.codes.map(x => C.col[x])); return C.col[c] = COL.find(k => !used.has(k)) || COL[0]; }
  const css = k => getComputedStyle(document.documentElement).getPropertyValue(k).trim();
  function startOf(last) { const d = new Date(last + 'T00:00:00Z'), r = C.range; if (r === 'YTD') return `${last.slice(0, 4) - 1}-12-31`; const m = { '1M': 1, '3M': 3, '6M': 6, '1Y': 12, '3Y': 36 }[r], day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - m); d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); return d.toISOString().slice(0, 10); }
  // 每檔 → {code, pts:[[x, 報酬%]], base}；x＝日期字串或分時秒數
  function intraday(c) {
    if (isUS(c)) return { code: c, pts: [], why: '美股交易時間不同，不畫今天' }; if (A.isEsb(c)) return { code: c, pts: [], why: '興櫃沒有盤中走勢' }; const T = A.tks(c), x = qOf(c), d8 = String(LIVE.td[c] || ''), xd = String(x && x.date || '').replace(/-/g, ''); const ref = (A.REF()[d8] || {})[c] || (x && xd === d8 ? x.prev : null); A.cnFill(c);
    const sec = t => t.split(':').reduce((a, b) => a * 60 + +b, 0); return { code: c, date: d8, pts: ref && T.length ? (P => (P[0][0] <= 32700 ? [[32400, 0]] : P.length < 2 ? [P[0]] : []).concat(P))(T.filter(t => t[0] <= '13:33:59').map(t => [Math.min(48600, sec(t[0])), (t[1] / ref - 1) * 100])) : [], why: '走勢讀取中' };
  }
  async function load() {
    const my = ++C.job, R = C.range; let S;
    if (R === 'T') { S = C.codes.map(intraday); const d = S.map(s => s.date || '').sort().pop(); S.forEach(s => { if (s.date && s.date !== d) { s.pts = []; s.why = '今天還沒有走勢'; } }); C.day = d; }
    else {
      const L = await Promise.all(C.codes.map(c => A.chart.series(c, isUS(c) || IDX[c] ? 'D' : 'A').then(s => s && s.bars, () => null))); if (my !== C.job) return;
      const tw = L.filter((b, i) => b && b.length && !isUS(C.codes[i])), last = (tw.length ? tw : L.filter(b => b && b.length)).map(b => b[b.length - 1][0]).sort().pop(); if (!last) S = C.codes.map(c => ({ code: c, pts: [], why: '讀不到資料' }));
      else { const ref = (tw[0] || L.find(b => b && b.length)); const st = R === '5' ? (ref[Math.max(0, ref.length - 6)] || ref[0])[0] : startOf(last);
        S = C.codes.map((c, i) => { const b = L[i]; if (!b || !b.length) return { code: c, pts: [], why: '讀不到資料' }; let k = -1; for (let j = 0; j < b.length && b[j][0] <= st; j++) k = j; const late = k < 0; if (late) k = 0; const base = b[k][4]; return { code: c, late: late ? b[0][0] : null, pts: b.slice(k).map((z, j) => [j ? z[0] : late ? z[0] : st, (z[4] / base - 1) * 100]) }; }); }
    }
    if (my !== C.job) return; S.forEach(s => { if (s.pts.length) { s.ret = s.pts[s.pts.length - 1][1]; let pk = -1e9, dd = 0; s.pts.forEach(p => { const v = 100 + p[1]; pk = Math.max(pk, v); dd = Math.min(dd, (v / pk - 1) * 100); }); s.dd = dd; } });
    C.S = S; render();
  }
  function at(s, x) { let v = null; for (const p of s.pts) { if (p[0] <= x) v = p[1]; else break; } return v; }
  function render() {
    if ($('#cmp').hidden) return; const S = C.S, ok = S.filter(s => s.pts.length > 1), base = ok.find(s => s.code === 'TSE01'); draw();
    const xs = C.cur, val = s => xs == null ? s.ret : at(s, xs); const O = S.slice().sort((a, b) => (b.pts.length ? val(b) ?? -1e9 : -1e10) - (a.pts.length ? val(a) ?? -1e9 : -1e10)); const bv = base ? val(base) : null;
    const best = O.find(s => s.pts.length > 1 && s.code !== 'TSE01'), w = xs == null ? WORD[C.range] : C.range === 'T' ? `到 ${lab(xs)}` : `到 ${xs.replace(/-/g, '/')}`;
    const n = ok.filter(s => s.code !== 'TSE01').length; $('#cmpsay').innerHTML = !best ? '讀取中…' : `${w}${n > 1 ? `${val(best) < 0 ? '跌最少的是' : '最強的是'}${esc(name(best.code))}` : esc(name(best.code))} <b class="${cls(val(best))}">${pct(val(best))}</b>${bv != null && val(best) != null ? `，${val(best) >= bv ? '贏' : '輸'}大盤 ${Math.abs(val(best) - bv).toFixed(1)} 個百分點` : ''}。`;
    $('#cmpr').innerHTML = RANGE.map(([k, t]) => `<button type="button" data-cr="${k}" aria-pressed="${k === C.range}">${t}</button>`).join('');
    $('#cmpl').innerHTML = `<div class="cmh"><span></span><span>由強到弱</span><span>漲跌</span><span>比大盤</span><span>最大回檔</span><span></span></div>` + O.map(s => { const v = s.pts.length > 1 ? val(s) : null, d = v != null && bv != null && s.code !== 'TSE01' ? v - bv : null; return `<div class="cmrow${C.hi && C.hi !== s.code ? ' dim' : ''}" data-ch="${esc(s.code)}"><i style="background:var(${paintCol(s.code)})"></i><span class="nm"><b>${esc(name(s.code))}</b><small>${v == null ? esc(s.pts.length > 1 ? '還沒上市' : s.why || '') : s.late ? `${s.late.slice(2).replace(/-/g, '/')} 起算` : IDX[s.code] ? '指數' : esc(s.code)}</small></span><span class="r ${cls(v)}">${v == null ? '—' : pct(v, 1)}</span><span class="${d == null ? '' : cls(d)}">${d == null ? '—' : (d > 0 ? '+' : '') + d.toFixed(1)}</span><span>${s.dd == null ? '—' : s.dd.toFixed(1) + '%'}</span><button type="button" data-cx="${esc(s.code)}" aria-label="移除${esc(name(s.code))}">×</button></div>`; }).join('');
    $('#cmpn').textContent = `起點都當作 0%。${C.range === 'T' ? '今天的漲跌從昨收算起。' : '個股用還原價（含配息配股），指數不含息。'}「比大盤」是和加權指數差幾個百分點。點一列只看那條線，在圖上左右滑可以看當時的數字。`; sugg();
  }
  const lab = x => `${Math.floor(x / 3600)}:${String(Math.floor(x % 3600 / 60)).padStart(2, '0')}`;
  function draw() {
    const cv = $('#cmpc'), W = cv.parentElement.clientWidth, H = W > 620 ? 380 : 320, dpr = Math.min(window.devicePixelRatio || 1, 3); if (!W) return; cv.width = W * dpr; cv.height = H * dpr; cv.style.height = H + 'px'; const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    const font = css('--num'), L = 8, Rr = 88, t0 = 12, b0 = 22, pw = W - L - Rr, ph = H - t0 - b0, S = C.S.filter(s => s.pts.length > 1), F = (z, w) => c.font = `${w || 500} ${z}px ${font}`; if (!S.length) { F(13); c.fillStyle = css('--muted'); c.textAlign = 'center'; c.fillText(C.S.length ? '這段時間沒有可以畫的走勢' : '讀取中…', W / 2, H / 2); C.geo = null; return; }
    const T = C.range === 'T', num = x => T ? x : Date.parse(x) / 864e5; let x0 = T ? 32400 : Math.min(...S.map(s => num(s.pts[0][0]))), x1 = T ? 48600 : Math.max(...S.map(s => num(s.pts[s.pts.length - 1][0]))); if (x1 === x0) x1 = x0 + 1; let lo = 0, hi = 0; S.forEach(s => s.pts.forEach(p => { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); })); const pad = (hi - lo) * .06 || .5; lo -= pad; hi += pad;
    const X = x => L + (num(x) - x0) / (x1 - x0) * pw, Y = v => t0 + (hi - v) / (hi - lo) * ph; const r = (hi - lo) / 5, p10 = Math.pow(10, Math.floor(Math.log10(r))), q = r / p10, st = (q < 1.5 ? 1 : q < 3 ? 2 : q < 7 ? 5 : 10) * p10;
    F(10.5); c.textBaseline = 'bottom'; c.textAlign = 'left'; for (let v = Math.ceil(lo / st) * st; v < hi; v += st) { const z = Math.abs(v) < st / 1e3, y = Math.round(Y(v)) + .5; c.strokeStyle = z ? css('--line2') : css('--line'); c.lineWidth = z ? 1.4 : 1; c.beginPath(); c.moveTo(L, y); c.lineTo(L + pw, y); c.stroke(); c.fillStyle = css('--muted'); c.fillText(`${v > 0 && !z ? '+' : ''}${z ? 0 : +v.toFixed(st < 1 ? 1 : 0)}%`, L + 1, y - 1); }
    c.textBaseline = 'top'; c.textAlign = 'center'; c.fillStyle = css('--muted'); if (T) [9, 10, 11, 12, 13].forEach(h => c.fillText(h, Math.max(L + 5, X(h * 3600)), H - b0 + 6)); else { const B = S.reduce((a, s) => s.pts.length > a.pts.length ? s : a), P = B.pts; let lx = -99; const span = x1 - x0; P.forEach((p, i) => { if (!i) return; const a = p[0], b = P[i - 1][0]; const t = span <= 45 ? (span < 12 || i % 5 === 0 ? `${+a.slice(5, 7)}/${+a.slice(8)}` : null) : a.slice(0, 7) !== b.slice(0, 7) ? (a.slice(5, 7) === '01' ? a.slice(0, 4) : span < 420 ? +a.slice(5, 7) + '月' : null) : null; const x = X(a); if (!t || x - lx < 34 || x > L + pw - 8 && span > 45) return; c.fillText(t, x, H - b0 + 6); lx = x; }); }
    const order = S.slice().sort((a, b) => (a.code === C.hi) - (b.code === C.hi) || (b.code === 'TSE01') - (a.code === 'TSE01')); c.lineJoin = 'round';
    order.forEach(s => { c.strokeStyle = css(paintCol(s.code)); c.globalAlpha = C.hi && C.hi !== s.code ? .22 : 1; c.lineWidth = C.hi === s.code ? 3 : 2; c.setLineDash(s.code === 'TSE01' ? [5, 3] : []); c.beginPath(); s.pts.forEach((p, i) => i ? c.lineTo(X(p[0]), Y(p[1])) : c.moveTo(X(p[0]), Y(p[1]))); c.stroke(); }); c.setLineDash([]); c.globalAlpha = 1;
    // 線尾直接寫名字，擠在一起就往上下推開
    const E = S.map(s => ({ s, y: Y(s.ret) })).sort((a, b) => a.y - b.y), gap = 27; for (let k = 0; k < 40; k++) { let mv = 0; E.forEach((e, i) => { e.y = Math.max(t0 + 12, Math.min(t0 + ph - 12, e.y)); if (i && e.y - E[i - 1].y < gap) { const d = (gap - (e.y - E[i - 1].y)) / 2; E[i - 1].y -= d; e.y += d; mv = 1; } }); if (!mv) break; }
    E.forEach(({ s, y }) => { const xe = X(s.pts[s.pts.length - 1][0]), k = css(paintCol(s.code)); c.globalAlpha = C.hi && C.hi !== s.code ? .35 : 1; c.fillStyle = k; c.beginPath(); c.arc(xe, Y(s.ret), 3.2, 0, 7); c.fill(); c.save(); c.strokeStyle = k; c.globalAlpha *= .45; c.lineWidth = 1; c.setLineDash([1, 4]); c.beginPath(); c.moveTo(xe + 5, Y(s.ret)); c.lineTo(L + pw + 9, y); c.stroke(); c.restore(); c.fillRect(L + pw + 9, y - 11, 3, 22); c.textAlign = 'left'; c.fillStyle = css('--fg'); F(11.5, 700); c.textBaseline = 'bottom'; let n = name(s.code).replace('指數', ''); while (c.measureText(n).width > Rr - 18 && n.length > 2) n = n.slice(0, -1); c.fillText(n, L + pw + 16, y + 1); F(11, 600); c.textBaseline = 'top'; c.fillStyle = css(s.ret > 0 ? '--up' : s.ret < 0 ? '--down' : '--muted'); c.fillText(pct(s.ret, 1), L + pw + 16, y); }); c.globalAlpha = 1;
    if (C.cur != null) { const x = X(C.cur); c.strokeStyle = css('--fg'); c.globalAlpha = .6; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(x, t0); c.lineTo(x, t0 + ph); c.stroke(); c.setLineDash([]); c.globalAlpha = 1; S.forEach(s => { const v = at(s, C.cur); if (v == null) return; c.fillStyle = css(paintCol(s.code)); c.beginPath(); c.arc(x, Y(v), 4, 0, 7); c.fill(); c.strokeStyle = css('--paper'); c.lineWidth = 1.5; c.stroke(); }); }
    C.geo = { L, pw, x0, x1, T, P: S.reduce((a, s) => s.pts.length > a.pts.length ? s : a).pts, num };
  }
  function sugg() {
    const q = $('#cmpq').value.trim().toLowerCase().replace(/臺/g, '台'), has = c => C.codes.includes(c), full = C.codes.length >= MAX; let L; if (full) { $('#cmps').innerHTML = `<p class="note" style="margin:0">最多比 ${MAX} 檔，先按 × 移掉一檔。</p>`; return; }
    if (q) { const U = Object.keys(IDX).map(c => ({ code: c, name: IDX[c] })).concat((A.uniList() || []).filter(x => !IDX[x.code] && x.code !== 'FUT')); L = U.filter(x => x.code.toLowerCase().startsWith(q)).concat(U.filter(x => !x.code.toLowerCase().startsWith(q) && (x.name || '').toLowerCase().replace(/臺/g, '台').includes(q))).slice(0, 12); } else L = [...new Set(['TSE01', '0050', 'OTC01', 'US:SOX', 'US:IXIC'].concat(A.j1Rows().map(x => x.code), MY.codes))].slice(0, 24).map(c => ({ code: c, name: name(c) }));
    L = L.filter(x => !has(x.code)); $('#cmps').innerHTML = L.length ? L.map(x => `<button type="button" data-ca="${esc(x.code)}">＋ ${esc(x.name)}</button>`).join('') : q ? '<p class="note" style="margin:0">找不到，或已經在比較裡。</p>' : '';
  }
  const save = () => { try { localStorage.setItem('cmp-codes', JSON.stringify(C.codes)); } catch (e) {} };
  function live() { if (C.codes.some(c => !isUS(c) && !qOf(c))) A.livePoll(true); if (LIVE.tlLoaded && C.codes.some(c => !isUS(c) && !LIVE.tlLoaded.has(c))) A.loadServerTicks(); }
  function open(codes) {
    let L = codes === 'my' ? ['TSE01'].concat(MY.codes) : codes; if (codes !== 'my' && L.length < 3) { try { const o = JSON.parse(localStorage.getItem('cmp-codes') || '[]'); if (o.includes(L[0])) L = o; } catch (e) {} } // 同一檔再打開，沿用上次加的
    C.codes = [...new Set(L)].filter(c => c !== 'FUT').slice(0, MAX); C.col = {}; C.codes.forEach(paintCol); C.S = []; C.hi = C.cur = null; $('#cmpq').value = ''; const b = $('#cmp'), was = !b.hidden; b.hidden = false; document.body.classList.add('vopen'); b.scrollTop = 0; if (!was) try { history.pushState({ cmp: 1, chart: A.chart.isOpen() ? 1 : 0 }, '', location.hash); } catch (e) {} A.uniLoad().then(() => render()); render(); load(); setTimeout(live, 300);
  }
  function close(pop) { if ($('#cmp').hidden) return; $('#cmp').hidden = true; C.job++; if (!A.chart.isOpen()) document.body.classList.remove('vopen'); if (!pop && history.state && history.state.cmp) history.back(); }
  window.addEventListener('popstate', () => close(true)); document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); }); window.addEventListener('resize', () => { if (!$('#cmp').hidden) draw(); });
  document.addEventListener('click', e => { const b = e.target.closest('[data-cmp]'); if (b) open('my'); });
  $('#cmp').addEventListener('click', e => {
    const q = s => e.target.closest(s); let b; if (q('#cmpx')) close(); else if (b = q('[data-cr]')) { if (C.range === b.dataset.cr) return; C.range = b.dataset.cr; C.cur = null; C.S = []; try { localStorage.setItem('cmp-range', C.range); } catch (e2) {} render(); load(); }
    else if (b = q('[data-cx]')) { C.codes = C.codes.filter(c => c !== b.dataset.cx); delete C.col[b.dataset.cx]; if (C.hi === b.dataset.cx) C.hi = null; C.S = C.S.filter(s => s.code !== b.dataset.cx); save(); render(); if (C.codes.length) load(); }
    else if (b = q('[data-ca]')) { if (C.codes.length < MAX) { C.codes.push(b.dataset.ca); paintCol(b.dataset.ca); $('#cmpq').value = ''; save(); sugg(); load(); setTimeout(live, 100); } }
    else if (b = q('[data-ch]')) { C.hi = C.hi === b.dataset.ch ? null : b.dataset.ch; render(); }
  });
  $('#cmpq').addEventListener('input', sugg);
  { const cv = $('#cmpc'); const mv = e => { const g = C.geo; if (!g) return; const r = cv.getBoundingClientRect(), n = g.x0 + Math.max(0, Math.min(1, (e.clientX - r.left - g.L) / g.pw)) * (g.x1 - g.x0); let b = g.P[0]; g.P.forEach(p => { if (Math.abs(g.num(p[0]) - n) < Math.abs(g.num(b[0]) - n)) b = p; }); if (C.cur !== b[0]) { C.cur = b[0]; render(); } }; let dn = false; cv.addEventListener('pointerdown', e => { dn = true; mv(e); }); cv.addEventListener('pointermove', e => { if (dn || e.pointerType === 'mouse') mv(e); }); const up = () => { dn = false; if (C.cur != null) { C.cur = null; render(); } }; ['pointerup', 'pointercancel', 'pointerleave'].forEach(k => cv.addEventListener(k, up)); }
  // 盤中跟著更新：今天 5 秒，日線 60 秒
  let t = 0; setInterval(() => { if ($('#cmp').hidden || C.cur != null || document.visibilityState !== 'visible') return; const T = C.range === 'T'; if (!T && marketPhase() !== 'open') return; if (Date.now() - t < (T ? 5000 : 60000)) return; t = Date.now(); load(); }, 2500);
  let tj = 0; A.cmp = { onTicks: () => { if ($('#cmp').hidden || C.range !== 'T' || C.cur != null) return; clearTimeout(tj); tj = setTimeout(load, 200); }, open, close, isOpen: () => !$('#cmp').hidden, codes: () => C.codes, C };
})();
