/* ═══════════════════ APPROVALS ═══════════════════ */
function renderApprovals(el) {
  const pending = users.filter(u => u.status === 'pending');
  const rejected = users.filter(u => u.status === 'rejected');
  el.innerHTML = `
    <div class="panel">
      <h2><span class="icon">🔔</span> بانتظار الموافقة (${pending.length})</h2>
      ${pending.length ? `<div class="tablewrap"><table><thead><tr><th>الاسم</th><th>البريد</th><th>الهاتف</th><th>تاريخ التسجيل</th><th>إجراء</th></tr></thead>
      <tbody>${pending.map(u => `<tr>
        <td><b>${esc(u.name)}</b></td><td>${esc(u.email)}</td><td>${esc(u.phone || '—')}</td><td>${esc(u.created_at)}</td>
        <td>${pcan('hr-approvals', 'e') ? `<button class="btn-success btn-sm" onclick="approveUser('${u.id}')">قبول ✓</button>
        <button class="btn-danger btn-sm" onclick="rejectUser('${u.id}')">رفض ✗</button>` : ''}</td>
      </tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد طلبات معلقة حالياً 🎉</div>'}
    </div>
    ${rejected.length ? `<div class="panel">
      <h2>الطلبات المرفوضة (${rejected.length})</h2>
      <div class="tablewrap"><table><thead><tr><th>الاسم</th><th>البريد</th><th>التاريخ</th><th>إجراء</th></tr></thead>
      <tbody>${rejected.map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${esc(u.created_at)}</td>
        <td>${pcan('hr-approvals', 'e') ? `<button class="btn-success btn-sm" onclick="approveUser('${u.id}')">قبول</button>` : ''}
        ${pcan('hr-approvals', 'd') ? `<button class="btn-danger btn-sm" onclick="deleteUser('${u.id}')">حذف</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
    </div>` : ''}`;
}

async function approveUser(id) {
  if (!pcan('hr-approvals', 'e')) return denied();
  const u = users.find(x => x.id === id);
  const { error } = await db.from('app_users').update({ status: 'approved' }).eq('id', id);
  if (error) return showToast('خطأ: ' + error.message);
  showToast('تم قبول الموظف ✓');
  await logActivity('user', 'قبول طلب تسجيل موظف', u ? `${u.name} (${u.email})` : id);
  await fetchUsers(); buildSidebar(); navigateTo(currentView);
}

async function rejectUser(id) {
  if (!pcan('hr-approvals', 'e')) return denied();
  const u = users.find(x => x.id === id);
  if (!u || !confirm(`هل تريد رفض طلب "${u.name}"؟`)) return;
  const { error } = await db.from('app_users').update({ status: 'rejected' }).eq('id', id);
  if (error) return showToast('خطأ: ' + error.message);
  showToast('تم رفض الطلب');
  await logActivity('user', 'رفض طلب تسجيل موظف', `${u.name} (${u.email})`);
  await fetchUsers(); buildSidebar(); navigateTo(currentView);
}

async function deleteUser(id) {
  if (!pcan('hr-approvals', 'd')) return denied();
  const u = users.find(x => x.id === id);
  if (!confirm('هل تريد حذف هذا المستخدم نهائياً؟')) return;
  const { error } = await db.from('app_users').delete().eq('id', id);
  if (error) return showToast('خطأ: ' + error.message);
  showToast('تم الحذف');
  await logActivity('user', 'حذف مستخدم', u ? `${u.name} (${u.email})` : id);
  await fetchUsers(); buildSidebar(); navigateTo(currentView);
}
