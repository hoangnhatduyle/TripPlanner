// Itinerary → shareable PNG image (canvas drawn; no external libraries).
// Works the same for the owner and on shared links. Default is a simple, readable
// layout; "With reservation details" adds addresses, notes, confirmation # and links.

const showModal   = o => window.showModal(o);
const closeModal  = () => window.closeModal();
const currentTrip = () => window.currentTrip();

const DAYS_PER_IMAGE = 7;           // longer trips are split into several images
const FONT = '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif';
const F = (w, s) => `${w} ${s}px ${FONT}`;

// One color per day. `dark` = header needs dark text (light background color).
const DAYCOL = [
  { main: '#0f8b8d', tint: '#e3f3f2' }, { main: '#e4572e', tint: '#fdebe4' },
  { main: '#e9a23b', tint: '#fdf1dc', dark: true }, { main: '#5b5fc7', tint: '#eaebf9' },
  { main: '#c2417c', tint: '#f9e6ef' }, { main: '#2f7d4f', tint: '#e5f2e9' },
];
const C = { ink: '#1f2340', soft: '#7a7d99', line: '#ece8e0', paper: '#faf6ef' };

// ---------- small helpers ----------
const parseT = (l) => {
  const m = /(\d+):(\d+)\s*(AM|PM)/i.exec(l || ''); if (!m) return null;
  let h = +m[1] % 12; if (m[3].toUpperCase() === 'PM') h += 12; return h * 60 + +m[2];
};
const fmtT = (min) => {
  min = ((min % 1440) + 1440) % 1440; const h = Math.floor(min / 60), m = min % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
const rangeLabel = (a, b) => { const A = fmtT(a), B = fmtT(b); return A.slice(-2) === B.slice(-2) ? `${A.slice(0, -3)} – ${B}` : `${A} – ${B}`; };
const localDate = (ymd) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const fmtD = (d, o) => d.toLocaleDateString('en-US', o);
const hostOf = (u) => { try { return new URL(/^https?:/i.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, ''); } catch { return u; } };
const shortPlace = (a) => { const p = a.split(',').map(x => x.trim()).filter(Boolean); return p.length > 1 && /^\d/.test(p[0]) && p[0].length < 6 ? p.slice(0, 2).join(' ') : (p[0] || ''); };
const slug = (s) => (s || 'trip').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'trip';

if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2); this.moveTo(x + r, y);
    this.arcTo(x + w, y, x + w, y + h, r); this.arcTo(x + w, y + h, x, y + h, r);
    this.arcTo(x, y + h, x, y, r); this.arcTo(x, y, x + w, y, r); this.closePath();
  };
}

let _mctx;
function measureCtx() { return _mctx || (_mctx = document.createElement('canvas').getContext('2d')); }
function wrap(text, font, maxW, maxLines) {
  const m = measureCtx(); m.font = font; const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.replace(/[ \t]+/g, ' ').trim().split(' ')) {
      if (!word) continue;
      const test = line ? line + ' ' + word : word;
      if (m.measureText(test).width <= maxW) { line = test; continue; }
      if (line) out.push(line);
      if (m.measureText(word).width > maxW) { // very long word: hard-break
        let chunk = ''; for (const ch of word) { if (m.measureText(chunk + ch).width > maxW) { out.push(chunk); chunk = ch; } else chunk += ch; }
        line = chunk;
      } else line = word;
    }
    out.push(line);
  }
  if (maxLines && out.length > maxLines) {
    let l = out[maxLines - 1]; while (l.length && m.measureText(l + '…').width > maxW) l = l.slice(0, -1);
    out.length = maxLines; out[maxLines - 1] = l.trimEnd() + '…';
  }
  return out;
}

