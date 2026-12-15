/* ───────── كشف حساب الممولين: فواتير + توريدات، وبالحساب المركزي ───────── */
let stmtSel = '', stmtFrom = '', stmtTo = '', stmtEl = null;
const stmtSum = (a, f) => a.reduce((s, x) => s + Number(x[f] || 0), 0);

function stmtOptions() {
  const names = [...new Set([...billingClients.map(c => c.name), ...tasks.map(t => t.client).filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'ar'));
  const centrals = {};
  billingClients.forEach(c => { const z = (c.central_account || '').trim(); if (z) (centrals[z] = centrals[z] || []).push(c.name); });
  return { names, centrals };
}
function stmtScope() {            // الاختيار: c:اسم الممول  |  z:الحساب المركزي (كل ممولينه)
  const { names, centrals } = stmtOptions(), sel = stmtSel || ('c:' + (names[0] || ''));
  if (sel.startsWith('z:')) { const z = sel.slice(2); return { sel, label: 'الحساب المركزي: ' + z, names: new Set(centrals[z] || []), central: true }; }
  const n = sel.slice(2); return { sel, label: 'الممول: ' + n, names: new Set([n]), central: false };
}
function stmtDataFor(sc) {
  const inR = d => inRange(d || '', stmtFrom, stmtTo);
  const allInv = invoicesList.filter(i => i.status !== 'cancelled' && sc.names.has(i.client_name));   // الفواتير الملغاة مش محسوبة
  const allRec = cashReceipts.filter(r => sc.names.has(r.client_name));
  const invs = allInv.filter(i => inR(i.issue_date)), recs = allRec.filter(r => inR(r.receipt_date));
  const opening = stmtFrom ? stmtSum(allInv.filter(i => (i.issue_date || '') < stmtFrom), 'total') - stmtSum(allRec.filter(r => (r.receipt_date || '') < stmtFrom), 'amount') : 0;
  const taskIds = new Set(tasks.filter(t => sc.names.has(t.client)).map(t => t.id));
  const lines = stageFinancialLines().filter(x => sc.names.has(x.client) && inR(x.date));
  const prof = professionalFees.filter(x => (sc.names.has(x.client_name) || taskIds.has(x.procedure_id)) && inR(x.fee_date));
  const ledger = [
    ...invs.map(i => ({ date: i.issue_date, client: i.client_name, kind: 'فاتورة', ref: i.invoice_no, text: `${INVOICE_TITLE}${i.period_label ? ' — ' + i.period_label : ''} (${(INV_STATUS[i.status] || [''])[0]})`, debit: Number(i.total) || 0, credit: 0 })),
    ...recs.map(r => ({ date: r.receipt_date, client: r.client_name, kind: 'توريد', ref: r.receipt_no, text: r.mode === 'procedure' ? `إذن توريد نقدية — مقابل إجراء ${r.procedure_no}` : 'إذن توريد نقدية — تحت الحساب', debit: 0, credit: Number(r.amount) || 0 }))
  ].sort((a, b) => (a.date || '') < (b.date || '') ? -1 : (a.date || '') > (b.date || '') ? 1 : a.kind === b.kind ? 0 : a.kind === 'فاتورة' ? -1 : 1);
  let bal = opening; ledger.forEach(l => { bal = Math.round((bal + l.debit - l.credit) * 100) / 100; l.balance = bal; });
  return { sc, ledger, lines, prof, opening, billed: stmtSum(ledger, 'debit'), received: stmtSum(ledger, 'credit'), balance: bal };
}
function stmtData() { return stmtDataFor(stmtScope()); }
// ممول واحد → كشف واحد. حساب مركزي → كشف مستقل لكل ممول تحته + إجمالي عام
function stmtParts() {
  const sc = stmtScope();
  if (!sc.central) return { sc, parts: [stmtDataFor(sc)], skipped: 0 };
  const all = [...sc.names].sort((a, b) => a.localeCompare(b, 'ar')).map(n => stmtDataFor({ sel: sc.sel, label: 'الممول: ' + n, names: new Set([n]), central: false }));
  const parts = all.filter(p => p.ledger.length || p.opening);
  return { sc, parts, skipped: all.length - parts.length };
}
const stmtTotals = parts => ({ billed: stmtSum(parts, 'billed'), received: stmtSum(parts, 'received'), balance: stmtSum(parts, 'balance') });
const stmtName = p => [...p.sc.names][0];
const STM_CSS = `<style>.stm{direction:rtl;font-family:inherit;color:#1d2a44;position:relative;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .stm *{box-sizing:border-box}
  .stm .body{position:relative;z-index:1}
  .stm .lh{display:flex;align-items:center;gap:14px;background:#1b2a4e;color:#fff;padding:14px 18px;border-radius:8px 8px 0 0;border-bottom:4px solid #c9a23c}
  .stm .lh img{height:56px;width:auto}.stm .lh .nm{flex:1}.stm .lh h1{margin:0;font-size:21px;color:#fff}
  .stm .lh .sub{font-size:11px;color:#e2cc8a;letter-spacing:2px;margin-top:3px}.stm .lh .doc{text-align:left;font-size:12px;line-height:1.7;color:#f7f5f0}
  .stm .ttl{text-align:center;margin:16px 0 12px}.stm .ttl h2{margin:0;font-size:22px;color:#1b2a4e}.stm .ttl .bar{width:80px;height:3px;background:#c9a23c;margin:6px auto 0}
  .stm .info{display:grid;grid-template-columns:1fr 1fr;border:1px solid #d9d5c8;border-radius:6px;margin-bottom:12px;font-size:12.5px}
  .stm .info div{padding:7px 12px;border-bottom:1px solid #eee9dc}.stm .info b{color:#6b6450;margin-left:6px}
  .stm .sum{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:14px}
  .stm .sum div{border:1px solid #d9d5c8;border-radius:8px;padding:10px;text-align:center}.stm .sum small{display:block;color:#6b6450;font-size:11px;margin-bottom:3px}.stm .sum b{font-size:17px}
  .stm .sum .due{background:#1b2a4e;border-color:#1b2a4e;color:#fff}.stm .sum .due small{color:#e2cc8a}
  .stm .cl{margin:18px 0 6px;padding:7px 12px;background:#f3efe3;border-right:5px solid #c9a23c;font-weight:700;display:flex;justify-content:space-between}
  .stm table{width:100%;border-collapse:collapse;font-size:12px}
  .stm th{background:#1b2a4e;color:#fff;padding:7px 6px;border:1px solid #1b2a4e;font-weight:600}
  .stm td{padding:6px;border:1px solid #d9d5c8;text-align:center;vertical-align:top}
  .stm tr.alt td{background:#faf8f3}.stm td.l{text-align:right}.stm td.n{direction:ltr;font-variant-numeric:tabular-nums}
  .stm tr.op td{background:#f3efe3;font-weight:600}.stm tr.tot td{background:#e9e3d0!important;font-weight:800}
  .stm tr{page-break-inside:avoid}
  .stm .due-line{display:flex;justify-content:space-between;margin-top:8px;padding:9px 14px;border-radius:6px;font-weight:700}
  .stm .sig{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:42px;text-align:center;font-size:12px}.stm .sig div{border-top:1px solid #999;padding-top:6px}
  .stm .foot{margin-top:18px;font-size:10.5px;color:#777;border-top:1px solid #ddd;padding-top:6px;display:flex;justify-content:space-between;gap:10px}
  .stm .stmt-wm{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:520px;max-width:60%;opacity:.07;filter:brightness(0);z-index:0;pointer-events:none}</style>`;
const balState = v => v > 0.004 ? ['مستحق على الممول', '#fde7e5', '#a52d24'] : v < -0.004 ? ['رصيد دائن لصالح الممول', '#e3f4ea', '#1e8c56'] : ['مسدد بالكامل', '#e3f4ea', '#1e8c56'];
const dueLine = (label, v) => { const [st, bg, col] = balState(v); return `<div class="due-line" style="background:${bg};color:${col}"><span>${label} — ${st}</span><span>${fmtMoney(Math.abs(v))} ج.م</span></div>`; };
function stmLedgerTable(d) {
  const rows = [];
  if (stmtFrom) rows.push(`<tr class="op"><td></td><td>${esc(stmtFrom)}</td><td class="l" colspan="3">رصيد افتتاحي (قبل بداية الفترة)</td><td></td><td class="n">${fmtMoney(d.opening)}</td></tr>`);
  d.ledger.forEach((l, n) => rows.push(`<tr${n % 2 ? ' class="alt"' : ''}><td>${n + 1}</td><td>${esc(l.date || '—')}</td><td>${esc(l.ref)}</td><td class="l">${esc(l.text)}</td><td class="n">${l.debit ? fmtMoney(l.debit) : ''}</td><td class="n">${l.credit ? fmtMoney(l.credit) : ''}</td><td class="n"><b>${fmtMoney(l.balance)}</b></td></tr>`));
  if (!d.ledger.length && !stmtFrom) return '<div style="padding:14px;text-align:center;color:#777;border:1px solid #d9d5c8">لا توجد حركة في هذه الفترة</div>';
  return `<table><colgroup><col style="width:5%"><col style="width:12%"><col style="width:15%"><col style="width:29%"><col style="width:13%"><col style="width:13%"><col style="width:13%"></colgroup>
    <thead><tr><th>م</th><th>التاريخ</th><th>المرجع</th><th>البيان</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead>
    <tbody>${rows.join('')}<tr class="tot"><td colspan="4">الإجمالي</td><td class="n">${fmtMoney(d.billed)}</td><td class="n">${fmtMoney(d.received)}</td><td class="n">${fmtMoney(d.balance)}</td></tr></tbody></table>`;
}
// المستند الكامل: هيدر المكتب + اللوجو + علامة مائية + بيانات الكشف + الكشوف + الملخص + التوقيعات
function stmtDocHtml() {
  const { sc, parts, skipped } = stmtParts(), c = sc.central, T = stmtTotals(parts), name = c ? sc.label.replace('الحساب المركزي: ', '') : stmtName(parts[0]);
  const bc = c ? null : billingClients.find(x => x.name === name), period = stmtFrom || stmtTo ? `${stmtFrom || 'البداية'} ← ${stmtTo || todayStr()}` : 'كل الفترات';
  const info = [['اسم الحساب', name], ['نوع الكشف', c ? 'حساب مركزي (كشف لكل ممول + إجمالي)' : 'ممول'], ['الفترة', period], ['تاريخ الإصدار', todayStr()],
    ...(c ? [['عدد الممولين', parts.length + (skipped ? ` (و${skipped} بدون حركة)` : '')], ['العملة', 'جنيه مصري']] : [['الحساب المركزي', (bc && bc.central_account) || '—'], ['الكيان', (bc && bc.legal_entity) || '—']])];
  const [st] = balState(T.balance);
  const block = p => `${c ? `<div class="cl"><span>👤 ${esc(stmtName(p))}</span><span>${esc(((billingClients.find(x => x.name === stmtName(p)) || {}).legal_entity) || '')}</span></div>` : ''}${stmLedgerTable(p)}${dueLine('إجمالي المطلوب من ' + esc(stmtName(p)), p.balance)}`;
  const sumTable = `<table><colgroup><col style="width:8%"><col style="width:52%"><col style="width:20%"><col style="width:20%"></colgroup><thead><tr><th>م</th><th>الممول</th><th>الرصيد</th><th>الحالة</th></tr></thead>
    <tbody>${parts.map((p, i) => `<tr${i % 2 ? ' class="alt"' : ''}><td>${i + 1}</td><td class="l">${esc(stmtName(p))}</td><td class="n"><b>${fmtMoney(p.balance)}</b></td><td>${balState(p.balance)[0]}</td></tr>`).join('')}<tr class="tot"><td colspan="2">الإجمالي العام</td><td class="n">${fmtMoney(T.balance)}</td><td></td></tr></tbody></table>`;
  const body = !parts.length ? '<div style="padding:18px;text-align:center;color:#777;border:1px solid #d9d5c8">لا توجد حركة على هذا الحساب</div>'
    : parts.map(block).join('') + (c ? `<div class="cl"><span>الإجمالي العام للحساب المركزي</span><span></span></div>${dueLine('الإجمالي المطلوب للحساب المركزي', T.balance)}<h3 style="margin:14px 0 6px;color:#1b2a4e">ملخص الأرصدة</h3>${sumTable}` : '');
  return `<div class="stm" data-report-title="كشف حساب — ${esc(name)}">${STM_CSS}<img class="stmt-wm" src="${LOGO_URL}" alt="">
    <div class="body"><div class="lh"><img src="${LOGO_URL}" alt=""><div class="nm"><h1>Hamada Ahmed Ali</h1><div class="sub">ACCOUNTING, AUDITING AND TAXATION</div></div><div class="doc">كشف حساب<br>${todayStr()}</div></div>
      <div class="ttl"><h2>كشف حساب ${c ? 'مركزي' : 'ممول'}</h2><div class="bar"></div></div>
      <div class="info">${info.map(([k, v]) => `<div><b>${k}:</b>${esc(v)}</div>`).join('')}</div>
      <div class="sum"><div><small>إجمالي الفواتير</small><b>${fmtMoney(T.billed)}</b></div><div><small>إجمالي التوريدات</small><b style="color:#1e8c56">${fmtMoney(T.received)}</b></div><div class="due"><small>${c ? 'إجمالي المطلوب' : 'الرصيد'} — ${st}</small><b>${fmtMoney(Math.abs(T.balance))} ج.م</b></div></div>
      ${body}
      <div class="sig"><div>المحاسب</div><div>المراجعة</div><div>ختم واعتماد المكتب</div></div>
      <div class="foot"><span>الفواتير الملغاة غير محسوبة · الرصيد = الفواتير − التوريدات</span><span>Hamada Ahmed Ali — ${todayStr()}</span></div></div></div>`;
}
async function renderClientStatement(el) {
  if (!can('revenue')) return;
  await Promise.all([fetchVoucherData(), fetchFinancialData()]);
  drawStatement(el);
}
function drawStatement(el) {
  stmtEl = el || stmtEl || document.getElementById('mainContent');
  const { sc, parts } = stmtParts(), c = sc.central, { names, centrals } = stmtOptions();
  const opt = (v, t) => `<option value="${esc(v)}" ${sc.sel === v ? 'selected' : ''}>${esc(t)}</option>`;
  let extra = '';
  if (!c && parts[0]) {
    const d = parts[0], exp = d.lines.filter(x => x.kind === 'مصروفات الإجراءات'), fees = d.lines.filter(x => x.kind !== 'مصروفات الإجراءات');
    const prof = d.prof.map(x => ({ date: x.fee_date, procedure: x.procedure_no || '—', client: x.client_name, description: x.description, amount: x.amount, service: x.service_description || '' }));
    extra = `<p class="muted" style="margin:14px 4px 0">التفاصيل التالية للمرجع فقط (مصروفات ورسوم وأتعاب الإجراءات) ولا تدخل في الرصيد ولا في الطباعة.</p>${statementTable('مصروفات الإجراءات', exp)}${statementTable('الرسوم الحكومية والإدارية', fees)}${statementTable('الأتعاب المهنية', prof)}`;
  }
  stmtEl.innerHTML = `<div class="section-title"><span class="accent">🧾</span> كشف حساب الممولين
      <span style="margin-right:auto;display:flex;gap:6px;flex-wrap:wrap"><button class="btn-gold btn-sm" onclick="exportClientStatement()">📊 Excel</button><button class="btn-ghost btn-sm" onclick="previewClientStatement()">👁 معاينة</button><button class="btn-primary btn-sm" onclick="printClientStatement()">📄 PDF / طباعة</button></span></div>
    ${financialSchemaNotice()}${voucherNotice()}
    <div class="panel"><div class="formgrid">
      <div class="form-group full"><label>الحساب</label><select id="stmtSel" onchange="stmtChange()">
        <optgroup label="كشف حساب ممول">${names.map(n => opt('c:' + n, n)).join('')}</optgroup>
        <optgroup label="كشف الحساب المركزي (كشف لكل ممول + إجمالي)">${Object.entries(centrals).sort((a, b) => a[0].localeCompare(b[0], 'ar')).map(([z, a]) => opt('z:' + z, `${z} (${a.length} ممول)`)).join('')}</optgroup></select></div>
      <div class="form-group"><label>من تاريخ</label><input type="date" id="stmtFrom" value="${esc(stmtFrom)}" onchange="stmtChange()"></div>
      <div class="form-group"><label>إلى تاريخ</label><input type="date" id="stmtTo" value="${esc(stmtTo)}" onchange="stmtChange()"></div></div></div>
    <div class="stm-screen" style="background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px;overflow:hidden">${stmtDocHtml()}</div>${extra}`;
}
function stmtChange() {
  stmtSel = document.getElementById('stmtSel').value; stmtFrom = document.getElementById('stmtFrom').value; stmtTo = document.getElementById('stmtTo').value;
  drawStatement(stmtEl);
}
function openStatementFor(sel) { stmtSel = sel; navigateTo('client-statement'); }
function previewClientStatement() { const h = stmtDocHtml(); openReportPreview(h.match(/data-report-title="([^"]*)"/)[1], h, { watermark: true }); }
function printClientStatement() { printDocument(stmtDocHtml()); }
function exportClientStatement() {
  const { sc, parts } = stmtParts(), c = sc.central, T = stmtTotals(parts);
  const head = ['التاريخ', 'النوع', 'المرجع', 'البيان', 'مدين (فواتير)', 'دائن (توريدات)', 'الرصيد'], rows = [];
  parts.forEach(p => {
    if (c) rows.push([`الممول: ${stmtName(p)}`]);
    if (stmtFrom) rows.push([stmtFrom, 'رصيد سابق', '', 'الرصيد قبل بداية الفترة', '', '', p.opening]);
    p.ledger.forEach(l => rows.push([l.date, l.kind, l.ref, l.text, l.debit || '', l.credit || '', l.balance]));
    rows.push([c ? 'إجمالي المطلوب من الممول' : 'الإجمالي', '', '', '', p.billed, p.received, p.balance], []);
  });
  if (c) { rows.push(['الإجمالي المطلوب للحساب المركزي', '', '', '', T.billed, T.received, T.balance], [], ['ملخص الأرصدة (الممول — الرصيد)']); parts.forEach(p => rows.push([stmtName(p), '', '', '', '', '', p.balance])); rows.push(['الإجمالي العام', '', '', '', '', '', T.balance]); }
  exportRowsExcel('كشف_حساب_' + sc.label.replace(/[\\\/?*:\[\]]/g, ' ').slice(0, 20), head, rows);
}
