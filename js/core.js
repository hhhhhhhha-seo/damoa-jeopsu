/* 다모아 접수 — 계산·카톡 읽기·운송대장 줄 만들기 (화면과 상관없는 부분)
   회사 정보(기사·거래처·지역 기록)는 코드에 없고, 로그인한 뒤 서버에서 받아 REF에 넣는다. */
'use strict';
var REF = { drivers: [], areas: {}, customers: {} };
const CARRIERS = ['24시', '원콜', '인성퀵', '화물맨', '직접'];

/* ---------- 숫자·계산 (운송대장 수식과 같음) ---------- */
const won = n => (n === null || n === undefined || n === '' || Number.isNaN(n)) ? '' : Math.round(n).toLocaleString('ko-KR');
function parseAmount(s){
  s = String(s == null ? '' : s).replace(/[,\s원₩]/g, '');
  if (!s) return null;
  let m = s.match(/^(\d+(?:\.\d+)?)만$/);
  if (m) return Math.round(parseFloat(m[1]) * 10000);
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  let v = parseFloat(s);
  if (v < 1000) v = v * 1000;
  return Math.round(v);
}
function insFee(pay){ return Math.floor(pay * 88176 / 200000000) * 10; }   // =ROUNDUP(ROUNDDOWN((V-(V*0.499))*0.0176/2,-1),-1)
function calc(e){
  const pay = e.pay, charge = e.charge;
  const ok = v => v != null && !Number.isNaN(v);
  const diff = ok(charge) && ok(pay) ? charge - pay : null;
  let ins = null, remit = null;
  if (e.prepay) return { diff, ins: null, remit: null };   // 선불·착불: 기사님이 거래처에서 직접 받음 → 송금 없음, 차액 = 출금금액
  if (ok(pay)) {
    if (e.carrier === '인성퀵') { ins = null; remit = null; }
    else if (e.noIns) { ins = 'x'; remit = Math.round(pay * 1.1); }
    else { ins = insFee(pay); remit = Math.round(pay + pay * 0.1 - ins); }   // T칸 =V+W-U
  }
  return { diff, ins, remit };
}

