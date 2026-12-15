/* ───────── تقرير المهام: الموظف (مهامه بس) والمدير (كل المهام بفلاتر) ───────── */
let myRepFilter = { status: 'all', from: '', to: '', employee: '', client: '', reviewer: '', bonus: '', role: 'acc' }, tasksRepMode = 'me';
const MY_REP_STATUS = { all: 'كل المهام', open: 'المهام المفتوحة', late: 'المهام المتأخرة', review: 'بانتظار المراجعة', final: 'بانتظار اعتماد المدير العام', done: 'المهام المنتهية' };
const REP_BONUS = { '': 'كل المهام', with: 'ليها مكافأة', without: 'من غير مكافأة' }, REP_ROLE = { acc: 'أنا المحاسب المسؤول', rev: 'أنا المراجع', both: 'الاتنين' };
// مبالغ المكافآت: صلاحية المكافآت تشوف الكل، وصلاحية «مكافآتي» تشوف نصيبها بس، وغير كده التقرير من غيرها
const repBonusMode = () => hrReady === false ? '' : pcan('hr-bonuses') ? 'all' : pcan('my-bonuses') ? 'own' : '';
function myTasksRows() {
  const f = myRepFilter, adm = tasksRepMode === 'admin' && pcan('tasks-all'), key = t => (t.status === 'مكتمل' ? t.completed_date : t.due_date) || '';   // الفترة: الاستحقاق للمفتوحة، والإنجاز للمنتهية
  return tasks.filter(t => (adm ? (!f.employee || t.assignee === f.employee) && (!f.client || t.client === f.client) && (!f.reviewer || (f.reviewer === '-' ? !t.reviewer : t.reviewer === f.reviewer)) : (f.role !== 'rev' && t.assignee === currentUser.name) || (f.role !== 'acc' && isReviewer(t)))
      && (!f.bonus || !repBonusMode() || (f.bonus === 'with') === !!taskBonus(t.id))
      && (f.status === 'all' || (f.status === 'open' && isOpen(t)) || (f.status === 'late' && isLate(t)) || (f.status === 'review' && t.status === ST_REV) || (f.status === 'final' && t.status === ST_FIN) || (f.status === 'done' && t.status === 'مكتمل'))
      && inRange(key(t), f.from, f.to))
    .sort((a, b) => (adm ? String(a.assignee || '').localeCompare(String(b.assignee || ''), 'ar') : 0) || (a.status === 'مكتمل') - (b.status === 'مكتمل') || String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')));
}
async function openMyTasksReport() {
  tasksRepMode = pcan('tasks-all') ? 'admin' : 'me';
  if (repBonusMode()) await fetchBonuses();
  const f = myRepFilter, adm = tasksRepMode === 'admin';
  const sel = (id, list, cur, all) => `<select id="${id}" onchange="myRepChange()"><option value="">${all}</option>${list.map(n => `<option ${cur === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  const emps = adm ? getApprovedWorkers().map(u => u.name) : [], opts = (o, cur) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${l}</option>`).join(''), cls = adm ? [...new Set(tasks.map(t => t.client).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar')) : [];
  openVModal('mtRep', adm ? '🖨 تقرير المهام' : '🖨 تقرير مهامي', `
    ${adm ? `<div class="grid2" style="gap:10px"><div class="form-group"><label>المحاسب المسؤول</label>${sel('mtEmp', emps, f.employee, 'كل الموظفين')}</div>${hasReview ? `<div class="form-group"><label>المراجع</label><select id="mtRev" onchange="myRepChange()"><option value="">الكل</option><option value="-" ${f.reviewer === '-' ? 'selected' : ''}>بدون مراجع</option>${emps.map(n => `<option ${f.reviewer === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>` : ''}<div class="form-group"><label>الممول</label>${sel('mtClient', cls, f.client, 'كل الممولين')}</div></div>` : ''}
    ${!adm && hasReview ? `<div class="form-group"><label>صفتي في المهمة</label><select id="mtRole" onchange="myRepChange()">${opts(REP_ROLE, f.role)}</select></div>` : ''}
    ${repBonusMode() ? `<div class="form-group"><label>المكافأة</label><select id="mtBonus" onchange="myRepChange()">${opts(REP_BONUS, f.bonus)}</select></div>` : ''}
    <div class="form-group"><label>المهام</label><select id="mtStatus" onchange="myRepChange()">${Object.entries(MY_REP_STATUS).map(([k, l]) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="grid2" style="gap:10px"><div class="form-group"><label>من تاريخ</label><input type="date" id="mtFrom" value="${esc(f.from)}" onchange="myRepChange()"></div>
      <div class="form-group"><label>إلى تاريخ</label><input type="date" id="mtTo" value="${esc(f.to)}" onchange="myRepChange()"></div></div>
    <p class="muted" style="margin-bottom:10px">الفترة بتتحسب بتاريخ الاستحقاق للمهام المفتوحة وبتاريخ الإنجاز للمنتهية. سيبها فاضية لكل الفترات.</p>
    <div class="dep-box" style="background:#f3f0ea"><span>عدد المهام في التقرير</span><b id="mtCount">0</b></div>
    <div class="actions"><button class="btn-gold" onclick="previewMyTasksReport()">👁 معاينة</button><button class="btn-primary" id="mtPdf" onclick="downloadMyTasksReport()">⬇ تحميل PDF</button><button class="btn-success" onclick="exportMyTasksReport()">📊 Excel</button><button class="btn-ghost" onclick="printMyTasksReport()">🖨 طباعة</button></div>`, 520);
  myRepChange();
}
function myRepChange() {
  const v = id => document.getElementById(id)?.value;
  myRepFilter = { status: v('mtStatus') || 'all', from: v('mtFrom') || '', to: v('mtTo') || '', employee: v('mtEmp') || '', client: v('mtClient') || '', reviewer: v('mtRev') || '', bonus: v('mtBonus') || '', role: v('mtRole') || 'acc' };
  const c = document.getElementById('mtCount'); if (c) c.textContent = myTasksRows().length;
}
function myTasksReport() {
  myRepChange();
  const rows = myTasksRows(), f = myRepFilter, adm = tasksRepMode === 'admin' && pcan('tasks-all');
  if (!rows.length) { showToast('لا توجد مهام مطابقة للتقرير'); return null; }
  const mode = repBonusMode(), all = mode === 'all', share = p => p ? Number(p.status === 'potential' ? p.base_amount : p.amount) : 0, people = adm || f.role !== 'acc';
  const head = ['رقم الإجراء', 'الممول', 'الإجراء', ...(people ? ['المحاسب'] : []), ...(hasReview ? ['المراجع'] : []), 'الاستحقاق', 'الحالة', 'تاريخ الإنجاز', ...(all ? ['المكافأة', 'الجودة', 'نصيب المحاسب', 'نصيب المراجع', 'حالة المكافأة'] : mode ? ['نصيبي من المكافأة', 'الجودة', 'حالة المكافأة'] : [])];
  const tot = { n: 0, base: 0, acc: 0, rev: 0, potential: 0, approved: 0, paid: 0 }, data = rows.map(t => { const b = mode ? taskBonus(t.id) : null;
    if (b) { tot.n++; tot.base += b.base_amount; tot.acc += share(b.acc); tot.rev += share(b.rev); b.parts.forEach(p => { tot[p.status] += share(p); }); }
    const q = b && b.quality != null ? Number(b.quality) : '', money = !mode ? [] : all ? (b ? [b.base_amount, q, share(b.acc), b.rev ? share(b.rev) : '', BONUS_STATUS[b.status]] : ['', '', '', '', 'من غير مكافأة']) : b ? [share(b.acc) + share(b.rev), q, BONUS_STATUS[b.status]] : ['', '', 'من غير مكافأة'];
    return { t, cells: [getProcedureNo(t), t.client, t.title, ...(people ? [t.assignee || '—'] : []), ...(hasReview ? [t.reviewer || '—'] : []), t.due_date || '—', isLate(t) ? `${t.status} (متأخرة)` : t.status, t.completed_date || '—'], money }; });
  const lead = 3 + people + !!hasReview + 3, m = v => v === '' ? '—' : fmtMoney(v);
  const body = data.map(({ t, cells, money }) => { const n = getCleanNotes(t), qi = all ? 1 : mode ? 1 : -1;
    return `<tr>${cells.map((c, i) => `<td${i === 1 || i === 2 ? ' style="text-align:right"' : ''}>${esc(c)}${i === 2 ? `<div style="font-size:11px;color:#666">${esc(t.category || '')}${n ? ' — ' + esc(n) : ''}</div>` : ''}</td>`).join('')}${money.map((v, i) => `<td>${i === qi ? (v === '' ? '—' : v + '%') : typeof v === 'number' || v === '' ? m(v) : esc(v)}</td>`).join('')}</tr>`; });
  const sums = !mode ? [] : all ? [tot.base, '', tot.acc, tot.rev, ''] : [tot.acc + tot.rev, '', ''];
  if (mode) body.push(`<tr class="stages-total"><td colspan="${lead}">الإجمالي</td>${sums.map(v => `<td>${v === '' ? '' : fmtMoney(v)}</td>`).join('')}</tr>`);
  const pairs = [['الموظف', adm ? (f.employee || 'كل الموظفين') : `${currentUser.name}${f.role === 'acc' ? '' : ' — ' + REP_ROLE[f.role]}`], ...(adm ? [['الممول', f.client || 'كل الممولين'], ...(f.reviewer ? [['المراجع', f.reviewer === '-' ? 'بدون مراجع' : f.reviewer]] : [])] : []), ['التقرير', MY_REP_STATUS[f.status] + (mode && f.bonus ? ` — ${REP_BONUS[f.bonus]}` : '')],
    ['الفترة', f.from || f.to ? `${f.from || 'البداية'} ← ${f.to || 'اليوم'}` : 'كل الفترات'], ['عدد المهام', rows.length],
    ['مفتوحة', String(rows.filter(isOpen).length)], ['متأخرة', String(rows.filter(isLate).length)], ['منتهية', String(rows.filter(t => t.status === 'مكتمل').length)],
    ...(mode ? [['ليها مكافأة', String(tot.n)], ['من غير مكافأة', String(rows.length - tot.n)], ['محتملة', fmtMoney(tot.potential) + ' ج.م'], ['مستحقة', fmtMoney(tot.approved) + ' ج.م'], ['مصروفة', fmtMoney(tot.paid) + ' ج.م']] : [])];
  return { title: adm ? `تقرير المهام${f.employee ? ' — ' + f.employee : ''}` : `تقرير مهام ${currentUser.name}`, html: voucherMeta(pairs) + vTable(head, body, '') + (mode ? '<p style="font-size:11px;color:#666;margin-top:6px">الأنصبة المحتملة قبل تقييم الجودة، والمستحقة والمصروفة بعده.</p>' : '') + voucherSignatures(adm ? 'المدير العام' : 'الموظف', 'المراجعة'),
    excel: { head: [...head.slice(0, 2), 'الخدمة', ...head.slice(2), 'ملاحظات'], rows: [...data.map(({ t, cells, money }) => [...cells.slice(0, 2), t.category || '', ...cells.slice(2), ...money, getCleanNotes(t)]), ...(mode ? [['الإجمالي', ...Array(lead).fill(''), ...sums]] : [])] } };
}
function exportMyTasksReport() { const r = myTasksReport(); if (r) exportRowsExcel(r.title.replace(/[\\\/?*:\[\]]/g, ' ').replace(/\s+/g, '_'), r.excel.head, r.excel.rows); }
function printMyTasksReport() {
  const r = myTasksReport(); if (!r) return;
  document.getElementById('mtRep')?.remove();
  reportDirectPrint = true;      // الاختيار اتعمل في النافذة، فنفتح الطباعة على طول
  printFinancial(r.title, r.html);
}
async function downloadMyTasksReport() {
  const r = myTasksReport(); if (!r) return;
  const header = `<div class="pdf-header"><div><h1>Hamada Ahmed Ali — ${esc(r.title)}</h1><div class="sub">ACCOUNTING, AUDITING AND TAXATION</div></div><div class="meta">تاريخ التقرير: ${todayStr()}</div></div>`;
  const res = await downloadPdf(header + r.html, `${r.title}_${todayStr()}`, 'mtPdf');
  if (res === 'ok') document.getElementById('mtRep')?.remove(); else if (res === 'fallback') printMyTasksReport();
}

function previewMyTasksReport() {
  const r = myTasksReport(); if (!r) return;
  document.getElementById('mtRep')?.remove();
  openReportPreview(r.title, `<div class="pdf-header"><div><h1>Hamada Ahmed Ali — ${esc(r.title)}</h1><div class="sub">ACCOUNTING, AUDITING AND TAXATION</div></div><div class="meta">تاريخ التقرير: ${todayStr()}</div></div>${r.html}`);
}
