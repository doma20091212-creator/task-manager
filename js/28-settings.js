/* ═══════════════════ SETTINGS & EXPORTS ═══════════════════ */
function renderSettings(el) {
  el.innerHTML = `
    <div class="section-title"><span class="accent">⚙️</span> الإعدادات</div>
    <div class="grid2">
      ${pcan('export') ? `<div class="panel">
        <h2><span class="icon">💾</span> تصدير البيانات</h2>
        <p class="muted" style="margin-bottom:12px">يتم جلب أحدث البيانات مباشرة من قاعدة البيانات عند التصدير</p>
        <div class="actions">
          <button class="btn-gold" onclick="exportExcel()">📊 تصدير إلى Excel (.xlsx)</button>
          <button class="btn-primary" onclick="exportPDF()">📄 تصدير إلى PDF (.pdf)</button>
          <button class="btn-ghost" onclick="exportJSON()">تصدير JSON (نسخة احتياطية)</button>
        </div>
      </div>` : ''}
      <div class="panel">
        <h2><span class="icon">🔐</span> تغيير كلمة المرور</h2>
        <div class="form-group"><label>كلمة المرور الحالية</label><input type="password" id="oldPass"></div>
        <div class="form-group"><label>كلمة المرور الجديدة</label><input type="password" id="newPass"></div>
        <button class="btn-primary" onclick="changePassword()">تحديث كلمة المرور</button>
      </div>
    </div>
    <div class="panel" style="margin-top:16px">
      <h2><span class="icon">☁️</span> حالة قاعدة البيانات</h2>
      <p style="font-size:13px">متصل بـ Supabase <span class="sync-dot online"></span></p>
      <p class="muted" style="margin-top:4px">ترقيم الإجراءات التسلسلي: ${hasProcedureNoColumn ? 'مُفعّل على قاعدة البيانات ✓' : 'بانتظار تطبيق تحديث SQL في Supabase'} | جدول المراحل: ${hasStagesColumn ? 'عمود مخصص ✓' : 'وضع التوافق التلقائي ✓'}</p>
    </div>`;
}

async function changePassword() {
  const old = document.getElementById('oldPass').value;
  const newP = document.getElementById('newPass').value;
  if (!old || !newP) return alert('يرجى ملء جميع الحقول');
  if (newP.length < 6) return alert('كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل');

  if (isActing()) return alert('ارجع لحسابك الأول عشان تغيّر كلمة المرور');
  const { data, error } = await db.rpc('app_change_password', { p_old: old, p_new: newP });
  if (error) return showToast('خطأ: ' + error.message);
  if (!data) return alert('كلمة المرور الحالية غير صحيحة');
  showToast('تم تحديث كلمة المرور بنجاح ✓');
}

async function exportJSON() {
  if (!pcan('export')) return denied();
  await fetchAll();
  const blob = new Blob([JSON.stringify({ tasks, users }, null, 2)], { type: 'application/json' });
  download(blob, 'haa_backup_' + todayStr() + '.json');
  showToast('تم تصدير النسخة الاحتياطية JSON ✓');
}

function formatStagesText(t) {
  const st = getTaskStages(t);
  if (!st.length) return '';
  return st.map((s, i) =>
    `${i + 1}) [${s.date || '—'}] ${s.action || ''}${s.documents ? ' | المستندات: ' + s.documents : ''}${s.notes ? ' | ملاحظات: ' + s.notes : ''}${toAmount(s.expense_amount) ? ' | مصروف: ' + (s.expense_type || '') + ' ' + fmtMoney(s.expense_amount) : ''}${toAmount(s.fee_amount) ? ' | رسوم: ' + (s.fee_type || '') + ' ' + fmtMoney(s.fee_amount) : ''}`
  ).join('\n');
}