/* ---------- 카톡 주문 읽기 ---------- */
const TIME_ONLY = /^(내일|당일|익일|금일|오늘)?\s*(바로|(오전|오후)?\s*\d{1,2}\s*시(\s*\d{1,2}\s*분)?(\s*(까지|전|이전|이후|쯤))?)$/;
const PLACE = '(상차지|하차지|입고지|출고지|도착지)';
const PART_HEAD = new RegExp('^\\s*(\\d)\\s*번\\s*' + PLACE);
const PREFIX = new RegExp('^\\s*(\\d\\s*번\\s*)?(' + PLACE + '\\s*[:/]?|(상차|하차)\\s*[:/])\\s*');
const PHONE = /0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}/;
const REQUEST = /^\s*\*\s*(.+?)\s*요청\s*\/?\s*(.*)$/;
function dateLine(l){
  const m = l.match(/^\s*(?:(\d{1,2})\s*\/\s*(\d{1,2})\s*)?(.*?)\s*(상하차|상차|하차)\s*요망\s*$/);
  if (!m) return null;
  const t = (m[3] || '').trim();
  if (!m[1] && !TIME_ONLY.test(t)) return null;
  if (m[1] && t && t.length > 14) return null;
  return { month: m[1] ? +m[1] : null, day: m[2] ? +m[2] : null, time: t, kind: m[4] };
}
function parseOrder(text){
  const lines = text.replace(/\r/g, '').split('\n')
    .map(l => l.replace(/^\[[^\]]*\]\s*\[(오전|오후)\s*\d{1,2}:\d{2}\]\s?/, '').replace(/\s+$/, ''));
  const n = lines.length, used = new Array(n).fill(false);
  const r = { customer:'', contact:'', loads:[], unloads:[], ton:'', cargo:'', pallets:'', boxes:'', notes:[], charge:null, pay:null };
  lines.forEach((l, i) => {
    let hit = false, m;
    if ((m = l.match(/청구\s*:?\s*([\d.,]+)\s*(만)?/))) { r.charge = parseAmount(m[1].replace(/,/g,'') + (m[2] || '')); hit = true; }
    if ((m = l.match(/지불\s*:?\s*([\d.,]+)\s*(만)?/))) { r.pay = parseAmount(m[1].replace(/,/g,'') + (m[2] || '')); hit = true; }
    if (hit && l.replace(/(청구|지불)\s*:?\s*[\d.,]+\s*만?/g, '').trim() === '') used[i] = true;
  });
  for (let i = 0; i < n; i++) {                          // 첫 줄 = 거래처/담당자
    if (used[i] || !lines[i].trim()) continue;
    if (dateLine(lines[i])) break;
    const h = lines[i].trim(); used[i] = true;
    const k = h.indexOf('/');
    if (k > 0) { r.customer = h.slice(0, k).trim(); r.contact = h.slice(k + 1).trim(); } else r.customer = h;
    break;
  }
  for (let i = 0; i < n; i++) {                          // 상차·하차 묶음 (1번·2번 상차지까지)
    if (used[i]) continue;
    const d = dateLine(lines[i]); if (!d) continue;
    used[i] = true;
    const groups = []; let cur = null, j = i + 1;
    while (j < n) {
      const L = lines[j];
      if (dateLine(L) || REQUEST.test(L)) break;
      if (!L.trim()) {
        cur = null;
        let k = j; while (k < n && !lines[k].trim()) k++;
        if (k < n && PART_HEAD.test(lines[k]) && !dateLine(lines[k])) { j = k; continue; }
        break;
      }
      if (PART_HEAD.test(L) && cur && cur.length) cur = null;
      if (!cur) { cur = []; groups.push(cur); }
      cur.push(L.trim()); used[j] = true; j++;
    }
    const parts = (groups.length ? groups : [[]]).map(g => {
      const block = g.map((b, k) => k === 0 ? b.replace(PREFIX, '').trim() : b);
      const ph = g.join(' ').match(PHONE);
      return { month: d.month, day: d.day, time: d.time, addr: block[0] || '', block, phone: ph ? ph[0] : '' };
    });
    const kinds = d.kind === '상하차' ? ['loads', 'unloads'] : [d.kind === '상차' ? 'loads' : 'unloads'];
    kinds.forEach(kd => r[kd].push(...parts));
  }
  for (let i = 0; i < n; i++) {                          // *1t 요청/짐 양
    if (used[i]) continue;
    const m = lines[i].match(REQUEST);
    if (m) { r.ton = m[1].trim(); r.cargo = m[2].trim(); used[i] = true; }
  }
  for (let i = 0; i < n; i++) if (!used[i] && lines[i].trim()) r.notes.push(lines[i].trim());
  const pool = [r.cargo, ...r.notes, ...r.loads.flatMap(p => p.block), ...r.unloads.flatMap(p => p.block)].join(' ');
  const cargoPool = [r.cargo, ...r.notes].join(' ');
  let m;
  if ((m = cargoPool.match(/(\d+)\s*(파레트|파렛트|파렛|팔레트|PLT|plt)/))) r.pallets = m[1];
  else if ((m = pool.match(/(\d+)\s*(파레트|파렛트|파렛|팔레트|PLT|plt)/))) r.pallets = m[1];
  if ((m = cargoPool.match(/(\d+)\s*박스/))) r.boxes = m[1];
  else if ((m = pool.match(/(\d+)\s*박스/))) r.boxes = m[1];
  const flags = [];                                        // 비고 (운송대장 AE)
  if (r.loads.length > 1) flags.push(r.loads.length + '곳상차');
  if (r.unloads.length > 1) flags.push(r.unloads.length + '곳하차');
  const all = text.replace(/\s/g, '');
  ['왕복', '회차', '무진동', '수작업'].forEach(w => { if (all.includes(w)) flags.push(w); });
  r.flags = flags;
  r.notes = r.notes.filter(x => !/^\*?\s*\d*곳(상차|하차)$/.test(x));
  return r;
}

