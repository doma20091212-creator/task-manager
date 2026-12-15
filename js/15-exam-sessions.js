/* ───────── فحص ضريبي: خصائص الفحص جوه المهمة + تقرير ميعاد الجلسات ───────── */
const EXAM_RE = /فحص|مكافحة التهرب/;
const EXAM_STATUSES = [
  ['optional', 'فحص اختياري بدون نموذج ربط', 'المأمورية'],
  ['docs', 'تم استلام نموذج تجهيز المستندات فقط', 'المأمورية'],
  ['assessed_open', 'تم صدور نموذج الربط ولم يتم الطعن عليه ولم يمر ٣٠ يوم', 'المأمورية'],
  ['assessed_expired', 'تم صدور نموذج الربط ولم يتم الطعن عليه ومر ٣٠ يوم', 'المأمورية'],
  ['assessed_final', 'تم الربط لعدم الطعن وفتح الناحية الشكلية', 'المأمورية'],
  ['appealed', 'تم صدور نموذج الربط وتم الطعن عليه خلال ٣٠ يوم', 'المأمورية'],
  ['internal', 'تم الإحالة للجنة الداخلية', 'لجنة داخلية'],
  ['appeal_committee', 'تم الإحالة الي لجنة الطعن', 'لجنة الطعن'],
  ['court', 'تم صدور قرار لجنة طعن وتم رفع دعوي بالمحكمة', 'المحكمة']];
