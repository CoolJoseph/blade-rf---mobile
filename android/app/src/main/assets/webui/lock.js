/* NPBRF activation lock screen.
 *
 * With no valid license the engine answers nothing but /api/state and
 * /api/license, and the page shows only this screen: the device ID to send
 * to the administrator, a button to load the license file (.lic) he sends
 * back, and a PIN field when the license has one. Then the app reloads.
 */
'use strict';

const LK = {text: '', needPin: false, lang: (navigator.language || 'he').startsWith('he') ? 'he' : 'en'};
const LKT = {
  he: {title: 'העותק הזה לא מופעל', sub: 'כדי להשתמש באפליקציה במכשיר הזה צריך רישיון מהמנהל.',
    s1: 'שלח למנהל את מזהה המכשיר:', copy: 'העתק', copied: 'הועתק ✓', s2: 'המנהל ישלח לך קובץ רישיון (‎.lic) ואולי גם קוד PIN.',
    s3: 'טען את קובץ הרישיון:', load: '📄 טען קובץ רישיון', pin: 'קוד PIN', ok: 'הפעל', need_pin: 'לרישיון הזה יש קוד PIN — הקלד אותו.',
    done: 'הופעל ✓', expired: 'תוקף הרישיון פג. בקש מהמנהל רישיון חדש לאותו מזהה מכשיר.', admin: 'מנהל: צור רישיון עם NPBRF License Tool.'},
  en: {title: 'This copy is not activated', sub: 'Using the app on this device needs a license from your administrator.',
    s1: 'Send this device ID to your administrator:', copy: 'Copy', copied: 'Copied ✓', s2: 'He sends back a license file (.lic) and maybe a PIN.',
    s3: 'Load the license file:', load: '📄 Load license file', pin: 'PIN', ok: 'Activate', need_pin: 'This license has a PIN — type it.',
    done: 'Activated ✓', expired: 'The license has expired. Ask your administrator for a new one for this device ID.', admin: 'Administrator: make licenses with the NPBRF License Tool.'},
};
function showLock(st) {
  document.body.classList.add('locked');
  const L = LKT[LK.lang], v = $('lockview'); v.classList.remove('hidden'); v.textContent = '';
  document.documentElement.dir = LK.lang === 'he' ? 'rtl' : 'ltr';
  const err = h('div', {cls: 'err', id: 'lk-err'}, /expired/.test(st.lic_error || '') ? L.expired + ' (' + st.lic_error + ')' : (st.lic_error || ''));
  const pin = h('input', {type: 'password', inputmode: 'numeric', id: 'lk-pin', placeholder: L.pin, style: 'width:160px'});
  const pinRow = h('div', {cls: 'row' + (LK.needPin ? '' : ' hidden'), id: 'lk-pinrow'}, pin, btn(L.ok, () => lockTry(), 'prim'));
  const idBox = h('div', {cls: 'lk-id', dir: 'ltr'}, st.device_id);
  const cp = btn(L.copy, async () => {
    try { await navigator.clipboard.writeText(st.device_id); cp.textContent = L.copied; }
    catch (e) { const r = document.createRange(); r.selectNodeContents(idBox); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  }, 'sm');
  const file = h('input', {type: 'file', accept: '.lic,application/json,text/*', style: 'display:none'});
  file.addEventListener('change', async () => { const f = file.files[0]; if (f) window.onLicensePicked(await f.text()); });
  v.append(
    h('div', {cls: 'lk-head', dir: 'ltr'}, h('img', {src: 'netline_logo.png', alt: 'NETLINE'}),
      h('div', null, h('b', null, 'Spectrum Analyzer '), h('span', {cls: 'npb'}, 'NPBRF'), ' ', h('span', {cls: 'ver'}, 'v' + st.version))),
    h('div', {cls: 'lk-card'},
      h('h2', null, '🔒 ' + L.title), h('div', {cls: 'note'}, L.sub),
      h('ol', null,
        h('li', null, L.s1, h('div', {cls: 'row'}, idBox, cp)),
        h('li', null, L.s2),
        h('li', null, L.s3, h('div', {cls: 'row'},
          btn(L.load, () => { if (AND && AND.pickLicense) AND.pickLicense(); else file.click(); }, 'prim')), pinRow)),
      err, file,
      h('div', {cls: 'note', style: 'margin-top:14px'}, L.admin),
      h('div', {cls: 'seg', style: 'justify-content:center;margin-top:8px'},
        btn('עברית', () => { LK.lang = 'he'; showLock(st); }, 'sm' + (LK.lang === 'he' ? ' on' : '')),
        btn('English', () => { LK.lang = 'en'; showLock(st); }, 'sm' + (LK.lang === 'en' ? ' on' : '')))));
}
async function lockTry() {
  const L = LKT[LK.lang], pinEl = $('lk-pin');
  const r = await api('license', {text: LK.text, pin: pinEl ? pinEl.value : ''});
  if (r.ok) { $('lk-err').textContent = ''; $('lk-err').append(h('b', {style: 'color:var(--meas)'}, L.done)); setTimeout(() => location.reload(), 900); return; }
  if (r.need_pin) { LK.needPin = true; $('lk-pinrow').classList.remove('hidden'); if (pinEl) pinEl.focus(); }
  $('lk-err').textContent = r.need_pin && !(pinEl && pinEl.value) ? L.need_pin : (r.error || 'error');
}
window.onLicensePicked = (text) => { LK.text = text; lockTry(); };