// ---------- build a model of one image (a slice of days) ----------
function buildModel(t, dayIdxs, opts) {
  const slots = (t.timeSlots && t.timeSlots.length ? t.timeSlots : []);
  const N = slots.length;
  const iv = N > 1 ? (parseT(slots[1]) - parseT(slots[0])) || 60 : 60;
  const start = localDate(t.startDate);
  const days = dayIdxs.map(di => {
    const d = t.itinerary[di];
    const date = start ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + di) : null;
    const events = (d.events || []).filter(ev => ev.activity && ev.activity.trim()).map(ev => {
      const s0 = Math.max(0, Math.min(ev.startSlot || 0, N - 1));
      const span = Math.max(1, Math.min(ev.span || 1, N - s0));
      const lines = ev.activity.trim().split('\n');
      const res = ev.reservationId ? (t.reservations || []).find(r => r.id === ev.reservationId) : null;
      const sMin = parseT(slots[s0]);
      return { s0, s1: s0 + span - 1, startMin: sMin, endMin: sMin + span * iv, title: lines[0].trim(),
               desc: lines.slice(1).join('\n').trim(), address: (ev.address || '').trim(), res };
    }).filter(e => e.startMin !== null).sort((a, b) => a.s0 - b.s0 || a.s1 - b.s1);
    // side-by-side lanes for overlapping events
    const laneEnd = [];
    events.forEach(e => { let l = laneEnd.findIndex(end => end < e.s0); if (l < 0) l = laneEnd.length; laneEnd[l] = e.s1; e.lane = l; });
    const lanes = Math.max(1, laneEnd.length); events.forEach(e => e.lanes = lanes);
    return { index: di, date, theme: (d.theme || '').trim(), events };
  });
  return { days, slots, iv };
}

const SC_MAX = 2, PAD = 36, TIMEW = 78, DAYW = 270, HERO = 176, DAYHEAD = 84, BASE = 40, GAPH = 34, MINGAP = 3;
const GUT = 8, IP = 12;

function layout(t, model, opts) {
  const { days, slots, iv } = model;
  // rows: only time slots that have events; long empty stretches collapse to one "free time" strip
  const used = new Set(); days.forEach(d => d.events.forEach(e => { for (let i = e.s0; i <= e.s1; i++) used.add(i); }));
  const sorted = [...used].sort((a, b) => a - b); const rows = [];
  sorted.forEach((idx, k) => {
    if (k > 0) {
      const prev = sorted[k - 1], empty = idx - prev - 1;
      if (empty >= MINGAP) rows.push({ kind: 'gap', from: prev + 1, to: idx - 1 });
      else for (let j = prev + 1; j < idx; j++) rows.push({ kind: 'slot', idx: j });
    }
    rows.push({ kind: 'slot', idx });
  });
  rows.forEach(r => r.h = r.kind === 'gap' ? GAPH : BASE);
  const rowOf = (i) => rows.findIndex(r => r.kind === 'slot' && r.idx === i);

  // card content (measured) — rows then grow so every card fits its text
  const cardGeom = (e) => { const colW = DAYW - GUT * 2; const w = (colW - (e.lanes - 1) * 6) / e.lanes; return { w, xOff: GUT + e.lane * (w + 6) }; };
  days.forEach(d => d.events.forEach(e => {
    const { w } = cardGeom(e), iw = w - IP * 2 - 4; let h = IP; const it = {};
    it.timeY = h; h += 15;
    it.title = wrap(e.title, F(700, 14.5), iw, 3); it.titleY = h; h += it.title.length * 19;
    if (opts.details) {
      if (e.desc) { it.desc = wrap(e.desc, F(400, 12), iw, 5); it.descY = h; h += it.desc.length * 16 + 2; }
      if (e.address) { it.place = wrap(e.address, F(600, 11.5), iw - 16, 3); it.placeY = h + 3; h += it.place.length * 15 + 6; }
      if (e.res) {
        const r = e.res, st = (r.status || 'pending');
        const lines = [{ text: `${st === 'booked' ? 'BOOKED' : st === 'cancelled' ? 'CANCELLED' : 'TO BOOK'}  ·  ${r.name || ''}`, font: F(700, 11), color: '#1f7a6a', wrapIt: true }];
        if (r.confNum) lines.push({ text: `Confirmation #  ${r.confNum}`, font: F(600, 11), color: C.ink, wrapIt: true });
        if (r.note) lines.push({ text: r.note, font: F(400, 10.5), color: C.ink, wrapIt: true });
        if (r.link) lines.push({ text: hostOf(r.link), font: F(600, 10.5), color: '#5b5fc7', wrapIt: false });
        const flat = []; lines.forEach(l => (l.wrapIt ? wrap(l.text, l.font, iw - 20) : [l.text]).forEach(tx => flat.push({ text: tx, font: l.font, color: l.color })));
        it.res = { lines: flat, bh: 14 + flat.length * 14.5 }; h += 8; it.resY = h; h += it.res.bh;
      }
    } else {
      const firstDesc = e.desc ? e.desc.split('\n').map(x => x.trim()).filter(Boolean)[0] : '';
      if (firstDesc) { it.desc = wrap(firstDesc, F(400, 12), iw, 1); it.descY = h; h += 17; }
      if (e.address) { it.place = wrap(shortPlace(e.address), F(600, 12), iw - 16, 1); it.placeY = h + 3; h += 21; }
      it.booked = !!(e.res && e.res.status === 'booked');
    }
    e.c = { it, h: h + IP - 2 };
  }));
  [...days.flatMap(d => d.events)].sort((a, b) => (a.s1 - a.s0) - (b.s1 - b.s0)).forEach(e => {
    const r0 = rowOf(e.s0), r1 = rowOf(e.s1); let sum = 0; for (let i = r0; i <= r1; i++) sum += rows[i].h;
    const need = e.c.h + 8; if (sum < need) rows[r1].h += need - sum;
  });
  let yy = 0; rows.forEach(r => { r.y = yy; yy += r.h; });
  return { rows, rowOf, cardGeom, gridH: Math.max(yy, 70) };
}