const EXAM_STAGES = ['المأمورية', 'لجنة داخلية', 'لجنة الطعن', 'المحكمة'];
const EXAM_TAXES = ['القيمة المضافة', 'ضريبة الدخل', 'كسب العمل (المرتبات)', 'الدمغة', 'مكافحة التهرب الضريبي', 'أخرى'];
const EXAM_COURTS = ['المحكمة الابتدائية', 'محكمة الاستئناف', 'محكمة القضاء الإداري', 'محكمة النقض'];
let examVals = {}, _examReady = null;
const isExamTask = title => EXAM_RE.test(title || '');
const examNorm = v => String(v == null ? '' : v).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
function examAddDays(d, n) { if (!d) return ''; const [y, m, da] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, da + n)).toISOString().slice(0, 10); }
function examDays(d) { return d ? Math.round((Date.parse(d) - Date.parse(todayStr())) / 86400000) : null; }
function examLeft(d) { const n = examDays(d); return n === null ? '' : n > 0 ? `باقي ${n} يوم` : n === 0 ? 'النهاردة' : `فات ${-n} يوم`; }
function examYears(e) { const a = e.years_from, b = e.years_to; return a && b ? (a === b ? a : `${a} – ${b}`) : (a || b || '—'); }
async function examReady() {
  if (_examReady !== null) return _examReady;
  const r = await db.from('tasks').select('exam').limit(1); _examReady = !r.error; return _examReady;
}
function examGuess(title, cat) {       // تخمين نوع الضريبة وسنوات النزاع من اسم الإجراء (والمستخدم يعدّلهم من القوايم)
  const t = examNorm(title), g = {};
  if (/القيمة المضافة|مبيعات/.test(t)) g.tax = 'القيمة المضافة';
  else if (/التهرب/.test(t)) g.tax = 'مكافحة التهرب الضريبي';
  else if (/المرتبات|كسب/.test(t)) g.tax = 'كسب العمل (المرتبات)';
  else if (/الدمغة/.test(t)) g.tax = 'الدمغة';
  else if (/الدخل/.test(t)) g.tax = 'ضريبة الدخل';
  else g.tax = ({ 'القيمة المضافة': 'القيمة المضافة', 'ضريبة الدخل': 'ضريبة الدخل', 'ضريبية المرتبات': 'كسب العمل (المرتبات)' })[cat] || '';
  const ys = (t.match(/20\d\d/g) || []).map(Number); if (ys.length) { g.years_from = String(Math.min(...ys)); g.years_to = String(Math.max(...ys)); }
  return g;
}
function examReset() {
  const b = document.getElementById('examBox'); if (b) { b.dataset.on = ''; b.innerHTML = ''; b.style.display = 'none'; }
  examVals = {};
}
function examToggle(t) {
  const box = document.getElementById('examBox'); if (!box) return;
  const title = document.getElementById('title').value, cat = document.getElementById('category').value;
  if (!isExamTask(title)) return examReset();
  if (box.dataset.on === '1') return;
  const id = document.getElementById('editId').value; t = t || (id ? tasks.find(x => x.id === id) : null);
  box.dataset.on = '1'; box.style.display = '';
  examVals = { ...examGuess(title, cat), ...((t && t.exam) || {}) };
  const y = new Date().getFullYear(), yrs = [...new Set([...Array.from({ length: 14 }, (_, i) => String(y + 1 - i)), examVals.years_from, examVals.years_to].filter(Boolean))].sort();
  const opts = (list, cur, ph) => `<option value="">${ph}</option>${list.map(x => `<option ${x === cur ? 'selected' : ''}>${esc(x)}</option>`).join('')}`;
  box.innerHTML = `<div style="border:1px solid var(--line);border-radius:10px;padding:12px;background:#faf8f3"><b>⚖️ خصائص الفحص</b>
    <div class="formgrid" style="margin-top:10px">
      <div class="form-group"><label>نوع الضريبة</label><select id="exTax" onchange="examSync()">${opts(EXAM_TAXES, examVals.tax, 'اختر النوع')}</select></div>
      <div class="form-group"><label>سنوات النزاع — من</label><select id="exYf" onchange="examSync()">${opts(yrs, examVals.years_from, 'من سنة')}</select></div>
      <div class="form-group"><label>إلى</label><select id="exYt" onchange="examSync()">${opts(yrs, examVals.years_to, 'إلى سنة')}</select></div>
      <div class="form-group full"><label>حالة الفحص *</label><select id="exStatus" onchange="examStatusChange()"><option value="">اختر الحالة</option>${EXAM_STATUSES.map(([k, l]) => `<option value="${k}" ${k === examVals.status ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="full" id="examDyn" style="display:contents"></div></div>
    <p class="muted" id="examWarn" style="display:none;margin-top:6px;color:var(--red)">بيانات الفحص مش هتتحفظ لحد ما تشغّل ملف sql/exam.sql في Supabase.</p></div>`;
  examDyn(); examReady().then(ok => { if (!ok) document.getElementById('examWarn')?.style.setProperty('display', ''); });
}
function examSync() {
  const v = id => document.getElementById(id)?.value, map = { tax: 'exTax', years_from: 'exYf', years_to: 'exYt', status: 'exStatus', assess_date: 'exAssess', session_date: 'exSession', committee_no: 'exCommittee', court: 'exCourt', court_other: 'exCourtOther' };
  Object.entries(map).forEach(([k, id]) => { const x = v(id); if (x !== undefined) examVals[k] = x; });
}
function examStatusChange() { examSync(); examDyn(); }
function examDeadline() {
  const b = document.getElementById('exDeadline'); if (!b) return;
  const d = examAddDays(examVals.assess_date, 30), n = examDays(d);
  b.innerHTML = d ? `<b>${esc(d)}</b> — <span style="color:${n < 0 ? 'var(--red)' : n <= 7 ? '#b9770e' : 'var(--green)'};font-weight:700">${examLeft(d)}</span>` : 'اختر تاريخ نموذج الربط';
}
function examDyn() {
  const box = document.getElementById('examDyn'); if (!box) return;
  const s = examVals.status, v = examVals;
  const date = (id, label, val) => `<div class="form-group"><label>${label} *</label><input type="date" id="${id}" value="${esc(val || '')}" oninput="examSync();examDeadline()"></div>`;
  const num = `<div class="form-group"><label>لجنة رقم</label><input type="number" min="1" id="exCommittee" value="${esc(v.committee_no || '')}" oninput="examSync()"></div>`;
  let h = '';
  if (s === 'assessed_open') h = date('exAssess', 'تاريخ نموذج الربط', v.assess_date) + '<div class="form-group"><label>يجب الطعن قبل (٣٠ يوم)</label><div class="dep-box" id="exDeadline" style="background:#fff6df;margin:0"></div></div>';
  else if (s === 'internal') h = date('exSession', 'تاريخ جلسة اللجنة الداخلية', v.session_date) + num;
  else if (s === 'appeal_committee') h = date('exSession', 'تاريخ جلسة لجنة الطعن', v.session_date) + num;
  else if (s === 'court') h = date('exSession', 'تاريخ جلسة نظر الدعوى', v.session_date)
    + `<div class="form-group"><label>المحكمة *</label><select id="exCourt" onchange="examSync();document.getElementById('exCourtOther').style.display = this.value === '__other' ? '' : 'none'"><option value="">اختر المحكمة</option>${EXAM_COURTS.map(c => `<option ${c === v.court ? 'selected' : ''}>${esc(c)}</option>`).join('')}<option value="__other" ${v.court === '__other' ? 'selected' : ''}>＋ محكمة أخرى…</option></select><input id="exCourtOther" placeholder="اسم المحكمة" value="${esc(v.court_other || '')}" style="margin-top:6px;display:${v.court === '__other' ? '' : 'none'}" oninput="examSync()"></div>`;
  box.innerHTML = h; examDeadline();
}
function examRead() {
  examSync(); const v = examVals, out = { tax: v.tax || '', years_from: v.years_from || '', years_to: v.years_to || '', status: v.status || '' };
  if (v.status === 'assessed_open') { out.assess_date = v.assess_date || ''; out.appeal_deadline = examAddDays(v.assess_date, 30); }
  if (['internal', 'appeal_committee', 'court'].includes(v.status)) out.session_date = v.session_date || '';
  if (v.status === 'internal' || v.status === 'appeal_committee') out.committee_no = v.committee_no || '';
  if (v.status === 'court') out.court = v.court === '__other' ? String(v.court_other || '').trim() : (v.court || '');
  return out;
}
// بيتنادى من saveTask: بيضيف بيانات الفحص للمهمة. false = وقف الحفظ (بيانات ناقصة)
async function attachExam(obj) {
  const editId = document.getElementById('editId').value, old = editId ? tasks.find(x => x.id === editId) : null;
  if (!isExamTask(obj.title)) { if (old && old.exam && await examReady()) obj.exam = null; return true; }
  const d = examRead();
  if (!d.status) { if (old && old.exam) return true; if (editId) return true; showToast('اختر حالة الفحص'); return false; }
  if (d.status === 'assessed_open' && !d.assess_date) { showToast('اكتب تاريخ نموذج الربط'); return false; }
  if (['internal', 'appeal_committee', 'court'].includes(d.status) && !d.session_date) { showToast('اكتب تاريخ الجلسة'); return false; }
  if (d.status === 'court' && !d.court) { showToast('اختر المحكمة'); return false; }
  if (!(await examReady())) { showToast('المهمة هتتحفظ لكن بيانات الفحص لأ — شغّل sql/exam.sql في Supabase'); return true; }
  obj.exam = d; return true;
}

/* ── تقرير ميعاد جلسات الفحص ── */
let examFilter = { stage: '', tax: '', client: '', scope: 'dated', open: 'open', from: '', to: '' };
function examRowsData() {
  const f = examFilter, base = pcan('tasks-all') ? tasks : tasks.filter(t => t.assignee === currentUser.name), rows = [];
  base.filter(t => t.exam && t.exam.status).forEach(t => {
    const e = t.exam, st = EXAM_STATUSES.find(x => x[0] === e.status); if (!st) return;
    let kind = '', date = '', ref = '';
    if (e.status === 'assessed_open') { kind = 'آخر موعد للطعن'; date = e.appeal_deadline || examAddDays(e.assess_date, 30); }
    else if (e.status === 'internal') { kind = 'جلسة اللجنة الداخلية'; date = e.session_date; ref = e.committee_no ? 'لجنة رقم ' + e.committee_no : ''; }
    else if (e.status === 'appeal_committee') { kind = 'جلسة نظر الطعن'; date = e.session_date; ref = e.committee_no ? 'لجنة رقم ' + e.committee_no : ''; }
    else if (e.status === 'court') { kind = 'جلسة نظر الدعوى'; date = e.session_date; ref = e.court || ''; }
    rows.push({ t, client: t.client, tax: e.tax || '—', years: examYears(e), stage: st[2], statusText: st[1], kind, date: date || '', ref, assignee: t.assignee || '' });
  });
  return rows.filter(r => (!f.stage || r.stage === f.stage) && (!f.tax || r.tax === f.tax) && (!f.client || r.client === f.client)
      && (f.open !== 'open' || isOpen(r.t)) && (f.scope !== 'dated' || r.date) && inRange(r.date, f.from, f.to))
    .sort((a, b) => (a.date ? 0 : 1) - (b.date ? 0 : 1) || String(a.date).localeCompare(String(b.date)) || String(a.client).localeCompare(String(b.client), 'ar'));
}
const examHead = ['م', 'الممول', 'نوع الضريبة', 'سنوات النزاع', 'المرحلة', 'نوع الميعاد', 'التاريخ', 'المتبقي', 'اللجنة / المحكمة', 'الموظف'];
function examTableHtml(rows) {
  return vTable(examHead, rows.map((r, i) => { const n = examDays(r.date), col = n === null ? '' : n < 0 ? 'var(--red)' : n <= 7 ? '#b9770e' : 'var(--green)';
    return `<tr><td>${i + 1}</td><td style="text-align:right">${esc(r.client)}</td><td>${esc(r.tax)}</td><td>${esc(r.years)}</td><td><b>${esc(r.stage)}</b></td><td>${esc(r.kind || '—')}</td><td>${esc(r.date || '—')}</td><td style="color:${col};font-weight:700">${esc(examLeft(r.date))}</td><td>${esc(r.ref || '—')}</td><td>${esc(r.assignee)}</td></tr>`; }), 'لا توجد ملفات فحص مطابقة');
}
function renderExamSessions(el) { sumEl = el || sumEl; drawExamSessions(el); }
function drawExamSessions(el) {
  const f = examFilter, rows = examRowsData(), base = pcan('tasks-all') ? tasks : tasks.filter(t => t.assignee === currentUser.name);
  const clients = [...new Set(base.filter(t => t.exam).map(t => t.client).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
  const sel = (id, k, list, all) => `<select id="${id}" onchange="examFilterChange()"><option value="">${all}</option>${list.map(x => `<option ${f[k] === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
  const two = (id, k, a, b) => `<select id="${id}" onchange="examFilterChange()"><option value="${a[0]}" ${f[k] === a[0] ? 'selected' : ''}>${a[1]}</option><option value="${b[0]}" ${f[k] === b[0] ? 'selected' : ''}>${b[1]}</option></select>`;
  el.innerHTML = `<div class="section-title"><span class="accent">⚖️</span> ميعاد جلسات الفحص
      <span style="margin-right:auto;display:flex;gap:6px;flex-wrap:wrap"><button class="btn-gold btn-sm" onclick="exportExamSessions()">📊 Excel</button><button class="btn-primary btn-sm" onclick="printExamSessions()">📄 PDF / طباعة</button></span></div>
    <div class="panel"><div class="formgrid">
      <div class="form-group"><label>المرحلة</label>${sel('exfStage', 'stage', EXAM_STAGES, 'كل المراحل')}</div>
      <div class="form-group"><label>نوع الضريبة</label>${sel('exfTax', 'tax', EXAM_TAXES, 'كل الأنواع')}</div>
      <div class="form-group"><label>الممول</label>${sel('exfClient', 'client', clients, 'كل الممولين')}</div>
      <div class="form-group"><label>عرض</label>${two('exfScope', 'scope', ['dated', 'اللي ليها ميعاد فقط'], ['all', 'كل ملفات الفحص'])}</div>
      <div class="form-group"><label>المهام</label>${two('exfOpen', 'open', ['open', 'المفتوحة فقط'], ['all', 'كلها'])}</div>
      <div class="form-group"><label>من تاريخ</label><input type="date" id="exfFrom" value="${esc(f.from)}" onchange="examFilterChange()"></div>
      <div class="form-group"><label>إلى تاريخ</label><input type="date" id="exfTo" value="${esc(f.to)}" onchange="examFilterChange()"></div></div></div>
    <div class="panel"><h2>${rows.length} ملف</h2>${examTableHtml(rows)}</div>`;
  sumEl = el;
}
function examFilterChange() {
  const v = id => document.getElementById(id).value;
  examFilter = { stage: v('exfStage'), tax: v('exfTax'), client: v('exfClient'), scope: v('exfScope'), open: v('exfOpen'), from: v('exfFrom'), to: v('exfTo') };
  drawExamSessions(sumEl);
}
function printExamSessions() {
  const rows = examRowsData(), f = examFilter;
  printFinancial('تقرير ميعاد جلسات الفحص', voucherMeta([['المرحلة', f.stage || 'كل المراحل'], ['نوع الضريبة', f.tax || 'كل الأنواع'], ['الممول', f.client || 'كل الممولين'], ['الفترة', f.from || f.to ? `${f.from || 'البداية'} ← ${f.to || 'اليوم'}` : 'كل الفترات'], ['عدد الملفات', rows.length]]) + examTableHtml(rows));
}
function exportExamSessions() {
  exportRowsExcel('ميعاد_جلسات_الفحص', examHead.slice(1), examRowsData().map(r => [r.client, r.tax, r.years, r.stage, r.kind, r.date, examLeft(r.date), r.ref, r.assignee]));
}
