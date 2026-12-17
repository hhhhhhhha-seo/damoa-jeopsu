/* 다모아 접수 — 종이(PDF): 건별 + 하루치 묶음. 지금 종이와 같은 양식 */
'use strict';
const A4W = 595.28, A4H = 841.89, PL = 72, PR = A4W - 60, TOP = 92;
const PEN = [25, 55, 140], GRAY = [120, 126, 136], LIGHT = [205, 210, 218];
let FONT_MJ = null, FONT_GB = null;
async function loadFonts(){
  if (FONT_MJ && FONT_GB) return;
  const b64 = async url => {
    const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
    let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(s);
  };
  [FONT_MJ, FONT_GB] = await Promise.all([b64('fonts/mj.ttf'), b64('fonts/gb.ttf')]);
}
function newDoc(){
  const doc = new jspdf.jsPDF({ unit: 'pt', format: 'a4', compress: true });
  doc.addFileToVFS('mj.ttf', FONT_MJ); doc.addFont('mj.ttf', 'MJ', 'normal');
  doc.addFileToVFS('gb.ttf', FONT_GB); doc.addFont('gb.ttf', 'GB', 'normal');
  return doc;
}
function orderLines(raw){
  const ls = String(raw || '').replace(/\r/g, '').split('\n').map(l => l.replace(/\s+$/, ''));
  while (ls.length && !ls[0].trim()) ls.shift();
  while (ls.length && !ls[ls.length - 1].trim()) ls.pop();
  return ls;
}
function drawOrderPage(doc, e, opt){
  opt = opt || {};
  let lines = orderLines(e.raw);
  const zoneH = 175, zoneMax = A4H - 64 - zoneH;
  let fs = 14.5, lh = 25, wrapped;
  const wrap = () => { doc.setFont('MJ'); doc.setFontSize(fs); const out = []; lines.forEach(l => { if (!l.trim()) out.push(''); else out.push(...doc.splitTextToSize(l, PR - PL)); }); return out; };
  for (let guard = 0; guard < 40; guard++) {
    wrapped = wrap();
    if (TOP + wrapped.length * lh <= zoneMax - 14) break;
    const k = lines.findIndex((l, i) => !l.trim() && i > 0 && !lines[i - 1].trim());
    if (k >= 0) { lines.splice(k, 1); continue; }
    if (fs > 10) { fs -= 0.5; lh = fs * 1.7; continue; }
    break;
  }
  doc.setTextColor(0, 0, 0); doc.setFont('MJ'); doc.setFontSize(fs);
  wrapped.forEach((l, i) => { if (l) doc.text(l, PL, TOP + i * lh + fs); });
  const zoneTop = Math.min(zoneMax, Math.max(540, TOP + wrapped.length * lh + 18));
  doc.setFont('GB'); doc.setFontSize(9); doc.setTextColor(...GRAY);
  doc.text(`접수 ${e.id || '(저장 전)'}`, PR, 48, { align: 'right' });
  doc.setFont('MJ'); doc.setFontSize(8.5);
  doc.text('다모아로지스틱스 내부용 — 기사 지불 금액이 들어 있어 거래처에 보내지 않음', PL, A4H - 34);
  if (opt.pageLabel) doc.text(opt.pageLabel, PR, A4H - 34, { align: 'right' });
  if (e.cancel) { doc.setFont('GB'); doc.setFontSize(40); doc.setTextColor(200, 60, 60); doc.text('삭제됨', PR - 10, 110, { align: 'right' }); }
  const rx = 372, rv = PR - 4;
  const rowsY = [zoneTop + 22, zoneTop + 56, zoneTop + 90];
  if (!hasDriver(e) && e.pay == null && e.charge == null) {      // 기사 미정 → 볼펜으로 쓸 빈칸
    doc.setFont('MJ'); doc.setFontSize(9.5); doc.setTextColor(...GRAY); doc.setDrawColor(...LIGHT); doc.setLineWidth(0.6);
    [['운송사', 0], ['차량번호 / 전화', 1], ['기사님 이름 · 산재·실적 X', 2]].forEach(([t, k]) => { doc.text(t, PL, rowsY[k] - 14); doc.line(PL, rowsY[k] + 6, 330, rowsY[k] + 6); });
    ['청구', '지불', '차액'].forEach((t, k) => { doc.text(t, rx, rowsY[k]); doc.line(rx + 34, rowsY[k] + 6, rv, rowsY[k] + 6); });
    doc.text('송금액 / 보험료', 200, zoneTop + 130); doc.line(200, zoneTop + 156, 400, zoneTop + 156);
    return;
  }
  const c = calc(e);
  doc.setTextColor(...PEN); doc.setFont('GB'); doc.setFontSize(15);
  const left = [e.carrier || '', [e.plate, e.phone].filter(Boolean).join('  /  '), [e.carrier === '직접' ? e.driver : '', e.noIns ? '산재·실적 X' : '', e.prepay && e.carrier !== '직접' ? e.prepay : ''].filter(Boolean).join('    ')];
  left.forEach((t, k) => { if (t) doc.text(t, PL + 4, rowsY[k]); });
  if (e.memo && e.carrier === '직접') { doc.setFontSize(11); doc.text(doc.splitTextToSize(e.memo, 280).slice(0, 2), PL + 4, zoneTop + 116); }
  doc.setDrawColor(...LIGHT); doc.setLineWidth(0.6);
  [['청구', e.charge], ['지불', e.pay], ['차액', c.diff]].forEach(([t, v], k) => {
    doc.setFont('MJ'); doc.setFontSize(10); doc.setTextColor(...GRAY); doc.text(t, rx, rowsY[k]);
    doc.setFont('GB'); doc.setFontSize(16); doc.setTextColor(...PEN); if (v != null && !Number.isNaN(v)) doc.text(won(v), rv, rowsY[k], { align: 'right' });
    doc.line(rx + 34, rowsY[k] + 7, rv, rowsY[k] + 7);
  });
  doc.setFont('MJ'); doc.setFontSize(10); doc.setTextColor(...GRAY);
  if (e.carrier === '인성퀵') doc.text('인성퀵 — 송금액·보험료 없음', 200, zoneTop + 150);
  else if (c.remit != null) {
    doc.text('송금액 / 보험료', 200, zoneTop + 130);
    doc.setFont('GB'); doc.setFontSize(17); doc.setTextColor(...PEN);
    doc.text(`₩${won(c.remit)} / ${c.ins === 'x' ? 'x' : won(c.ins)}`, 200, zoneTop + 154);
  }
}
function makeOne(e){ const doc = newDoc(); drawOrderPage(doc, e); return doc; }
function fitText(doc, s, w){ s = String(s || ''); if (doc.getTextWidth(s) <= w) return s; while (s.length > 1 && doc.getTextWidth(s + '…') > w) s = s.slice(0, -1); return s + '…'; }
/** list = 그날 건(삭제 안 한 것). 엑셀에서만 넣은 줄은 목록 표에만 들어가고 종이 쪽은 없음 */
function makeBundle(d, list){
  const live = list.filter(x => !x.cancel);
  const doc = newDoc(); const [, m, dd] = d.split('-');
  doc.setFont('GB'); doc.setFontSize(19); doc.setTextColor(0, 0, 0);
  doc.text(`${+m}월 ${+dd}일 접수 — ${live.length}건`, 34, 64);
  doc.setFont('MJ'); doc.setFontSize(9.5); doc.setTextColor(...GRAY);
  doc.text('건별 종이는 다음 쪽부터 · 다모아로지스틱스 내부용 (기사 지불 금액 포함)', 34, 84);
  const cols = [['번호', 26, 'l'], ['거래처', 86, 'l'], ['상차 → 하차', 112, 'l'], ['운송사', 38, 'l'], ['차량', 70, 'l'], ['청구', 50, 'r'], ['지불', 50, 'r'], ['차액', 46, 'r'], ['송금액', 52, 'r']];
  let x0 = 34; const xs = cols.map(c => { const s = x0; x0 += c[1]; return s; });
  let yy = 112; const rowH = 21;
  const head = () => { doc.setFont('MJ'); doc.setFontSize(9); doc.setTextColor(...GRAY); cols.forEach((c, i) => doc.text(c[0], c[2] === 'r' ? xs[i] + c[1] - 4 : xs[i], yy, { align: c[2] === 'r' ? 'right' : 'left' })); doc.setDrawColor(...LIGHT); doc.line(34, yy + 6, 564, yy + 6); yy += rowH; };
  head();
  let tc = 0, tp = 0, td = 0, tr = 0;
  live.forEach(e => {
    if (yy > A4H - 70) { doc.addPage(); yy = 60; head(); }
    const c = calc(e);
    const vals = [String(e.seq).padStart(2, '0'), companyOf(e.customer), route(e), hasDriver(e) ? e.carrier : '미정', e.plate, won(e.charge), won(e.pay), c.diff != null ? won(c.diff) : '', c.remit != null ? won(c.remit) : ''];
    doc.setFont('GB'); doc.setFontSize(9.5); doc.setTextColor(20, 20, 20);
    cols.forEach((col, i) => { const s = fitText(doc, vals[i], col[1] - 6); doc.text(s, col[2] === 'r' ? xs[i] + col[1] - 4 : xs[i], yy, { align: col[2] === 'r' ? 'right' : 'left' }); });
    if (e.excelOnly) { doc.setFont('MJ'); doc.setFontSize(8); doc.setTextColor(...GRAY); doc.text('엑셀', 568, yy); }
    tc += e.charge || 0; tp += e.pay || 0; td += c.diff || 0; tr += c.remit || 0;
    doc.setDrawColor(235, 237, 241); doc.line(34, yy + 7, 564, yy + 7);
    yy += rowH;
  });
  doc.setFont('GB'); doc.setFontSize(10); doc.setTextColor(0, 0, 0);
  doc.text('합계', xs[4] + cols[4][1] - 4, yy + 2, { align: 'right' });
  [tc, tp, td, tr].forEach((v, k) => doc.text(won(v), xs[5 + k] + cols[5 + k][1] - 4, yy + 2, { align: 'right' }));
  const paper = live.filter(e => !e.excelOnly);
  paper.forEach((e, i) => { doc.addPage(); drawOrderPage(doc, e, { pageLabel: `${+m}/${+dd} 접수 ${i + 1} / ${paper.length}` }); });
  return doc;
}
function pdfB64(doc){ return doc.output('datauristring').split(',')[1]; }
function openPdf(doc, name){
  const url = doc.output('bloburl', { filename: name });
  const w = window.open(url, '_blank');
  if (!w) doc.save(name);
}