/* ---------- 지역 짧은 이름 · 대장 거래처 ---------- */
function normAddr(s){ return String(s || '').replace(PREFIX, '').replace(/[\s()\[\]\/,.\-~]/g, ''); }
const PROV = {'경기도':'경기','경기':'경기','충청남도':'충남','충남':'충남','충청북도':'충북','충북':'충북','경상남도':'경남','경남':'경남','경상북도':'경북','경북':'경북','전라남도':'전남','전남':'전남','전라북도':'전북','전북':'전북','전북특별자치도':'전북','강원도':'강원','강원':'강원','강원특별자치도':'강원','제주':'제주','제주도':'제주','제주특별자치도':'제주','세종':'세종','세종시':'세종','세종특별자치시':'세종'};
const METRO = {'서울':'서울','서울시':'서울','서울특별시':'서울','인천':'인천','인천시':'인천','인천광역시':'인천','대전':'대전','대전시':'대전','대전광역시':'대전','대구':'대구','대구시':'대구','대구광역시':'대구','부산':'부산','부산시':'부산','부산광역시':'부산','광주광역시':'광주','울산':'울산','울산시':'울산','울산광역시':'울산'};
function guessArea(addr){
  if (!addr) return '';
  const key = normAddr(addr), areas = REF.areas || {};
  if (areas[key]) return areas[key].replace(/\/.*$/, '');
  for (let len = key.length - 1; len >= 8; len--) { const v = areas[key.slice(0, len)]; if (v) return v.replace(/\/.*$/, ''); }
  const t = addr.replace(/\(.*?\)/g, ' ').replace(/[\/,]/g, ' ').replace(/\s+/g, ' ').trim().split(' ');
  const strip = s => (s || '').replace(/(특례시|시|군)$/, '');
  if (METRO[t[0]]) {
    const c = METRO[t[0]];
    if (c === '서울') return t[1] && /구$/.test(t[1]) ? t[1] : '서울';
    if (c === '인천') return ['인천', t[1], t[2]].filter(x => x && /(구|군|동|읍|면)$/.test(x) || x === '인천').join(' ');
    return c;
  }
  if (PROV[t[0]]) { const p = PROV[t[0]]; return p === '경기' ? strip(t[1]) : (p + ' ' + strip(t[1])).trim(); }
  if (/(시|군)$/.test(t[0])) return strip(t[0]);
  return t[0];
}
const HON = /(선임|책임|차장|과장|대리|대표|부장|팀장|주임|사원|실장|이사|상무|전무|사장|소장|반장|계장|매니저|프로)?님?$/;
const bare = s => String(s || '').replace(/\s/g, '').replace(HON, '');
function ledgerCustomer(c, p){
  const raw = (c + (p ? '/' + p : '')).replace(/\s/g, '');
  const cust = REF.customers || {};
  const key = bare(c) + (p ? '/' + bare(p) : '');
  if (cust[key]) return cust[key];
  if (p) {                                                // 담당자 이름으로 찾기 (카톡과 대장의 회사 이름이 다를 때)
    const hits = [...new Set(Object.values(cust).filter(v => { const s = v.split('/'); return s.length > 1 && bare(s[s.length - 1]) === bare(p); }))];
    if (hits.length === 1) return hits[0];
  }
  if (!p && cust[bare(c)]) return cust[bare(c)];
  return raw;
}
const companyOf = ledger => String(ledger || '').split('/')[0];

/* ---------- 건 만들기 ---------- */
const md = x => x && x.month ? x.month + '/' + x.day : '';
function draftFromRaw(raw){
  const p = parseOrder(raw);
  const lp = p.loads[0], up = p.unloads[0];
  const uniq = a => [...new Set(a.filter(Boolean))];
  const ledger = ledgerCustomer(p.customer, p.contact);
  return {
    raw: raw.replace(/\s+$/, ''),
    kakaoCustomer: p.customer, contact: p.contact, customer: ledger,
    loadDate: md(lp), loadTime: lp ? lp.time : '', unloadDate: md(up), unloadTime: up ? up.time : '',
    loadAddrs: p.loads.map(x => x.addr), unloadAddrs: p.unloads.map(x => x.addr),
    loadArea: uniq(p.loads.map(x => guessArea(x.addr))).join(','), unloadArea: uniq(p.unloads.map(x => guessArea(x.addr))).join(','),
    loadPhone: lp ? lp.phone : '', loadBlocks: p.loads.map(x => x.block), unloadBlocks: p.unloads.map(x => x.block),
    ton: p.ton, pallets: p.pallets, boxes: p.boxes, cargo: p.cargo, bigo: p.flags.join(','), notes: p.notes.join(' / '), shop: '',
    carrier: '', plate: '', phone: '', driver: '', car: p.ton ? p.ton.replace(/\s/g, '') : '', noIns: false, memo: '',
    prepay: /착불/.test(raw) ? '착불' : /선불/.test(raw) ? '선불' : '',
    charge: p.charge, pay: p.pay
  };
}
const hasDriver = e => !!(e.carrier || (e.plate && String(e.plate).trim()));
const isRound = e => /왕복/.test(e.bigo || '');
const route = e => `${e.loadArea || '?'} ${isRound(e) ? '⇄' : '→'} ${e.unloadArea || '?'}`;
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

