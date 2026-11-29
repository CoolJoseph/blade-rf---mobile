// v1.6 field flow: admin builds a plan (map editor), exports it; field user
// loads it, follows the next point, confirms "I am at the point", samples,
// adds a photo; the map shows progress. Engine (activated) first.
const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2] || '.';
  const b = await chromium.launch();
  const errs = [], ok = (c, m) => { if (!c) errs.push(m); };
  const ctx = await b.newContext({viewport: {width: 393, height: 852}, deviceScaleFactor: 2, isMobile: true, hasTouch: true});
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push('' + e));
  p.on('console', m => { if (m.type() === 'error') errs.push('console ' + m.text()); });
  await p.goto('http://127.0.0.1:8765/'); await p.waitForTimeout(2500);
  await p.evaluate(() => { S.ui.mode = 'expert'; saveUi(); applyMode(); setLang('he'); });
  // --- admin: a survey with 4 targets, via the editor's own API
  const sid = await p.evaluate(async () => {
    const s = await api('survey', {op: 'create', name: 'כלא לימה'});
    await api('survey', {op: 'targets', id: s.id, targets: [
      {name: 'שער ראשי', lat: 32.0700, lon: 34.7800}, {name: 'חצר', lat: 32.0705, lon: 34.7806},
      {name: 'אגף ב', lat: 32.0711, lon: 34.7801}, {name: 'גג', lat: 32.0708, lon: 34.7795}]});
    await api('survey', {op: 'select', id: s.id}); return s.id;
  });
  await p.evaluate(() => setScreen('map')); await p.waitForTimeout(2500);
  await p.evaluate(() => fitView()); await p.waitForTimeout(500);
  await p.click('#m-plan'); await p.waitForTimeout(600);
  ok(await p.isVisible('#sheet'), 'plan editor did not open');
  await p.screenshot({path: `${out}/pl1_editor.png`});
  const ex = await p.evaluate(async (sid) => api('plan_export', {sid, notes: 'לעמוד ליד החלון, אנטנה למעלה', include_cloud: false}), sid);
  ok(ex.ok, 'export failed');
  await p.click('#sheet-close');
  // --- field user: loads the plan file
  await p.evaluate(() => { S.ui.mode = 'field'; saveUi(); applyMode(); });
  await p.evaluate(() => setScreen('cell')); await p.waitForTimeout(800);
  const planText = require('fs').readFileSync(ex.path, 'utf8');
  await p.evaluate((txt) => { window.pickText = (cb) => cb(txt); loadPlanFile(); }, planText);
  await p.waitForTimeout(1500);
  ok(await p.isVisible('.pl-card'), 'no plan card');
  ok((await p.textContent('.pl-head')).includes('0/4'), 'progress not 0/4');
  await p.screenshot({path: `${out}/pl2_plan_loaded.png`});
  // --- sample point 1 away from it -> the "are you at the point?" question
  await p.click('.cell-go'); await p.waitForTimeout(600);
  ok(await p.isVisible('#modal .warnbox'), 'no at-the-point question');
  await p.screenshot({path: `${out}/pl3_question.png`});
  await p.locator('#modal .modal-actions .btn.prim').click();
  await p.waitForTimeout(2000);
  for (let i = 0; i < 120 && await p.evaluate(() => !!CELL.run); i++) await p.waitForTimeout(500);
  await p.waitForTimeout(800);
  ok((await p.textContent('.pl-head')).includes('1/4'), 'progress not 1/4 after sampling');
  const last = await p.evaluate(() => CELL.last);
  ok(last && last.label === 'Point 1' && last.location && last.location.src === 'plan', 'sample not linked to point 1 / plan position');
  // --- photo from the "camera"
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.photos .btn').first().click()]);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await fc.setFiles({name: 'cam.png', mimeType: 'image/png', buffer: png});
  await p.waitForTimeout(1500);
  ok(await p.locator('.photos img').count() === 1, 'photo thumbnail missing');
  await p.screenshot({path: `${out}/pl4_after_sample.png`, fullPage: true});
  // --- map: targets, progress, tap a target
  await p.locator('.pl-card .btn').first().click(); await p.waitForTimeout(2500);
  await p.evaluate(() => fitView()); await p.waitForTimeout(800);
  await p.screenshot({path: `${out}/pl5_map.png`});
  const pt = await p.evaluate(() => { const tg = planTargets()[2]; return toScr(mercX(tg.lon), mercY(tg.lat)); });
  const box = await p.locator('#map').boundingBox();
  await p.mouse.click(box.x + pt[0], box.y + pt[1]); await p.waitForTimeout(700);
  ok((await p.textContent('#sheet-title')).includes('3'), 'target panel did not open');
  await p.screenshot({path: `${out}/pl6_target.png`});
  // --- settings: cloud box
  await p.evaluate(() => { S.ui.mode = 'expert'; applyMode(); closePanel(); setScreen('spec'); openPanel('settings'); }); await p.waitForTimeout(600);
  ok((await p.textContent('#sheet-body')).includes('☁'), 'no cloud box');
  await p.screenshot({path: `${out}/pl7_settings.png`});
  await p.evaluate(() => { S.ui.mode = 'expert'; saveUi(); });
  await b.close();
  console.log(errs.length ? 'FAIL\n' + errs.join('\n') : 'PLAN PASS');
  process.exit(errs.length ? 1 : 0);
})();
