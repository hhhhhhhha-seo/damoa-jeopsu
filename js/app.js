/* 다모아 접수 — 화면 (v3: 회사 구글 계정에 저장) */
'use strict';
const $ = id => document.getElementById(id);
const CFG = window.DAMOA;
const TOKEN_KEY = 'damoa-token', REF_KEY = 'damoa-ref', API_KEY = 'damoa-api';
const apiUrl = () => CFG.API_URL || localStorage.getItem(API_KEY) || '';
const isPhone = () => window.matchMedia('(max-width:899px)').matches;

/* ============================== 서버 ============================== */
async function api(op, body, opt){
  const url = apiUrl();
  if (!url) throw new Error('서버 주소가 아직 없어요');
  const payload = Object.assign({ op, token: localStorage.getItem(TOKEN_KEY) || '' }, body || {});
  let res;
  try {
    res = await fetch(url, { method: 'POST', body: JSON.stringify(payload), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', credentials: 'omit' });
  } catch (e) { const err = new Error('인터넷 연결을 확인해 주세요'); err.net = true; throw err; }
  let j;
  try { j = await res.json(); } catch (e) { throw new Error('서버 대답을 못 읽었어요 (' + res.status + ')'); }
  if (j.auth === false && op !== 'login') { localStorage.removeItem(TOKEN_KEY); showLogin('다시 로그인해 주세요'); throw new Error(j.error); }
  if (!j.ok) throw new Error(j.error || '서버 오류');
  if (j.rev != null && !(opt && opt.noRev)) serverRev = Math.max(serverRev, j.rev);
  return j;
}

/* ============================== 상태 ============================== */
let entries = [];            // 건 목록 (서버 기록 → 화면용)
let serverRev = 0, syncedRev = 0;
let day = ymd(new Date());
let filter = 'all', showDeleted = false;
let mode = 'idle';           // idle | p1 | p2 | p3
let cur = null, editing = false, lastSaved = null, busy = false;

function toEntry(r){
  const e = Object.assign({}, r.data || {});
  e.id = r.id; e.date = r.date; e.seq = r.seq; e.cancel = r.status === '삭제'; e.rev = r.rev;
  e.pdfDirty = r.pdfDirty; e.source = r.source; e.excelOnly = !!(r.data && r.data.excelOnly);
  e.updated = r.updated; e.by = r.by;
  e.edits = r.edits || null;
  e._keep = applyExcelEdits(e, r.edits);                    // 엑셀에서 고친 칸 → 화면 칸
  if (e.excelOnly && r.ledger) {
    const c = e._cells = r.ledger.cells || {};
    e.carrier = /^\d{4}$/.test(String(c.M || '')) ? '직접' : String(c.M || ''); e.plate = c.Q != null ? String(c.Q) : ''; e.car = c.S || ''; e.bigo = c.AE || '';
  }
  return e;
}
function mergeRecs(list){
  (list || []).forEach(r => {
    const i = entries.findIndex(x => x.id === r.id), e = toEntry(r);
    if (i >= 0) entries[i] = e; else entries.push(e);
  });
}
const dayEntries = d => entries.filter(x => x.date === d).sort((a, b) => a.seq - b.seq);
const editedCols = e => e.edits ? Object.keys(e.edits.cells || {}).concat(Object.keys(e.edits.notes || {}).map(c => c + '메모')) : [];

/* ============================== 로그인 ============================== */
function deviceName(){
  const u = navigator.userAgent;
  const kind = /Android/i.test(u) ? (/SM-|Galaxy|Samsung/i.test(u) ? '갤럭시' : '안드로이드') : /iPhone|iPad/i.test(u) ? '아이폰' : /Windows/i.test(u) ? '윈도우 PC' : /Mac/i.test(u) ? '맥' : '기기';
  const d = new Date();
  return `${kind} · ${d.getMonth() + 1}/${d.getDate()} 로그인`;
}
function showLogin(msg){
  $('login').classList.add('on');
  $('loginErr').textContent = msg || '';
  $('apiBox').style.display = apiUrl() ? 'none' : '';
  if (window.google && google.accounts && google.accounts.id) renderGoogleButton();
}
let gisReady = false;
function renderGoogleButton(){
  if (!window.google || !google.accounts || !google.accounts.id) return;
  if (!gisReady) {
    google.accounts.id.initialize({ client_id: CFG.CLIENT_ID, callback: onCredential, auto_select: false, ux_mode: 'popup', use_fedcm_for_prompt: true });
    gisReady = true;
  }
  $('gbtn').innerHTML = '';
  google.accounts.id.renderButton($('gbtn'), { theme: 'outline', size: 'large', text: 'signin_with', shape: 'rectangular', width: 300, locale: 'ko' });
}
window.onGisLoad = () => { if ($('login').classList.contains('on')) renderGoogleButton(); };
async function onCredential(resp){
  $('loginErr').textContent = '확인하는 중…';
  try {
    const j = await api('login', { idToken: resp.credential, deviceName: deviceName() });
    localStorage.setItem(TOKEN_KEY, j.token);
    $('login').classList.remove('on');
    await boot();
  } catch (e) { $('loginErr').textContent = e.message; }
}
$('apiSave').onclick = () => {
  const v = $('apiIn').value.trim();
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(v)) { $('loginErr').textContent = '「https://script.google.com/macros/s/…/exec」 주소를 넣어 주세요'; return; }
  localStorage.setItem(API_KEY, v); $('loginErr').textContent = ''; $('apiBox').style.display = 'none';
};

/* ============================== 시작 · 동기화 ============================== */
async function boot(){
  if (!localStorage.getItem(TOKEN_KEY) || !apiUrl()) { showLogin(); return; }
  setSync('wait', '불러오는 중…');
  try { const cached = localStorage.getItem(REF_KEY); if (cached) REF = JSON.parse(cached); } catch (e) {}
  try {
    const from = ymd(new Date(Date.now() - 45 * 864e5)); loadedFrom = from;
    const [s, r] = await Promise.all([api('sync', { from }), api('ref')]);
    entries = []; mergeRecs(s.recs); syncedRev = serverRev;
    if (r.ref) { REF = r.ref; try { localStorage.setItem(REF_KEY, JSON.stringify(r.ref)); } catch (e) {} }
    me = (await api('me')) ;
    setSync('ok');
    renderAll();
    if (!me.hasSettings) toast('⚙ 설정에서 「설정데이터」를 먼저 올려 주세요 (하서용)', true);
    redoDirtyPdfs();
  } catch (e) { setSync('err', e.message); }
}
let me = null;
let loadedFrom = '9999-12-31';
/* 45일보다 예전 날짜로 가면 그 날짜부터 기록을 더 불러옴 */
async function loadOlder(d){
  if (!(d < loadedFrom) || !localStorage.getItem(TOKEN_KEY)) return;
  setSync('wait', '예전 기록 불러오는 중…');
  try { const s = await api('sync', { from: d }); mergeRecs(s.recs); loadedFrom = d; setSync('ok'); }
  catch (e) { setSync('err', e.message); }
}
async function goDay(d){
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return;
  day = d; closePanel(); renderAll();
  if (d < loadedFrom) { await loadOlder(d); renderAll(); }
}
async function pull(){
  if (!localStorage.getItem(TOKEN_KEY) || busy || document.hidden) return;
  try {
    const s = await api('sync', { since: syncedRev });
    if (s.recs.length) { mergeRecs(s.recs); renderAll(); redoDirtyPdfs(); }
    syncedRev = serverRev;
    if (syncState !== 'busy') setSync('ok');
  } catch (e) { if (e.net) setSync('err', e.message); }
}
setInterval(pull, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pull(); });

let syncState = 'wait', okAt = null;
function setSync(state, msg){
  syncState = state;
  if (state === 'ok') okAt = new Date();
  const t = okAt ? `${okAt.getHours()}:${String(okAt.getMinutes()).padStart(2, '0')}` : '';
  const txt = state === 'ok' ? `✓ 구글에 저장됨 ${t}` : state === 'busy' ? (msg || '구글에 올리는 중…') : state === 'err' ? `⚠ ${msg || '연결 안 됨'} · 눌러서 다시` : (msg || '');
  $('sync').textContent = txt; $('sync').className = 'sync ' + state;
  $('syncDot').className = 'dot ' + state;
}
$('sync').onclick = () => { if (syncState === 'err') { pull(); runQueue(); } };

/* ============================== PDF · 접수대장 올리기 (뒤에서) ============================== */
const pending = new Set();      // PDF 다시 만들 날짜
const dayKeys = {};            // 날짜별 서버 기준표 (하루치 묶음이 최신인지 확인용)
let running = false, flushTimer = null;
function queueDay(d){ pending.add(d); runQueue(); }
function redoDirtyPdfs(){
  entries.filter(e => e.pdfDirty && !e.cancel && !e.excelOnly && e.raw).forEach(e => pending.add(e.date));
  runQueue();
}
async function runQueue(){
  if (running || !pending.size) return;
  running = true;
  try {
    await loadFonts();
    while (pending.size) {
      const d = pending.values().next().value;
      setSync('busy', `${+d.slice(5, 7)}/${+d.slice(8, 10)} 종이(PDF) 올리는 중…`);
      let key = dayKeys[d] || null, ok = false;
      for (let tries = 0; tries < 4 && !ok; tries++) {
        const list = dayEntries(d);
        const live = list.filter(x => !x.cancel);
        const files = live.filter(x => !x.excelOnly && x.pdfDirty).map(x => ({ id: x.id, name: fileName(x), b64: pdfB64(makeOne(x)) }));
        const bundle = live.length ? { name: bundleName(d, live.length), b64: pdfB64(makeBundle(d, list)) } : null;
        const j = await api('putPdfs', { date: d, dayKey: key, files, bundle });
        if (j.stale) { mergeRecs(j.day); key = dayKeys[d] = j.dayKey; continue; }
        files.forEach(f => { const e = entries.find(x => x.id === f.id); if (e) e.pdfDirty = false; });
        ok = true;
      }
      pending.delete(d);
    }
    setSync('busy', '접수대장.xlsx 만드는 중…');
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 800);
  } catch (e) {
    setSync('err', e.net ? '연결 안 됨' : e.message);
  } finally { running = false; }
}
async function flush(){
  try {
    const j = await api('flush');
    if (j.read && (j.read.changed || j.read.added)) { await pull(); toast(`엑셀에서 고친 ${j.read.changed}건${j.read.added ? ` · 새 줄 ${j.read.added}건` : ''}을 가져왔어요`, true); }
    setSync('ok');
  } catch (e) { setSync('err', e.net ? '연결 안 됨' : e.message); }
}

