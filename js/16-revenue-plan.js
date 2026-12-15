/* ───────── خطة الإيراد: شهري / ربع سنوي / سنوي — بتتحسب لحظياً من جدول الأتعاب ───────── */
const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const planSvcLabel = code => (BILLING_SERVICE_COLS.find(x => x.code === code) || {}).label || code;
let planState = { year: new Date().getFullYear(), view: 'monthly', group: 'service' };
// نفس منطق توليد الفواتير: شهري كل شهر | ربع سنوي أشهر 3-6-9-12 | سنوي في شهر الاستحقاق (الافتراضي 4)
function planAmount(s, m) {
  const a = Number(s.amount) || 0; if (!a || s.frequency === 'none') return 0;
  if (s.frequency === 'monthly') return a;
  if (s.frequency === 'quarterly') return [3, 6, 9, 12].includes(m) ? a : 0;
  if (s.frequency === 'annual') return m === (s.billing_month || 4) ? a : 0;
  return 0;
}
function planClientAnnual(id) { let t = 0; billingServices.filter(s => s.client_id === id).forEach(s => { for (let m = 1; m <= 12; m++) t += planAmount(s, m); }); return t; }
function planStrip() {          // شريط الإجمالي في صفحة بيانات العملاء
  if (!can('revenue')) return '';
  const act = new Set(billingClients.filter(c => c.active).map(c => c.id)); let t = 0, n = 0;
  billingClients.filter(c => c.active).forEach(c => { const v = planClientAnnual(c.id); t += v; if (v) n++; });
  return `<div class="panel" style="margin-bottom:14px;display:flex;gap:18px;align-items:center;flex-wrap:wrap"><div><small class="muted">الإيراد المخطط سنوياً</small><div style="font-size:20px;font-weight:800">${fmtMoney(t)} ج.م</div></div>
    <div><small class="muted">متوسط شهري</small><div style="font-size:20px;font-weight:800">${fmtMoney(t / 12)} ج.م</div></div><div><small class="muted">عملاء لهم أتعاب</small><div style="font-size:20px;font-weight:800">${n} / ${act.size}</div></div>
    <button class="btn-gold btn-sm" style="margin-right:auto" onclick="navigateTo('revenue-plan')">📈 خطة الإيراد (شهري / ربع سنوي / سنوي)</button></div>`;
}
function revenuePlanData() {
  const { year, group } = planState, cl = Object.fromEntries(billingClients.map(c => [c.id, c])), act = new Set(billingClients.filter(c => c.active).map(c => c.id)), mat = {};
  billingServices.filter(s => act.has(s.client_id)).forEach(s => {
    const c = cl[s.client_id], k = group === 'client' ? c.name : group === 'central' ? ((c.central_account || '').trim() || 'بدون حساب مركزي') : planSvcLabel(s.service_code);
    const row = mat[k] = mat[k] || Array(12).fill(0); for (let m = 1; m <= 12; m++) row[m - 1] += planAmount(s, m);
  });
  const rows = Object.entries(mat).map(([name, m]) => ({ name, m, total: m.reduce((a, b) => a + b, 0) })).filter(r => r.total > 0).sort((a, b) => b.total - a.total);
  const planned = Array(12).fill(0), billed = Array(12).fill(0), received = Array(12).fill(0);
  rows.forEach(r => r.m.forEach((v, i) => { planned[i] += v; }));
  const mo = d => Number(String(d).slice(5, 7)) - 1, yr = d => String(d || '').slice(0, 4) === String(year);
  invoicesList.filter(i => i.status !== 'cancelled' && yr(i.issue_date)).forEach(i => { billed[mo(i.issue_date)] += Number(i.total) || 0; });
  cashReceipts.filter(r => yr(r.receipt_date)).forEach(r => { received[mo(r.receipt_date)] += Number(r.amount) || 0; });
  return { rows, planned, billed, received };
}
function planPeriods(view) {
  if (view === 'quarterly') return [['الربع الأول', [0, 1, 2]], ['الربع الثاني', [3, 4, 5]], ['الربع الثالث', [6, 7, 8]], ['الربع الرابع', [9, 10, 11]]];
  if (view === 'annual') return [['السنة كاملة', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]]];
  return MONTHS_AR.map((n, i) => [n, [i]]);
}
const planSum = (arr, idx) => idx.reduce((s, i) => s + (arr[i] || 0), 0);
function planTables(d) {
  const P = planPeriods(planState.view), z = v => v ? fmtMoney(v) : '—', pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '—';
  const tot = a => a.reduce((s, v) => s + v, 0), cmpHead = ['البند', ...P.map(p => p[0]), 'الإجمالي'];
  const line = (label, arr, cls = '') => `<tr${cls}><td style="text-align:right"><b>${label}</b></td>${P.map(p => `<td>${z(planSum(arr, p[1]))}</td>`).join('')}<td><b>${z(tot(arr))}</b></td></tr>`;
  const diff = d.billed.map((v, i) => v - d.planned[i]);
  const cmpRows = [line('المخطط (من جدول الأتعاب)', d.planned), line('المفوتر فعلياً', d.billed), line('المحصّل (إذون التوريد)', d.received), line('الفرق (المفوتر − المخطط)', diff),
    `<tr><td style="text-align:right"><b>نسبة التحقق (المفوتر ÷ المخطط)</b></td>${P.map(p => `<td>${pct(planSum(d.billed, p[1]), planSum(d.planned, p[1]))}</td>`).join('')}<td><b>${pct(tot(d.billed), tot(d.planned))}</b></td></tr>`];
  const gl = { service: 'الخدمة', client: 'الممول', central: 'الحساب المركزي' }[planState.group], grand = tot(d.planned);
  const detHead = [gl, ...P.map(p => p[0]), 'الإجمالي', ...(planState.view === 'annual' ? ['متوسط شهري', '% من الإجمالي'] : [])];
  const detRows = d.rows.map(r => `<tr><td style="text-align:right">${esc(r.name)}</td>${P.map(p => `<td>${z(planSum(r.m, p[1]))}</td>`).join('')}<td><b>${fmtMoney(r.total)}</b></td>${planState.view === 'annual' ? `<td>${fmtMoney(r.total / 12)}</td><td>${pct(r.total, grand)}</td>` : ''}</tr>`);
  detRows.push(`<tr class="stages-total"><td>الإجمالي</td>${P.map(p => `<td>${z(planSum(d.planned, p[1]))}</td>`).join('')}<td>${fmtMoney(grand)}</td>${planState.view === 'annual' ? `<td>${fmtMoney(grand / 12)}</td><td>100%</td>` : ''}</tr>`);
  return { cmp: vTable(cmpHead, cmpRows, ''), det: vTable(detHead, detRows, 'لا توجد أتعاب مسجّلة — أضفها من بيانات العملاء'), cmpHead, cmpRows, detHead, P, grand };
}
async function renderRevenuePlan(el) {
  if (!can('revenue')) return;
  await fetchVoucherData();       // الأتعاب + الفواتير + التوريدات (طازة في كل مرة تفتح فيها الصفحة)
  planEl = el; drawRevenuePlan();
}
let planEl = null;
function drawRevenuePlan() {
  const d = revenuePlanData(), t = planTables(d), y = new Date().getFullYear(), years = [y - 1, y, y + 1, y + 2];
  const grand = t.grand, billed = d.billed.reduce((a, b) => a + b, 0), recv = d.received.reduce((a, b) => a + b, 0), peak = d.planned.reduce((b, v, i) => v > d.planned[b] ? i : b, 0);
  const sel = (id, cur, opts) => `<select id="${id}" onchange="planChange()">${opts.map(([v, l]) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  planEl.innerHTML = `<div class="section-title"><span class="accent">📈</span> خطة الإيراد
      <span style="margin-right:auto;display:flex;gap:6px;flex-wrap:wrap"><button class="btn-gold btn-sm" onclick="exportRevenuePlan()">📊 Excel</button><button class="btn-primary btn-sm" onclick="printRevenuePlan()">📄 PDF / طباعة</button></span></div>
    ${voucherNotice()}
    <div class="panel"><div class="formgrid">
      <div class="form-group"><label>السنة</label>${sel('plYear', planState.year, years.map(v => [v, v]))}</div>
      <div class="form-group"><label>العرض</label>${sel('plView', planState.view, [['monthly', 'شهري'], ['quarterly', 'ربع سنوي'], ['annual', 'سنوي']])}</div>
      <div class="form-group"><label>التجميع حسب</label>${sel('plGroup', planState.group, [['service', 'الخدمة'], ['client', 'الممول'], ['central', 'الحساب المركزي']])}</div></div>
      <p class="muted">الخطة بتتحسب لحظياً من جدول الأتعاب (العملاء النشطين): أي تعديل في الأتعاب بيتغيّر هنا. المفوتر والمحصّل فعليين من الفواتير وإذون التوريد في سنة ${planState.year}.</p></div>
    <div class="stats"><div class="stat"><small>الإيراد المخطط (سنة ${planState.year})</small><div class="num">${fmtMoney(grand)}</div></div>
      <div class="stat"><small>المفوتر فعلياً</small><div class="num">${fmtMoney(billed)}</div></div>
      <div class="stat"><small>المحصّل</small><div class="num" style="color:var(--green)">${fmtMoney(recv)}</div></div>
      <div class="stat"><small>متوسط شهري مخطط</small><div class="num">${fmtMoney(grand / 12)}</div></div>
      <div class="stat"><small>أعلى شهر مخطط</small><div class="num">${grand ? MONTHS_AR[peak] : '—'}</div></div></div>
    <div class="panel"><h2>مقارنة الخطة بالفعلي — ${{ monthly: 'شهري', quarterly: 'ربع سنوي', annual: 'سنوي' }[planState.view]}</h2>${t.cmp}</div>
    <div class="panel"><h2>تفصيل الخطة حسب ${{ service: 'الخدمة', client: 'الممول', central: 'الحساب المركزي' }[planState.group]}</h2>${t.det}</div>`;
}
function planChange() {
  planState = { year: Number(document.getElementById('plYear').value), view: document.getElementById('plView').value, group: document.getElementById('plGroup').value };
  drawRevenuePlan();
}
function printRevenuePlan() {
  const d = revenuePlanData(), t = planTables(d), gname = { service: 'الخدمة', client: 'الممول', central: 'الحساب المركزي' }[planState.group];
  printFinancial('خطة الإيراد ' + planState.year, voucherMeta([['السنة', planState.year], ['العرض', { monthly: 'شهري', quarterly: 'ربع سنوي', annual: 'سنوي' }[planState.view]], ['التجميع', gname], ['الإيراد المخطط', fmtMoney(t.grand) + ' ج.م']])
    + `<h3 style="margin:12px 0 6px">مقارنة الخطة بالفعلي</h3>${t.cmp}<h3 style="margin:14px 0 6px">تفصيل الخطة حسب ${gname}</h3>${t.det}`);
}
function exportRevenuePlan() {
  const d = revenuePlanData(), t = planTables(d), strip = h => h.replace(/<[^>]+>/g, '|').split('|').map(x => x.trim()).filter(Boolean);
  const cells = tr => [...tr.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim());
  const rows = t.cmpRows.map(cells); rows.push([], ['تفصيل الخطة حسب ' + t.detHead[0]]);
  d.rows.forEach(r => rows.push([r.name, ...t.P.map(p => planSum(r.m, p[1])), r.total]));
  rows.push(['الإجمالي', ...t.P.map(p => planSum(d.planned, p[1])), t.grand]);
  exportRowsExcel('خطة_الإيراد_' + planState.year, t.cmpHead, rows);
}