/* 전화번호 하이픈 자동 (010-1234-5678 · 031-123-4567 · 02-123-4567 · 1588-1234) */
function fmtPhone(v){
  const d = String(v || '').replace(/\D/g, '').slice(0, 11);
  if (d.startsWith('02')) {
    const r = d.slice(0, 10);
    if (r.length <= 2) return r;
    if (r.length <= 5) return r.slice(0, 2) + '-' + r.slice(2);
    if (r.length <= 9) return r.slice(0, 2) + '-' + r.slice(2, 5) + '-' + r.slice(5);
    return r.slice(0, 2) + '-' + r.slice(2, 6) + '-' + r.slice(6);
  }
  if (/^1[5-9]/.test(d)) { const r = d.slice(0, 8); return r.length > 4 ? r.slice(0, 4) + '-' + r.slice(4) : r; }
  if (d.length <= 3) return d;
  if (d.startsWith('01')) return d.length <= 7 ? d.slice(0, 3) + '-' + d.slice(3) : d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
  if (d.length <= 6) return d.slice(0, 3) + '-' + d.slice(3);
  if (d.length <= 10) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
  return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
}

/* ---------- 날짜 ---------- */
function ymd(d){ return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const WD = ['일','월','화','수','목','금','토'];
function dayLabel(s){ const d = new Date(s + 'T00:00:00'); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WD[d.getDay()]})`; }
/** 상차 날짜(「12/16」) → 2026-12-16. 기준 날짜의 해를 쓰되 12월↔1월 넘어가는 건 맞춰 줌 */
function dateFromLoad(loadDate, baseDay){
  if (loadDate && /^\d{1,2}\/\d{1,2}$/.test(loadDate)) {
    const [m, d] = loadDate.split('/').map(Number);
    let y = +baseDay.slice(0, 4);
    const curM = +baseDay.slice(5, 7);
    if (curM === 12 && m === 1) y += 1; else if (curM === 1 && m === 12) y -= 1;
    return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }
  return baseDay;
}

/* ---------- 운송대장 줄 (접수대장.xlsx A~AL) ---------- */
const k4 = plate => String(plate || '').replace(/\D/g, '').slice(-4);
const numOr = v => (v === '' || v == null) ? '' : (/^\d+(\.\d+)?$/.test(String(v).trim()) ? Number(v) : String(v));
function timeMemo(e){
  const lt = (e.loadTime || '').trim(), ut = (e.unloadTime || '').trim();
  if (!lt && !ut) return '';
  if (lt === '바로' && (ut === '바로' || !ut)) return '*바로 상하차';
  const nextDay = e.loadDate && e.unloadDate && e.loadDate !== e.unloadDate;
  const l = lt ? `${lt} 상차` : '';
  const u = ut ? `${ut} 하차` : '';
  if (nextDay) return `*${l}\n/내일 ${u}`.replace('*\n', '*');
  return '*' + [l, u].filter(Boolean).join('/');
}
function blockMemo(blocks, word){
  const bs = (blocks || []).filter(b => b && b.length);
  if (!bs.length) return '';
  if (bs.length === 1) return bs[0].join('\n');
  return bs.map((b, i) => `${i + 1}번 ${word}/` + b.join('\n')).join('\n');
}
/** 접수 한 건 → {kind, cells, notes} (서버가 A·B·C·AB·수식을 채움) */
function ledgerRow(e){
  const carrier = e.carrier || '';
  const pre = !!(e.prepay && carrier && carrier !== '직접');
  const kind = !hasDriver(e) ? 'pending' : pre ? 'prepaid' : carrier === '인성퀵' ? 'insung' : carrier === '직접' ? (e.noIns ? 'jeju' : 'direct') : 'carrier';
  const cells = {}, notes = {};
  const put = (c, v) => { if (v !== '' && v != null && !(typeof v === 'number' && Number.isNaN(v))) cells[c] = v; };
  put('D', e.customer || '');
  put('E', e.loadPhone || '');
  put('F', e.loadArea || ''); put('G', e.unloadArea || ''); put('H', e.shop || '');
  put('I', numOr(e.pallets)); put('J', numOr(e.boxes));
  if (carrier === '직접') { put('M', numOr(k4(e.plate))); put('Q', String(e.plate || '').trim()); put('AG', e.driver || ''); }
  else if (carrier) { put('M', carrier); put('Q', numOr(k4(e.plate) || String(e.plate || '').trim())); }
  else if (e.plate) put('Q', numOr(String(e.plate).trim()));
  put('R', e.phone || ''); put('S', e.car || '');
  if (pre) {
    // 선불·착불 줄(운송대장 규칙): 지불 비움, 운송료 = 출금금액(청구 − 기사처리금), 결제처 = 운송사, 지불·운송료 칸 메모에 세 금액
    if (e.charge != null && e.pay != null) put('Y', e.charge - e.pay);
    put('AC', carrier);
  } else {
    if (e.pay != null) put('V', e.pay);
    if (e.charge != null) put('Y', e.charge);
    put('AC', companyOf(e.customer));
  }
  put('AE', e.bigo || '');
  const tonLine = '*' + [e.ton, e.cargo, pre && !String(e.cargo || '').includes(e.prepay) ? e.prepay : ''].filter(Boolean).join('/');
  const t = timeMemo(e);
  const dn = [tonLine !== '*' ? tonLine : '', t].filter(Boolean).join('\n');
  if (dn) notes.D = dn;
  const en = blockMemo(e.loadBlocks, '상차지'); if (en) notes.E = en;
  const gn = blockMemo(e.unloadBlocks, '하차지'); if (gn) notes.G = gn;
  if (carrier === '직접' && e.memo) notes.AG = e.memo;
  if (pre && e.charge != null && e.pay != null) {
    const bill = ` 청구금액 ${won(e.charge)}\n기사처리금 ${won(e.pay)}\n출금금액 ${won(e.charge - e.pay)}`;
    notes.V = bill; notes.Y = bill;
  }
  return { kind, cells, notes };
}
/** 엑셀에서 고친 칸 → 화면 칸으로 옮길 수 있는 건 옮기고, 나머지는 칸 그대로 둠 */
const EDIT_MAP = { D: 'customer', E: 'loadPhone', F: 'loadArea', G: 'unloadArea', H: 'shop', I: 'pallets', J: 'boxes', R: 'phone', S: 'car', V: 'pay', Y: 'charge', AE: 'bigo', AG: 'driver' };
const COL_LABEL = { C: '운송일', D: '거래처', E: '전화번호', F: '상차지', G: '하차지', H: '상호명', I: '파렛', J: '박스', K: '길이', L: '무게', M: '운송사', N: '송금일', O: '입금자', P: '인수증', Q: '차량번호', R: '차량연락처', S: '차량종류', T: '송금액', U: '보험료', V: '지불', W: '지불부가세', X: '기타', Y: '운송료', Z: '부가세', AA: '합계', AC: '결제처', AD: '입금일자', AE: '비고', AF: '계산서', AG: '대표자명', AH: '등록번호', AI: '거래처', AJ: '신고금액', AK: '보험료', AL: '신고유무' };
function applyExcelEdits(e, edits){
  const keep = { cells: {}, notes: {} };
  if (!edits) return keep;
  const cells = edits.cells || {};
  Object.keys(cells).forEach(c => {
    const v = cells[c];
    if (EDIT_MAP[c]) {
      const k = EDIT_MAP[c];
      if (k === 'pay' || k === 'charge') e[k] = v === '' ? null : Number(v);
      else e[k] = v == null ? '' : String(v);
    } else if (c === 'M') {
      if (/^\d{4}$/.test(String(v))) e.carrier = '직접';
      else if (CARRIERS.includes(String(v))) e.carrier = String(v);
      else keep.cells[c] = v;
    } else if (c === 'Q') e.plate = v == null ? '' : String(v);
    else keep.cells[c] = v;
  });
  Object.assign(keep.notes, edits.notes || {});
  return keep;
}

/* ---------- 파일 이름 ---------- */
function cleanName(s){ return String(s || '').replace(/[\\\/:*?"<>|·]/g, ' ').replace(/\s+/g, ' ').trim(); }
const mmdd = date => date.slice(5, 7) + '-' + date.slice(8, 10);
function fileName(e){
  return `${mmdd(e.date)}_${String(e.seq || 0).padStart(2, '0')}_${cleanName(companyOf(e.customer))}_${cleanName((e.loadArea || '상차').replace(/,/g, ' '))}-${cleanName((e.unloadArea || '하차').replace(/,/g, ' '))}${hasDriver(e) ? '' : '_빈칸'}.pdf`;
}
function bundleName(date, n){ return `${mmdd(date)}_하루치_${n}건.pdf`; }

/* ---------- 보낼 글 (예시 문구 — 아빠가 실제로 쓰시는 문구로 여기만 바꾸면 됨) ---------- */
/** 주소 줄들에서 「○○/○○동」처럼 시·군 + 동·리 (주소처럼 생긴 줄만 봄 — 「대리」 같은 직함 안 걸리게) */
function shortPlace(lines, fallback, noCity){
  const all = (lines || []).map(String);
  const addr = all.filter(x => /\d/.test(x) && /[가-힣](시|군|구|읍|면|동|리|로|길)(\s|\d|$|[\/,)])/.test(x));
  const txt = (addr.length ? addr : all.slice(0, 1)).join(' ');
  const big = (txt.match(/(서울|인천|부산|대구|광주|대전|울산|세종)(?=특별시|광역시|시|\s|$)/) || [])[1] || '';
  const city = big || (txt.match(/([가-힣]{2,4})(?:시|군)(?=\s|$|[^가-힣])/) || [])[1] || '';
  const dong = (txt.match(/[가-힣]{1,6}(?:동|리)(?=[\s\d\/,)]|$)/) || [])[0] || '';
  const gu = (txt.match(/[가-힣]{1,4}구(?=[\s\d\/,)]|$)/) || [])[0] || '';
  const small = dong || gu;
  if (city && small) return noCity ? small : `${city}/${small}`;
  return small || city || String(fallback || '').split(',')[0];
}
/** 상하차 블록에서 회사(상호) 이름 줄 찾기 — 주소·전화·사람(직함)·요청 줄은 건너뜀 */
function siteName(lines){
  for (const raw of (lines || []).slice(1)) {                                        // 첫 줄은 늘 주소
    let x = String(raw).trim().replace(/^[\/\s]+|[\/\s]+$/g, '');
    const m = x.match(/^([^\/]+?)\s*\/\s*0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}/);   // 「회사/전화번호」 → 회사
    if (m) x = m[1].trim();
    if (!x || /^[*\[(]/.test(x)) continue;
    if (/\d{2,}/.test(x)) continue;                                                  // 주소·전화번호 줄
    if (/[가-힣](시|군|구)(\s|$)/.test(x) && /[가-힣](읍|면|동|리|로|길)(\s|$)/.test(x)) continue;   // 숫자 없는 주소
    if (/(선임|책임|대리|과장|부장|차장|주임|사원|팀장|실장|대표|이사|소장|기사|님)(\s|$|\/|,)/.test(x)) continue;   // 사람
    if (/요망|부탁|확인|주세요|탑차|윙바디|카고|지게차/.test(x)) continue;          // 요청·차 설명
    return x;
  }
  return '';
}
function sameCo(a, b){
  const n = x => String(x || '').replace(/\(주\)|주식회사|\s/g, '').toLowerCase();
  const x = n(a), y = n(b);
  return !!x && !!y && (x.includes(y) || y.includes(x));
}
/** 배차 알림에 쓸 상하차지 이름: 그곳 회사 이름이 있고 거래처 자기 회사가 아니면 회사 이름(예: 입고지 회사), 아니면 지역 */
function siteLabel(blocks, addrs, area, customer, noCity){
  const bs = (blocks && blocks.length) ? blocks : [addrs || []];
  return bs.map(b => {
    const nm = siteName(b);
    return nm && !sameCo(nm, companyOf(customer)) ? nm : shortPlace(b, area, noCity);
  }).filter(Boolean).join('·');
}
/** 금액을 「9만원」 「12만5천원」으로 */
function manwon(n){
  if (n == null || Number.isNaN(n)) return '';
  const man = Math.floor(n / 10000), rest = Math.round((n % 10000) / 1000);
  return man ? `${man}만${rest ? rest + '천' : ''}원` : `${Math.round(n / 1000)}천원`;
}
/** 기사님께 보낼 문자 (예시) */
function driverMsg(e){
  const L = [];
  const loads = (e.loadBlocks && e.loadBlocks.length) ? e.loadBlocks : (e.loadAddrs || []).map(a => [a]);
  const unloads = (e.unloadBlocks && e.unloadBlocks.length) ? e.unloadBlocks : (e.unloadAddrs || []).map(a => [a]);
  loads.forEach((b, i) => { L.push(`${[e.loadDate, e.loadTime].filter(Boolean).join(' ')} 상차${loads.length > 1 ? ' ' + (i + 1) : ''}`); b.forEach(x => L.push(x)); L.push(''); });
  unloads.forEach((b, i) => { L.push(`${[e.unloadDate, e.unloadTime].filter(Boolean).join(' ')} 하차${unloads.length > 1 ? ' ' + (i + 1) : ''}`); b.forEach(x => L.push(x)); L.push(''); });
  const cargo = [e.cargo, e.pallets && !/파레트|파렛|plt/i.test(e.cargo || '') ? e.pallets + '파렛' : '', e.boxes && !/박스/.test(e.cargo || '') ? e.boxes + '박스' : ''].filter(Boolean).join(' / ');
  if (cargo) L.push(`짐: ${cargo}`);
  if (e.notes) L.push(e.notes);
  L.push('상차·하차 후 짐 사진 찍어서 꼭 보내주세요');
  return L.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
/** 거래처 카톡방에 보낼 배차 알림 (하서가 알려 준 모양) — 지불 금액은 절대 안 넣음, 청구(운임)만 */
function customerMsg(e){
  const from = siteLabel(e.loadBlocks, e.loadAddrs, e.loadArea, e.customer, true);   // 상차지: 회사 이름 또는 동·리
  const to = siteLabel(e.unloadBlocks, e.unloadAddrs, e.unloadArea, e.customer);      // 하차지: 회사 이름 또는 시/동
  const car = String(e.car || '').trim();
  const L = [`${companyOf(e.customer)}/${from}-${to} 기사님입니다`];
  L.push([k4(e.plate) || e.plate || '', e.phone || ''].filter(Boolean).join('/'));
  if (e.charge != null && !Number.isNaN(e.charge)) L.push(`운임은 ${manwon(e.charge)} 부가세 별도입니다`);
  if (e.loadTime) L.push(`${e.loadTime} 상차 예정입니다`);
  if (car) L.push(/^\d+(\.\d+)?\s*(t|톤)$/i.test(car) ? `${car.replace(/\s/g, '')}카고 차량입니다` : `${car} 차량입니다`);
  return L.filter(Boolean).join('\n');
}
if (typeof module !== 'undefined') module.exports = { driverMsg, customerMsg, shortPlace, siteName, siteLabel, manwon, REF, parseAmount, calc, insFee, parseOrder, guessArea, ledgerCustomer, draftFromRaw, ledgerRow, applyExcelEdits, fileName, bundleName, fmtPhone, dateFromLoad, timeMemo, setRef: r => { REF = r; } };