/* ============================== 화면 ============================== */
function toast(msg, force){ if (!force && !isPhone()) return; const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 3200); }
function driverBadge(e){
  if (e.cancel) return '<span class="badge x">삭제됨</span>';
  if (e.excelOnly) return '<span class="badge k">엑셀에서 넣은 줄</span>';
  if (!hasDriver(e)) return '<span class="badge o">기사 미정</span>';
  const t = e.carrier === '직접' ? `직접 ${k4(e.plate)} ${e.driver || ''}` : `${e.carrier || ''} ${k4(e.plate) || e.plate || ''}`;
  return `<span class="badge k">${esc(t.trim())}</span>`;
}
function shiftDay(n){ const d = new Date(day + 'T00:00:00'); d.setDate(d.getDate() + n); goDay(ymd(d)); }
function show(m){
  mode = m;
  ['pIdle', 'p1', 'p2', 'p3', 'pSearch', 'pStats'].forEach(id => $(id).classList.toggle('on', id === (m === 'idle' ? 'pIdle' : m)));
  $('app').className = 'app ' + (m === 'idle' ? 'mode-list' : 'mode-panel');
  if (m === 'p1') renderP1(); if (m === 'p2') renderP2(); if (m === 'p3') renderP3(); if (m === 'idle') renderIdle(); if (m === 'pStats') renderStats();
  renderList();
  if (isPhone()) window.scrollTo(0, 0);
}
function closePanel(){ cur = null; editing = false; show('idle'); }
function nextSeqGuess(d){ return Math.max(0, ...entries.filter(x => x.date === d).map(x => x.seq)) + 1; }

function renderList(){
  $('dLabel').textContent = dayLabel(day);
  const list = dayEntries(day);
  const live = list.filter(x => !x.cancel);
  const todo = live.filter(x => !hasDriver(x) && !x.excelOnly);
  $('tAll').textContent = `전체 ${live.length}`; $('tTodo').textContent = `기사 미정 ${todo.length}`;
  $('tAll').classList.toggle('on', filter === 'all'); $('tTodo').classList.toggle('on', filter === 'todo');
  const deleted = list.filter(x => x.cancel);
  const shown = (filter === 'todo' ? todo : live).concat(showDeleted ? deleted : []);
  $('btnDeleted').style.display = deleted.length ? '' : 'none';
  $('btnDeleted').textContent = showDeleted ? '🗑 삭제한 건 숨기기' : `🗑 삭제한 건 ${deleted.length}개 보기`;
  let draft = '';
  if (cur && !cur.id && mode !== 'idle' && mode !== 'p1' && dateFromLoad(cur.loadDate, day) === day) {
    draft = `<div class="li draft"><div class="a"><span class="no">${String(nextSeqGuess(day)).padStart(2, '0')}</span><b>${esc(companyOf(cur.customer) || '새 주문')}</b><span class="badge gr">입력 중</span></div><div class="z">${esc(route(cur))}${cur.bigo ? ' · ' + esc(cur.bigo) : ''}</div></div>`;
  }
  let html = shown.map(e => `<button class="li${cur && cur.id === e.id ? ' sel' : ''}${e.cancel ? ' cancel' : ''}" data-id="${e.id}">
      <div class="a"><span class="no">${String(e.seq).padStart(2, '0')}</span><b>${esc(companyOf(e.customer))}</b>${driverBadge(e)}</div>
      <div class="z">${esc(route(e))}${e.bigo ? ' · ' + esc(e.bigo) : ''}${e.edits ? ' · <span class="xl">엑셀에서 고침</span>' : ''}</div></button>`).join('') + draft;
  if (!html) html = `<div class="empty">${filter === 'todo' ? '기사 미정 건이 없어요.' : '이 날짜에 접수한 건이 아직 없어요.<br>「＋ 접수하기」로 시작해요.'}</div>`;
  $('list').innerHTML = html;
  const sm = daySums(live);
  $('daySum').innerHTML = live.length ? `<div class="r"><span>청구 <b>${won(sm.charge) || 0}</b></span><span>지불 <b>${won(sm.pay) || 0}</b></span><span class="g">차액 <b>${won(sm.diff) || 0}</b></span><button class="pdf" data-pdf="1">🖨 하루치</button></div>` : '';
}
function daySums(list){
  let charge = 0, pay = 0, diff = 0, remit = 0;
  list.forEach(e => {
    if (typeof e.charge === 'number' && !isNaN(e.charge)) charge += e.charge;
    if (typeof e.pay === 'number' && !isNaN(e.pay)) pay += e.pay;
    const c = calc(e); if (c.diff != null) diff += c.diff; if (typeof c.remit === 'number') remit += c.remit;
  });
  return { charge, pay, diff, remit };
}
async function printDay(){
  const list = dayEntries(day), live = list.filter(x => !x.cancel);
  if (!live.length) return;
  await loadFonts(); openPdf(makeBundle(day, list), bundleName(day, live.length));
}
$('daySum').addEventListener('click', ev => { if (ev.target.closest('[data-pdf]')) printDay(); });
function openEntry(id){
  const e = entries.find(x => x.id === id); if (!e) return;
  if (e.date !== day) day = e.date;
  cur = JSON.parse(JSON.stringify(e)); editing = false; lastSaved = null;
  show(e.excelOnly ? 'p2' : 'p3');
}
$('list').addEventListener('click', ev => {
  const b = ev.target.closest('button.li'); if (!b) return;
  openEntry(b.dataset.id);
});
document.querySelectorAll('.tabs button[data-f]').forEach(b => b.onclick = () => { filter = b.dataset.f; renderList(); });
function renderIdle(){
  const live = dayEntries(day).filter(x => !x.cancel), todo = live.filter(x => !hasDriver(x) && !x.excelOnly);
  $('idleOk').innerHTML = lastSaved ? `<div class="ok">✓ ${esc(lastSaved)}</div>` : '';
  $('sumTitle').textContent = day === ymd(new Date()) ? `오늘 현황 · ${dayLabel(day)}` : `${dayLabel(day)} 현황`;
  $('sumPdf').disabled = !live.length;
  const sm = daySums(live);
  const stat = (label, val, cls, unit) => `<div class="stat ${cls || ''}"><span>${label}</span><b>${val}${unit ? `<small>${unit}</small>` : ''}</b></div>`;
  $('stats').innerHTML = live.length ? [
    stat('접수', live.length, '', '건'),
    stat('기사 미정', todo.length, todo.length ? 'warn' : 'zero', '건'),
    stat('청구 합계', won(sm.charge) || '0', '', '원'),
    stat('지불 합계', won(sm.pay) || '0', '', '원'),
    stat('차액 합계', won(sm.diff) || '0', 'good', '원')].join('') : '';
  $('todoBlk').innerHTML = todo.length ? `<h3>기사 미정 ${todo.length}건 — 누르면 바로 기사 · 금액 입력</h3>` + todo.map(e =>
    `<button class="todo-row" data-id="${e.id}"><span class="no">${String(e.seq).padStart(2, '0')}</span><b>${esc(companyOf(e.customer))}</b><span class="rt">${esc(route(e))}${e.loadTime ? ' · ' + esc(e.loadTime) : ''}</span><span class="go">기사 넣기 ›</span></button>`).join('') : '';
  if (live.length) {
    const cnt = arr => { const m = new Map(); arr.forEach(k => m.set(k, (m.get(k) || 0) + 1)); return [...m].sort((a, b) => b[1] - a[1]); };
    const car = cnt(live.map(e => !hasDriver(e) ? '미정' : (e.carrier || '직접')));
    const cus = cnt(live.map(e => companyOf(e.customer) || '?'));
    const chips = a => `<div class="chips">${a.map(([k, n]) => `<span class="chip">${esc(k)}<i>${n}</i></span>`).join('')}</div>`;
    $('mixBlk').innerHTML = `<div class="mix"><div><h3>운송사별</h3>${chips(car)}</div><div><h3>거래처별</h3>${chips(cus)}</div></div>`;
  } else $('mixBlk').innerHTML = '';
  $('hero').classList.toggle('on', !live.length);
}
$('todoBlk').addEventListener('click', ev => { const b = ev.target.closest('.todo-row'); if (b) openEntry(b.dataset.id); });
$('sumPdf').onclick = printDay;

/* PC: 빈 화면에서 Ctrl+V 하면 바로 새 접수 */
document.addEventListener('paste', ev => {
  if (mode !== 'idle' || isPhone()) return;
  const t = ev.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  if (document.querySelector('.modal.on') || ($('login') && $('login').classList.contains('on'))) return;
  const txt = (ev.clipboardData && ev.clipboardData.getData('text')) || '';
  if (txt.trim().length < 10) return;
  ev.preventDefault(); startNew(); $('raw').value = txt; goP2FromRaw();
});