async function exportExcel() {
  if (!pcan('export')) return denied();
  showToast('جاري تجهيز ملف Excel...');
  await fetchTasks();
  const headers = [
    'رقم الإجراء', 'العميل / الشركة', 'القسم / نوع الخدمة', 'الإجراء / المهمة',
    'المحاسب المسؤول', 'المراجع', 'تاريخ الإضافة', 'تاريخ الاستحقاق', 'الأولوية',
    'الحالة', 'تاريخ الإنجاز', 'ملاحظات', 'مراحل الإجراء والمستندات'
  ];
  const rows = tasks.map(t => [
    getProcedureNo(t),
    t.client || '',
    t.category || '',
    t.title || '',
    t.assignee || '',
    t.reviewer || '',
    t.created_date || '',
    t.due_date || '',
    t.priority || '',
    t.status || '',
    t.completed_date || '',
    getCleanNotes(t),
    formatStagesText(t)
  ]);

  if (typeof XLSX === 'undefined') {
    const csv = '\ufeff' + [headers, ...rows].map(r => r.map(x => '"' + String(x ?? '').replace(/"/g, '""') + '"').join(',')).join('\r\n');
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'office_tasks_' + todayStr() + '.csv');
    return showToast('تعذر تحميل مكتبة Excel — تم التصدير بصيغة CSV');
  }

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  ws['!views'] = [{ rightToLeft: true }];
  ws['!cols'] = [
    { wch: 15 }, { wch: 24 }, { wch: 22 }, { wch: 30 },
    { wch: 18 }, { wch: 18 }, { wch: 13 }, { wch: 13 }, { wch: 10 },
    { wch: 16 }, { wch: 13 }, { wch: 28 }, { wch: 48 }
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'سجل المهام');
  XLSX.writeFile(wb, `office_tasks_${todayStr()}.xlsx`);
  showToast('تم تصدير ملف Excel (.xlsx) بنجاح ✓');
}

async function exportPDF() {
  if (!pcan('export')) return denied();
  showToast('جاري تجهيز التقرير للطباعة / PDF...');
  await fetchTasks();
  const area = document.getElementById('pdfPrintArea');
  const rowsHtml = tasks.map(t => {
    const cleanNotes = getCleanNotes(t);
    const stagesText = formatStagesText(t);
    const details = [cleanNotes, stagesText].filter(Boolean).join('\n──────────\n');
    return `<tr>
      <td><b>${esc(getProcedureNo(t))}</b></td>
      <td><b>${esc(t.client)}</b><br><span style="color:#666;font-size:9.5px">${esc(t.category || '—')}</span></td>
      <td>${esc(t.title)}</td>
      <td>${peopleCell(t)}</td>
      <td>${esc(t.created_date || '—')}</td>
      <td>${esc(t.due_date || '—')}</td>
      <td>${esc(t.priority || '—')}</td>
      <td>${esc(t.status || '—')}${t.completed_date ? `<br><span style="color:#1e8c56;font-size:9px">${esc(t.completed_date)}</span>` : ''}</td>
      <td>${esc(details || '—')}</td>
    </tr>`;
  }).join('');

  area.innerHTML = `
    <div class="pdf-header">
      <div>
        <h1>Hamada Ahmed Ali — سجل المهام والإجراءات</h1>
        <div class="sub">ACCOUNTING, AUDITING AND TAXATION</div>
      </div>
      <div class="meta">
        <div>تاريخ التقرير: ${todayStr()}</div>
        <div>إجمالي الإجراءات: ${tasks.length}</div>
      </div>
    </div>
    <div class="tablewrap">
      <table>
        <colgroup>
          <col style="width:9%">
          <col style="width:13%">
          <col style="width:14%">
          <col style="width:9%">
          <col style="width:7.5%">
          <col style="width:7.5%">
          <col style="width:6%">
          <col style="width:9%">
          <col style="width:25%">
        </colgroup>
        <thead>
          <tr>
            <th>رقم الإجراء</th>
            <th>العميل / القسم</th>
            <th>الإجراء / المهمة</th>
            <th>الموظف</th>
            <th>الإضافة</th>
            <th>الاستحقاق</th>
            <th>الأولوية</th>
            <th>الحالة / الإنجاز</th>
            <th>ملاحظات ومراحل الإجراء</th>
          </tr>
        </thead>
        <tbody>${rowsHtml || '<tr><td colspan="9" class="empty">لا توجد مهام مسجلة</td></tr>'}</tbody>
      </table>
    </div>`;

  document.body.classList.add('printing-report');
  const cleanup = () => document.body.classList.remove('printing-report');
  window.addEventListener('afterprint', cleanup, { once: true });
  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1000);
  }, 150);
}

function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href); }
