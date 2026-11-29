/* NPBRF -- survey PLAN on the map.
 *
 * The plan's points ("targets") are drawn as numbered rings: orange = still
 * to do, the next one pulses, green with a tick = sampled. A dashed line
 * runs from the user's GPS dot to the next point. Tapping a target opens
 * its panel (distance, "make it the next one", "sample it").
 *
 * The administrator (expert mode) builds the plan in the 📋 panel: tap the
 * map to add points, or import a KML from Google Earth / a CSV, give them
 * names, then "Export plan file" -> one .npbplan for the field user.
 */
'use strict';

const PL = {adding: false, next: null};

function planTargets() { return (MV.sv && MV.sv.targets) || []; }
function targetDone(tg) { return !!(MV.sv && MV.sv.points.some(p => p.target === tg.id)); }
function nextTarget() {
  const ts = planTargets();
  return ts.find(t => t.id === PL.next && !targetDone(t)) || ts.find(t => !targetDone(t)) || null;
}
function distM(lat1, lon1, lat2, lon2) {
  const k = Math.PI / 180, a = Math.sin((lat2 - lat1) * k / 2) ** 2 + Math.cos(lat1 * k) * Math.cos(lat2 * k) * Math.sin((lon2 - lon1) * k / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a)));
}
function bearing(lat1, lon1, lat2, lon2) {
  const k = Math.PI / 180, y = Math.sin((lon2 - lon1) * k) * Math.cos(lat2 * k);
  const x = Math.cos(lat1 * k) * Math.sin(lat2 * k) - Math.sin(lat1 * k) * Math.cos(lat2 * k) * Math.cos((lon2 - lon1) * k);
  return (Math.atan2(y, x) / k + 360) % 360;
}
function compass(b) { return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(b / 45) % 8]; }
function fmtDist(m) { return m >= 1000 ? (m / 1000).toFixed(m < 10000 ? 2 : 1) + ' km' : Math.round(m) + ' m'; }
function goodFix() { return MV.loc && MV.loc.age <= 20 ? MV.loc : null; }

function drawTargets(ctx, W, H) {
  const ts = planTargets(); if (!ts.length) return;
  const nx = nextTarget(), me = goodFix(), pulse = 0.5 + 0.5 * Math.sin(Date.now() / 300);
  if (nx && me) {
    const [a, b] = toScr(mercX(me.lon), mercY(me.lat)), [c, d] = toScr(mercX(nx.lon), mercY(nx.lat));
    ctx.save(); ctx.setLineDash([6, 5]); ctx.strokeStyle = 'rgba(238,125,0,0.9)'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c, d); ctx.stroke(); ctx.restore();
  }
  for (const tg of ts) {
    const [x, y] = toScr(mercX(tg.lon), mercY(tg.lat)); if (x < -30 || y < -30 || x > W + 30 || y > H + 30) continue;
    const done = targetDone(tg), isNext = nx && nx.id === tg.id;
    const rpx = Math.max(10, tg.r / Math.cos(tg.lat * Math.PI / 180) / MV.v.res);
    ctx.beginPath(); ctx.arc(x, y, rpx, 0, 2 * Math.PI);
    ctx.fillStyle = done ? 'rgba(53,224,122,0.18)' : isNext ? `rgba(238,125,0,${0.15 + 0.2 * pulse})` : 'rgba(238,125,0,0.10)';
    ctx.fill(); ctx.lineWidth = isNext ? 3 : 2; ctx.strokeStyle = done ? '#35e07a' : '#ee7d00'; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 11, 0, 2 * Math.PI); ctx.fillStyle = done ? '#35e07a' : '#ee7d00'; ctx.fill();
    ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#111';
    ctx.fillText(done ? '✓' : String(tg.n), x, y + 0.5);
    if (tg.name) {
      ctx.font = 'bold 11px system-ui'; ctx.textAlign = 'left'; ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.fillStyle = '#fff';
      ctx.strokeText(`${tg.n} ${tg.name}`, x + 14, y - 12); ctx.fillText(`${tg.n} ${tg.name}`, x + 14, y - 12);
    }
  }
  if (nx) MV.dirty = true;          // keeps the pulse going
}

function targetTap(x, y, lat, lon) {
  if (PL.adding) {
    const ts = planTargets().concat([{name: '', lat, lon, r: 15}]);
    api('survey', {op: 'targets', id: MV.sid, targets: ts}).then(async () => { await loadSurvey(MV.sid); if (S.panel === 'plan') renderPanel(); });
    return true;
  }
  let best = null, bd = 18;
  for (const tg of planTargets()) {
    const [px, py] = toScr(mercX(tg.lon), mercY(tg.lat)), d = Math.hypot(px - x, py - y);
    if (d < bd) { bd = d; best = tg; }
  }
  if (!best) return false;
  PL.sel = best; openPanel('target'); return true;
}