/* ============================== 찾기: 지난 접수 · 기사 송금 ============================== */
let sTimer = null, sSeq = 0;
const ymdShort = s => { if (!s) return ''; const p = String(s).split('-'); return p.length === 3 ? `${+p[1]}/${+p[2]}` : String(s); };
const yearTag = s => { const y = String(s || '').slice(0, 4); return y && y !== String(new Date().getFullYear()) ? `${y.slice(2)}년 ` : ''; };
function openSearch(q){
  cur = null; editing = false; show('pSearch');
  if (q != null) $('sq').value = q;
  if (!isPhone() || !$('sq').value) setTimeout(() => $('sq').focus(), 40);
  runSearch();
}
$('btnSearch').onclick = () => openSearch(); $('sumFind').onclick = () => openSearch();
$('sq').addEventListener('input', () => { clearTimeout(sTimer); sTimer = setTimeout(runSearch, 400); });
$('sq').addEventListener('keydown', ev => { if (ev.key === 'Enter') { clearTimeout(sTimer); runSearch(); if (isPhone()) $('sq').blur(); } });
$('sqClear').onclick = () => { $('sq').value = ''; runSearch(); $('sq').focus(); };
$('sOut').addEventListener('click', async ev => {
  const b = ev.target.closest('button.sr[data-id]'); if (b) { openEntry(b.dataset.id); return; }
  if (ev.target.closest('#sOlder')) {
    ev.target.closest('#sOlder').textContent = '불러오는 중…';
    await loadOlder(ymd(new Date(Date.now() - 365 * 864e5))); runSearch();
  }
});
const sNorm = x => String(x == null ? '' : x).replace(/\s+/g, '').toLowerCase();
function numQuery(q){ const d = q.replace(/\D/g, ''); return d.length >= 3 && /^[\d\s\-]+$/.test(q) ? d : ''; }
function digitHit(d, phones, plates){
  for (const p of phones) { const x = String(p || '').replace(/\D/g, ''); if (!x) continue; if (d.length >= 7 ? x.includes(d) : (x.slice(-4) === d || x.slice(-8, -4) === d)) return true; }
  for (const p of plates) { const x = String(p || '').replace(/\D/g, ''); if (x && (x.slice(-4) === d || x === d)) return true; }
  return false;
}
function searchLocal(q){
  const d = numQuery(q), qn = sNorm(q);
  return entries.filter(e => !e.cancel).filter(e => d
    ? digitHit(d, [e.phone, e.loadPhone], [e.plate])
    : sNorm([e.customer, e.kakaoCustomer, e.loadArea, e.unloadArea, (e.loadAddrs || []).join(' '), (e.unloadAddrs || []).join(' '), e.carrier, e.plate, e.driver, e.phone, e.id].join('|')).includes(qn)
  ).sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq);
}
function localCard(e){
  const c = calc(e);
  const drv = hasDriver(e) ? [((e.carrier || '') + ' ' + (e.plate || '')).trim(), e.phone, e.driver].filter(Boolean).map(esc).join(' · ') : '기사 미정';
  return `<button class="sr" data-id="${e.id}"><div class="l1"><span class="dt">${yearTag(e.date)}${ymdShort(e.date)}</span><b>${esc(companyOf(e.customer))}</b><span class="rt">${esc(route(e))}</span></div>
    <div class="l2">${drv}</div><div class="l3">청구 ${won(e.charge) || '-'} · 지불 ${won(e.pay) || '-'}${typeof c.remit === 'number' ? ' · 송금액 ' + won(c.remit) : ''}</div><span class="st na">앱 ${e.id}</span></button>`;
}
function renderLocal(list){
  const yearAgo = ymd(new Date(Date.now() - 365 * 864e5));
  const more = loadedFrom > yearAgo ? `<button class="s-more" id="sOlder">1년 전 접수까지 더 찾기</button>` : '';
  return `<div class="s-sec" id="sLocal"><h3>접수 앱 기록 <small>${ymdShort(loadedFrom)}부터 · ${list.length}건</small></h3>${list.slice(0, 60).map(localCard).join('') || '<div class="s-note">접수 앱 기록에는 없어요.</div>'}${list.length > 60 ? '<div class="s-note">최근 60건만 보여요.</div>' : ''}${more}</div>`;
}
function payState(o){
  if (o.N) return `<span class="st paid">✓ ${yearTag(o.N)}${ymdShort(o.N)} 송금함</span>`;
  if (o.M === '인성퀵') return `<span class="st na">인성퀵 건</span>`;
  return `<span class="st wait">송금 전</span>`;
}
function payCard(o){
  const direct = /^\d{4}$/.test(String(o.M == null ? '' : o.M));
  const drv = (direct ? `직접 ${o.Q || ''}` : `${o.M || ''} ${o.Q || ''}`).trim();
  const who = [o.AG, o.O].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' / ');
  return `<div class="sr"><div class="l1"><span class="dt">${yearTag(o.C)}${ymdShort(o.C)}</span><b>${esc(companyOf(o.D))}</b><span class="rt">${esc(o.F || '?')} → ${esc(o.G || '?')}</span></div>
    <div class="l2">${[drv, o.R, who, o.S].filter(Boolean).map(esc).join(' · ')}</div>
    <div class="l3">청구 ${won(o.Y) || '-'} · 지불 ${won(o.V) || '-'}${o.T != null ? ' · 송금액 ' + won(o.T) : ''}</div>${payState(o)}</div>`;
}
function renderPay(r){
  const m = r.meta || {}, rows = r.rows || [];
  if (!m.name) return `<div class="s-sec" id="sPay"><h3>운송대장 · 송금</h3><div class="s-note">아직 운송대장이 연결되지 않았어요. 회사 드라이브에 운송대장이 들어오면 여기서 송금 여부까지 보여요. (하서 설정)</div></div>`;
  const fresh = `${esc(m.name)} 기준 · ${ymdShort(m.last)} 운송 건까지`;
  if (!rows.length) return `<div class="s-sec" id="sPay"><h3>운송대장 · 송금 <small>${fresh}</small></h3><div class="s-note">운송대장에서 찾은 건이 없어요.</div></div>`;
  let sm = r.sum;
  if (!sm) { sm = { wait: 0, waitSum: 0, lastPaid: '' }; rows.forEach(o => { if (o.N) { if (o.N > sm.lastPaid) sm.lastPaid = o.N; } else if (o.M !== '인성퀵') { sm.wait++; sm.waitSum += Number(o.T) || Number(o.V) || 0; } }); }
  const tot = `<div class="s-tot">${sm.wait ? `<span class="o">송금 전 <b>${sm.wait}건</b> · 송금액 합계 <b>${won(sm.waitSum)}원</b></span>` : '송금 전 건 <b>없음</b>'}${sm.lastPaid ? ` · 마지막 송금 <b>${yearTag(sm.lastPaid)}${ymdShort(sm.lastPaid)}</b>` : ''}</div>`;
  return `<div class="s-sec" id="sPay"><h3>운송대장 · 송금 <small>${r.total}건 · ${fresh}</small></h3>${tot}${rows.map(payCard).join('')}${r.total > rows.length ? `<div class="s-note">최근 ${rows.length}건만 보여요. 전화번호나 차량번호로 찾으면 좁혀져요.</div>` : ''}</div>`;
}
async function runSearch(){
  const q = $('sq').value.trim(), my = ++sSeq;
  $('sHint').style.display = q ? 'none' : '';
  if (q.length < 2) { $('sOut').innerHTML = q ? '<div class="s-note">두 글자 이상 넣어 주세요.</div>' : ''; return; }
  $('sOut').innerHTML = `<div class="s-sec" id="sPay"><h3>운송대장 · 송금 <small>찾는 중…</small></h3></div>` + renderLocal(searchLocal(q));
  let r;
  try { r = await api('payLookup', { q }, { noRev: true }); }
  catch (e) {
    if (my !== sSeq || !$('sPay')) return;
    $('sPay').outerHTML = `<div class="s-sec" id="sPay"><h3>운송대장 · 송금</h3><div class="s-note">${/모르는 요청/.test(e.message) ? '서버를 새 버전으로 바꾸면 여기서 송금 여부까지 보여요. (하서 설정)' : esc(e.message)}</div></div>`;
    return;
  }
  if (my !== sSeq || !$('sPay')) return;
  $('sPay').outerHTML = renderPay(r);
}

/* ---------- ① 붙여넣기 ---------- */
function startNew(){ cur = null; editing = false; lastSaved = null; $('raw').value = ''; show('p1'); setTimeout(() => $('raw').focus(), 50); }
function renderP1(){ $('btnNext1').disabled = !$('raw').value.trim(); }
$('btnAdd').onclick = startNew; $('btnFab').onclick = startNew;
$('raw').addEventListener('input', renderP1);
$('raw').addEventListener('paste', () => setTimeout(() => { if ($('raw').value.trim().length > 10) goP2FromRaw(); }, 60));
$('btnNext1').onclick = goP2FromRaw;
$('btnClip').onclick = async () => {
  try {
    const t = await navigator.clipboard.readText();
    if (!t || !t.trim()) { toast('복사한 글이 없어요. 카톡에서 주문 글을 먼저 복사해 주세요', true); return; }
    $('raw').value = t; goP2FromRaw();
  } catch (e) { $('raw').focus(); toast('여기에 바로 붙여넣어 주세요 (Ctrl+V · 폰은 길게 눌러 붙여넣기)', true); }
};
function goP2FromRaw(){
  const raw = $('raw').value; if (!raw.trim()) return;
  cur = draftFromRaw(raw); editing = false;
  show('p2');
}

