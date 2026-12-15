/* ═══════════════════ الموارد البشرية ═══════════════════ */
async function renderHR(el) {
  const tabs = hrTabs(); if (!tabs.length) return;
  if (!tabs.some(t => t[0] === hrTab)) hrTab = tabs[0][0];
  const pend = users.filter(u => u.status === 'pending').length;
  el.innerHTML = `<div class="section-title"><span class="accent">🏢</span> الموارد البشرية</div>${hrNotice()}
    <div class="report-tabs">${tabs.map(([id, l]) => `<button class="${hrTab === id ? 'active' : ''}" onclick="hrTab='${id}';navigateTo('hr')">${l}${id === 'hr-approvals' && pend ? ` (${pend})` : ''}</button>`).join('')}</div><div id="hrBody"><div class="empty">جاري التحميل…</div></div>`;
  const b = document.getElementById('hrBody');
  if (hrTab === 'hr-employees') return renderEmployees(b);
  if (hrTab === 'hr-approvals') return renderApprovals(b);
  if (hrTab === 'hr-perms') return renderPermissions(b);
  if (hrTab === 'hr-attendance') return renderAttendance(b);
  if (hrTab === 'hr-payroll') return renderPayroll(b);
  return renderBonuses(b);
}
const hrPeople = () => users.filter(u => u.status === 'approved').slice().sort((a, b) => (b.is_gm - a.is_gm) || (a.role === b.role ? a.name.localeCompare(b.name, 'ar') : a.role === 'admin' ? -1 : 1));
const hrSelf = id => !isGM() && id === currentUser.id;       // محدش يعدّل حضوره أو مرتبه أو مكافأته غير المدير العام