// ---------- draw ----------
async function drawImage(t, dayIdxs, opts, part, parts) {
  const model = buildModel(t, dayIdxs, opts);
  const { days, slots, iv } = model;
  const L = layout(t, model, opts);
  const { rows, rowOf, cardGeom, gridH } = L;

  const W = PAD * 2 + TIMEW + DAYW * days.length, FOOT = 52;
  const GY = PAD + HERO + 26, GX = PAD, GW = W - PAD * 2;
  const H = GY + DAYHEAD + gridH + 18 + FOOT + PAD / 2;
  const SC = Math.min(SC_MAX, Math.sqrt(14e6 / (W * H)));   // keep phone canvases under their pixel limit
  const cv = document.createElement('canvas'); cv.width = Math.round(W * SC); cv.height = Math.round(H * SC);
  const ctx = cv.getContext('2d'); ctx.scale(SC, SC);

  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
  const text = (s, x, y, font, color, align = 'left') => { ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic'; ctx.fillText(s, x, y); };
  const spaced = (s, x, y, font, color, px) => { ctx.font = font; ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; let cx = x; for (const ch of s) { ctx.fillText(ch, cx, y); cx += ctx.measureText(ch).width + px; } };
  const dot = (x, y, r, color) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };

  ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, H);

  // ----- hero (boarding-pass look) -----
  const hx = PAD, hy = PAD, hw = W - PAD * 2;
  const hg = ctx.createLinearGradient(hx, hy, hx + hw, hy + HERO);
  hg.addColorStop(0, '#171b4a'); hg.addColorStop(0.55, '#3d3a8f'); hg.addColorStop(1, '#e9795a');
  ctx.save(); rr(hx, hy, hw, HERO, 26); ctx.clip(); ctx.fillStyle = hg; ctx.fillRect(hx, hy, hw, HERO);
  const sun = ctx.createRadialGradient(hx + hw - 150, hy + HERO + 10, 10, hx + hw - 150, hy + HERO + 10, 260);
  sun.addColorStop(0, 'rgba(255,214,150,.75)'); sun.addColorStop(1, 'rgba(255,214,150,0)'); ctx.fillStyle = sun; ctx.fillRect(hx, hy, hw, HERO);
  ctx.fillStyle = 'rgba(255,255,255,.55)';
  [[120, 30], [260, 62], [420, 24], [610, 50], [760, 28], [900, 64], [1040, 34]].forEach(([sx, sy]) => { if (sx < hw - 300) { ctx.beginPath(); ctx.arc(hx + sx, hy + sy, 1.4, 0, 7); ctx.fill(); } });
  // flight path + paper plane (only when there's room between the title and the ticket stub)
  const ax = hx + 560, ay = hy + 148, bx = hx + hw - 360, by = hy + 150;
  if (bx - ax > 160) {
    const cx0 = (ax + bx) / 2, cy0 = hy - 10;
    ctx.setLineDash([2, 7]); ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(255,255,255,.65)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(cx0, cy0, bx, by); ctx.stroke(); ctx.setLineDash([]);
    const tt = 0.52, mx = (1 - tt) ** 2 * ax + 2 * (1 - tt) * tt * cx0 + tt * tt * bx, my = (1 - tt) ** 2 * ay + 2 * (1 - tt) * tt * cy0 + tt * tt * by;
    const tx = 2 * (1 - tt) * (cx0 - ax) + 2 * tt * (bx - cx0), ty = 2 * (1 - tt) * (cy0 - ay) + 2 * tt * (by - cy0);
    ctx.save(); ctx.translate(mx, my); ctx.rotate(Math.atan2(ty, tx)); ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-12, -10); ctx.lineTo(-6, 0); ctx.lineTo(-12, 10); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-6, 0); ctx.lineTo(-12, 10); ctx.closePath(); ctx.fill(); ctx.restore();
    [[ax, ay], [bx, by]].forEach(([px, py]) => { dot(px, py, 5, '#fff'); ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(px, py, 9, 0, 7); ctx.stroke(); });
  }
  ctx.restore();

  const allDates = days.map(d => d.date).filter(Boolean);
  const city = ((t.destination || '').split(',')[0] || t.title || 'Trip').trim();
  spaced('YOUR TRIP ITINERARY' + (parts > 1 ? `  ·  PART ${part} OF ${parts}` : ''), hx + 34, hy + 48, F(700, 12), 'rgba(255,255,255,.7)', 3);
  let cityFont = 50; ctx.font = F(700, cityFont); while (ctx.measureText(city).width > 470 && cityFont > 28) { cityFont -= 2; ctx.font = F(700, cityFont); }
  text(city, hx + 34, hy + 100, F(700, cityFont), '#fff');
  const sub = wrap(t.title || '', F(600, 16), 480, 1)[0] || '';
  if (sub && sub.toLowerCase() !== city.toLowerCase()) text(sub, hx + 36, hy + 132, F(600, 16), 'rgba(255,255,255,.88)');
  const dLine = allDates.length
    ? `${fmtD(allDates[0], { month: 'short', day: 'numeric' })} – ${fmtD(allDates[allDates.length - 1], { month: 'short', day: 'numeric', year: 'numeric' })}  ·  ${days.length} day${days.length > 1 ? 's' : ''}`
    : `${days.length} day${days.length > 1 ? 's' : ''}`;
  text(dLine, hx + 36, hy + 156, F(600, 13), 'rgba(255,255,255,.75)');

  // ticket stub
  const sx = hx + hw - 250, sw = 250;
  ctx.save(); rr(hx, hy, hw, HERO, 26); ctx.clip(); ctx.fillStyle = 'rgba(255,255,255,.14)'; ctx.fillRect(sx, hy, sw, HERO);
  ctx.setLineDash([5, 6]); ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(sx, hy + 14); ctx.lineTo(sx, hy + HERO - 14); ctx.stroke(); ctx.setLineDash([]); ctx.restore();
  [hy, hy + HERO].forEach(ny => dot(sx, ny, 13, C.paper));
  if (allDates.length) {
    spaced(parts > 1 ? 'FROM' : 'DEPART', sx + 28, hy + 52, F(700, 10.5), 'rgba(255,255,255,.7)', 2);
    text(fmtD(allDates[0], { month: 'short', day: 'numeric' }).toUpperCase(), sx + 28, hy + 82, F(700, 28), '#fff');
    spaced(parts > 1 ? 'TO' : 'RETURN', sx + 28, hy + 114, F(700, 10.5), 'rgba(255,255,255,.7)', 2);
    text(fmtD(allDates[allDates.length - 1], { month: 'short', day: 'numeric' }).toUpperCase(), sx + 28, hy + 144, F(700, 28), '#fff');
  } else {
    spaced('TRIP LENGTH', sx + 28, hy + 52, F(700, 10.5), 'rgba(255,255,255,.7)', 2);
    text(String(days.length), sx + 28, hy + 110, F(700, 48), '#fff');
    spaced(days.length > 1 ? 'DAYS' : 'DAY', sx + 28, hy + 140, F(700, 10.5), 'rgba(255,255,255,.7)', 2);
  }

  // ----- grid card -----
  ctx.save(); ctx.shadowColor = 'rgba(40,36,80,.10)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8; ctx.fillStyle = '#fff'; rr(GX, GY, GW, DAYHEAD + gridH + 8, 22); ctx.fill(); ctx.restore();
  ctx.save(); rr(GX, GY, GW, DAYHEAD + gridH + 8, 22); ctx.clip();
  const x0 = GX + TIMEW, top0 = GY + DAYHEAD;
  days.forEach((d, i) => {
    const c = DAYCOL[d.index % DAYCOL.length], cx = x0 + i * DAYW, fg = c.dark ? '#3a2a05' : '#fff';
    ctx.fillStyle = c.main; rr(cx + GUT, GY + 14, DAYW - GUT * 2, DAYHEAD - 22, 14); ctx.fill();
    spaced(`DAY ${d.index + 1}`, cx + GUT + 16, GY + 40, F(700, 11), c.dark ? 'rgba(58,42,5,.75)' : 'rgba(255,255,255,.8)', 2.5);
    text(d.date ? fmtD(d.date, { weekday: 'short', month: 'short', day: 'numeric' }) : `Day ${d.index + 1}`, cx + GUT + 16, GY + 64, F(700, 17), fg);
    if (d.theme) {
      const th = wrap(d.theme, F(600, 12), 96, 1)[0]; ctx.font = F(600, 12); const tw = ctx.measureText(th).width + 20;
      ctx.fillStyle = c.dark ? 'rgba(58,42,5,.14)' : 'rgba(255,255,255,.22)'; rr(cx + DAYW - GUT - 16 - tw, GY + 47, tw, 24, 12); ctx.fill();
      text(th, cx + DAYW - GUT - 16 - tw / 2, GY + 63, F(600, 12), fg, 'center');
    }
  });
  rows.forEach(r => {
    const ry = top0 + r.y;
    if (r.kind === 'gap') {
      ctx.setLineDash([2, 5]); ctx.strokeStyle = '#d9d3c6'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(GX + 16, ry + r.h / 2); ctx.lineTo(GX + GW - 16, ry + r.h / 2); ctx.stroke(); ctx.setLineDash([]);
      const lab = `${fmtT(parseT(slots[r.from]))} – ${fmtT(parseT(slots[r.to]) + iv)}  ·  free time`; ctx.font = F(600, 11); const lw = ctx.measureText(lab).width + 28;
      ctx.fillStyle = '#f4efe5'; rr(GX + GW / 2 - lw / 2, ry + r.h / 2 - 11, lw, 22, 11); ctx.fill(); text(lab, GX + GW / 2, ry + r.h / 2 + 4, F(600, 11), C.soft, 'center');
    } else {
      ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0 - 10, ry + .5); ctx.lineTo(GX + GW - 12, ry + .5); ctx.stroke();
      const onHour = parseT(slots[r.idx]) % 60 === 0;
      text(slots[r.idx], GX + TIMEW - 14, ry + 16, F(onHour ? 700 : 600, 11), onHour ? C.ink : C.soft, 'right');
    }
  });

  days.forEach((d, i) => {
    const c = DAYCOL[d.index % DAYCOL.length], cx = x0 + i * DAYW;
    d.events.forEach(e => {
      const { w, xOff } = cardGeom(e); const r0 = rowOf(e.s0), r1 = rowOf(e.s1);
      const ey = top0 + rows[r0].y + 4, eh = rows[r1].y + rows[r1].h - rows[r0].y - 8, ex = cx + xOff;
      ctx.save(); ctx.shadowColor = 'rgba(40,36,80,.10)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 2; ctx.fillStyle = c.tint; rr(ex, ey, w, eh, 12); ctx.fill(); ctx.restore();
      ctx.strokeStyle = c.main + '55'; ctx.lineWidth = 1; rr(ex + .5, ey + .5, w - 1, eh - 1, 12); ctx.stroke();
      ctx.save(); rr(ex, ey, w, eh, 12); ctx.clip(); ctx.fillStyle = c.main; ctx.fillRect(ex, ey, 5, eh); ctx.restore();
      const tx = ex + IP + 4, it = e.c.it, tcol = c.dark ? '#9a5f06' : c.main;
      text(rangeLabel(e.startMin, e.endMin), tx, ey + it.timeY + 11, F(700, 11), tcol);
      if (it.booked) { // small "Booked" tag with a drawn check mark
        const lw = 62, bx2 = ex + w - IP - lw, by2 = ey + it.timeY - 2;
        ctx.fillStyle = '#fff'; rr(bx2, by2, lw, 17, 8.5); ctx.fill(); ctx.strokeStyle = '#2f7d4f'; ctx.lineWidth = 1; rr(bx2 + .5, by2 + .5, lw - 1, 16, 8); ctx.stroke();
        ctx.lineWidth = 1.8; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(bx2 + 9, by2 + 8.8); ctx.lineTo(bx2 + 12, by2 + 11.8); ctx.lineTo(bx2 + 17, by2 + 5.8); ctx.stroke();
        text('Booked', bx2 + 22, by2 + 12.2, F(700, 9.5), '#2f7d4f');
      }
      it.title.forEach((l, k) => text(l, tx, ey + it.titleY + 14 + k * 19, F(700, 14.5), C.ink));
      if (it.desc) it.desc.forEach((l, k) => text(l, tx, ey + it.descY + 12 + k * 16, F(400, 12), '#4b4e6b'));
      if (it.place) {
        const py = ey + it.placeY; dot(tx + 4.5, py + 7, 4, tcol); dot(tx + 4.5, py + 7, 1.5, c.tint);
        it.place.forEach((l, k) => text(l, tx + 15, py + 11.5 + k * 15, F(600, opts.details ? 11.5 : 12), tcol));
      }
      if (it.res) {
        const bw = w - IP * 2 - 4, by3 = ey + it.resY;
        ctx.fillStyle = '#f7fbfa'; rr(tx, by3, bw, it.res.bh, 6); ctx.fill();
        ctx.setLineDash([3, 3]); ctx.strokeStyle = c.main; ctx.lineWidth = 1; rr(tx + .5, by3 + .5, bw - 1, it.res.bh - 1, 6); ctx.stroke(); ctx.setLineDash([]);
        it.res.lines.forEach((l, k) => text(l.text, tx + 10, by3 + 17 + k * 14.5, l.font, l.color));
      }
    });
    if (!d.events.length) text('Nothing planned', cx + DAYW / 2, top0 + 34, F(600, 12.5), C.soft, 'center');
  });
  ctx.restore();

  const tzName = (t.timezone || '').split('/').pop().replace(/_/g, ' ');
  if (tzName) text(`All times shown in ${tzName} time`, GX + 6, H - PAD / 2 - 14, F(600, 11.5), C.soft);
  text('Planned with Trip Planner', W - PAD - 6, H - PAD / 2 - 14, F(700, 11.5), '#5b5fc7', 'right');
  return new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error('Image too large for this device')), 'image/png'));
}