/* ---------- ② 주문 확인 ---------- */
function stepsHtml(n){
  const names = ['붙여넣기', '주문 확인', '기사 · 금액'];
  return names.map((t, i) => `<span class="${i + 1 < n ? 'done' : i + 1 === n ? 'on' : ''}"><i>${i + 1 < n ? '✓' : i + 1}</i>${t}</span>`).join('<em>—</em>');
}
/** 대장 D칸 「거래처/담당자」를 둘로 나눔 (첫 「/」 기준) */
function splitCustomer(c){ const s = String(c || ''); const k = s.indexOf('/'); return k < 0 ? { co: s.trim(), person: '' } : { co: s.slice(0, k).trim(), person: s.slice(k + 1).trim() }; }
const EDIT_FIELDS = [
  ['custCo', '거래처 (운송대장에 적는 이름)'], ['custPerson', '거래처 담당자 (없으면 비워 두기)'], ['loadDate', '상차 날짜'], ['loadTime', '상차 시간'],
  ['unloadDate', '하차 날짜'], ['unloadTime', '하차 시간'], ['loadArea', '상차 지역 (대장용 짧게)'], ['unloadArea', '하차 지역 (대장용 짧게)'],
  ['ton', '요청 톤수'], ['pallets', '파렛'], ['boxes', '박스'], ['bigo', '비고 (2곳상차·왕복 등)'], ['shop', '상호명 (대장 H칸)'], ['notes', '기타 요청', 'full']
];
function editedNotice(e){
  const cols = editedCols(e);
  if (!cols.length) return '';
  const names = [...new Set(cols.map(c => c.endsWith('메모') ? (COL_LABEL[c.slice(0, -2)] || c.slice(0, -2)) + ' 메모' : (COL_LABEL[c] || c)))];
  return `<div class="xlnote">엑셀(접수대장)에서 고친 칸: ${esc(names.join(', '))} — 아래에 반영돼 있어요</div>`;
}
function renderP2(){
  const e = cur;
  $('steps2').innerHTML = stepsHtml(2);
  $('steps2').style.display = e.id ? 'none' : '';
  if (e.excelOnly) {
    $('h2title').textContent = `${String(e.seq).padStart(2, '0')}번 — 엑셀에서 넣은 줄`;
    const c = e._cells || {};
    const row = (k, v) => v != null && v !== '' ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : '';
    $('kv').innerHTML = row('거래처', c.D) + row('상차', c.F) + row('하차', c.G) + row('운송사', c.M) + row('차량', c.Q) + row('차종', c.S) + row('청구', won(num(c.Y))) + row('지불', won(num(c.V))) + row('비고', c.AE)
      + `<dt></dt><dd class="hint">접수대장.xlsx에 엄마아빠가 직접 넣은 줄이라 카톡 원문이 없어요. 고칠 땐 엑셀에서 고쳐 주세요.</dd>`;
    $('kv').style.display = ''; $('editBox').style.display = 'none';
    $('btnEdit').style.display = 'none'; $('btnRaw').style.display = 'none'; $('rawView').style.display = 'none';
    $('err2').textContent = '';
    $('bottom2').className = 'bottom';
    $('bottom2').innerHTML = `<button class="btn" id="b2del" style="color:var(--red)">${e.cancel ? '되살리기' : '삭제'}</button><button class="btn pri" id="b2close">닫기</button>`;
    $('b2close').onclick = closePanel; $('b2del').onclick = () => setCancel(!e.cancel);
    return;
  }
  $('btnEdit').style.display = ''; $('btnRaw').style.display = '';
  $('h2title').textContent = editing ? '틀린 곳을 고쳐 주세요' : (e.id ? `${String(e.seq).padStart(2, '0')}번 주문 내용` : '이 내용이 맞나요?');
  const kakaoDiff = e.kakaoCustomer && companyOf(e.customer).replace(/\s/g, '') !== e.kakaoCustomer.replace(/\s/g, '');
  const parts = (addrs, date, time, blocks) => {
    const head = `<b>${esc([date, time].filter(Boolean).join(' '))}</b>`;
    if (blocks && blocks.some(b => b && b.length > 1)) {
      const bs = blocks.filter(b => b && b.length);
      return head + bs.map((b, i) => `<span class="addr">${bs.length > 1 ? ('①②③④⑤'[i] || (i + 1) + '.') + ' ' : ''}${b.map(esc).join('<br>')}</span>`).join('');
    }
    const a = (addrs || []).filter(Boolean);
    if (!a.length) return head;
    if (a.length === 1) return `${head}<span class="addr">${esc(a[0])}</span>`;
    return head + a.map((x, i) => `<span class="addr">${'①②③④⑤'[i] || (i + 1) + '.'} ${esc(x)}</span>`).join('');
  };
  const cargo = [e.ton, e.pallets ? e.pallets + '파렛' : '', e.boxes ? e.boxes + '박스' : ''].filter(Boolean).join(' · ') || e.cargo || '–';
  const bigo = (e.bigo ? e.bigo.split(',').map(x => `<span class="chip">${esc(x.trim())}</span>`).join('') : '') + (e.notes ? esc(e.notes) : '');
  $('kv').innerHTML = editedNotice(e) + `
    <dt>거래처</dt><dd>${esc(splitCustomer(e.customer).co)}${kakaoDiff ? `<span class="sm">카톡엔 「${esc(e.kakaoCustomer)}」</span>` : ''}</dd>
    <dt>거래처 담당자</dt><dd>${esc(splitCustomer(e.customer).person || '–')}</dd>
    <dt>상차</dt><dd>${parts(e.loadAddrs, e.loadDate, e.loadTime, e.loadBlocks)}</dd>
    <dt>하차</dt><dd>${parts(e.unloadAddrs, e.unloadDate, e.unloadTime, e.unloadBlocks)}</dd>
    <dt>차 · 짐</dt><dd>${esc(cargo)}</dd>
    ${bigo ? `<dt>비고</dt><dd>${bigo}</dd>` : ''}`;
  $('kv').style.display = editing ? 'none' : '';
  $('editBox').style.display = editing ? '' : 'none';
  if (editing) {
    const cs = splitCustomer(e.customer);
    const val = k => k === 'custCo' ? cs.co : k === 'custPerson' ? cs.person : e[k];
    const blkList = kind => { const b = (e[kind + 'Blocks'] || []).filter(x => x && x.length); if (b.length) return b; const a = (e[kind + 'Addrs'] || []).filter(Boolean); return a.length ? a.map(x => [x]) : [[]]; };
    const blkHtml = kind => { const L = blkList(kind), nm = kind === 'load' ? '상차지' : '하차지';
      return L.map((b, i) => `<div class="f full"><label>${nm}${L.length > 1 ? ' ' + ('①②③④⑤'[i] || i + 1) : ''} — 주소 · 상호 · 담당자 · 번호 (한 줄에 하나씩, 첫 줄은 주소)</label><textarea class="blk" data-blk="${kind}" data-i="${i}">${esc(b.join('\n'))}</textarea></div>`).join(''); };
    $('editBox').innerHTML = EDIT_FIELDS.map(([k, label, cls]) => `<div class="f ${cls || ''}"><label>${label}</label><input data-k="${k}" value="${esc(val(k) || '')}"></div>`
      + (k === 'unloadArea' ? blkHtml('load') + blkHtml('unload') : '')).join('')
      + `<details class="ledger full"><summary>운송대장에 들어갈 모양 보기 (하서용)</summary><pre id="ledgerPre"></pre></details>`;
    $('editBox').querySelectorAll('input').forEach(inp => inp.oninput = () => {
      const k = inp.dataset.k;
      if (k === 'custCo' || k === 'custPerson') {
        const q = sel => ($('editBox').querySelector(`input[data-k="${sel}"]`) || {}).value || '';
        const co = q('custCo').trim(), person = q('custPerson').trim();
        cur.customer = co + (person ? '/' + person : '');
        cur.contact = person;
      } else cur[k] = inp.value;
      $('ledgerPre').textContent = ledgerPreview(cur);
    });
    $('editBox').querySelectorAll('textarea.blk').forEach(ta => ta.oninput = () => {
      const kind = ta.dataset.blk;
      const blocks = [...$('editBox').querySelectorAll(`textarea.blk[data-blk="${kind}"]`)].map(t => t.value.replace(/\r/g, '').split('\n').map(x => x.trim()).filter(Boolean));
      cur[kind + 'Blocks'] = blocks.filter(b => b.length);
      cur[kind + 'Addrs'] = cur[kind + 'Blocks'].map(b => b[0]);
      if (kind === 'load') { const ph = (cur.loadBlocks[0] || []).join(' ').match(PHONE); cur.loadPhone = ph ? ph[0] : ''; }
      $('ledgerPre').textContent = ledgerPreview(cur);
    });
    $('ledgerPre').textContent = ledgerPreview(e);
  }
  $('btnEdit').textContent = editing ? '고치기 끝 (확인 화면으로)' : '틀린 곳 고치기';
  $('rawView').textContent = e.raw || '';
  $('err2').textContent = '';
  $('bottom2').className = 'bottom';
  if (e.id) $('bottom2').innerHTML = `<button class="btn" id="b2save">저장</button><button class="btn pri" id="b2next">기사 · 금액 →</button>`;
  else $('bottom2').innerHTML = `<button class="btn" id="b2save">기사는 나중에 · 저장</button><button class="btn pri" id="b2next">기사 지금 입력 →</button>`;
  $('b2save').onclick = () => save();
  $('b2next').onclick = () => { if (check2()) { editing = false; show('p3'); } };
}
const num = v => v === '' || v == null ? null : Number(v);
function check2(){
  if (!String(cur.customer || '').trim()) { $('err2').textContent = '거래처가 비어 있어요. 「틀린 곳 고치기」에서 넣어 주세요'; return false; }
  return true;
}
$('btnEdit').onclick = () => { editing = !editing; renderP2(); };
$('btnRaw').onclick = () => { const v = $('rawView'); const on = v.style.display === 'none'; v.style.display = on ? '' : 'none'; $('btnRaw').textContent = on ? '카톡 원문 닫기' : '카톡 원문 보기'; };