PANELS.target = (b) => {
  const tg = PL.sel; if (!tg) return;
  $('sheet-title').textContent = `📍 ${tg.n} ${tg.name || ''}`;
  const me = goodFix(), done = targetDone(tg);
  b.append(box(null,
    h('div', {cls: 'kv'},
      h('b', null, t('pl_status')), h('span', null, done ? '✓ ' + t('pl_done') : t('pl_todo')),
      h('b', null, t('loc_line')), h('bdi', {dir: 'ltr'}, `${tg.lat.toFixed(6)}, ${tg.lon.toFixed(6)}  (r ${tg.r} m)`),
      h('b', null, t('pl_dist')), h('bdi', {dir: 'ltr'}, me ? `${fmtDist(distM(me.lat, me.lon, tg.lat, tg.lon))} ${compass(bearing(me.lat, me.lon, tg.lat, tg.lon))}` : t('gps_none'))),
    h('div', {cls: 'seg'},
      btn('📶 ' + t('pl_sample_this'), () => { PL.next = tg.id; closePanel(); setScreen('cell'); }, 'prim'),
      !done ? btn(t('pl_make_next'), () => { PL.next = tg.id; MV.dirty = true; closePanel(); }) : null)));
  const samples = MV.sv.points.filter(p => p.target === tg.id);
  if (samples.length) b.append(box(t('pl_samples'), h('div', {cls: 'list'}, ...samples.map(p => h('div', {cls: 'li', onclick: () => { MV.sel = p; openPanel('point'); }},
    h('div', {cls: 't'}, h('b', null, typeof ptLabel === 'function' ? ptLabel(p.name) : p.name), h('small', null, new Date(p.t * 1000).toLocaleString())))))));
};

// ------------------------------------------------------- plan editor (admin)
PANELS.plan = (b) => {
  if (!MV.sv) return;
  const ts = planTargets();
  const save = async (list) => { await api('survey', {op: 'targets', id: MV.sid, targets: list}); await loadSurvey(MV.sid); renderPanel(); };
  const prog = ts.filter(targetDone).length;
  b.append(box(`${MV.sv.name} — ${ts.length} ${t('pl_points')}` + (ts.length ? ` · ${prog}/${ts.length} ✓` : ''),
    h('div', {cls: 'note'}, t('pl_editor_note')),
    h('div', {cls: 'seg'},
      btn((PL.adding ? '■ ' : '＋ ') + t('pl_add_tap'), () => { PL.adding = !PL.adding; if (PL.adding) { banner(t('pl_add_hint')); closePanel(); } else hideBanner(); }, PL.adding ? 'on' : 'prim'),
      MV.loc ? btn('📍 ' + t('pl_add_here'), () => save(ts.concat([{name: '', lat: MV.loc.lat, lon: MV.loc.lon, r: 15}]))) : null,
      btn('📥 ' + t('pl_import'), () => pickText(async (text) => {
        const r = await api('survey', {op: 'targets_import', id: MV.sid, text});
        notify(`${(r.targets || []).length - ts.length} ${t('pl_points')} ✓`, 'blue'); await loadSurvey(MV.sid); renderPanel();
      })))));
  if (ts.length) {
    const list = h('div', {cls: 'list'});
    ts.forEach((tg, i) => {
      const nm = h('input', {type: 'text', value: tg.name, placeholder: t('pl_name_ph'), style: 'flex:1;min-width:80px'});
      nm.addEventListener('change', () => { const l = ts.map(x => ({...x})); l[i].name = nm.value; save(l); });
      list.append(h('div', {cls: 'li'}, h('b', {style: `color:${targetDone(tg) ? '#35e07a' : '#ee7d00'};min-width:22px`}, String(tg.n)), nm,
        btn('↑', () => { if (i) { const l = ts.slice(); [l[i - 1], l[i]] = [l[i], l[i - 1]]; save(l); } }, 'sm'),
        btn('↓', () => { if (i < ts.length - 1) { const l = ts.slice(); [l[i + 1], l[i]] = [l[i], l[i + 1]]; save(l); } }, 'sm'),
        btn('🗑', () => save(ts.filter((_, k) => k !== i)), 'sm danger')));
    });
    b.append(box(null, list,
      row(t('pl_radius'), sel([5, 10, 15, 25, 50, 100].map(v => [v, v + ' m']), ts[0].r, (v) => save(ts.map(x => ({...x, r: +v})))))));
    const notes = h('textarea', {rows: 3, style: 'width:100%;background:#1b2129;color:#eaf2f8;border:1px solid #2c3742;border-radius:5px', placeholder: t('pl_notes_ph')});
    notes.value = MV.sv.plan_notes || '';
    const inclCloud = h('input', {type: 'checkbox'}); inclCloud.checked = !!(S.st.cloud && S.st.cloud.url);
    b.append(box(t('pl_export_t'), notes,
      h('label', {style: 'display:flex;gap:8px;align-items:center;margin:8px 0'}, inclCloud, t('pl_incl_cloud')),
      btn('📤 ' + t('pl_export'), async () => {
        const r = await api('plan_export', {sid: MV.sid, notes: notes.value, include_cloud: inclCloud.checked});
        if (!r.ok) { notify(r.error || 'error', 'red'); return; }
        const name = r.path.split(/[\\/]/).pop();
        notify(`✓ ${name}`, 'blue', 6000);
        if (AND && AND.saveAs) AND.saveAs(r.path, name, 'application/json');
      }, 'prim'),
      h('div', {cls: 'note'}, t('pl_export_note'))));
  }
};

// a text file from the device: plan / KML / CSV
function pickText(cb) {
  window.onTextPicked = (text) => { window.onTextPicked = null; cb(text); };
  if (AND && AND.pickText) { AND.pickText(); return; }
  const f = h('input', {type: 'file', accept: '.npbplan,.kml,.csv,.txt,application/json,text/*', style: 'display:none'});
  f.addEventListener('change', async () => { if (f.files[0]) window.onTextPicked && window.onTextPicked(await f.files[0].text()); f.remove(); });
  document.body.append(f); f.click();
}