function download(blob, name) {
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function exportItineraryImage(opts) {
  const t = currentTrip(); if (!t) return;
  try { await Promise.all([400, 600, 700].map(w => document.fonts.load(`${w} 14px "Plus Jakarta Sans"`))); } catch {}
  const idxs = t.itinerary.map((_, i) => i);
  const chunks = []; for (let i = 0; i < idxs.length; i += DAYS_PER_IMAGE) chunks.push(idxs.slice(i, i + DAYS_PER_IMAGE));
  for (let p = 0; p < chunks.length; p++) {
    const blob = await drawImage(t, chunks[p], opts, p + 1, chunks.length);
    download(blob, `${slug(t.title)}-itinerary${chunks.length > 1 ? '-part' + (p + 1) : ''}.png`);
    if (p < chunks.length - 1) await new Promise(r => setTimeout(r, 400)); // let the browser start each download
  }
}

function openItineraryExport() {
  const t = currentTrip(); if (!t) return;
  const hasContent = (t.itinerary || []).some(d => (d.events || []).some(e => e.activity && e.activity.trim()));
  if (!hasContent) { alert('Add at least one activity to the itinerary before saving it as an image.'); return; }
  const opt = (id, checked, title, sub) => `
    <label style="display:flex;gap:10px;align-items:flex-start;padding:12px;border:1.5px solid var(--line, #e0dcee);border-radius:12px;cursor:pointer;">
      <input type="radio" name="itx-mode" value="${id}" ${checked ? 'checked' : ''} style="margin-top:3px;" />
      <span><span style="display:block;font-weight:700;font-size:14px;">${title}</span>
      <span style="display:block;font-size:12.5px;color:var(--ink-soft);margin-top:2px;">${sub}</span></span>
    </label>`;
  showModal({
    title: 'Save itinerary as image',
    size: 'sm',
    body: `<div style="display:flex;flex-direction:column;gap:10px;">
      ${opt('simple', true, 'Simple', 'Times, activities, places and booked tags. Easy to read and share.')}
      ${opt('details', false, 'With reservation details', 'Adds full addresses, notes, confirmation numbers and booking sites.')}
    </div>`,
    actions: [
      { label: 'Cancel', onClick: closeModal },
      { label: 'Save image', primary: true, onClick: async (ev) => {
        const btn = ev.currentTarget; const details = document.querySelector('input[name="itx-mode"]:checked')?.value === 'details';
        btn.disabled = true; btn.textContent = 'Creating…';
        try { await exportItineraryImage({ details }); closeModal(); }
        catch (err) { btn.disabled = false; btn.textContent = 'Save image'; alert('Could not create the image: ' + (err.message || err)); }
      } },
    ],
  });
}

Object.assign(window, { openItineraryExport });