/* ---------- ③ 기사·금액 ---------- */
const F3 = ['plate', 'phone', 'driver', 'car', 'memo'];
function renderP3(){
  const e = cur;
  $('steps3').innerHTML = stepsHtml(3);
  $('steps3').style.display = e.id ? 'none' : '';
  $('sumbar').innerHTML = `${e.id ? `<span style="color:var(--mute)">${String(e.seq).padStart(2, '0')}</span>` : ''}<b>${esc(companyOf(e.customer))}</b><span>${esc(route(e))}</span><span>${esc([e.loadDate, e.loadTime].filter(Boolean).join(' '))}</span><span>${esc(e.ton || '')}</span>${e.bigo ? e.bigo.split(',').map(x => `<span class="chip" style="font-size:14px">${esc(x)}</span>`).join('') : ''}<button class="link" id="btnOrder">주문 보기 · 고치기</button>`;
  $('btnOrder').onclick = () => { editing = false; show('p2'); };
  $('xlNote3').innerHTML = editedNotice(e);
  $('cancelNotice').style.display = e.cancel ? '' : 'none';
  $('cancelNotice').innerHTML = e.cancel ? '삭제한 건이에요. 되살리려면 아래 「되살리기」를 눌러 주세요.' : '';
  $('carriers').innerHTML = CARRIERS.map(c => `<button class="${e.carrier === c ? 'on' : ''}" data-c="${c}">${c}</button>`).join('');
  F3.forEach(k => $(k).value = e[k] || '');
  if (e.phone) { e.phone = fmtPhone(e.phone); $('phone').value = e.phone; }
  $('noIns').checked = !!e.noIns;
  renderPrepay();
  $('charge').value = e.charge != null && !Number.isNaN(e.charge) ? String(e.charge / 1000) : '';
  $('pay').value = e.pay != null && !Number.isNaN(e.pay) ? String(e.pay / 1000) : '';
  $('sug').innerHTML = '';
  $('links3').style.display = e.id ? '' : 'none';
  $('btnCancel').textContent = e.cancel ? '되살리기' : '삭제';
  $('btnCancel').style.color = e.cancel ? 'var(--gd)' : 'var(--red)';
  $('confirmBox').classList.remove('on');
  $('err3').textContent = '';
  $('bottom3').className = 'bottom' + (e.id ? ' one' : '');
  $('bottom3').innerHTML = e.id ? `<button class="btn pri" id="b3save">저장</button>` : `<button class="btn" id="b3prev">← 이전</button><button class="btn pri" id="b3save">저장</button>`;
  $('b3save').onclick = () => save();
  if ($('b3prev')) $('b3prev').onclick = () => show('p2');
  refresh3();
  renderCarChips(); plateKeypad();
  loadFareFor(e);
}
function refresh3(){
  const e = cur;
  $('directRow').style.display = e.carrier === '직접' ? '' : 'none';
  $('prepayRow').style.display = e.carrier && e.carrier !== '직접' ? '' : 'none';
  e.charge = parseAmount($('charge').value); e.pay = parseAmount($('pay').value);
  $('chargeH').textContent = Number.isNaN(e.charge) ? '숫자만 넣어 주세요' : (e.charge != null ? won(e.charge) + '원' : '천 원 단위로 쳐도 돼요 (150 → 150,000)');
  $('payH').textContent = Number.isNaN(e.pay) ? '숫자만 넣어 주세요' : (e.pay != null ? won(e.pay) + '원' : '');
  const c = calc(e);
  $('vDiff').textContent = c.diff != null && !Number.isNaN(c.diff) ? won(c.diff) : '–';
  $('vIns').textContent = c.ins === 'x' ? 'x' : (c.ins != null ? won(c.ins) : '–');
  $('vRemit').textContent = c.remit != null && !Number.isNaN(c.remit) ? won(c.remit) : '–';
  $('ruleH').textContent = e.prepay && e.carrier && e.carrier !== '직접' ? `${e.prepay}: 청구 = 거래처가 낸 전체, 지불 = 기사처리금 → 차액이 출금금액(운송대장 운송료)이에요`
    : e.carrier === '인성퀵' ? '인성퀵 건은 송금액·보험료를 비워 둬요 (운송대장 규칙)'
    : e.noIns && e.carrier === '직접' ? '산재·실적 X: 보험료 없이 지불 + 부가세를 송금해요' : '';
}
$('carriers').addEventListener('click', ev => {
  const b = ev.target.closest('button'); if (!b) return;
  cur.carrier = cur.carrier === b.dataset.c ? '' : b.dataset.c;
  if (cur.carrier !== '직접') cur.noIns = false;
  $('carriers').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.c === cur.carrier));
  $('noIns').checked = !!cur.noIns; renderPrepay(); refresh3(); plateKeypad();
});
function renderPrepay(){ $('prepayRow').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.p === cur.prepay)); }
$('prepayRow').addEventListener('click', ev => {
  const b = ev.target.closest('button'); if (!b) return;
  cur.prepay = cur.prepay === b.dataset.p ? '' : b.dataset.p;
  renderPrepay(); refresh3();
});
$('phone').addEventListener('input', () => {
  const el = $('phone');
  const before = el.value.slice(0, el.selectionStart).replace(/\D/g, '').length;
  const f = fmtPhone(el.value);
  if (f !== el.value) {
    el.value = f;
    let pos = 0, cnt = 0;
    while (pos < f.length && cnt < before) { if (/\d/.test(f[pos])) cnt++; pos++; }
    el.setSelectionRange(pos, pos);
  }
}, true);
$('phone').addEventListener('keydown', ev => {
  const el = $('phone'), p = el.selectionStart;
  if (ev.key === 'Backspace' && p === el.selectionEnd && p > 1 && el.value[p - 1] === '-') {
    ev.preventDefault();
    const digitsBefore = el.value.slice(0, p - 2).replace(/\D/g, '').length;
    el.value = el.value.slice(0, p - 2) + el.value.slice(p);
    const f = fmtPhone(el.value); el.value = f;
    let pos = 0, cnt = 0; while (pos < f.length && cnt < digitsBefore) { if (/\d/.test(f[pos])) cnt++; pos++; }
    el.setSelectionRange(pos, pos);
    cur.phone = f; suggest();
  }
});
$('phone').setAttribute('maxlength', '13');
F3.forEach(k => $(k).addEventListener('input', () => { cur[k] = $(k).value; if (k === 'plate' || k === 'phone') suggest(); }));
['charge', 'pay'].forEach(k => $(k).addEventListener('input', refresh3));
$('noIns').addEventListener('change', () => { cur.noIns = $('noIns').checked; refresh3(); });
function suggest(){
  const box = $('sug'); box.innerHTML = '';
  const drivers = (REF && REF.drivers) || [];
  const pd = $('plate').value.replace(/\D/g, ''), ph = $('phone').value.replace(/\D/g, '');
  let list = [];
  if (pd.length >= 4) list = drivers.filter(d => d.k4 === pd.slice(-4));
  else if (ph.length >= 7) list = drivers.filter(d => String(d.phone || '').replace(/\D/g, '').endsWith(ph.slice(-8)));
  list.slice(0, 4).forEach(d => {
    const b = document.createElement('button'); b.type = 'button';
    b.textContent = '예전 기록 · ' + [d.plate, d.name, d.phone, d.car, d.carrier, d.last ? '최근 ' + d.last.slice(5).replace('-', '/') : ''].filter(Boolean).join(' · ') + ' — 누르면 채워져요';
    b.onclick = () => {
      cur.plate = d.plate; cur.phone = d.phone;
      if (d.name) cur.driver = d.name;
      if (d.car) cur.car = d.car;
      if (!cur.carrier && CARRIERS.includes(d.carrier)) cur.carrier = d.carrier;
      F3.forEach(k => $(k).value = cur[k] || '');
      $('carriers').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.c === cur.carrier));
      box.innerHTML = ''; refresh3(); renderCarChips(); plateKeypad();
    };
    box.appendChild(b);
  });
}
$('btnCancel').onclick = () => { if (cur.cancel) { setCancel(false); return; } $('confirmBox').classList.add('on'); };
$('btnCancelNo').onclick = () => $('confirmBox').classList.remove('on');
$('btnCancelYes').onclick = () => setCancel(true);
async function setCancel(v){
  if (busy) return;
  busy = true;
  try {
    const j = await api('setStatus', { id: cur.id, status: v ? '삭제' : '정상' });
    mergeRecs(j.day); dayKeys[j.rec.date] = j.dayKey;
    const e = entries.find(x => x.id === cur.id);
    lastSaved = v ? `${e.id} ${companyOf(e.customer)} 삭제했어요` : `${e.id} ${companyOf(e.customer)} 되살렸어요`;
    if (!v) showDeleted = false;
    toast('✓ ' + lastSaved); cur = null; show('idle');
    queueDay(e.date);
  } catch (e) { const el = mode === 'p2' ? $('err2') : $('err3'); el.textContent = e.message; }
  finally { busy = false; }
}
$('btnPrint').onclick = async () => { await loadFonts(); openPdf(makeOne(cur), fileName(cur)); };