/* ── الموظفون ── */
function renderEmployees(el) {
  const list = hrPeople(), gm = isGM();
  const mayPerm = u => !u.is_gm && u.id !== currentUser.id && pcan('hr-perms') && (gm || u.role === 'worker');
  el.innerHTML = `<div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px">
        <h2 style="margin:0"><span class="icon">👤</span> الموظفون (${list.length})</h2>
        ${pcan('hr-employees', 'e') ? '<button class="btn-gold btn-sm" onclick="openAddEmployee()">＋ إضافة موظف</button>' : ''}</div>
      <div class="tablewrap"><table><thead><tr><th>الاسم</th><th>البريد</th><th>الهاتف</th><th>التصنيف</th><th>المهام المفتوحة</th><th>تاريخ الانضمام</th><th>إجراء</th></tr></thead>
      <tbody>${list.map(u => `<tr><td><b>${esc(u.name)}</b>${u.id === currentUser.id ? ' <span class="muted">(أنت)</span>' : ''}</td><td>${esc(u.email)}</td><td>${esc(u.phone || '—')}</td>
        <td>${gm ? `<select data-u="${esc(u.id)}" onchange="changeRole(this.dataset.u,this.value)">${[['worker', 'موظف'], ['admin', 'مدير'], ['gm', 'مدير عام']].map(([v, l]) => `<option value="${v}" ${(u.is_gm ? 'gm' : u.role) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>` : `<span class="pill ${u.role === 'admin' ? 'p-admin' : 'p-approved'}">${roleLabel(u)}</span>`}</td>
        <td>${tasks.filter(t => t.assignee === u.name && isOpen(t)).length}</td><td>${esc(String(u.created_at || '').slice(0, 10))}</td>
        <td style="white-space:nowrap">${mayPerm(u) ? `<button class="btn-gold btn-sm" onclick="permUser='${esc(u.id)}';hrTab='hr-perms';navigateTo('hr')">🔐 الصلاحيات</button> ` : ''}${u.id !== currentUser.id && !u.is_gm && pcan('hr-employees', 'd') && (gm || u.role === 'worker') ? `<button class="btn-danger btn-sm" onclick="removeEmployee('${esc(u.id)}')">إزالة</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>`;
}
async function changeRole(id, role) {
  const u = users.find(x => x.id === id), name = { worker: 'موظف', admin: 'مدير', gm: 'مدير عام' }[role];
  if (!isGM() || !u) return;
  const warn = role === 'gm' ? `تعيين ${u.name} مدير عام؟ هيشوف كل حاجة بما فيها الإيرادات والمرتبات.` : `تغيير تصنيف ${u.name} إلى ${name}؟ صلاحياته هترجع للافتراضي بتاع التصنيف ده، وتقدر تعدّلها بعدها.`;
  if (!confirm(warn)) return navigateTo('hr');
  const { error } = await db.rpc('hr_set_role', { p_user: id, p_role: role });
  if (error) { showToast('خطأ: ' + error.message); return navigateTo('hr'); }
  showToast(`تم تغيير التصنيف إلى ${name} ✓`);
  await logActivity('user', 'تغيير تصنيف', `${u.name} ← ${name}`);
  await fetchUsers();
  if (id === currentUser.id) { await loadMyPerms(); buildSidebar(); return navigateTo(homeView()); }
  navigateTo('hr');
}
async function removeEmployee(id) {
  const u = users.find(x => x.id === id);
  if (!u || u.is_gm || !pcan('hr-employees', 'd')) return denied();
  if (!confirm(`إزالة ${u.name}؟ مش هيقدر يدخل البرنامج، وسجلاته هتفضل محفوظة.`)) return;
  const { error } = await db.from('app_users').update({ status: 'rejected' }).eq('id', id);
  if (error) return showToast('خطأ: ' + error.message);
  showToast('تم إزالة الموظف'); await logActivity('user', 'إزالة موظف', u.name);
  await fetchUsers(); navigateTo('hr');
}
function openAddEmployee() {
  if (!pcan('hr-employees', 'e')) return denied();
  openVModal('empForm', '＋ إضافة موظف', `
    <div class="form-group"><label>الاسم *</label><input id="emName"></div><div class="form-group"><label>البريد الإلكتروني *</label><input type="email" id="emEmail"></div>
    <div class="form-group"><label>الهاتف</label><input id="emPhone"></div><div class="form-group"><label>كلمة المرور المبدئية * (6 أحرف على الأقل)</label><input type="password" id="emPass" autocomplete="new-password"></div>
    ${isGM() ? '<div class="form-group"><label>التصنيف</label><select id="emRole"><option value="worker">موظف</option><option value="admin">مدير</option></select></div>' : ''}
    <button class="btn-primary" id="emSave" onclick="saveNewEmployee()">✓ إضافة</button>`, 460);
}
async function saveNewEmployee() {
  const g = id => (document.getElementById(id)?.value || '').trim(), name = g('emName'), email = g('emEmail').toLowerCase(), pass = document.getElementById('emPass').value, role = g('emRole') || 'worker';
  if (!name || !email) return showToast('اكتب الاسم والبريد');
  if (pass.length < 6) return showToast('كلمة المرور 6 أحرف على الأقل');
  if (users.some(u => u.name === name)) return showToast('فيه مستخدم بنفس الاسم — المهام بتتربط بالاسم، فلازم يكون مختلف');
  if (users.some(u => (u.email || '').toLowerCase() === email)) return showToast('هذا البريد مسجل بالفعل');
  const id = genId('user'), btn = document.getElementById('emSave'); btn.disabled = true;
  let { error } = await db.from('app_users').insert({ id, name, email, phone: g('emPhone'), password: pass, role: 'worker', status: 'approved', created_at: todayStr() });
  if (!error && role === 'admin') ({ error } = await db.rpc('hr_set_role', { p_user: id, p_role: 'admin' }));
  btn.disabled = false;
  if (error) return showToast('خطأ: ' + error.message);
  document.getElementById('empForm').remove(); showToast('تم إضافة الموظف ✓');
  await logActivity('user', 'إضافة موظف جديد', `${name} (${email})`);
  await fetchUsers(); navigateTo('hr');
}

/* ── الصلاحيات ── */
let permUser = '', permDraft = {}, permSaved = {};
const permTargets = () => hrPeople().filter(u => !u.is_gm && u.id !== currentUser.id && (isGM() || u.role === 'worker'));
async function renderPermissions(el) {
  const list = permTargets();
  if (!list.length) { el.innerHTML = '<div class="panel empty">لا يوجد موظفون يمكن تحديد صلاحياتهم</div>'; return; }
  if (!list.some(u => u.id === permUser)) permUser = list[0].id;
  const r = await db.rpc('hr_perms_of', { p_user: permUser });
  if (r.error) { el.innerHTML = `<div class="panel empty">${sqlMissing(r.error) ? 'شغّل ملف sql/hr.sql في Supabase الأول' : esc(r.error.message)}</div>`; return; }
  permSaved = { ...r.data }; permDraft = { ...r.data };
  drawPermissions();
}
const permLocked = (page, a) => !pcan('hr-perms', 'e') || (!isGM() && (page === 'hr-perms' || !pcan(page, a)));
function drawPermissions() {
  const el = document.getElementById('hrBody'), list = permTargets(), u = list.find(x => x.id === permUser); if (!el || !u) return;
  const edit = pcan('hr-perms', 'e'), dirty = Object.keys(HR_PAGES).some(k => (permDraft[k] || '') !== (permSaved[k] || ''));
  const cell = (p, a) => p[2].includes(a) ? `<input type="checkbox" style="width:18px;height:18px" aria-label="${ACT_LABEL[a]} — ${esc(p[1])}" ${(permDraft[p[0]] || '').includes(a) ? 'checked' : ''} ${permLocked(p[0], a) ? 'disabled' : ''} onchange="togglePerm('${p[0]}','${a}',this.checked)">` : '<span class="muted">—</span>';
  el.innerHTML = `<div class="panel"><div class="grid2"><div class="form-group"><label>الموظف / المدير</label><select onchange="pickPermUser(this.value)">${list.map(x => `<option value="${esc(x.id)}" ${x.id === permUser ? 'selected' : ''}>${esc(x.name)} — ${roleLabel(x)}</option>`).join('')}</select></div>
      ${isGM() && list.length > 1 ? `<div class="form-group"><label>نسخ الصلاحيات من</label><select onchange="copyPerms(this.value)"><option value="">اختر…</option>${list.filter(x => x.id !== permUser).map(x => `<option value="${esc(x.id)}">${esc(x.name)} — ${roleLabel(x)}</option>`).join('')}</select></div>` : ''}</div>
      ${edit ? `<div class="actions" style="justify-content:flex-start;align-items:center"><button class="btn-primary" onclick="savePerms()" ${dirty ? '' : 'disabled style="opacity:.5"'}>✓ حفظ الصلاحيات</button>
        <button class="btn-ghost btn-sm" onclick="presetPerms('default')">الافتراضي لـ${roleLabel(u)}</button><button class="btn-ghost btn-sm" onclick="presetPerms('all')">تحديد الكل</button><button class="btn-ghost btn-sm" onclick="presetPerms('none')">إلغاء الكل</button>
        ${dirty ? '<b style="color:var(--red)">فيه تعديلات لم تُحفظ</b>' : ''}</div>` : ''}</div>
    ${HR_CATALOG.map(([g, pages], i) => `<div class="panel" style="margin-top:14px"><div style="display:flex;align-items:center;gap:8px;margin-bottom:10px"><h2 style="margin:0">${g}</h2>${edit ? `<span style="margin-right:auto"><button class="btn-ghost btn-sm" onclick="groupPerms(${i},true)">تحديد القسم</button> <button class="btn-ghost btn-sm" onclick="groupPerms(${i},false)">إلغاء القسم</button></span>` : ''}</div>
      <div class="tablewrap"><table><thead><tr><th>الصفحة</th><th style="width:90px">رؤية</th><th style="width:120px">إضافة وتعديل</th><th style="width:90px">حذف</th></tr></thead><tbody>
      ${pages.map(p => `<tr><td style="text-align:right"><b>${p[1]}</b>${p[5] ? `<div class="muted">${p[5]}</div>` : ''}</td><td>${cell(p, 'v')}</td><td>${cell(p, 'e')}</td><td>${cell(p, 'd')}</td></tr>`).join('')}</tbody></table></div></div>`).join('')}
    ${edit && dirty ? '<div style="position:sticky;bottom:12px;margin-top:14px;text-align:center"><button class="btn-primary" style="box-shadow:0 6px 18px rgba(0,0,0,.25)" onclick="savePerms()">✓ حفظ الصلاحيات</button></div>' : ''}
    ${isGM() ? `<div class="panel" style="margin-top:14px;border-right:4px solid var(--gold)"><h2>🔒 الإيرادات — للمدير العام فقط</h2><p class="muted">${Object.values(GM_PAGES).join(' · ')}. الصفحات دي مقفولة على مستوى قاعدة البيانات ومش بتتمنح لأي مدير أو موظف.</p></div>` : ''}`;
}
const permClean = (page, acts) => { const p = HR_PAGES[page]; let s = [...p[2]].filter(a => acts.includes(a)).join(''); if (s && p[2].includes('v') && !s.includes('v')) s = 'v' + s; return s; };
function setPerm(page, acts) {         // بيحترم الخانات المقفولة على المدير
  const cur = permDraft[page] || '', next = [...HR_PAGES[page][2]].filter(a => permLocked(page, a) ? cur.includes(a) : acts.includes(a)).join('');
  permDraft[page] = permClean(page, next);
}
function togglePerm(page, a, on) {
  const cur = permDraft[page] || '';
  setPerm(page, on ? cur + a : a === 'v' ? '' : cur.replace(a, '')); keepScroll(drawPermissions);
}
function keepScroll(fn) { const m = document.getElementById('mainContent'), a = m.scrollTop, b = window.scrollY; fn(); m.scrollTop = a; window.scrollTo(0, b); }
function groupPerms(i, on) { HR_CATALOG[i][1].forEach(p => setPerm(p[0], on ? p[2] : '')); keepScroll(drawPermissions); }
function presetPerms(kind) { const d = defaultActs(users.find(x => x.id === permUser)); Object.values(HR_PAGES).forEach(p => setPerm(p[0], kind === 'all' ? p[2] : kind === 'none' ? '' : d[p[0]])); keepScroll(drawPermissions); }
const permDirtyOk = () => !Object.keys(HR_PAGES).some(k => (permDraft[k] || '') !== (permSaved[k] || '')) || confirm('فيه تعديلات لم تُحفظ. تكمّل من غير حفظ؟');
function pickPermUser(id) { if (permDirtyOk()) permUser = id; renderPermissions(document.getElementById('hrBody')); }
async function copyPerms(id) {
  if (!id) return; const r = await db.rpc('hr_perms_of', { p_user: id }); if (r.error) return showToast('خطأ: ' + r.error.message);
  Object.keys(HR_PAGES).forEach(k => setPerm(k, r.data[k] || '')); drawPermissions(); showToast('اتنسخت — راجعها واضغط حفظ');
}
async function savePerms() {
  const u = users.find(x => x.id === permUser), { data, error } = await db.rpc('hr_set_perms', { p_user: permUser, p_perms: permDraft });
  if (error) return showToast('خطأ: ' + error.message);
  permSaved = { ...data }; permDraft = { ...data }; keepScroll(drawPermissions); showToast(`تم حفظ صلاحيات ${u.name} ✓`);
}

/* ── الحضور والانصراف ── */
const ATT_STATUS = { present: 'حاضر', absent: 'غائب', leave: 'إجازة', holiday: 'عطلة رسمية' };
let attMode = 'day', attDate = '', attMonth = '', attRows = [], workHours = { start: '09:00', end: '17:00', grace: 15 };
const hm = t => String(t || '').slice(0, 5), toMin = t => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
const monthEnd = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
function attCalc(r) {
  const a = toMin(r.check_in), b = toMin(r.check_out), late = r.status === 'present' && a !== null ? Math.max(0, a - toMin(workHours.start)) : 0;
  return { late: late > (+workHours.grace || 0) ? late : 0, mins: a !== null && b !== null && b > a ? b - a : 0 };
}
async function fetchWorkHours() { const r = await db.from('hr_settings').select('value').eq('key', 'work').maybeSingle(); if (r.data) workHours = r.data.value; }
async function fetchAttendance(from, to, emp) {
  let q = db.from('hr_attendance_log').select('*').gte('work_date', from).lte('work_date', to).order('work_date'); if (emp) q = q.eq('employee_id', emp);
  const r = await q.limit(5000); if (r.error) { if (sqlMissing(r.error)) hrReady = false; else showToast('خطأ: ' + r.error.message); } return r.data || [];
}
async function renderAttendance(el) {
  attDate = attDate || cairoToday(); attMonth = attMonth || cairoToday().slice(0, 7);
  const day = attMode === 'day'; await fetchWorkHours();
  attRows = await fetchAttendance(day ? attDate : attMonth + '-01', day ? attDate : monthEnd(attMonth));
  const ed = pcan('hr-attendance', 'e'), dl = pcan('hr-attendance', 'd');
  const head = `<div class="panel"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
    <button class="${day ? 'btn-primary' : 'btn-ghost'} btn-sm" onclick="attMode='day';navigateTo('hr')">سجل يوم</button><button class="${day ? 'btn-ghost' : 'btn-primary'} btn-sm" onclick="attMode='month';navigateTo('hr')">ملخص شهر</button>
    ${day ? `<input type="date" value="${attDate}" style="width:auto" onchange="attDate=this.value;navigateTo('hr')">` : `<input type="month" value="${attMonth}" style="width:auto" onchange="attMonth=this.value;navigateTo('hr')"><button class="btn-gold btn-sm" onclick="exportAttendance()">📊 Excel</button>`}
    <span class="muted" style="margin-right:auto">مواعيد العمل: ${hm(workHours.start)} – ${hm(workHours.end)} · سماح ${workHours.grace} دقيقة</span>${ed ? '<button class="btn-ghost btn-sm" onclick="openWorkHours()">⚙ المواعيد</button>' : ''}</div></div>`;
  if (day) {
    const by = Object.fromEntries(attRows.map(r => [r.employee_id, r])), list = hrPeople();
    const n = s => attRows.filter(r => r.status === s).length;
    el.innerHTML = head + `<div class="stats" style="margin-top:14px"><div class="stat"><small>حاضر</small><div class="num" style="color:var(--green)">${n('present')}</div></div><div class="stat"><small>متأخر</small><div class="num" style="color:var(--red)">${attRows.filter(r => attCalc(r).late).length}</div></div><div class="stat"><small>غائب</small><div class="num">${n('absent')}</div></div><div class="stat"><small>إجازة / عطلة</small><div class="num">${n('leave') + n('holiday')}</div></div><div class="stat"><small>بدون تسجيل</small><div class="num">${list.filter(u => !by[u.id]).length}</div></div></div>
      <div class="panel">${vTable(['الموظف', 'الحالة', 'الحضور', 'الانصراف', 'التأخير', 'ساعات العمل', 'ملاحظات', ''], list.map(u => { const r = by[u.id] || {}, c = attCalc(r), off = !ed || hrSelf(u.id) ? 'disabled' : '';
        return `<tr data-emp="${esc(u.id)}"><td><b>${esc(u.name)}</b></td><td><select class="at-s" ${off}><option value="">بدون تسجيل</option>${Object.entries(ATT_STATUS).map(([k, l]) => `<option value="${k}" ${r.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
          <td><input type="time" class="at-i" value="${hm(r.check_in)}" ${off}></td><td><input type="time" class="at-o" value="${hm(r.check_out)}" ${off}></td><td>${c.late ? `<b style="color:var(--red)">${c.late} د</b>` : '—'}</td><td>${c.mins ? dwFmt(c.mins) : '—'}</td><td><input class="at-n" value="${esc(r.notes || '')}" ${off}></td>
          <td style="white-space:nowrap">${off ? '' : `<button class="btn-success btn-sm" onclick="saveAttendance(this)">حفظ</button>`}${r.id && dl && !hrSelf(u.id) ? ` <button class="btn-danger btn-sm" onclick="deleteAttendance('${esc(r.id)}')">🗑</button>` : ''}</td></tr>`; }), '')}
        <p class="muted" style="margin-top:8px">اليوم اللي مالوش تسجيل مش بيتحسب غياب. الغياب بيتخصم من المرتب لما تختار له "غائب".</p></div>`;
    return;
  }
  el.innerHTML = head + `<div class="panel" style="margin-top:14px">${vTable(['الموظف', 'أيام الحضور', 'أيام التأخير', 'إجمالي التأخير', 'ساعات العمل', 'غياب', 'إجازة', 'عطلة رسمية'], attSummary().map(s => `<tr><td><b>${esc(s.name)}</b></td><td>${s.present}</td><td>${s.lateDays}</td><td>${s.late ? dwFmt(s.late) : '—'}</td><td>${dwFmt(s.mins)}</td><td>${s.absent}</td><td>${s.leave}</td><td>${s.holiday}</td></tr>`), 'لا توجد بيانات')}</div>`;
}
function attSummary() {
  return hrPeople().map(u => { const o = { name: u.name, present: 0, absent: 0, leave: 0, holiday: 0, late: 0, lateDays: 0, mins: 0 };
    attRows.filter(r => r.employee_id === u.id).forEach(r => { const c = attCalc(r); o[r.status]++; o.late += c.late; if (c.late) o.lateDays++; o.mins += c.mins; }); return o; });
}
function exportAttendance() { exportRowsExcel('الحضور_' + attMonth, ['الموظف', 'حضور', 'أيام التأخير', 'دقائق التأخير', 'ساعات العمل', 'غياب', 'إجازة', 'عطلة'], attSummary().map(s => [s.name, s.present, s.lateDays, s.late, Math.round(s.mins / 6) / 10, s.absent, s.leave, s.holiday])); }
async function saveAttendance(btn) {
  const tr = btn.closest('tr'), id = tr.dataset.emp, u = users.find(x => x.id === id), g = c => tr.querySelector(c).value;
  let status = g('.at-s'); const ci = g('.at-i'), co = g('.at-o');
  if (!status && ci) status = 'present';
  if (!status) return showToast('اختر الحالة');
  if (status === 'present' && !ci) return showToast('اكتب وقت الحضور');
  if (ci && co && toMin(co) <= toMin(ci)) return showToast('وقت الانصراف لازم يكون بعد الحضور');
  const p = status === 'present', old = attRows.find(r => r.employee_id === id), row = { employee_id: id, employee_name: u.name, work_date: attDate, status, check_in: p ? ci : null, check_out: p && co ? co : null, notes: g('.at-n').trim(), source: 'manual', created_by: currentUser.name, updated_at: new Date().toISOString() };
  btn.disabled = true;
  const { error } = old ? await db.from('hr_attendance_log').update(row).eq('id', old.id) : await db.from('hr_attendance_log').insert(row);
  btn.disabled = false; if (error) return showToast('خطأ: ' + error.message);
  showToast(`تم حفظ حضور ${u.name} ✓`); attRows = await fetchAttendance(attDate, attDate); 
  const r = attRows.find(x => x.employee_id === id), c = attCalc(r); tr.children[4].innerHTML = c.late ? `<b style="color:var(--red)">${c.late} د</b>` : '—'; tr.children[5].textContent = c.mins ? dwFmt(c.mins) : '—'; tr.querySelector('.at-s').value = r.status;
  tr.querySelector('.at-i').value = hm(r.check_in); tr.querySelector('.at-o').value = hm(r.check_out);
}
async function deleteAttendance(id) { if (!confirm('حذف تسجيل اليوم ده؟')) return; const { error } = await db.from('hr_attendance_log').delete().eq('id', id); if (error) return showToast('خطأ: ' + error.message); navigateTo('hr'); }
function openWorkHours() {
  openVModal('whForm', '⚙ مواعيد العمل', `<div class="grid2"><div class="form-group"><label>بداية العمل</label><input type="time" id="whS" value="${hm(workHours.start)}"></div><div class="form-group"><label>نهاية العمل</label><input type="time" id="whE" value="${hm(workHours.end)}"></div></div>
    <div class="form-group"><label>فترة السماح (دقيقة)</label><input type="number" min="0" id="whG" value="${esc(workHours.grace)}"></div><button class="btn-primary" onclick="saveWorkHours()">حفظ</button>`, 420);
}
async function saveWorkHours() {
  const value = { start: document.getElementById('whS').value, end: document.getElementById('whE').value, grace: Math.max(0, parseInt(document.getElementById('whG').value) || 0) };
  if (!value.start || !value.end) return showToast('اكتب المواعيد');
  const { error } = await db.from('hr_settings').update({ value }).eq('key', 'work'); if (error) return showToast('خطأ: ' + error.message);
  document.getElementById('whForm').remove(); showToast('تم الحفظ ✓'); navigateTo('hr');
}
async function renderMyAttendance(el) {
  const today = cairoToday(); attMonth = attMonth || today.slice(0, 7); await fetchWorkHours();
  const rows = await fetchAttendance(attMonth + '-01', monthEnd(attMonth), currentUser.id), t = (await fetchAttendance(today, today, currentUser.id))[0], acting = isActing();
  el.innerHTML = `<div class="section-title"><span class="accent">🕘</span> حضوري وانصرافي</div>${hrNotice()}
    <div class="panel" style="text-align:center"><p class="muted">${today} · مواعيد العمل ${hm(workHours.start)} – ${hm(workHours.end)}</p>
      <p style="margin:12px 0;font-size:16px">${!t ? 'لم تسجّل حضورك اليوم' : t.status !== 'present' ? `اليوم: <b>${ATT_STATUS[t.status]}</b>` : `الحضور: <b>${hm(t.check_in)}</b>${t.check_out ? ` · الانصراف: <b>${hm(t.check_out)}</b>` : ''}`}</p>
      ${acting ? '<p class="muted">تسجيل الحضور من حساب الموظف نفسه فقط</p>' : !t ? `<button class="btn-success" style="padding:14px 40px;font-size:17px" onclick="punch('in',this)">تسجيل حضور</button>` : t.status === 'present' && !t.check_out ? `<button class="btn-primary" style="padding:14px 40px;font-size:17px" onclick="punch('out',this)">تسجيل انصراف</button>` : ''}</div>
    <div class="panel" style="margin-top:14px"><div style="display:flex;align-items:center;gap:10px;margin-bottom:12px"><h2 style="margin:0">سجل الشهر</h2><input type="month" value="${attMonth}" style="width:auto;margin-right:auto" onchange="attMonth=this.value;navigateTo('my-attendance')"></div>
      ${vTable(['التاريخ', 'الحالة', 'الحضور', 'الانصراف', 'التأخير', 'ساعات العمل', 'ملاحظات'], rows.slice().reverse().map(r => { const c = attCalc(r); return `<tr><td>${esc(r.work_date)}</td><td>${ATT_STATUS[r.status]}</td><td>${hm(r.check_in) || '—'}</td><td>${hm(r.check_out) || '—'}</td><td>${c.late ? c.late + ' د' : '—'}</td><td>${c.mins ? dwFmt(c.mins) : '—'}</td><td>${esc(r.notes || '')}</td></tr>`; }), 'لا توجد تسجيلات في الشهر ده')}</div>`;
}
async function punch(kind, btn) {
  if (isActing()) return; if (kind === 'out' && !confirm('تسجيل الانصراف دلوقتي؟ مش هتقدر تعدّله بعدها.')) return;
  btn.disabled = true; const { data, error } = await db.rpc('hr_punch', { p_kind: kind }); btn.disabled = false;
  if (error) return showToast(error.message);
  showToast(kind === 'in' ? `تم تسجيل حضورك ${hm(data?.check_in)} ✓` : `تم تسجيل انصرافك ${hm(data?.check_out)} ✓`); navigateTo('my-attendance');
}

/* ── المرتبات ── */
const PAY_STATUS = { draft: ['مسودة', 'p-wait'], approved: ['معتمد', 'p-work'], paid: ['تم الصرف', 'p-done'] };
let payMonth = '', payRows = [], salaries = [];
async function renderPayroll(el) {
  payMonth = payMonth || cairoToday().slice(0, 7);
  const [s, p] = await Promise.all([db.from('hr_pay_rates').select('*'), db.from('hr_payslips').select('*').eq('month', payMonth).order('employee_name')]);
  salaries = s.data || []; payRows = p.data || [];
  const ed = pcan('hr-payroll', 'e'), dl = pcan('hr-payroll', 'd'), by = Object.fromEntries(salaries.map(x => [x.employee_id, x])), sum = k => payRows.reduce((a, r) => a + Number(r[k] || 0), 0);
  el.innerHTML = `<div class="panel"><h2>المرتب الشهري لكل موظف</h2>${vTable(['الموظف', 'التصنيف', 'الأساسي', 'البدلات', 'الإجمالي', ...(ed ? [''] : [])], hrPeople().map(u => { const x = by[u.id] || {}, off = !ed || hrSelf(u.id) ? 'disabled' : '';
      return `<tr data-emp="${esc(u.id)}"><td><b>${esc(u.name)}</b></td><td>${roleLabel(u)}</td><td><input type="number" min="0" step="0.01" class="sl-b" value="${esc(x.base ?? '')}" placeholder="0" ${off}></td><td><input type="number" min="0" step="0.01" class="sl-a" value="${esc(x.allowances ?? '')}" placeholder="0" ${off}></td><td>${fmtMoney(Number(x.base || 0) + Number(x.allowances || 0))}</td>${ed ? `<td>${off ? '' : '<button class="btn-success btn-sm" onclick="saveSalary(this)">حفظ</button>'}</td>` : ''}</tr>`; }), '')}</div>
    <div class="panel" style="margin-top:14px"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px"><h2 style="margin:0">كشف مرتبات شهر</h2><input type="month" value="${payMonth}" style="width:auto" onchange="payMonth=this.value;navigateTo('hr')">
        <span style="margin-right:auto;display:flex;gap:6px;flex-wrap:wrap">${ed ? '<button class="btn-gold btn-sm" onclick="generatePayroll()">⚙ إعداد / إعادة حساب المسودات</button>' : ''}${payRows.length ? '<button class="btn-ghost btn-sm" onclick="exportPayroll()">📊 Excel</button><button class="btn-ghost btn-sm" onclick="printPayroll()">🖨 طباعة</button>' : ''}</span></div>
      ${vTable(['الموظف', 'الأساسي', 'البدلات', 'المكافآت', 'خصم الغياب', 'خصومات أخرى', 'الصافي', 'الحالة', ''], payRows.map(r => `<tr><td><b>${esc(r.employee_name)}</b>${r.notes ? `<div class="muted">${esc(r.notes)}</div>` : ''}</td><td>${fmtMoney(r.base)}</td><td>${fmtMoney(r.allowances)}</td><td class="custody-amt-in">${fmtMoney(r.bonus)}</td><td class="custody-amt-out">${fmtMoney(r.absence_deduction)}${r.absence_days ? `<div class="muted">${r.absence_days} يوم</div>` : ''}</td><td class="custody-amt-out">${fmtMoney(r.other_deductions)}</td><td><b>${fmtMoney(r.net)}</b></td><td><span class="pill ${PAY_STATUS[r.status][1]}">${PAY_STATUS[r.status][0]}</span></td>
        <td style="white-space:nowrap">${!ed || hrSelf(r.employee_id) ? '' : r.status === 'draft' ? `<button class="btn-ghost btn-sm" onclick="openPayrollForm('${esc(r.id)}')">✏️ تعديل</button> <button class="btn-success btn-sm" onclick="setPayroll('${esc(r.id)}','approved')">✓ اعتماد</button>` : r.status === 'approved' ? `<button class="btn-primary btn-sm" onclick="setPayroll('${esc(r.id)}','paid')">تم الصرف</button>` : ''}${isGM() && r.status !== 'draft' ? ` <button class="btn-ghost btn-sm" onclick="setPayroll('${esc(r.id)}','${r.status === 'paid' ? 'approved' : 'draft'}')">↩ رجوع</button>` : ''}${dl && r.status === 'draft' && !hrSelf(r.employee_id) ? ` <button class="btn-danger btn-sm" onclick="deletePayroll('${esc(r.id)}')">🗑</button>` : ''}</td></tr>`)
        .concat(payRows.length ? [`<tr class="stages-total"><td>الإجمالي</td><td>${fmtMoney(sum('base'))}</td><td>${fmtMoney(sum('allowances'))}</td><td>${fmtMoney(sum('bonus'))}</td><td>${fmtMoney(sum('absence_deduction'))}</td><td>${fmtMoney(sum('other_deductions'))}</td><td>${fmtMoney(sum('net'))}</td><td colspan="2"></td></tr>`] : []), 'اكتب المرتبات فوق، وبعدها اضغط "إعداد المسودات"')}
      <p class="muted" style="margin-top:8px">الصافي = الأساسي + البدلات + المكافآت المعتمدة − خصم الغياب (الأساسي ÷ 30 لكل يوم) − الخصومات الأخرى. التأخير بيظهر في الحضور ومش بيتخصم تلقائياً. "تم الصرف" تسجيل فقط، ومش بيحوّل فلوس.</p></div>`;
}
async function saveSalary(btn) {
  const tr = btn.closest('tr'), id = tr.dataset.emp, row = { employee_id: id, base: toAmount(tr.querySelector('.sl-b').value), allowances: toAmount(tr.querySelector('.sl-a').value), updated_by: currentUser.name, updated_at: new Date().toISOString() };
  const { error } = salaries.some(x => x.employee_id === id) ? await db.from('hr_pay_rates').update(row).eq('employee_id', id) : await db.from('hr_pay_rates').insert(row);
  if (error) return showToast('خطأ: ' + error.message);
  salaries = salaries.filter(x => x.employee_id !== id).concat(row); tr.children[4].textContent = fmtMoney(row.base + row.allowances); showToast('تم حفظ المرتب ✓ — المسودات الموجودة بتتغيّر من "تعديل"');
}
async function generatePayroll() {
  const { data, error } = await db.rpc('hr_generate_payroll', { p_month: payMonth }); if (error) return showToast('خطأ: ' + error.message);
  showToast(data ? `تم إعداد ${data} مسودة ✓` : 'تم تحديث الغياب والمكافآت في المسودات ✓'); navigateTo('hr');
}
function openPayrollForm(id) {
  const r = payRows.find(x => x.id === id); if (!r) return; const f = (i, l, v) => `<div class="form-group"><label>${l}</label><input type="number" min="0" step="0.01" id="${i}" value="${esc(v)}"></div>`;
  openVModal('payForm', `✏️ مرتب ${esc(r.employee_name)} — ${esc(r.month)}`, `<div class="grid2" style="gap:10px">${f('pyB', 'الأساسي', r.base)}${f('pyA', 'البدلات', r.allowances)}${f('pyX', `خصم الغياب (${r.absence_days} يوم)`, r.absence_deduction)}${f('pyO', 'خصومات أخرى', r.other_deductions)}</div>
    <p class="muted">المكافآت المعتمدة: ${fmtMoney(r.bonus)} ج.م (من مكافآت الإنجاز الفعال)</p><div class="form-group"><label>ملاحظات</label><textarea id="pyN">${esc(r.notes)}</textarea></div><button class="btn-primary" onclick="savePayroll('${esc(id)}')">حفظ</button>`, 520);
}
async function savePayroll(id) {
  const a = i => toAmount(document.getElementById(i).value), { error } = await db.from('hr_payslips').update({ base: a('pyB'), allowances: a('pyA'), absence_deduction: a('pyX'), other_deductions: a('pyO'), notes: document.getElementById('pyN').value.trim() }).eq('id', id);
  if (error) return showToast('خطأ: ' + error.message); document.getElementById('payForm').remove(); showToast('تم الحفظ ✓'); navigateTo('hr');
}
async function setPayroll(id, status) {
  const r = payRows.find(x => x.id === id); if (status === 'paid' && !confirm(`تأكيد إن مرتب ${r.employee_name} (${fmtMoney(r.net)} ج.م) اتصرف فعلاً؟`)) return;
  const { error } = await db.from('hr_payslips').update({ status }).eq('id', id); if (error) return showToast('خطأ: ' + error.message);
  showToast('تم ✓'); navigateTo('hr');
}
async function deletePayroll(id) { if (!confirm('حذف مسودة المرتب؟')) return; const { error } = await db.from('hr_payslips').delete().eq('id', id); if (error) return showToast('خطأ: ' + error.message); navigateTo('hr'); }
const PAY_HEAD = ['الموظف', 'الأساسي', 'البدلات', 'المكافآت', 'خصم الغياب', 'خصومات أخرى', 'الصافي', 'الحالة'], payCells = r => [r.employee_name, Number(r.base), Number(r.allowances), Number(r.bonus), Number(r.absence_deduction), Number(r.other_deductions), Number(r.net), PAY_STATUS[r.status][0]];
function exportPayroll() { exportRowsExcel('مرتبات_' + payMonth, PAY_HEAD, payRows.map(payCells)); }
function printPayroll() { printFinancial('كشف مرتبات ' + payMonth, vTable(PAY_HEAD, payRows.map(r => `<tr>${payCells(r).map(v => `<td>${typeof v === 'number' ? fmtMoney(v) : esc(v)}</td>`).join('')}</tr>`), '')); }
async function renderMyPayroll(el) {
  const r = await db.from('hr_payslips').select('*').eq('employee_id', currentUser.id).neq('status', 'draft').order('month', { ascending: false });
  el.innerHTML = `<div class="section-title"><span class="accent">💵</span> مرتبي</div>${hrNotice()}<div class="panel">${vTable(['الشهر', ...PAY_HEAD.slice(1)], (r.data || []).map(x => `<tr><td><b>${esc(x.month)}</b></td>${payCells(x).slice(1).map(v => `<td>${typeof v === 'number' ? fmtMoney(v) : esc(v)}</td>`).join('')}</tr>`), 'لا توجد مرتبات معتمدة بعد')}</div>`;
}
