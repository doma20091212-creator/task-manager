/* ═══════════════════ ADMIN DASHBOARD ═══════════════════ */
function renderAdminDashboard(el) {
  const open = tasks.filter(isOpen);
  const done = tasks.filter(t => t.status === 'مكتمل');
  const late = open.filter(isLate);
  const todayTasks = open.filter(t => t.due_date === todayStr());
  const waiting = open.filter(t => t.status === 'بانتظار مستندات');
  const pending = users.filter(u => u.status === 'pending');
  const approved = users.filter(u => u.status === 'approved' && u.role === 'worker');

  el.innerHTML = `
    <div class="section-title"><span class="accent">📊</span> الرئيسية <span class="sync-dot online" title="متصل — تحديث تلقائي"></span></div>
    <div class="stats">
      <div class="stat"><small>المهام المفتوحة</small><div class="num">${open.length}</div></div>
      <div class="stat"><small>مستحقة اليوم</small><div class="num">${todayTasks.length}</div></div>
      <div class="stat"><small>مهام متأخرة</small><div class="num" style="color:var(--red)">${late.length}</div></div>
      <div class="stat"><small>بانتظار مستندات</small><div class="num">${waiting.length}</div></div>
      <div class="stat"><small>تم إنجازها</small><div class="num" style="color:var(--green)">${done.length}</div></div>
      <div class="stat"><small>الموظفين النشطين</small><div class="num">${approved.length}</div></div>
    </div>
    <div id="gmAlerts"></div>
    ${pending.length > 0 && pcan('hr-approvals', 'e') ? `<div class="panel" style="border-right:4px solid var(--gold)">
      <h2><span class="icon">🔔</span> طلبات تسجيل بانتظار الموافقة (${pending.length})</h2>
      <div class="tablewrap"><table><thead><tr><th>الاسم</th><th>البريد</th><th>الهاتف</th><th>التاريخ</th><th>إجراء</th></tr></thead>
      <tbody>${pending.map(u => `<tr>
        <td><b>${esc(u.name)}</b></td><td>${esc(u.email)}</td><td>${esc(u.phone || '—')}</td><td>${esc(u.created_at)}</td>
        <td><button class="btn-success btn-sm" onclick="approveUser('${u.id}')">قبول ✓</button>
        <button class="btn-danger btn-sm" onclick="rejectUser('${u.id}')">رفض ✗</button></td>
      </tr>`).join('')}</tbody></table></div></div>` : ''}
    <div class="grid2">
      <div class="panel"><h2><span class="icon">👤</span> المهام حسب الموظف</h2>${renderByEmployee()}</div>
      <div class="panel"><h2><span class="icon">📂</span> المهام حسب القسم</h2>${renderByCategory()}</div>
    </div>
    <div class="panel"><h2><span class="icon">⏰</span> أقرب المواعيد النهائية</h2>${renderUpcoming()}</div>`;
  drawGmAlerts();
}

function renderByEmployee() {
  const approved = users.filter(u => u.status === 'approved' && u.role !== 'admin');
  if (!approved.length) return '<div class="muted">لا يوجد موظفون حالياً</div>';
  return approved.map(u => {
    const openC = tasks.filter(t => t.assignee === u.name && t.status !== 'مكتمل').length;
    const doneC = tasks.filter(t => t.assignee === u.name && t.status === 'مكتمل').length;
    return `<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--line)">
      <div style="width:32px;height:32px;border-radius:50%;background:var(--navy);color:var(--gold);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px">${u.name.charAt(0)}</div>
      <div style="flex:1"><b>${esc(u.name)}</b><div class="muted">مفتوحة: ${openC} | منتهية: ${doneC}</div></div></div>`;
  }).join('');
}

function renderByCategory() {
  const cats = [...new Set(tasks.map(t => t.category).filter(Boolean))];
  if (!cats.length) return '<div class="muted">لا توجد بيانات بعد</div>';
  return cats.map(c => {
    const o = tasks.filter(t => t.category === c && t.status !== 'مكتمل').length;
    const d = tasks.filter(t => t.category === c && t.status === 'مكتمل').length;
    return `<div style="padding:8px 0;border-bottom:1px solid var(--line)"><b>${esc(c)}</b><span class="muted" style="margin-right:8px">${o} مفتوحة / ${d} منتهية</span></div>`;
  }).join('');
}

function renderUpcoming() {
  const open = tasks.filter(t => t.status !== 'مكتمل' && t.due_date).sort((a, b) => a.due_date.localeCompare(b.due_date)).slice(0, 8);
  if (!open.length) return '<div class="empty">لا توجد مواعيد مسجلة</div>';
  return `<div class="tablewrap"><table><thead><tr><th>رقم الإجراء</th><th>العميل</th><th>الإجراء</th><th>الموظف</th><th>الاستحقاق</th><th>الحالة</th><th>المراحل</th></tr></thead>
    <tbody>${open.map(t => `<tr><td><span class="muted">${esc(getProcedureNo(t))}</span></td><td>${esc(t.client)}</td><td>${esc(t.title)}</td><td>${esc(t.assignee)}</td>
    <td>${esc(t.due_date)}${isLate(t) ? ' <span class="pill p-late">متأخرة</span>' : ''}</td>
    <td><span class="pill ${statusClass(t)}">${esc(t.status)}</span></td>
    <td>${stagesBtn(t)}</td></tr>`).join('')}</tbody></table></div>`;
}