/* ---------- 저장 ---------- */
const DATA_KEYS = ['raw', 'kakaoCustomer', 'contact', 'customer', 'loadDate', 'loadTime', 'unloadDate', 'unloadTime', 'loadAddrs', 'unloadAddrs', 'loadArea', 'unloadArea', 'loadPhone', 'loadBlocks', 'unloadBlocks', 'ton', 'pallets', 'boxes', 'cargo', 'bigo', 'notes', 'shop', 'carrier', 'plate', 'phone', 'driver', 'car', 'noIns', 'memo', 'charge', 'pay', 'prepay'];
async function save(){
  if (busy) return;
  const e = cur;
  if (mode === 'p3') { e.charge = parseAmount($('charge').value); e.pay = parseAmount($('pay').value); }
  const errEl = mode === 'p2' ? $('err2') : $('err3');
  if (!String(e.customer || '').trim()) { errEl.textContent = '거래처가 비어 있어요'; return; }
  if (Number.isNaN(e.charge) || Number.isNaN(e.pay)) { $('err3').textContent = '금액에는 숫자만 넣어 주세요'; return; }
  if (e.carrier !== '직접') e.noIns = false;
  if (!e.carrier || e.carrier === '직접') e.prepay = '';
  if (e.phone) e.phone = fmtPhone(e.phone);
  const data = {}; DATA_KEYS.forEach(k => { if (e[k] !== undefined) data[k] = e[k]; });
  const date = e.id ? e.date : dateFromLoad(e.loadDate, day);
  const btns = document.querySelectorAll('.bottom .btn'); btns.forEach(b => b.disabled = true);
  errEl.textContent = '저장하는 중…';
  busy = true;
  try {
    const j = await api('save', { rec: { id: e.id || '', date, data }, ledger: ledgerRow(e), keepEdits: e._keep || null, baseRev: e.rev || 0 });
    mergeRecs(j.day);
    const r = j.rec; dayKeys[r.date] = j.dayKey;
    lastSaved = `${r.id} ${companyOf(data.customer)} 저장했어요` + (hasDriver(e) ? '' : ' (기사 미정)');
    if (day !== r.date) day = r.date;
    toast('✓ ' + lastSaved);
    cur = null; editing = false; show('idle');
    queueDay(r.date);
  } catch (err) {
    errEl.textContent = (err.net ? '인터넷 연결을 확인해 주세요. 입력한 내용은 그대로 있어요.' : err.message);
  } finally { busy = false; btns.forEach(b => b.disabled = false); }
}

/* ---------- 운송대장 미리보기 (하서용) ---------- */
function ledgerPreview(e){
  const L = ledgerRow(e), c = L.cells, x = calc(e);
  return [
    `거래처(D) ${c.D || ''}   전화(E) ${c.E || '없음'}`,
    `상차지(F) ${c.F || ''}   하차지(G) ${c.G || ''}   상호명(H) ${c.H || '-'}   파렛 ${c.I || '-'} · 박스 ${c.J || '-'}`,
    `운송사(M) ${c.M || '-'}   차량(Q) ${c.Q || '-'}   연락처(R) ${c.R || '-'}   차종(S) ${c.S || '-'}`,
    `지불(V) ${won(c.V) || '-'}   보험료(U) ${x.ins === 'x' ? 'x' : (won(x.ins) || '-')}   송금액(T) ${won(x.remit) || '-'}   운송료(Y) ${won(c.Y) || '-'}`,
    `결제처(AC) ${c.AC || ''}   비고(AE) ${c.AE || '-'}${c.AG ? '   대표자명(AG) ' + c.AG : ''}`,
    `거래처 칸 메모: ${(L.notes.D || '').replace(/\n/g, ' / ')}`
  ].join('\n');
}

/* ---------- 날짜 폴더 ---------- */
$('btnDeleted').onclick = () => { showDeleted = !showDeleted; renderList(); };
$('btnFolder').onclick = () => {
  const [y, m] = day.split('-');
  const list = dayEntries(day), live = list.filter(x => !x.cancel);
  $('folderTitle').textContent = `📁 다모아 접수 › ${y} › ${+m}월 › ${mmdd(day)}`;
  let html = '';
  if (live.length) html += `<button data-b="1"><span class="ic">📚</span><b>${bundleName(day, live.length)}</b></button>`;
  html += live.filter(e => !e.excelOnly).map(e => `<button data-id="${e.id}"><span class="ic">📄</span>${esc(fileName(e))}</button>`).join('');
  $('files').innerHTML = html || '<div class="empty">이 날짜엔 파일이 없어요.</div>';
  $('folderModal').classList.add('on');
};
$('files').addEventListener('click', async ev => {
  const b = ev.target.closest('button'); if (!b) return;
  await loadFonts();
  if (b.dataset.b) openPdf(makeBundle(day, dayEntries(day)), bundleName(day, dayEntries(day).filter(x => !x.cancel).length));
  else { const e = entries.find(x => x.id === b.dataset.id); if (e) openPdf(makeOne(e), fileName(e)); }
});
$('folderClose').onclick = () => $('folderModal').classList.remove('on');
$('folderModal').addEventListener('click', ev => { if (ev.target === $('folderModal')) $('folderModal').classList.remove('on'); });

