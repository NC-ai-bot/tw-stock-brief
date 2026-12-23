/* K 線頁：日／還原日／週／月／季／年 K、分 K、分時，均線扣抵、分價量、副圖、籌碼、基本面 */
(function () {
  'use strict';
  const A = window.APP, fetch = A.fetch; const { $, esc, fmt, fmtP, pct, sgn, cls, md, ymd8, fmtD8, D, LIVE, tpeNow, marketPhase, j1Rows, getJSON, tick, limits } = A;
  const isUS = c => /^US:/.test(c || ''), isIdx = c => c === 'TSE01' || c === 'OTC01' || isUS(c), isFut = c => c === 'FUT', isETF = c => /^0/.test(c || ''), isEsb = c => A.isEsb(c);
  const store = { get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const MINS = ['1', '5', '15', '30', '60'];
  const isMin = p => MINS.includes(p), isDay = p => p === 'D' || p === 'A';
  const PERIODS = {
    T: { label: '分時', n: 90, mas: [] }, 1: { label: '1 分', n: 90, mas: [5, 20, 60] }, 5: { label: '5 分', n: 90, mas: [5, 10, 20, 60] }, 15: { label: '15 分', n: 90, mas: [5, 10, 20, 60] }, 30: { label: '30 分', n: 90, mas: [5, 10, 20, 60] }, 60: { label: '60 分', n: 90, mas: [5, 10, 20, 60] },
    D: { label: '日', n: 80, mas: [5, 10, 20, 60, 120, 240] }, A: { label: '還原', n: 80, mas: [5, 10, 20, 60, 120, 240] }, W: { label: '週', n: 80, mas: [5, 10, 20, 60] }, M: { label: '月', n: 70, mas: [5, 10, 20, 60] }, Q: { label: '季', n: 44, mas: [4, 8, 12, 20] }, Y: { label: '年', n: 14, mas: [3, 5, 10] }, X: { label: '四格', n: 60, mas: [5, 20, 60] },
  };
  const DAYNAME = { 5: '週線', 10: '雙週線', 20: '月線', 60: '季線', 120: '半年線', 240: '年線' };
  const DAYCH = { 5: '週', 10: '雙', 20: '月', 60: '季', 120: '半', 240: '年' };
  const UNIT = { W: '週', M: '月', Q: '季', Y: '年' };
  const maName = (p, n) => isDay(p) ? DAYNAME[n] : isMin(p) ? `${n} 根均線` : `${n} ${UNIT[p] || ''}均線`;
  const maCh = (p, n) => isDay(p) ? DAYCH[n] : String(n);
  const MACOL = ['--ma1', '--ma2', '--ma3', '--ma4', '--ma5', '--ma6'];
  const nextWord = p => isDay(p) ? '下一個交易日' : isMin(p) ? '下一根' : `下${UNIT[p] === '月' ? '個月' : '一' + UNIT[p]}`;
  const nowWord = p => isDay(p) ? '今天' : isMin(p) ? '這一根' : `本${UNIT[p]}`;

  const K = { cache: {}, code: null, period: store.get('k-period', 'D'), n: 80, end: null, cur: null, geo: null, series: null, tab: store.get('k-tab', 'ma'), what: null,
    ov: Object.assign({ ma: true, ded: true, sr: false, vp: false, boll: false, gmma: false, river: false, log: false, cdp: false }, store.get('k-ov', {})), hide: new Set(store.get('k-hide', [])), panes: store.get('k-panes', ['KD', 'MACD']) };
  if (!PERIODS[K.period]) K.period = 'D'; K.n = PERIODS[K.period].n;
  let PERS = null;
  async function pers() { if (PERS) return PERS; try { PERS = (await getJSON('data/per_all.json')).data || {}; } catch (e) { PERS = {}; } return PERS; }
  let DIVS = null;
  async function divs() { if (DIVS) return DIVS; try { DIVS = (await getJSON('data/divs_all.json')).data || {}; } catch (e) { DIVS = {}; } return DIVS; }
  function levelsFor(code) {
    const L = [];
    const po = D.pool_out || {}, pool = D.pool || {}, i1 = D.i1 || {};
    const seen = {};
    const put = (v, label, color) => { if (v != null && !seen[label]) { seen[label] = 1; L.push({ v: +v, label, color }); } };
    (po.new || []).concat((pool.positions || []).filter(x => x.status === 'pending')).forEach(x => { if (x.code === code) { put(x.cap, '可買入上限', '--w4'); put(x.stop_now, '出場線', '--down'); } });
    (pool.positions || []).forEach(x => { if (x.code === code && x.status !== 'pending') { put(x.entry, '進場', '--support'); put(x.stop_now, '出場線', '--down'); } });
    j1Rows().forEach(x => { if (x.code === code) { if (x.status === 'pending') put(x.cap, '可買入上限', '--w4'); else put(x.entry, '進場', '--support'); put(x.stop_now, '出場線', '--down'); } });
    (i1.new || []).forEach(x => { if (x.code === code) { put(x.cap, 'I1 上限', '--i1'); put(x.stop_now, 'I1 出場線', '--i1'); } });
    (i1.holding || []).forEach(x => { if (x.code === code) { put(x.entry, 'I1 進場', '--i1'); put(x.stop_now, 'I1 出場線', '--i1'); } });
    return L;
  }
  function adjustBars(bars, events, code) {
    // 向後還原：每個除權息日之前的 o/h/l/c × 係數、量 ÷ 係數（係數＝參考價／前一日收盤，與證交所一致，含減資／分割）
    const out = bars.map(b => b.slice());
    if (isIdx(code)) return out;
    const evs = events.slice().sort((x, y) => x[0] < y[0] ? -1 : 1);
    evs.forEach(([d, f]) => {
      let i = out.findIndex(b => b[0] >= d);
      if (i <= 0 || !(f > 0 && f !== 1)) return;
      // 資料庫若已含該日跳空（前收與開盤差距與係數相符）才還原；否則可能是資料缺日，仍以係數為準
      for (let j = 0; j < i; j++) { const b = out[j]; b[1] *= f; b[2] *= f; b[3] *= f; b[4] *= f; b[5] /= f; }
    });
    // 分割／面額變更（係數清單沒有的情況）：開盤比前收低於七成且接近整數倍
    for (let j = 1; j < out.length; j++) {
      const prev = out[j - 1][4], o = out[j][1];
      if (o / prev < 0.7) { for (const k of [2, 3, 4, 5, 10, 20]) { if (Math.abs(o / (prev / k) - 1) <= 0.105) { for (let t = 0; t < j; t++) { const b = out[t]; b[1] /= k; b[2] /= k; b[3] /= k; b[4] /= k; b[5] *= k; } break; } } }
    }
    out.forEach(b => { for (let t = 1; t <= 4; t++) b[t] = Math.round(b[t] * 100) / 100; b[5] = Math.round(b[5]); });
    return out;
  }
  const TA = {
    sma: (a, n) => a.map((_, i) => i + 1 < n ? null : a.slice(i + 1 - n, i + 1).reduce((x, y) => x + y, 0) / n),
    ema: (a, n) => { const k = 2 / (n + 1); let e = null; return a.map(v => (e = e == null ? v : v * k + e * (1 - k))); },
    clamp: v => Math.max(0, Math.min(100, Math.round(v))),
    lin: (v, lo, hi) => TA.clamp((v - lo) / (hi - lo) * 100), // v 在 lo..hi 之間線性對應 0..100
  };
  function computeTA(bars) {
    if (!bars || bars.length < 60) return null;
    const c = bars.map(b => b[4]), h = bars.map(b => b[2]), l = bars.map(b => b[3]), v = bars.map(b => b[5] || 0), n = c.length, i = n - 1;
    const last = c[i], items = [];
    const add = (name, val, score, w, note) => items.push({ name, val, score: TA.clamp(score), w, note });
    // 1. 均線
    const m5 = TA.sma(c, 5), m10 = TA.sma(c, 10), m20 = TA.sma(c, 20), m60 = TA.sma(c, 60), m120 = TA.sma(c, 120);
    const mas = [m5[i], m10[i], m20[i], m60[i], m120[i]].filter(x => x != null);
    const above = mas.filter(m => last > m).length;
    const aligned = m5[i] > m10[i] && m10[i] > m20[i] && m20[i] > m60[i];
    const alignedBear = m5[i] < m10[i] && m10[i] < m20[i] && m20[i] < m60[i];
    add('均線位置', `站上 ${above}／${mas.length} 條（5/10/20/60/120 日）${aligned ? '，多頭排列' : alignedBear ? '，空頭排列' : ''}`, above / mas.length * 100 * 0.8 + (aligned ? 20 : alignedBear ? 0 : 10), 1.5, '收盤在越多條均線之上越偏多；短中長均線由上而下排列為多頭排列');
    // 2. 月線與季線方向
    const slope = (m, k) => m[i] != null && m[i - k] != null ? (m[i] / m[i - k] - 1) * 100 : null;
    const s20 = slope(m20, 5), s60 = slope(m60, 10);
    if (s20 != null) add('月線／季線方向', `月線 5 日 ${s20 >= 0 ? '+' : ''}${s20.toFixed(1)}%${s60 != null ? `，季線 10 日 ${s60 >= 0 ? '+' : ''}${s60.toFixed(1)}%` : ''}`, (TA.lin(s20, -3, 3) + (s60 != null ? TA.lin(s60, -3, 3) : 50)) / 2, 1, '均線向上為多方趨勢');
    // 3. 乖離
    if (m20[i]) { const bias = (last / m20[i] - 1) * 100; add('月線乖離', `${bias >= 0 ? '+' : ''}${bias.toFixed(1)}%`, bias > 12 ? 60 : bias < -12 ? 40 : TA.lin(bias, -8, 8), 0.7, '正乖離偏多，但超過約 +12% 視為過熱、不再加分；負乖離過大視為超跌'); }
    // 4. MACD
    const e12 = TA.ema(c, 12), e26 = TA.ema(c, 26), dif = e12.map((x, j) => x - e26[j]), dea = TA.ema(dif, 9), hist = dif.map((x, j) => x - dea[j]);
    const hs = hist[i] / last * 100, hRise = hist[i] > hist[i - 1];
    add('MACD', `DIF ${dif[i].toFixed(2)}／MACD ${dea[i].toFixed(2)}，柱 ${hist[i] >= 0 ? '+' : ''}${hist[i].toFixed(2)}${hRise ? '（放大）' : '（縮小）'}`, 50 + (dif[i] > dea[i] ? 20 : -20) + (dif[i] > 0 ? 10 : -10) + (hRise ? 10 : -10) + TA.lin(hs, -2, 2) / 10 - 5, 1.2, 'DIF 在 MACD 之上且在零軸上方偏多；紅柱放大為動能增強');
    // 5. KD
    let kk = 50, dd = 50; const kArr = [], dArr = [];
    for (let j = 0; j < n; j++) { if (j < 8) { kArr.push(null); dArr.push(null); continue; } const hh = Math.max(...h.slice(j - 8, j + 1)), ll = Math.min(...l.slice(j - 8, j + 1)); const rsv = hh === ll ? 50 : (c[j] - ll) / (hh - ll) * 100; kk = kk * 2 / 3 + rsv / 3; dd = dd * 2 / 3 + kk / 3; kArr.push(kk); dArr.push(dd); }
    const kv = kArr[i], dv = dArr[i], kx = kArr[i] > dArr[i] && kArr[i - 1] <= dArr[i - 1], dx = kArr[i] < dArr[i] && kArr[i - 1] >= dArr[i - 1];
    add('KD（9,3,3）', `K ${kv.toFixed(0)}／D ${dv.toFixed(0)}${kx ? '，黃金交叉' : dx ? '，死亡交叉' : kv > dv ? '，K 在 D 上' : '，K 在 D 下'}${kv > 80 ? '，高檔' : kv < 20 ? '，低檔' : ''}`, kv * 0.6 + (kv > dv ? 25 : 5) + (kx ? 10 : dx ? -10 : 0) + (kv > 85 ? -10 : 0), 1, 'K 在 D 之上偏多；80 以上為高檔鈍化風險，20 以下為低檔');
    // 6. RSI
    let g = 0, lo = 0; for (let j = i - 13; j <= i; j++) { const d = c[j] - c[j - 1]; if (d > 0) g += d; else lo -= d; } const rsi = g + lo === 0 ? 50 : g / (g + lo) * 100;
    add('RSI（14）', `${rsi.toFixed(0)}${rsi > 70 ? '，超買' : rsi < 30 ? '，超賣' : ''}`, rsi > 80 ? 70 : rsi, 1, '50 以上偏多；70 以上超買、30 以下超賣');
    // 7. 布林
    if (m20[i]) { const sd = Math.sqrt(c.slice(i - 19, i + 1).reduce((a, x) => a + (x - m20[i]) ** 2, 0) / 20); const pb = sd ? (last - (m20[i] - 2 * sd)) / (4 * sd) : .5; const bw = m20[i] ? 4 * sd / m20[i] * 100 : 0; add('布林通道 %B', `${(pb * 100).toFixed(0)}%（帶寬 ${bw.toFixed(1)}%）${pb > 1 ? '，突破上軌' : pb < 0 ? '，跌破下軌' : ''}`, TA.lin(pb, -0.1, 1.1), 0.8, '%B 50% 以上在中軌之上偏多；帶寬越窄代表盤整、之後易有大波動'); }
    // 8. 威廉 %R
    { const hh = Math.max(...h.slice(i - 13, i + 1)), ll = Math.min(...l.slice(i - 13, i + 1)); const wr = hh === ll ? -50 : (hh - last) / (hh - ll) * -100; add('威廉 %R（14）', `${wr.toFixed(0)}${wr > -20 ? '，強勢區' : wr < -80 ? '，超賣區' : ''}`, 100 + wr, 0.7, '−20 以上為強勢、−80 以下為超賣（晨報 W4 用的就是 %R 回檔後站回 −50）'); }
    // 9. DMI / ADX
    { const tr = [], pdm = [], mdm = []; for (let j = 1; j < n; j++) { tr.push(Math.max(h[j] - l[j], Math.abs(h[j] - c[j - 1]), Math.abs(l[j] - c[j - 1]))); const up = h[j] - h[j - 1], dn = l[j - 1] - l[j]; pdm.push(up > dn && up > 0 ? up : 0); mdm.push(dn > up && dn > 0 ? dn : 0); }
      const w = (a) => { let s = a.slice(0, 14).reduce((x, y) => x + y, 0); const out = [s]; for (let j = 14; j < a.length; j++) { s = s - s / 14 + a[j]; out.push(s); } return out; };
      const tr14 = w(tr), p14 = w(pdm), m14 = w(mdm); const pdi = p14.map((x, j) => x / tr14[j] * 100), mdi = m14.map((x, j) => x / tr14[j] * 100); const dx = pdi.map((x, j) => (x + mdi[j]) ? Math.abs(x - mdi[j]) / (x + mdi[j]) * 100 : 0);
      let adx = dx.slice(0, 14).reduce((x, y) => x + y, 0) / 14; for (let j = 14; j < dx.length; j++) adx = (adx * 13 + dx[j]) / 14;
      const P = pdi[pdi.length - 1], M = mdi[mdi.length - 1]; const dir = P > M ? 1 : -1;
      add('DMI／ADX（14）', `+DI ${P.toFixed(0)}／−DI ${M.toFixed(0)}，ADX ${adx.toFixed(0)}${adx > 25 ? '（趨勢明確）' : '（趨勢弱）'}`, 50 + dir * Math.min(50, adx) * 0.8 + dir * Math.min(10, Math.abs(P - M) / 2), 1, '+DI 大於 −DI 為多方；ADX 越高趨勢越強（不分方向）'); }
    // 10. 超級趨勢線（ATR10×3，晨報的出場線）
    { const tr = c.map((_, j) => j ? Math.max(h[j] - l[j], Math.abs(h[j] - c[j - 1]), Math.abs(l[j] - c[j - 1])) : h[j] - l[j]); const atr = TA.sma(tr, 10);
      let st = null, dirU = true, prevU = null, prevL = null;
      for (let j = 10; j < n; j++) { const mid = (h[j] + l[j]) / 2; let up = mid + 3 * atr[j], lw = mid - 3 * atr[j]; if (prevL != null && c[j - 1] > prevL) lw = Math.max(lw, prevL); if (prevU != null && c[j - 1] < prevU) up = Math.min(up, prevU); if (dirU && c[j] < lw) dirU = false; else if (!dirU && c[j] > up) dirU = true; st = dirU ? lw : up; prevU = up; prevL = lw; }
      const d = (last / st - 1) * 100; add('超級趨勢線（ATR10×3）', `${dirU ? '多方' : '空方'}，線在 ${fmtP(st)}（距 ${d >= 0 ? '+' : ''}${d.toFixed(1)}%）`, dirU ? 60 + TA.lin(d, 0, 15) * 0.4 : 40 - TA.lin(-d, 0, 15) * 0.4, 1.3, '收盤在線上為多方（晨報用它當出場線）；距離越遠越不容易被洗出'); }
    // 11. 20 日區間位置
    { const hh = Math.max(...h.slice(i - 19, i + 1)), ll = Math.min(...l.slice(i - 19, i + 1)); const pos = hh === ll ? .5 : (last - ll) / (hh - ll); const nh = last >= Math.max(...c.slice(i - 59, i)); add('20 日區間位置', `${(pos * 100).toFixed(0)}%${nh ? '，創 60 日新高' : ''}`, pos * 100 * 0.9 + (nh ? 10 : 0), 0.8, '在近 20 日高低區間的位置；接近高點偏多'); }
    // 12. 量能
    { const v5 = TA.sma(v, 5)[i], v20 = TA.sma(v, 20)[i]; if (v20) { const r = v5 / v20; const upDay = last > c[i - 1]; const pv = upDay && v[i] > v20 ? '價漲量增' : !upDay && v[i] > v20 * 1.3 ? '價跌量增' : upDay && v[i] < v20 * .7 ? '價漲量縮' : ''; add('量能', `5 日均量／20 日均量 ${r.toFixed(2)}${pv ? '，' + pv : ''}`, TA.lin(r, 0.5, 1.6) * 0.7 + (pv === '價漲量增' ? 30 : pv === '價跌量增' ? 0 : 15), 0.8, '量能放大配合上漲偏多；價跌量增偏空'); } }
    const W = items.reduce((a, x) => a + x.w, 0), score = TA.clamp(items.reduce((a, x) => a + x.score * x.w, 0) / W);
    return { score, items, date: bars[i][0] };
  }
  function taLabel(s) { return s >= 80 ? '強烈偏多' : s >= 60 ? '偏多' : s > 40 ? '中性' : s > 20 ? '偏空' : '強烈偏空'; }
  function taColor(s) { return s >= 60 ? 'var(--up)' : s > 40 ? 'var(--strong)' : 'var(--down)'; }
  function gaugeSVG(score) {
    const W = 260, H = 150, cx = 130, cy = 130, r = 105; const a = Math.PI * (1 - score / 100); const nx = cx + Math.cos(a) * (r - 12), ny = cy - Math.sin(a) * (r - 12);
    const arc = (s0, s1, col) => { const a0 = Math.PI * (1 - s0 / 100), a1 = Math.PI * (1 - s1 / 100); const x0 = cx + Math.cos(a0) * r, y0 = cy - Math.sin(a0) * r, x1 = cx + Math.cos(a1) * r, y1 = cy - Math.sin(a1) * r; return `<path d="M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}" stroke="${col}" stroke-width="16" fill="none" stroke-linecap="butt"/>`; };
    return `<svg class="gauge" viewBox="0 0 ${W} ${H}" aria-label="多空分數 ${score}">
      ${arc(0, 20, 'var(--down)')}${arc(20.5, 40, 'color-mix(in srgb,var(--down) 55%,transparent)')}${arc(40.5, 60, 'color-mix(in srgb,var(--strong) 70%,transparent)')}${arc(60.5, 80, 'color-mix(in srgb,var(--up) 55%,transparent)')}${arc(80.5, 100, 'var(--up)')}
      <text x="18" y="${cy + 16}" font-size="11" fill="var(--muted)">空</text><text x="${W - 18}" y="${cy + 16}" font-size="11" fill="var(--muted)" text-anchor="end">多</text>
      <line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="var(--fg)" stroke-width="3" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="6" fill="var(--fg)"/>
</svg>`;
  }
  function srLevels(all, endI, period) {
    const look = (period === 'D' || period === 'A') ? 160 : period === 'W' ? 120 : period === 'M' ? 60 : 0;
    if (!look) return [];
    const k = (period === 'D' || period === 'A') ? 3 : 2;
    const from = Math.max(0, endI - look), seg = all.slice(from, endI), n = seg.length;
    if (n < k * 2 + 5) return [];
    const last = seg[n - 1][4];
    const piv = [];
    for (let i = k; i < n - k; i++) {
      let ph = true, pl = true;
      for (let j = i - k; j <= i + k; j++) { if (j === i) continue; if (seg[j][2] >= seg[i][2]) ph = false; if (seg[j][3] <= seg[i][3]) pl = false; }
      if (ph) piv.push({ v: seg[i][2], i, t: 'H' });
      if (pl) piv.push({ v: seg[i][3], i, t: 'L' });
    }
    // 加入區間最高／最低
    let hiI = 0, loI = 0; seg.forEach((b, i) => { if (b[2] > seg[hiI][2]) hiI = i; if (b[3] < seg[loI][3]) loI = i; });
    piv.push({ v: seg[hiI][2], i: hiI, t: 'H' }); piv.push({ v: seg[loI][3], i: loI, t: 'L' });
    piv.sort((a, b) => a.v - b.v);
    const tol = Math.max(last * 0.012, (seg[hiI][2] - seg[loI][3]) / 60);
    const groups = [];
    piv.forEach(p => { const g = groups[groups.length - 1]; if (g && p.v - g.v0 <= tol) { g.items.push(p); } else groups.push({ v0: p.v, items: [p] }); });
    const out = groups.map(g => {
      const ids = new Set(g.items.map(p => p.i));
      const v = g.items.reduce((s, p) => s + p.v, 0) / g.items.length;
      const rec = Math.max(...g.items.map(p => p.i)) / n;
      return { v, n: ids.size, score: ids.size * 1.0 + rec * 1.2 + (g.items.some(p => p.i === hiI || p.i === loI) ? 0.6 : 0) };
    }).filter(g => Math.abs(g.v - last) / last > 0.004);
    const near = out.filter(g => Math.abs(g.v - last) / last <= 0.25);
    const pickSide = (list, kind) => list.sort((a, b) => b.score - a.score).slice(0, 4).sort((a, b) => Math.abs(a.v - last) - Math.abs(b.v - last)).slice(0, 2).map(g => Object.assign({ kind }, g));
    const R = pickSide(near.filter(g => g.v > last), 'R');
    const S = pickSide(near.filter(g => g.v < last), 'S');
    return R.concat(S);
  }
  function riverBands(s, endI) {
    if (!s.eps) return null;
    const pe = [];
    for (let i = 0; i < endI; i++) { const e = s.eps[i]; if (e > 0) pe.push(s.bars[i][4] / e); }
    if (pe.length < 60) return null;
    pe.sort((a, b) => a - b);
    const q = p => pe[Math.min(pe.length - 1, Math.max(0, Math.round((pe.length - 1) * p)))];
    return { pes: [q(0.05), q(0.275), q(0.5), q(0.725), q(0.95)] };
  }
  function niceStep(r) { const p = Math.pow(10, Math.floor(Math.log10(r || 1))); const f = r / p; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p; }
  // ---------- 資料 ----------
  // 股票池與前 100 大 ETF 用 data/kl（2016 年起）；其餘全市場用 data/x/s（證交所／櫃買每日行情，約一年），再向鉅亨補更早的日K
  function qOf(code) { const q = D.quotes || {}; if (code === 'TSE01') return (q.index || {}).t00; if (code === 'OTC01') return (q.index || {}).o00; if (code === 'FUT') return A.futNear(); if (isUS(code)) return A.usQ(code); return (q.items || []).find(x => x.code === code); }
  function liveBar(code, bars) {
    const x = qOf(code); if (!x || !x.date || x.last == null || !x.time) return null;
    const d = ymd8(x.date); if (bars.length && d <= bars[bars.length - 1][0]) return null;
    if (!isIdx(code) && x.est && !x.vol) return null; // 開盤前試撮：還沒有成交，不畫當天的 K
    const o = x.open != null ? x.open : x.last;
    return [d, o, Math.max(x.high != null ? x.high : x.last, x.last, o), Math.min(x.low != null ? x.low : x.last, x.last, o), x.last, x.vol || 0, isUS(code) ? x.trading : true];
  }
  const X = {};
  async function xinfo(code) { if (X[code] && Date.now() - X[code].at < 1800000) return X[code]; if (isIdx(code) || isFut(code)) return null; try { X[code] = await getJSON(`data/x/s/${code}.json`); X[code].at = Date.now(); } catch (e) { return null; } return X[code]; }
  async function cnHist(sym, res, days) {
    const now = Math.floor(Date.now() / 1000);
    const r = await fetch(`https://ws.api.cnyes.com/ws/api/v1/charting/history?symbol=${sym}&resolution=${res}&from=${now}&to=${now - days * 86400}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('cnyes ' + r.status);
    const d = ((await r.json()) || {}).data || {}; const T = d.t || [];
    if (new Set(T).size !== T.length) throw new Error('cnyes 資料混到別的商品'); // 同一時間好幾筆＝混到別的商品，不能用
    return T.map((t, i) => [t, d.o[i], d.h[i], d.l[i], d.c[i], (d.v || [])[i] || 0]).filter(b => b[4] > 0 && b[1] > 0).sort((a, b) => a[0] - b[0]);
  }
  // 興櫃的歷史日K：FinMind 公開資料（鉅亨沒有興櫃）。它的 open 是前日均價、不是開盤價，所以用收盤代替，K 棒只有最高最低和收盤
  async function esbHist(code) {
    const y = tpeNow().getFullYear(), r = await fetch(`https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockPrice&data_id=${code}&start_date=${y - 10}-01-01`); if (!r.ok) throw new Error(r.status);
    return ((await r.json()).data || []).filter(q => q.close > 0 && q.max > 0 && q.min > 0).map(q => [Date.parse(q.date + 'T09:00:00+08:00') / 1000, q.close, q.max, q.min, q.close, q.Trading_Volume / 1000]);
  }
  const symOf = code => isUS(code) ? `GI:${code.slice(3)}:INDEX` : isIdx(code) ? `TWS:${code}:INDEX` : `TWS:${code}:STOCK`;
  const isoT = t => new Date(t * 1000 + 8 * 3600000).toISOString();
  // 美股：歷史用 data/us（每天更新），最近幾天向鉅亨補；鉅亨日K的時間點不確定是哪個時區，挑一個不會出現週末的換算
  async function usDaily(code) {
    const c = code.slice(3); const [a, h] = await Promise.all([getJSON(`data/us/${c}.json`).catch(() => null), cnHist(symOf(code), 'D', 90).catch(() => [])]); if (!a && !h.length) return null;
    const bars = a ? a.bars.map(b => [...b, 0]) : []; const last = bars.length ? bars[bars.length - 1][0] : ''; const wd = d => new Date(d + 'T00:00:00Z').getUTCDay() % 6 === 0;
    const F = [t => isoT(t).slice(0, 10), t => A.ny(t).date].map(f => h.map(b => [f(b[0]), b[1], b[2], b[3], b[4], 0])).find(L => L.length && !L.some(b => wd(b[0])) && L.filter(b => bars.length && b[0] <= last).every(b => { const m = bars.find(z => z[0] === b[0]); return !m || Math.abs(m[4] / b[4] - 1) < .002; }));
    if (F) F.forEach(b => { if (b[0] > last) bars.push(b); }); const q = A.usQ(code); if (q) while (bars.length && bars[bars.length - 1][0] >= q.date) bars.pop(); // 報價那一天的 K 一律用報價畫，才會跟上面的數字一致
    return bars.length ? { code, name: (A.US.list.find(x => x[0].split(':')[1] === c) || [, c])[1], bars, fac: [], src: 'us', qd: q && q.date } : null;
  }
  async function daily(code) {
    const c = K.cache[code]; if (c && Date.now() - c.at < 600000 && (!isUS(code) || c.qd === (A.usQ(code) || {}).date)) return c;
    if (isUS(code)) { if (!A.usQ(code)) await A.usPoll(true); const o = await usDaily(code); if (o) { o.at = Date.now(); K.cache[code] = o; } return o; }
    let out = null; const kl = (await A.klIndex()).some(x => x.code === code);
    if (kl) {
      const [a, b] = await Promise.all([getJSON(`data/kl/${code}.json`).catch(() => null), getJSON(`data/k/${code}.json`).catch(() => null)]);
      if (a) { const bars = a.bars.slice(); if (b) { const last = bars[bars.length - 1][0]; b.bars.forEach(z => { if (z[0] > last) bars.push(z); }); } out = { code, name: a.name, bars, fac: (await divs())[code] || [], src: 'kl' }; }
    }
    const x = await xinfo(code);
    if (out && x) { const last = out.bars[out.bars.length - 1][0]; x.bars.forEach(z => { if (z[0] > last) out.bars.push(z.slice()); }); } // 晚上版還沒更新時，先接上證交所當天收盤
    if (!out && x) {
      out = { code, name: x.name, bars: x.bars.map(z => z.slice()), fac: x.fac || [], src: 'x' };
      (isEsb(code) ? esbHist(code) : cnHist(symOf(code), 'D', 3700)).then(h => { // 更早的歷史：先確認重疊那段價格一致才接上
        const m = new Map(h.map(z => [isoT(z[0]).slice(0, 10), z])); if (!out.bars.length) { out.bars = [...m.entries()].map(([d, z]) => [d, z[1], z[2], z[3], z[4], z[5]]); if (out.bars.length && K.code === code) reload(true); return; } const ov = out.bars.slice(0, 40).filter(z => m.has(z[0]));
        const good = ov.filter(z => Math.abs(m.get(z[0])[4] / z[4] - 1) < 0.003); if (ov.length < Math.min(15, out.bars.length) || good.length < ov.length * 0.9) return;
        const r = good.map(z => m.get(z[0])[5] / (z[5] || 1)).sort((p, q) => p - q)[good.length >> 1]; const div = r > 300 ? 1000 : 1; const first = out.bars[0][0];
        const old = [...m.entries()].filter(([d]) => d < first).map(([d, z]) => [d, z[1], z[2], z[3], z[4], z[5] / div]); if (!old.length) return;
        out.bars = old.concat(out.bars); out.src = isEsb(code) ? 'x+finmind' : 'x+cnyes'; if (K.code === code) reload(true);
      }).catch(() => {});
    }
    if (out) { out.at = Date.now(); K.cache[code] = out; } return out;
  }
  const MB = {};
  async function minutes(code, p) {
    const k = code + '|' + p, c = MB[k]; if (c && Date.now() - c.at < 20000) return c.bars;
    let raw; const res = p === '30' ? '15' : p; const days = { 1: 5, 5: 15, 15: 40, 60: 160 }[res];
    if (isFut(code)) raw = (await A.cnyesBars(res)).map(b => [b.t, b.o, b.h, b.l, b.c, b.v]); else raw = await cnHist(symOf(code), res, days);
    let bars = raw.map(b => [isoT(b[0]).slice(0, 16).replace('T', ' '), b[1], b[2], b[3], b[4], isIdx(code) ? 0 : b[5]]);
    if (isUS(code)) bars = bars.filter((b, i) => { const z = A.ny(raw[i][0]); return z.hm >= 569 && z.hm < 960; }); else if (!isFut(code)) bars = bars.filter(b => b[0].slice(11) >= '08:59' && b[0].slice(11) <= '13:31');
    if (p === '30') bars = merge(bars, b => b[0].slice(0, 14) + (+b[0].slice(14, 16) < 30 ? '00' : '30'));
    MB[k] = { at: Date.now(), bars }; return bars;
  }
  function merge(list, key) {
    const out = []; let cur = null, ck = null;
    list.forEach(b => { const k = key(b); if (k !== ck) { cur = [b[0], b[1], b[2], b[3], b[4], b[5], !!b[6]]; cur.k = k; ck = k; out.push(cur); } else { cur[0] = b[0]; cur[2] = Math.max(cur[2], b[2]); cur[3] = Math.min(cur[3], b[3]); cur[4] = b[4]; cur[5] += b[5]; cur[6] = cur[6] || !!b[6]; } });
    return out;
  }
  function pkey(d, p) { if (p === 'Y') return d.slice(0, 4); if (p === 'Q') return d.slice(0, 4) + 'Q' + Math.ceil(+d.slice(5, 7) / 3); if (p === 'M') return d.slice(0, 7); const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); }
  async function series(code, p) {
    if (isMin(p)) { const bars = await minutes(code, p); const c = await daily(code).catch(() => null); if (!bars.length) return null; const s = { code, name: isFut(code) ? '台指期' : c ? c.name : code, bars, daily: c ? c.bars : bars, min: true, forming: isUS(code) ? !!(A.usQ(code) || {}).trading : marketPhase() === 'open' || (isFut(code) && A.futSession()) }; s.ind = indicators(bars); return s; }
    if (isFut(code)) return { code, name: '台指期', bars: [], daily: [], fut: true };
    const c = await daily(code); if (!c) return null;
    let base = c.bars, adj = false;
    if (p === 'A') { base = adjustBars(c.bars, c.fac, code); adj = true; }
    base = base.slice(); const lb = liveBar(code, base); if (lb) base.push(lb);
    const bars = isDay(p) || p === 'T' || p === 'X' ? base : merge(base, b => pkey(b[0], p));
    const t = tpeNow(), today = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; const last = base.length ? base[base.length - 1][0] : '';
    const s = { code, name: c.name, bars, daily: base, adj, src: c.src };
    // 最右一根是不是「還沒走完」：日K＝盤中；週／月／季／年K＝現在這一期
    s.forming = isDay(p) || p === 'T' ? last === today && marketPhase() === 'open' : base.length > 0 && pkey(last, p) === pkey(today, p) && !(p === 'W' && t.getDay() === 5 && marketPhase() !== 'open' && last === today) && !(p === 'W' && (t.getDay() === 6 || t.getDay() === 0));
    if (isUS(code)) { const n = A.ny(Date.now() / 1000), on = !!(A.usQ(code) || {}).trading, w = new Date(n.date + 'T00:00:00Z').getUTCDay(); s.forming = isDay(p) || p === 'T' || p === 'X' ? on : base.length > 0 && pkey(last, p) === pkey(n.date, p) && !(p === 'W' && !on && (w % 6 === 0 || (w === 5 && last === n.date))); }
    if (!isIdx(code)) {
      const steps = (await pers())[code];
      if (steps && steps.length) { let ratio = null; if (adj) { ratio = {}; const raw = {}; c.bars.forEach(b => raw[b[0]] = b[4]); base.forEach(b => { if (raw[b[0]]) ratio[b[0]] = b[4] / raw[b[0]]; }); } let j = 0; s.eps = bars.map(b => { while (j + 1 < steps.length && steps[j + 1][0] <= b[0]) j++; const e = steps[j][0] <= b[0] ? steps[j][1] : 0; return e > 0 ? e * (ratio ? (ratio[b[0]] || 1) : 1) : 0; }); if (!s.eps.some(v => v > 0)) s.eps = null; }
    }
    s.ind = indicators(bars);
    const x = await xinfo(code); if (x && x.chips && x.chips.length && (isDay(p) || p === 'W')) { const kf = b => isDay(p) ? b[0] : pkey(b[0], 'W'); const m = new Map(); x.chips.forEach(r => { const k = isDay(p) ? r[0] : pkey(r[0], 'W'); const o = m.get(k) || { f: 0, t: 0, d: 0 }; o.f += r[1] || 0; o.t += r[2] || 0; o.d += r[3] || 0; if (r[4] != null) o.mb = r[4]; if (r[5] != null) o.sb = r[5]; m.set(k, o); }); s.chip = bars.map(b => m.get(kf(b)) || null); }
    return s;
  }

  // ---------- 指標 ----------
  function smaArr(a, n) { const out = new Array(a.length).fill(null); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) out[i] = s / n; } return out; }
  function emaArr(a, n) { const k = 2 / (n + 1); let e = null; return a.map(v => (e = e == null ? v : v * k + e * (1 - k))); }
  function indicators(all) {
    const n = all.length, C = all.map(b => b[4]), H = all.map(b => b[2]), L = all.map(b => b[3]); const o = { C, sma: {}, ema: {} };
    const Kv = new Array(n).fill(null), Dv = new Array(n).fill(null), Jv = new Array(n).fill(null); let k = 50, dd = 50;
    for (let i = 8; i < n; i++) { let hi = -Infinity, lo = Infinity; for (let j = i - 8; j <= i; j++) { hi = Math.max(hi, H[j]); lo = Math.min(lo, L[j]); } const rsv = hi === lo ? 50 : (C[i] - lo) / (hi - lo) * 100; k = k * 2 / 3 + rsv / 3; dd = dd * 2 / 3 + k / 3; Kv[i] = k; Dv[i] = dd; Jv[i] = 3 * k - 2 * dd; }
    const e12 = emaArr(C, 12), e26 = emaArr(C, 26), dif = e12.map((v, i) => i < 25 ? null : v - e26[i]); const dea0 = emaArr(e12.map((v, i) => v - e26[i]), 9), dea = dea0.map((v, i) => i < 33 ? null : v);
    o.K = Kv; o.D = Dv; o.J = Jv; o.dif = dif; o.dea = dea; o.osc = dif.map((v, i) => i < 33 ? null : v - dea[i]);
    const rsi = p => { const out = new Array(n).fill(null); let g = 0, l = 0; for (let i = 1; i < n; i++) { const d = C[i] - C[i - 1], u = Math.max(d, 0), w = Math.max(-d, 0); if (i <= p) { g += u / p; l += w / p; } else { g = (g * (p - 1) + u) / p; l = (l * (p - 1) + w) / p; } if (i >= p) out[i] = g + l === 0 ? 50 : g / (g + l) * 100; } return out; };
    o.rsi6 = rsi(6); o.rsi12 = rsi(12);
    const m20 = smaArr(C, 20); o.sma[20] = m20; o.sd = C.map((_, i) => { if (i < 19) return null; let s = 0; for (let j = i - 19; j <= i; j++) s += (C[j] - m20[i]) ** 2; return Math.sqrt(s / 20); });
    o.bias = C.map((c, i) => m20[i] ? (c / m20[i] - 1) * 100 : null); o.bbw = o.sd.map((s, i) => s == null ? null : 4 * s / m20[i] * 100);
    return o;
  }
  const smaOf = (s, n) => s.ind.sma[n] || (s.ind.sma[n] = smaArr(s.ind.C, n));
  const emaOf = (s, n) => s.ind.ema[n] || (s.ind.ema[n] = emaArr(s.ind.C, n));
  // 扣抵：MA(n) 走到下一根時，最舊的那根收盤會被扣掉。收盤高於扣抵值，均線就上揚；低於就下彎。
  // CC＝已走完的收盤（盤中不含今天）；next 根的扣抵值＝CC[len−n]，再下一根＝CC[len−n+1]…
  function deduct(s, n, i) {
    const C = s.ind.C, last = i == null ? C.length - 1 : i; const form = last === C.length - 1 && s.forming; const len = form ? last : last + 1; // 已走完的根數
    if (len < n) return null;
    let sum = 0; for (let j = len - n; j < len; j++) sum += C[j];
    return { n, idx: len - n, ma0: sum / n, val: C[len - n], up: k => len - n + k < len ? C[len - n + k] : null, date: s.bars[len - n][0], form, len };
  }
  // ---------- 繪圖 ----------
  const theme = () => { const css = getComputedStyle(document.documentElement), col = v => css.getPropertyValue(v).trim(); return { col, up: col('--up'), down: col('--down'), muted: col('--muted'), line: col('--line'), fg: col('--fg'), bg: col('--bg'), paper: col('--paper'), now: col('--now'), ma: MACOL.map(col), font: css.getPropertyValue('--num') }; };
  function canvas(cv, H) { const wrap = cv.parentElement, dpr = Math.min(window.devicePixelRatio || 1, 3), W = wrap.clientWidth; if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); } cv.style.height = H + 'px'; const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); return { ctx, W }; }
  const total = () => K.series ? K.series.bars.length : 0;
  function clampView() { const t = total(); if (!t) return; K.n = Math.max(12, Math.min(K.n, t, 700)); if (K.end == null || K.end >= t) K.end = null; else K.end = Math.max(K.n, K.end); }
  const PANES = {
    KD: { name: 'KD', full: 'KD 9,3,3', min: 0, max: 100, guides: [20, 80], lines: s => [['K', s.ind.K, 0], ['D', s.ind.D, 1], ['J', s.ind.J, 2]], d: 1 },
    MACD: { name: 'MACD', full: 'MACD 12,26,9', zero: true, bars: s => s.ind.osc, lines: s => [['DIF', s.ind.dif, 0], ['MACD', s.ind.dea, 1]], d: 2 },
    RSI: { name: 'RSI', full: 'RSI 6,12', min: 0, max: 100, guides: [30, 70], lines: s => [['RSI6', s.ind.rsi6, 0], ['RSI12', s.ind.rsi12, 1]], d: 1 },
    BIAS: { name: '乖離', full: '乖離率 20', zero: true, bars: s => s.ind.bias, lines: () => [], label: '乖離', d: 1, u: '%' },
    BBW: { name: '布林寬', full: '布林帶寬 20', lines: s => [['帶寬', s.ind.bbw, 1]], d: 1, u: '%', from0: true },
    INST: { name: '法人', full: '三大法人買賣超（張）', zero: true, stack: s => s.chip && [['外資', s.chip.map(x => x ? x.f : null), 1], ['投信', s.chip.map(x => x ? x.t : null), 0], ['自營', s.chip.map(x => x ? x.d : null), 3]], d: 0, need: '法人買賣超只有日K、週K 有（最近幾個月）' },
    MARGIN: { name: '融資券', full: '融資餘額（張）', lines: s => s.chip ? [['融資', s.chip.map(x => x && x.mb != null ? x.mb : null), 0]] : null, d: 0, need: '融資餘額只有日K、週K 有（最近幾個月）' },
  };
  let raf = 0; const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
  function draw() {
    const s = K.series; if (!s || $('#chart').hidden) return;
    head(s);
    const four = K.period === 'X'; $('#cwrap').hidden = four; $('#cfour').hidden = !four; $('#chart').dataset.p = K.period;
    if (four) return drawFour();
    if (K.period === 'T') return drawTimeline(s);
    drawK(s);
  }
  function drawK(s) {
    const cv = $('#ccanvas'), T = theme(), panes = K.panes.filter(p => PANES[p]); const wide = cv.parentElement.clientWidth > 620;
    const mainH = wide ? 380 : 320, noV = !K.series.bars.some(b => b[5]), volH = noV ? 0 : 58, pH = 78, gap = 16, axis = 18; const H = 18 + mainH + gap + (noV ? 0 : volH) + (noV ? -gap : 0) + panes.length * (pH + gap) + axis;
    const { ctx, W } = canvas(cv, H); const all = s.bars; if (!all.length) return;
    clampView();
    const endI = K.end == null ? all.length : K.end, st = Math.max(0, endI - K.n), n = endI - st; const p = K.period;
    // 最右邊留一段空白給「未來」：畫扣抵的預告
    const padL = 6, padR = 52, plotW = W - padL - padR, step = plotW / n, bw = Math.max(1.2, Math.min(step * 0.68, 14));
    const x = i => padL + (i - st + 0.5) * step; const F = (sz, w) => ctx.font = `${w || 500} ${sz}px ${T.font}`;
    const mas = PERIODS[p].mas.filter(m => !K.hide.has(p + m)); const maCol = m => T.ma[PERIODS[p].mas.indexOf(m)];
    // ---- 座標 ----
    let lo = Infinity, hi = -Infinity; for (let i = st; i < endI; i++) { lo = Math.min(lo, all[i][3]); hi = Math.max(hi, all[i][2]); }
    const lo0 = lo, hi0 = hi, rng = hi - lo || hi * 0.02; const fit = v => { if (v != null && v > lo0 - rng * 0.45 && v < hi0 + rng * 0.45) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }; // 離太遠的線不撐開座標，避免 K 棒被壓扁
    if (K.ov.ma) mas.forEach(m => { const a = smaOf(s, m); for (let i = st; i < endI; i++) fit(a[i]); });
    const levels = isDay(p) ? levelsFor(s.code).filter(l => l.v > 0) : []; levels.forEach(l => fit(l.v));
    const river = K.ov.river ? riverBands(s, endI) : null;
    if (river) for (let i = st; i < endI; i++) { const e = s.eps[i]; if (e > 0) river.pes.forEach(q => fit(e * q)); }
    const pad = (hi - lo) * 0.07 || hi * 0.01; lo = Math.max(lo - pad, lo * 0.5); hi += pad;
    const mt = 18, lg = K.ov.log && lo > 0; const y = lg ? v => mt + (Math.log(hi) - Math.log(v)) / (Math.log(hi) - Math.log(lo)) * mainH : v => mt + (hi - v) / (hi - lo) * mainH;
    const sr = K.ov.sr && !s.min && p !== 'Q' && p !== 'Y' ? srLevels(all, endI, p).filter(l => l.v > lo && l.v < hi) : [];
    // ---- 格線 ----
    F(10.5); ctx.textBaseline = 'middle'; ctx.lineWidth = 1;
    const gs = niceStep((hi - lo) / 5); for (let v = Math.ceil(lo / gs) * gs; v < hi; v += gs) { const yy = Math.round(y(v)) + .5; ctx.strokeStyle = T.line; ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(W - padR, yy); ctx.stroke(); ctx.fillStyle = T.muted; ctx.textAlign = 'left'; ctx.fillText(fmt(v, gs < 1 ? 2 : gs < 10 && gs % 1 ? 1 : 0), W - padR + 5, yy); }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top'; let lastX = -99;
    for (let i = st; i < endI; i++) { const t = axisLabel(all, i, p, n); if (!t || x(i) - lastX < 34) continue; const xx = Math.round(x(i)) + .5; ctx.strokeStyle = T.line; ctx.beginPath(); ctx.moveTo(xx, mt); ctx.lineTo(xx, H - axis); ctx.stroke(); ctx.fillStyle = T.muted; ctx.fillText(t, Math.min(W - padR - 12, Math.max(14, xx)), H - axis + 4); lastX = x(i); }
    const clip = (t, h, f) => { ctx.save(); ctx.beginPath(); ctx.rect(padL, t, plotW, h); ctx.clip(); f(); ctx.restore(); };
    const path = (a, f, color, w, dash) => { ctx.strokeStyle = color; ctx.lineWidth = w || 1.3; ctx.setLineDash(dash || []); ctx.beginPath(); let on = false; for (let i = st; i < endI; i++) { const v = a[i]; if (v == null) { on = false; continue; } const yy = f(v); if (on) ctx.lineTo(x(i), yy); else { ctx.moveTo(x(i), yy); on = true; } } ctx.stroke(); ctx.setLineDash([]); };
    // ---- 分價量（目前畫面範圍） ----
    let poc = null;
    if (K.ov.vp && !isIdx(s.code)) { const v = volProfile(all.slice(st, endI), 26); poc = v.poc; const bh = Math.abs(y(v.lo) - y(v.lo + v.step)); clip(mt, mainH, () => v.bins.forEach((q, j) => { const yy = y(v.lo + v.step * (j + 1)); const w = q / v.max * plotW * 0.32; ctx.globalAlpha = q === v.max ? .42 : .2; ctx.fillStyle = T.now; ctx.fillRect(W - padR - w, yy + .6, w, Math.max(1, bh - 1.2)); ctx.globalAlpha = 1; })); }
    clip(mt, mainH, () => {
      if (river) { const RC = [T.down, '#6fae5c', T.now, '#e07b2a', T.up]; for (let k = 0; k < 4; k++) { ctx.fillStyle = RC[k]; ctx.globalAlpha = .13; for (let i = st; i < endI; i++) { const e = s.eps[i]; if (e > 0) { const a = y(e * river.pes[k + 1]), b = y(e * river.pes[k]); ctx.fillRect(x(i) - step / 2, a, step + .5, b - a); } } ctx.globalAlpha = 1; } river.pes.forEach((q, k) => { path(s.eps.map(e => e > 0 ? e * q : null), y, RC[k], 1); const e = s.eps[endI - 1]; if (e > 0) { F(10); ctx.fillStyle = RC[k]; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillText(q.toFixed(1) + ' 倍', W - padR - 3, y(e * q) - 1); } }); }
      if (K.ov.boll) { const m = s.ind.sma[20], sd = s.ind.sd; const u = m.map((v, i) => sd[i] == null ? null : v + 2 * sd[i]), d = m.map((v, i) => sd[i] == null ? null : v - 2 * sd[i]); ctx.fillStyle = T.muted; ctx.globalAlpha = .1; ctx.beginPath(); let f = -1; for (let i = st; i < endI; i++) if (u[i] != null) { if (f < 0) { f = i; ctx.moveTo(x(i), y(u[i])); } else ctx.lineTo(x(i), y(u[i])); } if (f >= 0) { for (let i = endI - 1; i >= f; i--) ctx.lineTo(x(i), y(d[i])); ctx.closePath(); ctx.fill(); } ctx.globalAlpha = 1; path(u, y, T.muted, 1); path(d, y, T.muted, 1); }
      if (K.ov.gmma) { [3, 5, 8, 10, 12, 15].forEach(m => { ctx.globalAlpha = .75; path(emaOf(s, m), y, T.ma[1], .8); }); [30, 35, 40, 45, 50, 60].forEach(m => { ctx.globalAlpha = .75; path(emaOf(s, m), y, T.ma[2], .8); }); ctx.globalAlpha = 1; }
      // ---- 扣抵：每條均線正在扣哪一根、接下來要扣哪一段 ----
      const sel = K.cur == null ? all.length - 1 : Math.min(all.length - 1, K.cur); const price = s.ind.C[sel];
      K.dedMarks = [];
      if (K.ov.ded && K.ov.ma) { const used = {}; mas.forEach(m => { const d = deduct(s, m, sel); if (!d) return; const i = d.idx, c = maCol(m); if (i < st || i >= endI) { K.dedMarks.push({ m, c, up: price > d.val, off: true, val: d.val }); return; } const up = price > d.val; const row = used[i] = (used[i] || 0) + 1;
        const zs = Math.min(5, d.len - d.idx); ctx.fillStyle = c; ctx.globalAlpha = .1; ctx.fillRect(x(i) - step / 2, mt, step * zs, mainH); ctx.globalAlpha = 1; ctx.fillRect(x(i) - step / 2, mt + mainH - 3, step * zs, 3); // 接下來五根會扣的區段
        const yy = Math.min(mt + mainH - 26, y(all[i][3]) + 5 + (row - 1) * 22); ctx.beginPath(); ctx.moveTo(x(i), yy); ctx.lineTo(x(i) - 5, yy + 8); ctx.lineTo(x(i) + 5, yy + 8); ctx.closePath(); ctx.fill(); ctx.beginPath(); const r = 7.5, cy = yy + 14; ctx.roundRect(x(i) - r, cy - 6.5, r * 2, 13, 3); ctx.fill(); F(9.5, 700); ctx.fillStyle = T.paper; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(maCh(p, m), x(i), cy + .5); }); }
      if (K.ov.ma) mas.forEach(m => path(smaOf(s, m), y, maCol(m), 1.3));
      for (let i = st; i < endI; i++) { const b = all[i], c = b[4] > b[1] ? T.up : b[4] < b[1] ? T.down : (i && b[4] < all[i - 1][4] ? T.down : T.up); ctx.strokeStyle = ctx.fillStyle = c; ctx.lineWidth = Math.min(1.2, bw); ctx.beginPath(); ctx.moveTo(x(i), y(b[2])); ctx.lineTo(x(i), y(b[3])); ctx.stroke(); const a = y(b[1]), z = y(b[4]); ctx.fillRect(x(i) - bw / 2, Math.min(a, z), bw, Math.max(1, Math.abs(a - z))); }
      // 畫面內最高、最低
      let ih = st, il = st; for (let i = st; i < endI; i++) { if (all[i][2] > all[ih][2]) ih = i; if (all[i][3] < all[il][3]) il = i; }
      F(10.5, 600); ctx.fillStyle = T.fg; [[ih, all[ih][2], -7], [il, all[il][3], 8]].forEach(([i, v, dy]) => { const r = x(i) < W / 2; ctx.textAlign = r ? 'left' : 'right'; ctx.textBaseline = 'middle'; ctx.fillText((r ? '← ' : '') + fmtP(v) + (r ? '' : ' →'), x(i) + (r ? 3 : -3), y(v) + dy); });
      const srY = []; sr.forEach(l => { const c = l.kind === 'R' ? T.up : T.down; ctx.strokeStyle = c; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(padL, y(l.v)); ctx.lineTo(W - padR, y(l.v)); ctx.stroke(); ctx.setLineDash([]); F(10.5, 600); const t = `${l.kind === 'R' ? '壓力' : '支撐'} ${fmtP(+l.v.toFixed(2))} 碰 ${l.n} 次`, w = ctx.measureText(t).width; let ty = y(l.v) + (l.kind === 'R' ? -8 : 8); while (srY.some(q => Math.abs(q - ty) < 14)) ty += l.kind === 'R' ? -14 : 14; srY.push(ty); ctx.fillStyle = T.paper; ctx.globalAlpha = .85; ctx.fillRect(padL + 1, ty - 7, w + 6, 14); ctx.globalAlpha = 1; ctx.fillStyle = c; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(t, padL + 4, ty); });
      const ly = srY; levels.forEach(l => { const c = T.col(l.color); ctx.strokeStyle = c; ctx.lineWidth = 1.3; ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.moveTo(padL, y(l.v)); ctx.lineTo(W - padR, y(l.v)); ctx.stroke(); ctx.setLineDash([]); F(11, 700); let ty = y(l.v) - 8; while (ly.some(q => Math.abs(q - ty) < 13)) ty += 14; ly.push(ty); const t = `${l.label} ${fmtP(l.v)}`; const w = ctx.measureText(t).width; ctx.fillStyle = T.paper; ctx.globalAlpha = .8; ctx.fillRect(padL + 1, ty - 7, w + 6, 14); ctx.globalAlpha = 1; ctx.fillStyle = c; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(t, padL + 4, ty); });
    });
    const tag = (yy, t, c, fc) => { ctx.fillStyle = c; ctx.beginPath(); ctx.roundRect(W - padR + 1, yy - 8, padR - 2, 16, 3); ctx.fill(); ctx.fillStyle = fc || T.paper; F(10.5, 700); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(t, W - padR + 5, yy + .5); }; const tagV = v => v >= 10000 ? fmt(v, 0) : fmtP(v);
    { const b = all[endI - 1], pv = endI > 1 ? all[endI - 2][4] : b[1], c = b[4] >= pv ? T.up : T.down; if (K.end == null) { ctx.strokeStyle = c; ctx.setLineDash([2, 3]); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x(endI - 1), y(b[4])); ctx.lineTo(W - padR, y(b[4])); ctx.stroke(); ctx.setLineDash([]); tag(y(b[4]), tagV(b[4]), c, '#fff'); } }
    if (poc) { F(10, 700); ctx.fillStyle = T.now; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillText('量最大 ' + fmtP(isFut(s.code) ? Math.round(poc) : A.toTick(poc, s.code)), W - padR - 3, y(poc) - 2); }
    // ---- 量 ----
    const cur = K.cur == null ? endI - 1 : Math.max(st, Math.min(endI - 1, K.cur)); let top = mt + mainH + gap; const legend = (yy, items) => { let xx = padL + 1; items.forEach(([t, c, w]) => { F(10.5, w || 600); ctx.fillStyle = c; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'; ctx.fillText(t, xx, yy - 2); xx += ctx.measureText(t).width + 8; }); };
    if (noV) top = mt + mainH + gap; else { let vm = 1; for (let i = st; i < endI; i++) vm = Math.max(vm, all[i][5]); for (let i = st; i < endI; i++) { const b = all[i]; ctx.fillStyle = b[4] >= (i ? all[i - 1][4] : b[1]) ? T.up : T.down; ctx.globalAlpha = .62; const h = b[5] / vm * volH; ctx.fillRect(x(i) - bw / 2, top + volH - h, bw, h); } ctx.globalAlpha = 1; const V = s.ind.V5 || (s.ind.V5 = [smaArr(all.map(b => b[5]), 5), smaArr(all.map(b => b[5]), 20)]); path(V[0], v => top + volH - Math.min(1, v / vm) * volH, T.ma[0], 1); path(V[1], v => top + volH - Math.min(1, v / vm) * volH, T.ma[2], 1); const u = isIdx(s.code) || isFut(s.code) ? '' : ' 張'; legend(top, [['量 ' + (all[cur][5] ? fmt(all[cur][5], 0) + u : '—'), T.fg], ['5 均量 ' + (V[0][cur] ? fmt(V[0][cur], 0) : '—'), T.ma[0]], ['20 均量 ' + (V[1][cur] ? fmt(V[1][cur], 0) : '—'), T.ma[2]]]); top += volH + gap; }
    // ---- 副圖 ----
    panes.forEach(pn => {
      const P = PANES[pn], t0 = top; top += pH + gap; const LC = [T.ma[0], T.ma[1], T.ma[2], T.ma[3]]; const f = (v, d) => v == null ? '—' : fmt(v, d == null ? P.d : d) + (P.u || '');
      const L = P.lines ? P.lines(s) : [], bs = P.bars ? P.bars(s) : null, sk = P.stack ? P.stack(s) : null; if (P.need && !(P.stack ? sk : L)) { legend(t0, [[P.full, T.muted]]); F(11); ctx.fillStyle = T.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(isIdx(s.code) || isFut(s.code) ? '指數與期貨沒有這個資料' : P.need, padL + plotW / 2, t0 + pH / 2); return; }
      let a = Infinity, b = -Infinity; if (P.max != null) { a = P.min; b = P.max; (L || []).forEach(([, v]) => { for (let i = st; i < endI; i++) if (v[i] != null) { a = Math.min(a, v[i]); b = Math.max(b, v[i]); } }); a = Math.max(a, -20); b = Math.min(b, 120); }
      else { const see = v => { if (v != null) { a = Math.min(a, v); b = Math.max(b, v); } }; for (let i = st; i < endI; i++) { (L || []).forEach(l => see(l[1][i])); if (bs) see(bs[i]); if (sk) { let u = 0, w = 0; sk.forEach(q => { const v = q[1][i]; if (v > 0) u += v; else if (v < 0) w += v; }); see(u); see(w); } } if (a === Infinity) { a = -1; b = 1; } if (P.zero) { const m = Math.max(Math.abs(a), Math.abs(b)) || 1; if (sk || pn === 'BIAS') { a = Math.min(0, a); b = Math.max(0, b); } else { a = -m; b = m; } } if (P.from0) a = 0; if (a === b) { a -= 1; b += 1; } }
      const yy = v => t0 + (b - Math.max(a, Math.min(b, v))) / (b - a) * pH; ctx.lineWidth = 1; ctx.strokeStyle = T.line; ctx.beginPath(); ctx.moveTo(padL, t0 + .5); ctx.lineTo(W - padR, t0 + .5); ctx.stroke();
      (P.guides || []).forEach(g => { ctx.strokeStyle = T.line; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(padL, yy(g)); ctx.lineTo(W - padR, yy(g)); ctx.stroke(); ctx.setLineDash([]); F(10); ctx.fillStyle = T.muted; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(g, W - padR + 5, yy(g)); });
      if (P.zero) { ctx.strokeStyle = T.muted; ctx.globalAlpha = .5; ctx.beginPath(); ctx.moveTo(padL, yy(0)); ctx.lineTo(W - padR, yy(0)); ctx.stroke(); ctx.globalAlpha = 1; } 
      if (!P.guides) { F(10); ctx.fillStyle = T.muted; ctx.textAlign = 'left'; ctx.textBaseline = 'top'; const big = v => Math.abs(v) >= 1e4 ? (v / 1e4).toFixed(1) + '萬' : fmt(v, Math.abs(v) < 10 ? 1 : 0); ctx.fillText(big(b), W - padR + 5, t0); ctx.textBaseline = 'bottom'; ctx.fillText(big(a), W - padR + 5, t0 + pH); }
      if (bs) for (let i = st; i < endI; i++) { const v = bs[i]; if (v == null) continue; ctx.fillStyle = v >= 0 ? T.up : T.down; ctx.globalAlpha = .7; ctx.fillRect(x(i) - bw / 2, Math.min(yy(0), yy(v)), bw, Math.max(.8, Math.abs(yy(v) - yy(0)))); ctx.globalAlpha = 1; }
      if (sk) for (let i = st; i < endI; i++) { let u = 0, w = 0; sk.forEach(([, v, ci]) => { const q = v[i]; if (!q) return; ctx.fillStyle = LC[ci]; const z = q > 0 ? u : w; const h0 = yy(z), h1 = yy(z + q); ctx.fillRect(x(i) - bw / 2, Math.min(h0, h1), bw, Math.max(.6, Math.abs(h1 - h0))); if (q > 0) u += q; else w += q; }); }
      clip(t0, pH, () => (L || []).forEach(([, v, ci]) => path(v, yy, LC[ci], 1.3)));
      legend(t0, [[P.full, T.muted]].concat(sk ? sk.map(q => [`${q[0]} ${q[1][cur] == null ? '—' : sgn(q[1][cur], 0)}`, LC[q[2]]]) : bs ? [[f(bs[cur]), bs[cur] >= 0 ? T.up : T.down]].concat(L.map(q => [`${q[0]} ${f(q[1][cur])}`, LC[q[2]]])) : L.map(q => [`${q[0]} ${f(q[1][cur])}`, LC[q[2]]])));
    });
    // ---- 上方均線讀數、十字線 ----
    if (K.ov.ma) legend(mt, mas.slice(0, wide ? 6 : 4).map(m => { const a = smaOf(s, m); const v = a[cur], pv = cur ? a[cur - 1] : null; return [`${isDay(p) ? DAYCH[m] : m} ${v == null ? '—' : fmtP(v >= 1000 ? Math.round(v) : +v.toFixed(2))}${v != null && pv != null ? (v > pv ? '↗' : v < pv ? '↘' : '→') : ''}`, maCol(m), 700]; }));
    if (K.cur != null) { ctx.strokeStyle = T.fg; ctx.globalAlpha = .55; ctx.lineWidth = 1; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(x(cur), mt); ctx.lineTo(x(cur), H - axis); ctx.moveTo(padL, y(all[cur][4])); ctx.lineTo(W - padR, y(all[cur][4])); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; tag(y(all[cur][4]), tagV(all[cur][4]), T.fg); }
    K.geo = { st, n, padL, step, plotW }; readout(s, cur);
  }
  function axisLabel(all, i, p, n) { const d = all[i][0], q = i ? all[i - 1][0] : ''; if (!q) return null; if (isMin(p)) { if (isUS(K.code) && p !== '1') return Date.parse(d.replace(' ', 'T')) - Date.parse(q.replace(' ', 'T')) > 4 * 36e5 ? `${+d.slice(5, 7)}/${+d.slice(8, 10)}` : null; if (p === '1') return +d.slice(14, 16) === 0 ? d.slice(11, 16) : null; return d.slice(0, 10) !== q.slice(0, 10) ? `${+d.slice(5, 7)}/${+d.slice(8, 10)}` : null; } if (isDay(p)) { if (n < 45) return pkey(d, 'W') !== pkey(q, 'W') ? `${+d.slice(5, 7)}/${+d.slice(8, 10)}` : null; return d.slice(0, 7) !== q.slice(0, 7) ? (n > 260 ? (d.slice(5, 7) === '01' ? d.slice(0, 4) : null) : +d.slice(5, 7) === 1 ? d.slice(0, 4) : +d.slice(5, 7) + '月') : null; } if (p === 'W') return pkey(d, 'Q') !== pkey(q, 'Q') ? (d.slice(5, 7) <= '03' ? d.slice(0, 4) : +d.slice(5, 7) + '月') : null; if (p === 'Y') return d.slice(0, 4); return d.slice(0, 4) !== q.slice(0, 4) ? d.slice(0, 4) : null; }
  function volProfile(bars, N) { let lo = Infinity, hi = -Infinity; bars.forEach(b => { lo = Math.min(lo, b[3]); hi = Math.max(hi, b[2]); }); const step = (hi - lo) / N || 1, bins = new Array(N).fill(0); bars.forEach(b => { const a = Math.max(0, Math.floor((b[3] - lo) / step)), z = Math.min(N - 1, Math.floor((b[2] - lo) / step)); for (let j = a; j <= z; j++) bins[j] += b[5] / (z - a + 1); }); const max = Math.max(...bins, 1); return { lo, step, bins, max, poc: lo + step * (bins.indexOf(max) + .5) }; }
  function readout(s, i) {
    const el = $('#cread'), b = s.bars[i]; if (K.cur == null) { el.hidden = true; return; } const pv = i ? s.bars[i - 1][4] : null, g = pv ? (b[4] / pv - 1) * 100 : null; el.hidden = false;
    const u = isIdx(s.code) || isFut(s.code) ? '' : ' 張'; el.innerHTML = `<b>${esc(s.min ? b[0].slice(5) : b[0])}${b[6] ? isUS(s.code) ? ' 盤中' : ' 今天' : ''}</b><span>開 ${fmtP(b[1])}</span><span>高 ${fmtP(b[2])}</span><span>低 ${fmtP(b[3])}</span><span>收 <b class="${cls(g)}">${fmtP(b[4])}</b> <i class="${cls(g)}">${pct(g)}</i></span><span>振幅 ${pv ? ((b[2] - b[3]) / pv * 100).toFixed(2) + '%' : '—'}</span>${b[5] ? `<span>量 ${fmt(b[5], 0)}${u}</span>` : ''}${s.eps && s.eps[i] > 0 ? `<span>本益比 ${(b[4] / s.eps[i]).toFixed(1)}</span>` : ''}`;
  }
  // ---------- 分時 ----------
  // 美股分時：台灣時間的橫軸（冬令 22:30–05:00，夏令 21:30–04:00），走勢用鉅亨 5 分 K，每點放在那 5 分鐘結束的時間
  function usTl(s) {
    const x = qOf(s.code), T0 = x ? x.t : [], hms = t => isoT(t).slice(11, 19); const st = T0.length && A.ny(T0[0][0]).hm; const o = T0.length ? (() => { const [h, m] = hms(T0[0][0] - (st - 570) * 60).split(':').map(Number); return h + m / 60; })() : 22.5; const hs = o % 1 ? [Math.ceil(o), 0] : [o, 0];
    const lb = [[o * 3600, `${Math.floor(o)}:${o % 1 ? '30' : '00'}`]]; for (let h = hs[0] + 1; h < o + 6; h++) lb.push([h * 3600, String(h % 24)]); lb.push([(o + 6.5) * 3600, `${(o + 6.5) % 24}:00`]);
    const S = { tmin: o * 3600, tmax: (o + 6.5) * 3600, wrap: true, grid: lb.map(l => l[0]), labels: lb }; const ticks = T0.length ? [[hms(T0[0][0]), T0[0][2], null]].concat(T0.map((t, i) => [i === T0.length - 1 && x.trading && x.time ? x.time : hms(t[0] + 300), i === T0.length - 1 ? x.last : t[1], null])) : [];
    const b = s.daily.filter(z => !x || z[0] < x.date); return { x, fut: false, S, ticks, day: x ? x.date : '', prev: x ? x.prev : null, pb: b[b.length - 1], lp: x ? x.last : null, open: x && x.trading, same: !!x, which: null };
  }
  function tlData(s) {
    if (isUS(s.code)) return usTl(s);
    const code = K.code, x = qOf(code), fut = isFut(code), which = fut ? A.futShow() : null, key = fut ? (which === 'night' ? 'FUTN' : 'FUT') : code;
    const S = A.SESS[fut ? (which === 'night' ? 'futnight' : 'futday') : 'stock'];
    const ticks = A.tks(key).filter(t => fut || t[0] <= '13:30:59');
    const all = s.daily, last = all[all.length - 1] || null; const tkDay = LIVE.td[key] || null;
    // 分時是哪一天：以分時資料的日期為準；昨收＝那一天「前一根」日K（或證交所給的當日參考價，除權息日才會對）
    const day = fut ? ymd8((which === 'night' ? LIVE.tlNightDate : null) || (x && x.date) || '') : (tkDay && ticks.length && tkDay !== A.tlKey().slice(3)) ? ymd8(tkDay) : (x && x.date ? ymd8(x.date) : (ticks.length && tkDay ? ymd8(tkDay) : last ? last[0] : ''));
    const before = all.filter(b => b[0] < day), dayBar = all.find(b => b[0] === day && !b[6]); const saved = A.REF()[day.replace(/-/g, '')]; 
    const prev = fut ? (x && x.ref) || (ticks[0] || [])[1] : (saved && saved[code]) || (x && x.prev && x.date && ymd8(x.date) === day ? x.prev : before.length ? before[before.length - 1][4] : last ? last[4] : null);
    const same = x && x.date && (fut || ymd8(x.date) === day); const open = fut ? !!A.futSession() : marketPhase() === 'open';
    const lp = !open && dayBar ? dayBar[4] : same && x.last != null ? x.last : ticks.length ? ticks[ticks.length - 1][1] : last ? last[4] : null;
    return { x, fut, S, ticks, day, prev, pb: before[before.length - 1], lp, open, same, which };
  }
  function drawTimeline(s) {
    const t = tlData(s), T = theme(), { S, ticks, prev } = t; const cv = $('#ccanvas'); const wide = cv.parentElement.clientWidth > 620, pH = (wide ? 340 : 290) + (isIdx(s.code) ? 50 : 0), vH = isIdx(s.code) ? 0 : 74, mt = 16, gap = 18, axis = 18, H = mt + pH + gap + vH + axis; const { ctx, W } = canvas(cv, H); const F = (z, w) => ctx.font = `${w || 500} ${z}px ${T.font}`;
    if (!prev) { $('#cread').hidden = true; return; }
    const padL = 6, padR = 58, pw = W - padL - padR; const sec = q => { const [h, m, c] = q.split(':').map(Number); let v = h * 3600 + m * 60 + (c || 0); if (S.wrap && v < 43200) v += 86400; return v; };
    const X0 = v => padL + (Math.min(S.tmax, Math.max(S.tmin, v)) - S.tmin) / (S.tmax - S.tmin) * pw, xs = q => X0(sec(q));
    let lo = prev, hi = prev; ticks.forEach(q => { lo = Math.min(lo, q[1]); hi = Math.max(hi, q[1]); }); if (t.same && t.x.high != null) { hi = Math.max(hi, t.x.high); lo = Math.min(lo, t.x.low); }
    const lim = !t.fut && !isIdx(s.code) ? limits(prev, s.code) : null; const cdp = K.ov.cdp && t.pb ? (([, , h, l, c]) => { const m = (h + l + 2 * c) / 4; return [['AH', m + h - l], ['NH', 2 * m - l], ['CDP', m], ['NL', 2 * m - h], ['AL', m - h + l]]; })(t.pb) : null;
    const span = Math.max(hi - prev, prev - lo, prev * .003) * 1.1; lo = prev - span; hi = prev + span; const y = v => mt + (hi - v) / (hi - lo) * pH;
    ctx.lineWidth = 1; S.grid.forEach(g => { const xx = Math.round(X0(g)) + .5; ctx.strokeStyle = T.line; ctx.beginPath(); ctx.moveTo(xx, mt); ctx.lineTo(xx, H - axis); ctx.stroke(); });
    F(10.5); ctx.fillStyle = T.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; let lx = -99; S.labels.forEach(([v, q], i) => { const xx = Math.min(padL + pw - 14, Math.max(padL + (q.length > 3 ? 12 : 8), X0(v))); if (xx - lx < 24) return; ctx.fillText(q, xx, H - axis + 4); lx = xx; });
    [1, .5, 0, -.5, -1].forEach(k => { const v = prev + span * k / 1.1, yy = Math.round(y(v)) + .5; ctx.strokeStyle = k ? T.line : T.now; ctx.setLineDash(k ? [] : [5, 4]); ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(W - padR, yy); ctx.stroke(); ctx.setLineDash([]); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; F(10.5, 600); ctx.fillStyle = k > 0 ? T.up : k < 0 ? T.down : T.now; ctx.fillText(fmtP(+v.toFixed(2)), W - padR + 5, yy - (k ? 5 : 0)); if (k) { F(9.5); ctx.fillText(pct((v / prev - 1) * 100), W - padR + 5, yy + 6); } });
    if (K.ov.vp && ticks.length > 5 && !isIdx(s.code)) { const v = tickProfile(ticks); const arr = [...v.entries()], mx = Math.max(...arr.map(q => q[1]), 1); const h = Math.max(1, Math.min(6, pH / ((hi - lo) / (arr.length > 1 ? tick(prev, s.code) : 1)) - 1)); arr.forEach(([p0, q]) => { ctx.globalAlpha = q === mx ? .45 : .2; ctx.fillStyle = T.now; const w = q / mx * pw * .3; ctx.fillRect(W - padR - w, y(p0) - h / 2, w, h); }); ctx.globalAlpha = 1; }
    if (cdp) cdp.forEach(([q, v]) => { if (v > hi || v < lo) return; ctx.strokeStyle = T.ma[1]; ctx.globalAlpha = .7; ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.moveTo(padL, y(v)); ctx.lineTo(W - padR, y(v)); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; F(10, 600); ctx.fillStyle = T.ma[1]; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'; ctx.fillText(`${q} ${fmtP(+v.toFixed(2))}`, padL + 3, y(v) - 1); });
    if (lim) [[lim.up, '漲停', T.up], [lim.dn, '跌停', T.down]].forEach(([v, q, c]) => { if (v > hi || v < lo) return; ctx.strokeStyle = c; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(padL, y(v)); ctx.lineTo(W - padR, y(v)); ctx.stroke(); F(10, 700); ctx.fillStyle = c; ctx.textAlign = 'right'; ctx.textBaseline = q === '漲停' ? 'top' : 'bottom'; ctx.fillText(`${q} ${fmtP(v)}`, W - padR - 3, y(v)); });
    const read = $('#cread'); if (!ticks.length) { read.hidden = true; F(13); ctx.fillStyle = T.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(t.open ? '正在讀取今天的分時…' : '這一天沒有分時資料，請看日K', padL + pw / 2, mt + pH * .3); K.geo = { T: true, padL, plotW: pw, S }; return; }
    // 每分鐘合併成一根量
    const mins = new Map(); let pv = 0; ticks.forEach((q, i) => { const v = q[2] == null ? 0 : Math.max(0, q[2] - pv); if (q[2] != null) pv = Math.max(pv, q[2]); const k = q[0].slice(0, 5), o = mins.get(k) || { v: 0, p: q[1], q: i ? ticks[i - 1][1] : prev }; o.v += v; o.p = q[1]; mins.set(k, o); });
    const vt = mt + pH + gap, vm = Math.max(1, ...[...mins.values()].map(o => o.v)), bw = Math.max(1, pw / ((S.tmax - S.tmin) / 60) * .8); mins.forEach((o, k) => { ctx.fillStyle = o.p > o.q ? T.up : o.p < o.q ? T.down : T.muted; ctx.globalAlpha = .75; const h = o.v / vm * vH; ctx.fillRect(xs(k + ':00') - bw / 2, vt + vH - h, bw, h); }); ctx.globalAlpha = 1;
    const P = new Path2D(); ticks.forEach((q, i) => i ? P.lineTo(xs(q[0]), y(q[1])) : P.moveTo(xs(q[0]), y(q[1]))); const area = new Path2D(P); area.lineTo(xs(ticks[ticks.length - 1][0]), y(prev)); area.lineTo(xs(ticks[0][0]), y(prev)); area.closePath();
    [[mt, y(prev) - mt, T.up], [y(prev), mt + pH - y(prev), T.down]].forEach(([a, h, c]) => { ctx.save(); ctx.beginPath(); ctx.rect(padL, a, pw, h); ctx.clip(); ctx.fillStyle = c; ctx.globalAlpha = .13; ctx.fill(area); ctx.globalAlpha = 1; ctx.strokeStyle = c; ctx.lineWidth = 1.7; ctx.lineJoin = 'round'; ctx.stroke(P); ctx.restore(); });
    let cv0 = 0, ca = 0, p0 = 0; const av = ticks.map(q => { const v = q[2] == null ? 0 : Math.max(0, q[2] - p0); if (q[2] != null) p0 = Math.max(p0, q[2]); cv0 += v; ca += v * q[1]; return cv0 ? ca / cv0 : null; }); if (cv0 && !isIdx(s.code)) { ctx.strokeStyle = T.ma[0]; ctx.lineWidth = 1.2; ctx.beginPath(); let on = false; ticks.forEach((q, i) => { if (av[i] == null) return; on ? ctx.lineTo(xs(q[0]), y(av[i])) : ctx.moveTo(xs(q[0]), y(av[i])); on = true; }); ctx.stroke(); }
    const L = ticks[ticks.length - 1]; ctx.fillStyle = L[1] >= prev ? T.up : T.down; ctx.beginPath(); ctx.arc(xs(L[0]), y(L[1]), 3.2, 0, 7); ctx.fill();
    F(10.5, 600); ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'; ctx.fillStyle = T.fg; if (!isIdx(s.code)) ctx.fillText(`每分鐘量，最大 ${fmt(vm, 0)}${t.fut ? ' 口' : ' 張'}`, padL + 1, vt - 3); if (cv0 && !isIdx(s.code)) { ctx.fillStyle = T.ma[0]; ctx.fillText(`均價 ${fmtP(+(ca / cv0).toFixed(2))}`, padL + 1, mt - 2); }
    K.geo = { T: true, padL, plotW: pw, S };
    if (K.cur != null) { const tv = S.tmin + K.cur * (S.tmax - S.tmin); let b = 0; ticks.forEach((q, i) => { if (Math.abs(sec(q[0]) - tv) < Math.abs(sec(ticks[b][0]) - tv)) b = i; }); const q = ticks[b]; ctx.strokeStyle = T.fg; ctx.globalAlpha = .55; ctx.setLineDash([3, 3]); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(xs(q[0]), mt); ctx.lineTo(xs(q[0]), H - axis); ctx.moveTo(padL, y(q[1])); ctx.lineTo(W - padR, y(q[1])); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; const g = (q[1] / prev - 1) * 100; const m = mins.get(q[0].slice(0, 5)); read.hidden = false; read.innerHTML = `<b>${esc(q[0].slice(0, 5))}</b><span>價 <b class="${cls(g)}">${fmtP(q[1])}</b> <i class="${cls(g)}">${pct(g)}</i></span>${cv0 ? `<span>均價 ${av[b] ? fmtP(+av[b].toFixed(2)) : '—'}</span><span>這分鐘 ${fmt(m.v, 0)}</span><span>累計 ${fmt(q[2], 0)}</span>` : ''}`; } else read.hidden = true;
  }
  function tickProfile(ticks) { const m = new Map(); let p0 = 0; ticks.forEach(q => { if (q[2] == null) return; const v = Math.max(0, q[2] - p0); p0 = Math.max(p0, q[2]); if (v) m.set(q[1], (m.get(q[1]) || 0) + v); }); return m; }

  // ---------- 四格：60 分、日、週、月一次看 ----------
  async function drawFour() {
    const code = K.code, box = $('#cfour'); const P = ['60', 'D', 'W', 'M']; if (K.fourCode !== code) { K.fourCode = code; K.four = {}; box.innerHTML = P.map(p => `<button type="button" class="f4" data-period="${p}"><span class="f4h"><b>${PERIODS[p].label}K</b><em></em></span><canvas></canvas><small></small></button>`).join(''); }
    const S = await Promise.all(P.map(p => p === '60' ? (K.four[p] || series(code, p).catch(() => null)) : series(code, p).catch(() => null))); if (K.code !== code || K.period !== 'X') return; K.four['60'] = S[0];
    const T = theme(); [...box.children].forEach((el, j) => { const s = S[j], p = P[j], n = 44, cv = el.querySelector('canvas'); const { ctx, W } = canvas(cv, 130); const em = el.querySelector('em'), sm = el.querySelector('small'); if (!s || !s.bars.length) { sm.textContent = '沒有資料'; return; }
      const a = s.bars, st = Math.max(0, a.length - n); let lo = Infinity, hi = -Infinity; for (let i = st; i < a.length; i++) { lo = Math.min(lo, a[i][3]); hi = Math.max(hi, a[i][2]); } const m20 = smaOf(s, 20), m5 = smaOf(s, 5); const y = v => 6 + (hi - v) / (hi - lo || 1) * 118, w = W / n, x = i => (i - st + .5) * w;
      for (let i = st; i < a.length; i++) { const b = a[i]; ctx.fillStyle = ctx.strokeStyle = b[4] >= b[1] ? T.up : T.down; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x(i), y(b[2])); ctx.lineTo(x(i), y(b[3])); ctx.stroke(); ctx.fillRect(x(i) - w * .33, Math.min(y(b[1]), y(b[4])), w * .66, Math.max(1, Math.abs(y(b[1]) - y(b[4])))); }
      [[m5, T.ma[0]], [m20, T.ma[2]]].forEach(([m, c]) => { ctx.strokeStyle = c; ctx.lineWidth = 1.2; ctx.beginPath(); let on = false; for (let i = st; i < a.length; i++) if (m[i] != null) { on ? ctx.lineTo(x(i), y(m[i])) : ctx.moveTo(x(i), y(m[i])); on = true; } ctx.stroke(); });
      const c = s.ind.C[a.length - 1], d5 = deduct(s, 5), d20 = deduct(s, 20), up = d => d ? (c > d.val ? '<i class="pos">上揚</i>' : '<i class="neg">下彎</i>') : '—'; em.innerHTML = m20[a.length - 1] ? (c > m20[a.length - 1] ? '<i class="pos">站上 20 均</i>' : '<i class="neg">20 均之下</i>') : ''; sm.innerHTML = `5 均將${up(d5)}，20 均將${up(d20)}`; });
  }

  // ---------- 上方報價 ----------
  function head(s) {
    const x = qOf(K.code), t = K.period === 'T' || isFut(K.code) ? tlData(s) : null; const a = s.daily || [], last = a[a.length - 1], pb = a[a.length - 2]; let v, prev, day, tm = '', src, o = {};
    const xok = x && x.last != null && x.date && (!last || isFut(K.code) || ymd8(x.date) >= last[0]);
    if (t && t.prev && !(xok && t.same)) { v = t.lp; prev = t.prev; day = t.day; const db = a.find(b => b[0] === t.day); if (db) o = { open: db[1], high: db[2], low: db[3], vol: db[5] }; src = '收盤'; }
    else if (xok) { v = x.last; prev = isFut(K.code) ? x.ref : x.prev; day = ymd8(x.date); tm = x.time || ''; o = x; src = x.src === 'cnyes' ? '鉅亨' : isFut(K.code) ? (x.src === 'yahoo' ? 'Yahoo' : '期交所') : '證交所'; if (isEsb(K.code)) src = '櫃買中心'; else if (src === '證交所' && ((A.uni(K.code) || {}).ex === 'otc' || K.code === 'OTC01')) src = '櫃買中心'; }
    else if (last) { v = last[4]; prev = pb ? pb[4] : null; day = last[0]; o = { open: last[1], high: last[2], low: last[3], vol: last[5] }; src = '收盤'; if (s.src && s.code) { const r = X[K.code]; const fx = r && r.fac && r.fac.find(e => e[0] === last[0]); if (fx && prev) prev *= fx[1]; } }
    const chg = v != null && prev ? v - prev : null, g = chg == null ? null : chg / prev * 100; const c = cls(chg); const lim = !isIdx(K.code) && !isFut(K.code) && prev ? limits(prev, K.code) : null;
    $('#ctitle').textContent = s.name; $('#ccode').textContent = isIdx(K.code) || isFut(K.code) ? '' : s.code; $('#cprice').innerHTML = `<b class="${c}">${v == null ? '—' : fmtP(v)}</b><span class="${c}">${chg == null ? '' : `${chg > 0 ? '▲' : chg < 0 ? '▼' : ''} ${fmtP(Math.abs(+chg.toFixed(2)))}<br>${pct(g)}`}</span>${lim && v === lim.up ? '<em class="lim up">漲停</em>' : lim && v === lim.dn ? '<em class="lim dn">跌停</em>' : ''}${x && x.est && xok ? '<em class="est">試算價</em>' : ''}`;
    const old = A.ageText(x, K.code), us = isUS(K.code); $('#csub').innerHTML = `${esc((day || '').slice(5).replace('-', '/').replace(/^0/, ''))} ${us ? (x && x.trading ? '美股盤中' : '美股收盤') + (tm ? '，台灣時間 ' + esc(tm.slice(0, 5)) : '') : esc(tm)}　${us && src === '收盤' ? '歷史資料' : src}${old && xok && tm ? `，<i class="late">${old}</i>` : ''}`;
    { const L = us || isIdx(K.code) || isFut(K.code) ? [] : A.flags(K.code), el = $('#cflag'), h = L.map(f => `<details class="flp s${f.s}"${f.s === 2 ? ' open' : ''}><summary>${A.ftag(f)}</summary><p>${esc(f.x)}</p></details>`).join(''); el.hidden = !L.length; if (el._h !== h) { el.innerHTML = h; el._h = h; } $('#ccmp').hidden = isFut(K.code); }
    const i = X[K.code]; const turn = i && i.sh && o.vol ? o.vol / i.sh * 100 : null, vr = !isIdx(K.code) && !isFut(K.code) && a.length > 6 && o.vol ? o.vol / (a.slice(-6, -1).reduce((q, b) => q + b[5], 0) / 5) : null; const cell = (k, w, q) => `<span><small>${k}</small><b class="${q || ''}">${w}</b></span>`; const pc = w => w == null || !prev ? '' : cls(w - prev);
    const fp = w => isIdx(K.code) && w > 1000 ? fmt(w, 0) : fmtP(w);
    $('#cstat').innerHTML = (isEsb(K.code) ? '' : cell('開', fp(o.open), pc(o.open))) + cell('高', fp(o.high), pc(o.high)) + cell('低', fp(o.low), pc(o.low)) + cell(isFut(K.code) ? '參考' : isEsb(K.code) ? '前日均價' : '昨收', fp(prev)) + (isIdx(K.code) ? cell('振幅', o.high && prev ? ((o.high - o.low) / prev * 100).toFixed(2) + '%' : '—') : cell('量', o.vol ? fmt(o.vol, isEsb(K.code) && o.vol < 100 ? 2 : 0) : '—')) + (vr != null ? cell('量比', vr.toFixed(2)) : '') + (turn != null ? cell('周轉率', turn.toFixed(2) + '%') : '') + (isIdx(K.code) || isFut(K.code) ? '' : cell('振幅', o.high && prev ? ((o.high - o.low) / prev * 100).toFixed(2) + '%' : '—'));
    const st = $('#cstar'); st.hidden = isIdx(K.code) || isFut(K.code); const on = A.MY.codes.includes(K.code); st.setAttribute('aria-pressed', on); st.textContent = on ? '★ 已自選' : '☆ 自選';
  }
  // ---------- 下方分頁 ----------
  const TABS = [['ma', '均線扣抵'], ['ta', '多空評分'], ['chip', '籌碼'], ['base', '基本面'], ['deal', '五檔分價']];
  function renderPanel() {
    const s = K.series, el = $('#cbody'); if (!s) return; const noStock = isIdx(K.code) || isFut(K.code); const tabs = TABS.filter(([k]) => !noStock || k === 'ma' || (k === 'ta' && !isFut(K.code))); if (!tabs.some(t => t[0] === K.tab)) K.tab = 'ma';
    $('#ctabs').innerHTML = tabs.map(([k, t]) => `<button type="button" role="tab" data-ctab="${k}" aria-selected="${k === K.tab}">${t}</button>`).join('');
    el.dataset.tab = K.tab; ({ ma: maPanel, ta: taPanel, chip: chipPanel, base: basePanel, deal: dealPanel })[K.tab](el, s);
  }
  // 均線預報：每條均線的均線值、扣抵值，與接下來 10 根要扣的價位（紅＝比現價低，均線會往上；綠＝比現價高，均線會往下）
  function maPanel(el, s0) {
    const p = K.period === 'T' || K.period === 'X' ? 'D' : K.period; const go = s => {
      if (!s || !s.bars.length) { el.innerHTML = '<p class="empty">這個週期沒有 K 線資料，換一個週期看看。</p>'; return; }
      const C = s.ind.C, sel = K.cur != null && K.period === p ? Math.min(C.length - 1, K.cur) : C.length - 1, px = C[sel]; if (K.whatKey !== K.code + p + sel) { K.what = null; K.whatKey = K.code + p + sel; } const w = K.what == null ? px : K.what; const mas = PERIODS[p].mas; const rows = mas.map(n => ({ n, d: deduct(s, n, sel), c: MACOL[mas.indexOf(n)] })); const form = sel === C.length - 1 && s.forming; const word = form ? nowWord(p) : sel === C.length - 1 ? nextWord(p) : '再下一根'; const okr = rows.filter(r => r.d); const up = okr.filter(r => w > r.d.val);
      const rg = isDay(p) || isMin(p) ? 10 : p === 'W' ? 20 : 30; const lim = isDay(p) && !isIdx(K.code) ? limits(form && sel ? C[sel - 1] : px, K.code) : null; const mn = lim ? lim.dn : px * (1 - rg / 100), mx = lim ? lim.up : px * (1 + rg / 100);
      const list = r => up.includes(r); const names = up.map(r => maName(p, r.n));
      el.innerHTML = `<div class="fc-h"><p class="fc-lead">${word}如果收 <b class="${cls(w - (form && sel ? C[sel - 1] : px))}">${fmtP(+w.toFixed(2))}</b>，${okr.length} 條均線有 <b>${up.length}</b> 條上揚${names.length && names.length < okr.length ? `：${names.join('、')}` : ''}。</p>
        <label class="fc-s"><span class="neg">${fmtP(+mn.toFixed(2))}</span><input type="range" min="0" max="200" value="${Math.round((w - mn) / (mx - mn) * 200)}" aria-label="假設收盤價"><span class="pos">${fmtP(+mx.toFixed(2))}</span></label></div>
        <div class="fc">${rows.map(r => fcRow(s, r, w, p, list(r))).join('')}</div>
        <p class="note">扣抵值是均線走到下一根時會被扣掉的那根收盤價。收盤高於扣抵值，均線就往上；低於就往下。每列右邊的格子是接下來 10 根要扣的價位：紅格比你假設的價格低（助漲），綠格比它高（壓力）。點一列可以把那條線從圖上隱藏。${s.adj || s.min ? '' : '這裡用未還原價；近期有除權息時，看「還原」會更準。'}</p>`;
      const inp = el.querySelector('input'); inp.addEventListener('input', () => { const v = mn + (mx - mn) * inp.value / 200; const t = isMin(p) || isDay(p) ? A.toTick(v, K.code) : v; K.what = isIdx(K.code) || isFut(K.code) ? Math.round(v) : t; const f = document.activeElement === inp; paint(); }); const paint = () => { const w = K.what, U = okr.filter(r => w > r.d.val); const nm = U.map(r => maName(p, r.n)); el.querySelector('.fc-lead').innerHTML = `${word}如果收 <b class="${cls(w - (form && sel ? C[sel - 1] : px))}">${fmtP(+w.toFixed(2))}</b>，${okr.length} 條均線有 <b>${U.length}</b> 條上揚${nm.length && nm.length < okr.length ? `：${nm.join('、')}` : ''}。`; el.querySelector('.fc').innerHTML = rows.map(r => fcRow(s, r, w, p, U.includes(r))).join(''); };
    };
    if (p === K.period) go(s0); else series(K.code, p).then(s => { if (K.series === s0 && K.tab === 'ma') go(s); }).catch(() => go(null));
  }
  function fcRow(s, r, w, p, up) { const eq = r.d && Math.abs(w - r.d.val) < 1e-6;
    const { n, d, c } = r, off = K.hide.has(p + n) ? ' off' : ''; if (!d) return `<button type="button" class="fcr na" disabled><i style="background:var(${c})"></i><span class="fcn">${maName(p, n)}</span><span class="fcv">根數不足，還算不出來</span></button>`;
    const ma1 = d.ma0 + (w - d.val) / n; const cells = []; for (let k = 0; k < 10; k++) { const v = d.up(k); cells.push(v == null ? '<u></u>' : (() => { const g = (w / v - 1) * 100; return `<u class="${g > 0 ? 'p' : g < 0 ? 'n' : 'z'}" style="--h:${Math.round(Math.min(1, Math.abs(g) / 12) * 70 + 30)}%" title="扣 ${fmtP(v)}"></u>`; })()); }
    // 股價一直維持在假設的價位，這條線第幾根會轉向
    let turn = null; for (let k = 1; k < Math.min(n, d.len); k++) { const v = d.up(k); if (v == null) break; if (eq ? w > v : (w > v) !== up && w !== v) { turn = k; break; } } const u = isDay(p) ? '天' : isMin(p) ? '根' : UNIT[p]; const T = n <= 5 && turn != null && turn >= n - 1 ? null : turn;
    return `<button type="button" class="fcr${off}" data-mahide="${p + n}" aria-pressed="${!off}"><i style="background:var(${c})"></i><span class="fcn">${maName(p, n)}<small>${isDay(p) ? n + ' 日' : ''}</small></span><span class="fcv"><b>${fmtP(+(+d.ma0).toFixed(2))}</b><small>扣 ${fmtP(d.val)}（${esc(isMin(p) ? (d.date.slice(0, 10) === s.bars[s.bars.length - 1][0].slice(0, 10) ? d.date.slice(11) : d.date.slice(5, 10).replace('-', '/')) : d.date.slice(p === 'Y' ? 0 : 2, p === 'M' || p === 'Q' ? 7 : 10).replace(/-/g, '/'))}）</small></span><span class="fcd ${eq ? '' : up ? 'pos' : 'neg'}">${eq ? '走平' : up ? '上揚' : '下彎'}<small>${ma1 >= d.ma0 ? '+' : ''}${fmt(ma1 - d.ma0, 2)}</small></span><span class="fcc">${cells.join('')}</span><span class="fct">${T != null ? `維持這個價，${T} ${u}${eq ? '會' : '後轉'}${up ? '下彎' : '上揚'}` : `維持這個價，${Math.min(n, d.len) - 1} ${u}內都${up ? '上揚' : '下彎'}`}</span></button>`;
  }
  async function taPanel(el) {
    const code = K.code; el.innerHTML = '<p class="empty">計算中…</p>'; const c = await daily(code); if (!c || K.code !== code || K.tab !== 'ta') return; const b = adjustBars(c.bars, c.fac, code); const lb = liveBar(code, b); if (lb) b.push(lb); const t = computeTA(b.slice(-400)); if (!t) { el.innerHTML = '<p class="empty">日K不到 60 根，還沒辦法評分。</p>'; return; }
    el.innerHTML = `<div class="tahead">${gaugeSVG(t.score)}<div class="tasum"><b style="color:${taColor(t.score)}">${t.score} 分</b><b>${taLabel(t.score)}</b><span>${t.items.filter(x => x.score >= 60).length} 項偏多，${t.items.filter(x => x.score <= 40).length} 項偏空，${t.items.filter(x => x.score > 40 && x.score < 60).length} 項中性</span><span>還原日K，算到 ${esc(md(t.date))}</span></div></div><div class="talist">${t.items.map(x => `<button type="button" class="tarow" data-tan="${esc(x.note)}"><span class="tan">${esc(x.name)}</span><span class="tav">${esc(x.val)}</span><span class="tag" style="color:${taColor(x.score)}">${x.score}</span><i class="tabar"><b style="width:${x.score}%;background:${taColor(x.score)}"></b></i></button>`).join('')}</div><p class="note">每項指標換算成 0 到 100 分，50 是中性，再加權平均。這是技術面整理，和晨報的選股模型無關，也不是買賣建議。點一列看怎麼算。</p>`;
  }
  const lots = v => v == null ? '—' : Math.abs(v) >= 1e5 ? (v / 1e4).toFixed(1) + ' 萬' : fmt(v, 0);
  async function chipPanel(el) {
    const code = K.code; el.innerHTML = '<p class="empty">讀取中…</p>'; const x = await xinfo(code); if (K.code !== code || K.tab !== 'chip') return; const R = x && x.chips || []; if (!R.length) { el.innerHTML = isEsb(code) ? '<p class="empty">興櫃沒有三大法人和融資融券資料。</p>' : '<p class="empty">還沒有這檔的籌碼資料。每天晚上 10 點半前更新。</p>'; return; }
    const who = store.get('k-who', 'f'), I = { f: 1, t: 2, d: 3 }, sum = (i, n) => R.slice(-n).reduce((a, r) => a + (r[i] || 0), 0); const streak = i => { let n = 0; for (let k = R.length - 1; k >= 0; k--) { const v = R[k][i]; if (!v || (n && (n > 0) !== (v > 0))) break; n += v > 0 ? 1 : -1; } return n; };
    const px = new Map(x.bars.map(b => [b[0], b[4]])); const L = R[R.length - 1], N = Math.min(60, R.length), V = R.slice(-N); const mx = Math.max(1, ...V.map(r => Math.abs(r[I[who]] || 0))), ps = V.map(r => px.get(r[0])).filter(Boolean), plo = Math.min(...ps), phi = Math.max(...ps); const W = 340, H = 150, bw = W / N;
    const card = (k, t) => { const i = I[k], n = streak(i); return `<button type="button" class="who" data-who="${k}" aria-pressed="${k === who}"><small>${t}</small><b class="${cls(L[i])}">${sgn(L[i], 0)}</b><span>5 日 <i class="${cls(sum(i, 5))}">${sgn(sum(i, 5), 0)}</i></span><span>20 日 <i class="${cls(sum(i, 20))}">${sgn(sum(i, 20), 0)}</i></span><span>${Math.abs(n) >= 2 ? `連${n > 0 ? '買' : '賣'} ${Math.abs(n)} 天` : '沒有連續'}</span></button>`; };
    const m = R.filter(r => r[4] != null), ml = m[m.length - 1], m5 = m[m.length - 6], m20 = m[m.length - 21]; const line = V.map((r, i) => { const p = px.get(r[0]); return p ? `${(i + .5) * bw},${(8 + (phi - p) / (phi - plo || 1) * (H - 16)).toFixed(1)}` : null; }).filter(Boolean).join(' ');
    el.innerHTML = `<div class="whos">${card('f', '外資')}${card('t', '投信')}${card('d', '自營商')}</div><svg class="chipsvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="近 ${N} 日買賣超與股價">${V.map((r, i) => { const v = r[I[who]] || 0, h = Math.abs(v) / mx * (H / 2 - 4); return `<rect x="${(i * bw + bw * .14).toFixed(1)}" y="${(v >= 0 ? H / 2 - h : H / 2).toFixed(1)}" width="${(bw * .72).toFixed(1)}" height="${Math.max(.5, h).toFixed(1)}" fill="var(${v >= 0 ? '--up' : '--down'})" opacity=".75"/>`; }).join('')}<line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="var(--line)"/><polyline points="${line}" fill="none" stroke="var(--fg)" stroke-width="1.4"/></svg><p class="note" style="margin-top:2px">${esc(md(V[0][0]))} 到 ${esc(md(L[0]))}，柱狀是${{ f: '外資', t: '投信', d: '自營商' }[who]}每天買賣超（最大 ${fmt(mx, 0)} 張），線是股價。</p>
      <div class="facts">${ml ? `<span><small>融資餘額</small><b>${lots(ml[4])} 張</b></span><span><small>5 日增減</small><b class="${m5 ? cls(ml[4] - m5[4]) : ''}">${m5 && m5[4] ? pct((ml[4] / m5[4] - 1) * 100, 1) : '—'}</b></span><span><small>20 日增減</small><b class="${m20 ? cls(ml[4] - m20[4]) : ''}">${m20 && m20[4] ? pct((ml[4] / m20[4] - 1) * 100, 1) : '—'}</b></span><span><small>融券餘額</small><b>${lots(ml[5])} 張</b></span><span><small>券資比</small><b>${ml[4] ? (ml[5] / ml[4] * 100).toFixed(2) + '%' : '—'}</b></span>` : ''}${x.fh != null ? `<span><small>外資持股</small><b>${x.fh.toFixed(2)}%</b></span>` : ''}</div>
      <table class="ctab"><thead><tr><th>日期</th><th>外資</th><th>投信</th><th>自營</th><th>融資增減</th></tr></thead><tbody>${R.slice(-12).reverse().map((r, j) => { const k = R.length - 1 - j, q = R[k - 1]; const dm = q && r[4] != null && q[4] != null ? r[4] - q[4] : null; return `<tr><td>${esc(md(r[0]))}</td>${[1, 2, 3].map(i => `<td class="${cls(r[i])}">${sgn(r[i], 0)}</td>`).join('')}<td class="${cls(dm)}">${dm == null ? '—' : sgn(dm, 0)}</td></tr>`; }).join('')}</tbody></table><p class="note">單位是張。來源：證交所、櫃買中心。</p>`;
  }
  // 月營收、季 EPS：FinMind 公開 API，每支手機直接查、當天只查一次
  async function finmind(ds, code, start) {
    const key = `fm-${ds}-${code}`, day = A.tlKey().slice(3), c = store.get(key, null); if (c && c.day === day) return c.v;
    const r = await fetch(`https://api.finmindtrade.com/api/v4/data?dataset=${ds}&data_id=${code}&start_date=${start}`); if (!r.ok) throw new Error(r.status); const j = await r.json(); const v = j.data || [];
    const slim = ds === 'TaiwanStockMonthRevenue' ? v.map(q => [q.revenue_year, q.revenue_month, q.revenue]) : v.filter(q => q.type === 'EPS').map(q => [q.date, q.value]); try { Object.keys(localStorage).filter(k => k.startsWith('fm-') && !(localStorage.getItem(k) || '').includes(day)).forEach(k => localStorage.removeItem(k)); } catch (e) {} store.set(key, { day, v: slim }); return slim;
  }
  async function basePanel(el, s) {
    const code = K.code; el.innerHTML = '<p class="empty">讀取中…</p>'; const x = await xinfo(code); if (K.code !== code || K.tab !== 'base') return; const c = await daily(code), B = c ? c.bars.slice(-245) : []; const hi = Math.max(...B.map(b => b[2])), lo = Math.min(...B.map(b => b[3])), q = qOf(code), px = q && q.last ? q.last : B.length ? B[B.length - 1][4] : null;
    const f = (k, v) => `<span><small>${k}</small><b>${v}</b></span>`; const cap = x && x.sh && px ? px * x.sh / 1e5 : x && x.cap;
    el.innerHTML = `<div class="facts">${x ? f('產業', esc(x.ind)) + f('市值', cap ? (cap >= 1e4 ? (cap / 1e4).toFixed(2) + ' 兆' : fmt(cap, 0) + ' 億') : '—') + f('本益比', x.pe ? x.pe.toFixed(1) : '—') + f('股價淨值比', x.pb ? x.pb.toFixed(2) : '—') + f('殖利率', x.dy != null ? x.dy.toFixed(2) + '%' : '—') + (x.fh != null ? f('外資持股', x.fh.toFixed(1) + '%') : '') : ''}</div>
      ${px && B.length > 20 ? `<div class="yr"><small>近一年價位</small><div class="yrb"><i style="left:${Math.max(0, Math.min(100, (px - lo) / (hi - lo) * 100)).toFixed(1)}%"></i></div><div class="yrl"><span>低 ${fmtP(lo)}</span><b>${fmtP(px)}，在 ${((px - lo) / (hi - lo) * 100).toFixed(0)}% 的位置</b><span>高 ${fmtP(hi)}</span></div></div>` : ''}<div id="frev"><p class="empty">${isETF(code) ? 'ETF、REITs、ETN 沒有營收與 EPS。' : '月營收讀取中…'}</p></div><div id="feps"></div>`; if (isETF(code)) return;
    const y = tpeNow().getFullYear(); const fail = id => { const e = $(id); if (e) e.innerHTML = '<p class="empty">這次讀不到營收資料（公開來源有每小時次數限制），過一小時再打開看看。</p>'; };
    finmind('TaiwanStockMonthRevenue', code, `${y - 3}-01-01`).then(r => { const e = $('#frev'); if (!e || K.code !== code) return; if (!r.length) { e.innerHTML = '<p class="empty">沒有月營收資料。</p>'; return; } const m = new Map(r.map(a => [a[0] * 12 + a[1], a[2]])); const V = r.slice(-18).map(a => { const p = m.get(a[0] * 12 + a[1] - 12), l = m.get(a[0] * 12 + a[1] - 1); return { t: `${a[1]}`, y: a[0], v: a[2], yoy: p ? (a[2] / p - 1) * 100 : null, mom: l ? (a[2] / l - 1) * 100 : null }; }); const L = V[V.length - 1]; e.innerHTML = `<h3>月營收</h3><p class="line"><b>${L.y} 年 ${L.t} 月 ${fmt(L.v / 1e8, 2)} 億</b>，年增 <b class="${cls(L.yoy)}">${pct(L.yoy, 1)}</b>，月增 <b class="${cls(L.mom)}">${pct(L.mom, 1)}</b></p>${colChart(V.map(a => ({ t: a.t, v: a.v, c: a.yoy == null ? '--muted' : a.yoy >= 0 ? '--up' : '--down' })))}<p class="note" style="margin-top:0">紅柱是比去年同月增加，綠柱是減少。</p>`; }).catch(() => fail('#frev'));
    finmind('TaiwanStockFinancialStatements', code, `${y - 3}-01-01`).then(r => { const e = $('#feps'); if (!e || K.code !== code || !r.length) return; const V = r.slice(-10); const l4 = V.slice(-4).reduce((a, b) => a + b[1], 0); const qn = d => `${d.slice(2, 4)}Q${Math.ceil(+d.slice(5, 7) / 3)}`; const L = V[V.length - 1], p = V.length > 4 ? V[V.length - 5] : null; e.innerHTML = `<h3>每季 EPS</h3><p class="line"><b>${qn(L[0])} ${fmt(L[1])} 元</b>${p ? `，去年同季 ${fmt(p[1])} 元` : ''}；近四季合計 <b>${fmt(l4)} 元</b></p>${colChart(V.map(a => ({ t: qn(a[0]), v: a[1], c: a[1] >= 0 ? '--ma2' : '--down', l: a[1].toFixed(2) })))}`; }).catch(() => {});
  }
  function colChart(V) { const W = 340, H = 96, mx = Math.max(...V.map(a => a.v), 0), mn = Math.min(...V.map(a => a.v), 0), w = W / V.length, y = v => 14 + (mx - v) / (mx - mn || 1) * (H - 30); return `<svg class="chipsvg" viewBox="0 0 ${W} ${H}">${V.map((a, i) => `<rect x="${(i * w + w * .16).toFixed(1)}" y="${Math.min(y(a.v), y(0)).toFixed(1)}" width="${(w * .68).toFixed(1)}" height="${Math.max(1, Math.abs(y(a.v) - y(0))).toFixed(1)}" fill="var(${a.c})" opacity=".8"/>${a.l ? `<text x="${((i + .5) * w).toFixed(1)}" y="${(Math.min(y(a.v), y(0)) - 3).toFixed(1)}" text-anchor="middle" class="ct">${a.l}</text>` : ''}<text x="${((i + .5) * w).toFixed(1)}" y="${H - 3}" text-anchor="middle" class="ct m">${a.t}</text>`).join('')}</svg>`; }
  function dealPanel(el, s) {
    if (isEsb(K.code)) { el.innerHTML = '<p class="empty">興櫃是和推薦證券商議價，沒有五檔和分價表。這裡只有每天的最高、最低、最後成交和成交量，收盤後更新。</p>'; return; }
    const x = qOf(K.code); const T = A.tks(K.code).filter(t => t[0] <= '13:30:59'), m = [...tickProfile(T).entries()].sort((a, b) => b[0] - a[0]); const tot = m.reduce((a, b) => a + b[1], 0), mx = Math.max(1, ...m.map(b => b[1])); const prev = x && x.prev; const poc = m.find(b => b[1] === mx); const show = m.length > 40 ? (() => { const g = Math.ceil(m.length / 40), o = []; for (let i = 0; i < m.length; i += g) { const c = m.slice(i, i + g); o.push([c[0][0], c.reduce((a, b) => a + b[1], 0), c[c.length - 1][0]]); } return o; })() : m; const mx2 = Math.max(1, ...show.map(b => b[1]));
    el.innerHTML = `${x ? A.fiveHTML(x) : ''}<h3>${esc(A.tlDayLabel(K.code))}分價表</h3>${m.length ? `<p class="line">成交最多在 <b>${fmtP(poc[0])}</b>，占 ${(poc[1] / tot * 100).toFixed(0)}%</p><div class="pv">${show.map(([p, v, p2]) => `<div><b class="${prev ? cls(p - prev) : ''}">${fmtP(p)}${p2 && p2 !== p ? `～${fmtP(p2)}` : ''}</b><i><u style="width:${(v / mx2 * 100).toFixed(1)}%"></u></i><span>${fmt(v, 0)} 張</span></div>`).join('')}</div><p class="note">用每分鐘（app 開著時約每 5 秒）的成交價與量差累計，和券商逐筆統計會有小差異。</p>` : '<p class="empty">還沒有今天的成交明細，切到「分時」或等開盤後再看。</p>'}`;
  }

  // ---------- 開關、手勢 ----------
  function tools() {
    document.querySelectorAll('#cper [data-period]').forEach(b => b.setAttribute('aria-pressed', b.dataset.period === K.period)); const fut = isFut(K.code), esb = isEsb(K.code); document.querySelectorAll('#cper [data-period]').forEach(b => { const mm = b.dataset.period === 'T' || isMin(b.dataset.period); b.hidden = fut ? !mm : (isUS(K.code) && b.dataset.period === 'A') || (esb && (mm || b.dataset.period === 'X' || b.dataset.period === 'A')); });
    const T = K.period === 'T'; const O = T ? [['vp', '分價量'], ['cdp', 'CDP 五關']].filter(([k]) => !isUS(K.code) || k !== 'vp') : [['ma', '均線'], ['ded', '扣抵'], ['boll', '布林'], ['vp', '分價量'], ['sr', '支撐壓力'], ['gmma', '顧比'], ['river', '本益比河流'], ['log', '對數座標']].filter(([k]) => !isUS(K.code) || (k !== 'vp' && k !== 'river'));
    $('#cov').innerHTML = O.map(([k, t]) => `<button type="button" data-ov="${k}" aria-pressed="${!!K.ov[k]}">${t}</button>`).join(''); $('#cpn').hidden = T; $('#cpn').innerHTML = Object.entries(PANES).map(([k, p]) => `<button type="button" data-pane="${k}" aria-pressed="${K.panes.includes(k)}">${p.name}</button>`).join('');
  }
  let job = 0;
  async function reload(keep) {
    const code = K.code, my = ++job; if (!code) return; if (!keep) { K.n = PERIODS[K.period].n; K.end = null; K.cur = null; } tools();
    let s = null, err = ''; try { s = await series(code, K.period); } catch (e) { err = e.message || String(e); } if (my !== job || K.code !== code) return;
    const msg = $('#cmsg'); if (!s || (!s.bars.length && !isFut(code))) { msg.hidden = false; msg.textContent = isMin(K.period) ? `讀不到${PERIODS[K.period].label} K（${err || '鉅亨沒有回資料'}），先看日K，過一會再試。` : (isEsb(code) ? '這檔興櫃最近沒有成交，正在找更早的紀錄。' : '找不到這檔的 K 線資料。剛掛牌的股票要等當天收盤後才有。'); if (!K.series || K.series.code !== code) { K.series = s && s.bars ? s : null; } const cv = $('#ccanvas'); cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); return; }
    msg.hidden = true; K.series = s; draw(); renderPanel(); if (K.period === 'T') A.cnFill(isFut(code) ? null : code);
  }
  async function open(code) {
    const box = $('#chart'), was = !box.hidden; box.hidden = false; document.body.classList.add('vopen'); if (!was) { box.scrollTop = 0; try { history.pushState({ chart: 1 }, '', location.hash); } catch (e) {} }
    K.code = code; K.series = null; K.four = {}; K.fourCode = null; if (isFut(code) && !(K.period === 'T' || isMin(K.period))) K.period = 'T'; await A.uniLoad(); if (K.code !== code) return; if (isEsb(code) && (K.period === 'T' || K.period === 'X' || K.period === 'A' || isMin(K.period))) K.period = 'D'; if (isUS(code) && K.period === 'A') K.period = 'D'; const n = isUS(code) ? { name: (A.US.list.find(x => 'US:' + x[0].split(':')[1] === code) || [, code])[1] } : (await A.klIndex()).find(x => x.code === code) || A.uni(code); $('#ctitle').textContent = n ? n.name : isFut(code) ? '台指期' : code; $('#ccode').textContent = isIdx(code) || isFut(code) ? '' : code; $('#cprice').innerHTML = ''; $('#csub').textContent = '讀取中…'; $('#cstat').innerHTML = ''; $('#cbody').innerHTML = ''; $('#cread').hidden = true;
    if (isUS(code)) A.usPoll(true); else if (LIVE.tlLoaded && !LIVE.tlLoaded.has(code)) A.loadServerTicks(); await reload(false);
    if (!A.liveQ(code) && !isFut(code) && !isUS(code)) { const kick = k => { if (K.code !== code || A.liveQ(code)) return; if (LIVE.busy) { if (k < 5) setTimeout(() => kick(k + 1), 700); return; } A.livePoll(true); }; kick(0); }
  }
  function close(fromPop) { if ($('#chart').hidden) return; $('#chart').hidden = true; document.body.classList.remove('vopen'); K.code = null; K.series = null; job++; if (!fromPop && history.state && history.state.chart) history.back(); }
  window.addEventListener('popstate', e => { if (e.state && e.state.chart) return; close(true); }); $('#cclose').addEventListener('click', () => close()); document.addEventListener('keydown', e => { if (e.key === 'Escape' && !(A.cmp && A.cmp.isOpen())) close(); });
  // 有新報價：日K 以上的最後一根跟著變
  let panelAt = 0; function onUS() { if ($('#chart').hidden || !isUS(K.code)) return; const c = K.code, p = K.period; if (!K.series) { reload(false); return; } series(c, p).then(n => { if (!n || K.code !== c || K.period !== p) return; $('#cmsg').hidden = true; K.series = n; redraw(); if (K.what == null && !(document.activeElement && document.activeElement.matches('#cbody input'))) renderPanel(); }).catch(() => {}); }
  function onQuote() { const s = K.series; if (!s || $('#chart').hidden || isUS(K.code)) return; if (s.min) { if (marketPhase() === 'open' || isFut(K.code)) { const k = K.code + '|' + K.period; if (!MB[k] || Date.now() - MB[k].at > 20000) { reload(true); return; } } head(s); return; } const keep = K.code; if (isFut(K.code)) { redraw(); return; } series(K.code, K.period).then(n => { if (n && K.code === keep && K.series === s) { K.series = n; redraw(); if (Date.now() - panelAt > 9000 && !document.activeElement.matches('#cbody input')) { panelAt = Date.now(); if (K.tab === 'deal' || (K.tab === 'ma' && K.what == null)) renderPanel(); } } }).catch(() => {}); }
  $('#chart').addEventListener('click', e => {
    const q = s => e.target.closest(s); let b;
    if (b = q('[data-period]')) { K.period = b.dataset.period; store.set('k-period', K.period); reload(false); $('#cper [aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }
    else if (b = q('[data-ov]')) { const k = b.dataset.ov; K.ov[k] = !K.ov[k]; if (k === 'ded' && K.ov.ded) K.ov.ma = true; store.set('k-ov', K.ov); tools(); draw(); if (k === 'river' && K.ov.river && !(K.series && K.series.eps)) { $('#cmsg').hidden = false; $('#cmsg').textContent = '這檔沒有本益比河流資料，目前只有晨報股票池的個股有。'; } else $('#cmsg').hidden = true; }
    else if (b = q('[data-pane]')) { const k = b.dataset.pane; K.panes = K.panes.includes(k) ? K.panes.filter(x => x !== k) : K.panes.concat(k).slice(-3); store.set('k-panes', K.panes); tools(); draw(); }
    else if (b = q('[data-ctab]')) { K.tab = b.dataset.ctab; store.set('k-tab', K.tab); renderPanel(); }
    else if (b = q('[data-mahide]')) { const k = b.dataset.mahide; K.hide.has(k) ? K.hide.delete(k) : K.hide.add(k); store.set('k-hide', [...K.hide]); renderPanel(); draw(); }
    else if (b = q('[data-who]')) { store.set('k-who', b.dataset.who); renderPanel(); }
    else if (b = q('[data-tan]')) { const n = b.nextElementSibling; if (n && n.classList.contains('tanote')) n.remove(); else { const p = document.createElement('p'); p.className = 'tanote'; p.textContent = b.dataset.tan; b.after(p); } }
    else if (q('#ccmp')) A.cmp.open([K.code].concat(isIdx(K.code) && !isUS(K.code) ? [] : ['TSE01']));
    else if (q('#cstar')) { A.myToggle(K.code); if (K.series) head(K.series); }
  });
  window.addEventListener('resize', () => redraw());
  // 點一下＝看那根的數值，左右拖＝看更早，雙指＝縮放，長按再拖＝移動十字線，點兩下＝回到最新
  (function () {
    const cv = $('#ccanvas'), pts = new Map(); let x0 = 0, e0 = 0, moved = false, d0 = 0, n0 = 0, hold = 0, cross = false, lastTap = 0;
    const at = cx => { const g = K.geo; if (!g) return null; const px = cx - cv.getBoundingClientRect().left - g.padL; return g.T ? Math.max(0, Math.min(1, px / g.plotW)) : Math.max(g.st, Math.min(g.st + g.n - 1, g.st + Math.floor(px / g.step))); }; const setCur = v => { if (v === K.cur) return; K.cur = v; redraw(); if (K.tab === 'ma' && !(K.geo && K.geo.T)) { clearTimeout(setCur.t); setCur.t = setTimeout(renderPanel, 120); } };
    cv.addEventListener('pointerdown', e => { pts.set(e.pointerId, e.clientX); moved = false; if (pts.size === 1) { x0 = e.clientX; e0 = K.end == null ? total() : K.end; cross = false; clearTimeout(hold); hold = setTimeout(() => { if (!moved && pts.size === 1) { cross = true; setCur(at(x0)); if (navigator.vibrate) navigator.vibrate(8); } }, 260); } else { clearTimeout(hold); const a = [...pts.values()]; d0 = Math.abs(a[0] - a[1]); n0 = K.n; } });
    cv.addEventListener('pointermove', e => { if (!pts.has(e.pointerId)) { if (e.pointerType === 'mouse') setCur(at(e.clientX)); return; } pts.set(e.pointerId, e.clientX); const g = K.geo; if (!g) return; if (pts.size === 2 && !g.T) { const a = [...pts.values()], d = Math.abs(a[0] - a[1]); if (d0 > 8) { K.n = Math.round(n0 * d0 / Math.max(d, 12)); clampView(); moved = true; redraw(); } return; } const dx = e.clientX - x0; if (Math.abs(dx) > 6 && !cross) { moved = true; clearTimeout(hold); } if (cross || (g.T && moved)) { setCur(at(e.clientX)); moved = true; return; } if (moved) { K.end = e0 - Math.round(dx / g.step); K.cur = null; clampView(); redraw(); } });
    const up = e => { if (!pts.has(e.pointerId)) return; pts.delete(e.pointerId); clearTimeout(hold); if (e.type === 'pointerup' && !moved && !cross && !pts.size) { const now = Date.now(); if (now - lastTap < 300) { K.cur = null; K.end = null; K.n = PERIODS[K.period].n; clampView(); redraw(); renderPanel(); } else { const v = at(e.clientX); setCur(v === K.cur ? null : v); } lastTap = now; } };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('touchmove', e => { if (cross || e.touches.length > 1) e.preventDefault(); }, { passive: false }); cv.addEventListener('contextmenu', e => e.preventDefault()); cv.addEventListener('mouseleave', () => { if (!pts.size) setCur(null); });
    cv.addEventListener('wheel', e => { if (!K.geo || K.geo.T) return; e.preventDefault(); K.n = Math.round(K.n * (e.deltaY > 0 ? 1.15 : .87)); clampView(); redraw(); }, { passive: false });
  })();
  A.chart = { K, xinfo, open, close, draw: redraw, onQuote, onUS, onTicks: code => { if ($('#chart').hidden) return; if (K.period === 'T' && (code == null || code === K.code || (isFut(K.code) && /^FUT/.test(code)))) redraw(); if (K.tab === 'deal' && Date.now() - panelAt > 9000) { panelAt = Date.now(); renderPanel(); } }, series, deduct, volProfile, isOpen: () => !$('#chart').hidden, refresh: () => { K.cache = {}; Object.keys(X).forEach(k => delete X[k]); if (K.code) reload(true); } };
})();