/* ---------- 설정 (하서용) ---------- */
$('btnGear').onclick = $('btnGear2').onclick = openSettings;
async function openSettings(){
  $('setModal').classList.add('on');
  $('setInfo').innerHTML = '불러오는 중…';
  try {
    const [m, d] = await Promise.all([api('me'), api('devices')]);
    me = m;
    const link = m.ledgerId ? `<a href="https://drive.google.com/file/d/${encodeURIComponent(m.ledgerId)}/view" target="_blank" rel="noopener">드라이브에서 열기</a>` : '아직 없음';
    $('setInfo').innerHTML = `<div>이 기기: <b>${esc(m.device.name)}</b> (${esc(m.device.email || '')})</div>
      <div>접수대장.xlsx: ${link}${m.ledgerAt ? ' · 마지막으로 만든 때 ' + esc(m.ledgerAt.replace('T', ' ').slice(0, 16)) : ''}${m.dirty ? ' · 다시 만들 차례' : ''}</div>
      <div>설정데이터(틀·기사 기록): ${m.hasSettings ? '올림 ✓' : '<b style="color:var(--red)">아직 안 올림</b>'} · 기사 기록 ${((REF && REF.drivers) || []).length}명</div>
      <div>송금 찾기용 운송대장(읽기만): ${!m.pay ? '서버 새 버전 필요' : m.pay.name ? `<b>${esc(m.pay.name)}</b> · ${esc(ymdShort(m.pay.last))} 운송 건까지 · 읽은 때 ${esc(String(m.pay.builtAt || '').replace('T', ' ').slice(5, 16))}` : '아직 못 찾음 (회사 드라이브에 운송대장 xlsx가 있어야 해요)'}${m.pay && m.pay.err ? ` · <span style="color:var(--red)">${esc(m.pay.err)}</span>` : ''}</div>`;
    $('autoInfo').innerHTML = autoInfoHtml(m.auto);
    $('devList').innerHTML = d.devices.map(x => `<div class="dev"><span>${esc(x.name)}<small>${esc(lastSeen(x.last))} · ${esc(x.status)}</small></span>${x.status === '사용' ? `<button data-dev="${esc(x.id)}">끊기</button>` : ''}</div>`).join('') || '없음';
  } catch (e) { $('setInfo').textContent = e.message; }
}
function lastSeen(v) {
  const d = new Date(v); if (isNaN(d)) return String(v || '');
  const p = n => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())} 마지막 사용`;
}
$('devList').addEventListener('click', async ev => {
  const b = ev.target.closest('button[data-dev]'); if (!b) return;
  if (!confirm('이 기기를 끊을까요? 그 기기에선 다시 회사 계정으로 로그인해야 해요.')) return;
  try { const j = await api('revoke', { deviceId: b.dataset.dev }); if (j.self) { localStorage.removeItem(TOKEN_KEY); location.reload(); } else openSettings(); } catch (e) { alert(e.message); }
});
$('setFile').onchange = async ev => {
  const f = ev.target.files[0]; if (!f) return;
  $('setMsg').textContent = '올리는 중…';
  try {
    const txt = await f.text();
    const s = JSON.parse(txt);
    if (!s.template || !s.ref) throw new Error('설정데이터 파일이 아니에요');
    const j = await api('uploadSettings', { json: txt });
    REF = s.ref; try { localStorage.setItem(REF_KEY, JSON.stringify(s.ref)); } catch (e) {}
    $('setMsg').textContent = `✓ 올렸어요 (기사 기록 ${j.drivers}명). 접수대장.xlsx를 만드는 중…`;
    await flush();
    $('setMsg').textContent = `✓ 올렸어요 (기사 기록 ${j.drivers}명) · 접수대장.xlsx 만들었어요`;
    openSettings();
  } catch (e) { $('setMsg').textContent = e.message; }
  ev.target.value = '';
};
$('setPay').onclick = async () => {
  $('setMsg').textContent = '운송대장 읽는 중… (1분쯤 걸릴 수 있어요)';
  try { const j = await api('payRebuild', {}, { noRev: true }); $('setMsg').textContent = j.meta && j.meta.name ? `✓ ${j.meta.name} 읽었어요 (${j.meta.rows}줄)` : '회사 드라이브에서 운송대장을 못 찾았어요'; openSettings(); }
  catch (e) { $('setMsg').textContent = /모르는 요청/.test(e.message) ? '서버를 새 버전으로 바꿔야 해요' : e.message; }
};
/* 운송대장 자동 추가 상태 (새벽 5시 · 하서 검토 전 「_자동」 파일) */
function autoInfoHtml(a){
  if (a === undefined) return '<div>운송대장 자동 추가: 서버 새 버전 필요</div>';
  if (!a) return '<div>운송대장 자동 추가: 아직 안 돌았어요 (매일 새벽 5시)</div>';
  const t = String(a.at || '').replace('T', ' ').slice(5, 16);
  const days = (a.days || []).map(d => `${ymdShort(d.date)} ${d.n}건${d.pending ? ` <b style="color:var(--red)">· 기사 미정 ${d.pending}건 빠짐</b>` : ''}`).join(' / ');
  const pend = (a.days || []).flatMap(d => d.pendingList || []);
  if (a.error) return `<div>운송대장 자동 추가 (${esc(t)} ${esc(a.how || '')}): <span style="color:var(--red)">${esc(a.error)}</span></div>`;
  if (!a.rows) return `<div>운송대장 자동 추가 (${esc(t)} ${esc(a.how || '')}): ${esc(a.note || '붙일 건 없음')}${days ? ' · ' + days : ''}</div>`;
  const s = (a.sheets || [])[0] || {};
  return `<div>운송대장 자동 추가 (${esc(t)} ${esc(a.how || '')}): <b>${esc(a.name)}</b> — 기준 ${esc(a.base || '')} · ${s.gapRow}행 비우고 ${s.firstRow}~${s.lastRow}행 (NO ${s.firstNo}~${s.lastNo}) · ${days}</div>`
    + (pend.length ? `<div style="color:var(--red)">빠진 건: ${pend.map(esc).join(', ')} — 기사를 넣고 아래 「지금 붙이기」를 누르면 다시 만들어요</div>` : '');
}
$('setAuto').onclick = async () => {
  $('setMsg').textContent = '운송대장에 붙이는 중… (1분쯤 걸릴 수 있어요)';
  try { const j = await api('autoLedgerNow', {}, { noRev: true }); $('setMsg').textContent = j.auto && j.auto.rows ? `✓ ${j.auto.name} 만들었어요 (${j.auto.rows}건)` : (j.auto && (j.auto.error || j.auto.note)) || '붙일 건이 없어요'; openSettings(); }
  catch (e) { $('setMsg').textContent = /모르는 요청/.test(e.message) ? '서버를 새 버전(v5)으로 바꿔야 해요' : e.message; }
};
$('setRebuild').onclick = async () => { $('setMsg').textContent = '만드는 중…'; await flush(); $('setMsg').textContent = '✓ 접수대장.xlsx를 다시 만들었어요'; openSettings(); };
$('setLogout').onclick = () => { if (confirm('이 기기에서 로그아웃할까요?')) { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(REF_KEY); location.reload(); } };
$('setClose').onclick = () => $('setModal').classList.remove('on');
$('setModal').addEventListener('click', ev => { if (ev.target === $('setModal')) $('setModal').classList.remove('on'); });

/* ---------- 연결 ---------- */
document.querySelectorAll('[data-back]').forEach(b => b.onclick = () => { cur = null; editing = false; show('idle'); });
document.querySelectorAll('[data-cancel]').forEach(b => b.onclick = () => { cur = null; show('idle'); });
$('dPrev').onclick = () => shiftDay(-1); $('dNext').onclick = () => shiftDay(1);
$('dToday').onclick = () => goDay(ymd(new Date()));
$('dBtn').onclick = () => {
  const p = $('dPick'); p.value = day;
  try { p.showPicker(); } catch (e) { p.style.pointerEvents = 'auto'; p.focus(); p.click(); p.style.pointerEvents = ''; }
};
$('dPick').onchange = ev => goDay(ev.target.value);
function renderAll(){ renderList(); if (mode === 'idle') renderIdle(); }
$('ver').textContent = CFG.VERSION;
show('idle');
boot();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});


/* ============================== 글씨 크기 (기기마다) ============================== */
const ZOOM_KEY = 'damoa-zoom';
function zoomNow(){ return String(localStorage.getItem(ZOOM_KEY) || '1'); }
function setZoom(z){
  try { localStorage.setItem(ZOOM_KEY, z); } catch (e) {}
  document.documentElement.style.setProperty('--z', z);
  document.documentElement.classList.toggle('zbig', Number(z) >= 1.1);
  $('zSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.z === String(z)));
}
$('zSeg').addEventListener('click', ev => { const b = ev.target.closest('button[data-z]'); if (b) setZoom(b.dataset.z); });
setZoom(zoomNow());

/* ============================== 운임 참고 (지난 운송 내역) ============================== */
const fareCache = new Map();
function fareKey(from, to, co){ return [from, to, co].map(x => String(x || '').trim()).join('|'); }
async function getFare(from, to, co){
  const k = fareKey(from, to, co);
  if (fareCache.has(k)) return fareCache.get(k);
  const p = api('fareLookup', { from, to, company: co }, { noRev: true }).catch(e => ({ err: e.message }));
  fareCache.set(k, p);
  const r = await p; if (r.err) fareCache.delete(k);
  return r;
}
function wonK(n){ return n == null ? '-' : won(n); }
function carName(m, s){ return /^\d{4}$/.test(String(m == null ? '' : m)) ? '직접' : (m || ''); }
/** 운임 결과를 그림. fill=true면 「넣기」 버튼 (③ 화면에서 청구·지불 칸에 넣음) */
function fareHtml(r, opt){
  opt = opt || {};
  if (!r || r.err) return /모르는 요청/.test((r && r.err) || '') ? `<div class="note">서버를 새 버전으로 바꾸면 지난 운임이 여기 보여요.</div>` : (r && r.err ? `<div class="note">${esc(r.err)}</div>` : '');
  if (!r.meta || !r.meta.name) return opt.quiet ? '' : `<div class="note">운송대장이 연결되면 지난 운임이 보여요.</div>`;
  if (!r.found) return opt.quiet ? '' : `<div class="note">운송대장에 같은 노선 기록이 없어요.</div>`;
  const put = (o) => opt.fill ? `<button class="put" data-y="${o.Y || ''}" data-v="${o.V || ''}">넣기</button>` : '';
  const row = o => `<div class="row"><span class="d">${yearTag(o.C)}${ymdShort(o.C)}</span><span class="m"><span class="c">${esc([opt.showCo ? companyOf(o.D) : '', carName(o.M), o.S].filter(Boolean).join(' · '))}</span> 청구 <b>${wonK(o.Y)}</b> · 지불 <b>${wonK(o.V)}</b></span>${put(o)}</div>`;
  let h = `<div class="fh">지난 운임 · ${esc(!r.level && opt.from ? opt.from : r.from)} → ${esc(!r.level && opt.to ? opt.to : r.to)}<small>운송대장 ${ymdShort(r.meta.last)}까지${r.level ? ' · 지역을 넓혀서 찾았어요' : ''}</small></div>`;
  if (r.same && r.same.length) h += `<div><div class="note" style="margin-bottom:4px">같은 거래처 · 최근 ${r.same.length}건 (전체 ${r.sameN}건)</div>${r.same.slice(0, opt.fill ? 3 : 6).map(row).join('')}</div>`;
  if (r.Y || r.V) h += `<div class="band">같은 노선 전체 <b>${r.total}</b>건 · 청구 보통 <b>${wonK(r.Y && r.Y.med)}</b> (${wonK(r.Y && r.Y.min)}~${wonK(r.Y && r.Y.max)}) · 지불 보통 <b>${wonK(r.V && r.V.med)}</b> (${wonK(r.V && r.V.min)}~${wonK(r.V && r.V.max)})</div>`;
  if (r.cars && r.cars.length > 1) h += `<div class="cars">${r.cars.map(c => `<span class="chip">${esc(c.car)} ${c.n}건 · 청구 ${wonK(c.Y)} · 지불 ${wonK(c.V)}</span>`).join('')}</div>`;
  if (!opt.fill && r.recent && r.recent.length) h += `<div><div class="note" style="margin-bottom:4px">이 노선 최근 (모든 거래처)</div>${r.recent.map(row).join('')}</div>`;
  return h;
}
async function loadFareFor(e){
  const box = $('fareBox'); box.innerHTML = '';
  if (!e || e.excelOnly || !e.loadArea || !e.unloadArea || e.loadArea === '?' || e.unloadArea === '?') return;
  const key = e.id || 'new';
  box.dataset.for = key;
  box.innerHTML = `<div class="fh">지난 운임<small>찾는 중…</small></div>`;
  const r = await getFare(e.loadArea, e.unloadArea, companyOf(e.customer));
  if (box.dataset.for !== key || mode !== 'p3') return;
  box.innerHTML = fareHtml(r, { fill: true, quiet: true, from: e.loadArea, to: e.unloadArea });
}
$('fareBox').addEventListener('click', ev => {
  const b = ev.target.closest('button.put'); if (!b) return;
  if (b.dataset.y) $('charge').value = String(Number(b.dataset.y) / 1000);
  if (b.dataset.v) $('pay').value = String(Number(b.dataset.v) / 1000);
  refresh3();
  toast('지난 금액을 넣었어요. 이번 건에 맞게 고쳐도 돼요', true);
});

/* 찾기 화면: 기사·거래처 ↔ 운임 */
let sMode = 'who';
$('sMode').addEventListener('click', ev => {
  const b = ev.target.closest('button[data-m]'); if (!b) return;
  sMode = b.dataset.m;
  $('sMode').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  $('sBox').style.display = sMode === 'who' ? '' : 'none';
  $('sHint').style.display = sMode === 'who' && !$('sq').value.trim() ? '' : 'none';
  $('fBox').style.display = sMode === 'fare' ? '' : 'none';
  $('sOut').innerHTML = '';
  if (sMode === 'who') runSearch(); else setTimeout(() => $('fFrom').focus(), 30);
});
async function runFare(){
  const from = $('fFrom').value.trim(), to = $('fTo').value.trim(), co = $('fCo').value.trim();
  if (!from || !to) { $('sOut').innerHTML = '<div class="s-note">상차지와 하차지를 넣어 주세요.</div>'; return; }
  $('sOut').innerHTML = '<div class="fare"><div class="fh">지난 운임<small>찾는 중…</small></div></div>';
  const r = await getFare(from, to, co);
  $('sOut').innerHTML = `<div class="fare">${fareHtml(r, { showCo: true, from, to })}</div>`;
}
$('fGo').onclick = runFare;
['fFrom', 'fTo', 'fCo'].forEach(id => $(id).addEventListener('keydown', ev => { if (ev.key === 'Enter') { runFare(); if (isPhone()) ev.target.blur(); } }));

/* ============================== 이번 달 현황 ============================== */
let statYm = '';
function thisYm(){ return ymd(new Date()).slice(0, 7); }
function shiftYm(ym, d){ const [y, m] = ym.split('-').map(Number); const t = new Date(y, m - 1 + d, 1); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0'); }
function openStats(){ cur = null; editing = false; statYm = statYm || thisYm(); show('pStats'); }
$('btnMonth').onclick = () => { if (mode === 'pStats') closePanel(); else openStats(); };
$('stPrev').onclick = () => { statYm = shiftYm(statYm || thisYm(), -1); renderStats(); };
$('stNext').onclick = () => { statYm = shiftYm(statYm || thisYm(), 1); renderStats(); };
const statCache = new Map();
function money(v){ if (!isPhone() || Math.abs(v) < 1000000) return won(v) || '0'; return `${Math.round(v / 10000).toLocaleString('ko-KR')}만`; }
function pct(a, b){ if (!b) return ''; const p = Math.round((a - b) / Math.abs(b) * 100); return `<span class="${p >= 0 ? 'up' : 'dn'}">${p >= 0 ? '+' : ''}${p}%</span>`; }
async function renderStats(){
  const ym = statYm || thisYm(), [y, m] = ym.split('-').map(Number);
  const isNow = ym === thisYm();
  $('stTitle').textContent = isNow ? `이번 달 현황 · ${m}월` : `${y}년 ${m}월 현황`;
  $('stNext').disabled = ym >= thisYm();
  $('stOut').innerHTML = '<div class="s-note">계산하는 중…</div>';
  let r;
  try {
    if (!statCache.has(ym) || isNow) statCache.set(ym, api('monthStats', { ym }, { noRev: true }));
    r = await statCache.get(ym);
  } catch (e) {
    statCache.delete(ym);
    $('stOut').innerHTML = `<div class="s-note">${/모르는 요청/.test(e.message) ? '서버를 새 버전으로 바꾸면 이번 달 현황이 보여요. (하서 설정)' : esc(e.message)}</div>`;
    return;
  }
  if ((statYm || thisYm()) !== ym || mode !== 'pStats') return;
  const c = r.cur, meta = r.meta || {};
  if (!meta.name && !c.n) { $('stOut').innerHTML = '<div class="s-note">운송대장이 연결되면 달마다 건수·청구·지불·차액이 보여요. (하서 설정)</div>'; return; }
  const cmpBase = isNow && r.prevCut ? r.prevCut : r.prev, cmpLY = isNow && r.lastYearCut ? r.lastYearCut : r.lastYear;
  const cmpLabel = isNow ? `${r.cut}일까지` : '';
  const line = (k) => `<div class="cmp">지난달${cmpLabel ? ' ' + cmpLabel : ''} ${k === 'n' ? cmpBase.n + '건' : money(cmpBase[k])} ${pct(c[k], cmpBase[k])}<br>작년 ${m}월${cmpLabel ? ' ' + cmpLabel : ''} ${k === 'n' ? cmpLY.n + '건' : money(cmpLY[k])} ${pct(c[k], cmpLY[k])}</div>`;
  const card = (label, val, k, cls, unit) => `<div class="stat ${cls || ''}"><span>${label}</span><b>${val}<small>${unit}</small></b>${cmpBase && cmpLY ? line(k) : ''}</div>`;
  let h = `<div class="stats4">${card('운송', c.n, 'n', '', '건')}${card('청구 합계', money(c.Y), 'Y', '', '원')}${card('지불 합계', money(c.V), 'V', '', '원')}${card('차액 (청구 − 지불)', money(c.D), 'D', 'good', '원')}</div>`;
  h += `<div class="s-note">${meta.name ? `운송대장 「${esc(meta.name)}」 ${ymdShort(meta.last)}까지` : '운송대장 없음'}${r.app && r.app.n ? ` + 아직 대장에 안 들어간 앱 접수 ${r.app.n}건` : ''} 기준 · 차액은 보험료·부가세 빼기 전 금액이에요${isNow ? ' · 지난달·작년은 같은 날짜까지 비교' : ''}</div>`;
  // 일별 막대
  const days = new Date(y, m, 0).getDate(), bd = c.byDay || {}, mx = Math.max(1, ...Object.values(bd));
  let bars = '', xs = '';
  for (let d = 1; d <= days; d++) {
    const key = `${ym}-${String(d).padStart(2, '0')}`, n = bd[key] || 0, wd = new Date(y, m - 1, d).getDay();
    bars += `<div class="${key === ymd(new Date()) ? 'td' : (wd === 0 || wd === 6) && !n ? 'we' : ''}" style="height:${Math.round(n / mx * 100)}%" title="${m}/${d} ${n}건"></div>`;
    xs += `<span>${d === 1 || d % 5 === 0 ? d : ''}</span>`;
  }
  h += `<div class="blk"><h3>날짜별 건수</h3><div class="bars">${bars}</div><div class="bars-x">${xs}</div></div>`;
  if (c.byCo && c.byCo.length) h += `<div class="blk"><h3>거래처별</h3><table class="tbl"><tr><th>거래처</th><th>건수</th><th>청구</th><th>차액</th></tr>${c.byCo.map(o => `<tr><td>${esc(o.co)}</td><td>${o.n}</td><td>${money(o.Y)}</td><td>${money(o.D)}</td></tr>`).join('')}</table></div>`;
  $('stOut').innerHTML = h;
}


/* ============================== 보낼 글: 기사님 문자 · 거래처 배차 알림 ============================== */
function openMsg(kind){
  const e = cur; if (!e) return;
  refresh3();
  const drv = kind === 'drv';
  $('msgTitle').textContent = drv ? '📱 기사님께 보낼 문자' : '💬 거래처에 보낼 배차 알림';
  $('msgHint').textContent = drv
    ? (e.phone ? `받는 사람: ${e.phone} · 글은 고쳐서 보내도 돼요` : '기사님 전화번호를 넣으면 폰에서 문자 앱으로 바로 열려요 · 글은 고쳐서 보내도 돼요')
    : '복사해서 거래처 카톡방에 붙여넣어요. 기사님께 드리는 금액(지불)은 들어가지 않아요.';
  $('msgText').value = drv ? driverMsg(e) : customerMsg(e);
  $('msgSms').style.display = drv && isPhone() && String(e.phone || '').replace(/\D/g, '').length >= 9 ? '' : 'none';
  $('msgModal').classList.add('on');
}
$('btnDrvMsg').onclick = () => openMsg('drv');
$('btnCoMsg').onclick = () => openMsg('co');
$('msgClose').onclick = () => $('msgModal').classList.remove('on');
$('msgModal').addEventListener('click', ev => { if (ev.target === $('msgModal')) $('msgModal').classList.remove('on'); });
$('msgCopy').onclick = async () => {
  const t = $('msgText').value;
  try { await navigator.clipboard.writeText(t); } catch (e) { $('msgText').select(); try { document.execCommand('copy'); } catch (e2) {} }
  $('msgCopy').textContent = '✓ 복사했어요'; setTimeout(() => { $('msgCopy').textContent = '복사하기'; }, 1600);
};
$('msgSms').onclick = () => {
  const num = String(cur && cur.phone || '').replace(/\D/g, '');
  const sep = /iPhone|iPad/i.test(navigator.userAgent) ? '&' : '?';
  location.href = `sms:${num}${sep}body=${encodeURIComponent($('msgText').value)}`;
};


/* ============================== 타자 줄이기: 차종 빠른 버튼 · 숫자 자판 ============================== */
const CAR_CHIPS = ['1t', '1.4t', '2.5t', '3.5t', '5t', '5t플축', '11t', '다마스', '라보', '오토바이', '혼적'];
function renderCarChips(){
  const v = String((cur && cur.car) || '').trim();
  $('carChips').innerHTML = CAR_CHIPS.map(c => `<button type="button" class="${v === c ? 'on' : ''}" data-car="${c}">${c}</button>`).join('');
}
function plateKeypad(){
  // 24시·원콜 등은 뒤 4자리 숫자라 숫자 자판, 직접은 「인천12가3456」처럼 글자가 섞여 일반 자판
  const c = (cur && cur.carrier) || '', direct = c === '직접';
  $('plate').inputMode = direct ? 'text' : 'numeric';
  $('plate').placeholder = direct ? '예) 인천12가3456' : c ? '뒤 4자리 숫자' : '24시·원콜은 뒤 4자리';
  $('plateL').textContent = direct ? '차량번호 (전체)' : c ? '차량번호 (뒤 4자리)' : '차량번호';
}
$('carChips').addEventListener('click', ev => {
  const b = ev.target.closest('button[data-car]'); if (!b || !cur) return;
  cur.car = b.dataset.car; $('car').value = cur.car; renderCarChips();
});
$('car').addEventListener('input', renderCarChips);
