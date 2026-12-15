/* ═══════════════════ مسودات الفواتير التلقائية: مراجعة وتعديل قبل التأكيد ═══════════════════ */
let draftInvoices = [], draftMonth = '';
function draftsPanel() {
  const old = draftInvoices.filter(i => (i.period_key || '') < AUTO_INVOICE_START), cur = draftInvoices.filter(i => (i.period_key || '') >= AUTO_INVOICE_START), months = [...new Set(cur.map(i => i.period_key))].sort();
  if (draftMonth && !months.includes(draftMonth)) draftMonth = '';
  const list = cur.filter(i => !draftMonth || i.period_key === draftMonth);
  return `${old.length ? `<div class="panel" style="border-right:4px solid var(--gold);margin-bottom:14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span><b>${old.length} مسودة قديمة</b> لفترات قبل 1/1/2027، مش محسوبة في أي رقم.</span><button class="btn-ghost btn-sm" style="margin-right:auto" onclick="cancelOldDrafts()">إلغاء المسودات القديمة</button></div>` : ''}
    <div class="panel" style="margin-bottom:14px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px"><h2 style="margin:0">⏳ فواتير تلقائية بانتظار التأكيد (${cur.length})</h2>
      ${months.length > 1 ? `<select style="width:auto" onchange="draftMonth=this.value;renderInvoicesTab()"><option value="">كل الشهور</option>${months.map(m => `<option ${m === draftMonth ? 'selected' : ''}>${m}</option>`).join('')}</select>` : ''}
      ${list.length ? `<button class="btn-success btn-sm" style="margin-right:auto" onclick="confirmDrafts()">✓ تأكيد وإصدار المحدد</button>` : ''}</div>
      ${list.length ? `<div class="tablewrap"><table><thead><tr><th style="width:40px"><input type="checkbox" aria-label="تحديد الكل" onchange="document.querySelectorAll('.dr-c').forEach(c=>c.checked=this.checked)"></th><th>العميل</th><th>الفترة</th><th>البنود</th><th>الإجمالي</th><th>إجراء</th></tr></thead><tbody>${list.map(i => `<tr><td><input type="checkbox" class="dr-c" value="${esc(i.id)}" aria-label="تحديد فاتورة ${esc(i.client_name)}"></td><td style="text-align:right"><b>${esc(i.client_name)}</b></td><td>${esc(i.period_label)}</td><td style="text-align:right">${(i.items || []).map(x => `${esc(x.description)}: ${fmtMoney(x.amount)}`).join('<br>')}</td><td><b>${fmtMoney(i.total)}</b></td>
        <td style="white-space:nowrap"><button class="btn-gold btn-sm" onclick="openDraft('${esc(i.id)}')">✏️ تعديل</button> <button class="btn-success btn-sm" onclick="confirmDrafts(['${esc(i.id)}'])">✓ تأكيد</button> <button class="btn-danger btn-sm" onclick="rejectDraft('${esc(i.id)}')">رفض</button></td></tr>`).join('')}</tbody></table></div>`
      : `<p class="muted">الفواتير بتتجهّز تلقائياً أول كل شهر من 1/1/2027 حسب خطة أتعاب كل عميل، وبتستنى تأكيدك هنا قبل ما تصدر.</p>`}</div>`;
}
async function reloadInvoices() { await fetchBilling(); renderInvoicesTab(); refreshGmAlerts(); }
async function confirmDrafts(ids) {
  ids = ids || [...document.querySelectorAll('.dr-c:checked')].map(c => c.value); if (!ids.length) return showToast('حدّد فاتورة واحدة على الأقل');
  const sum = draftInvoices.filter(i => ids.includes(i.id)).reduce((a, i) => a + Number(i.total), 0);
  if (!confirm(`إصدار ${ids.length} فاتورة بإجمالي ${fmtMoney(sum)} ج.م؟ هتتسجل على حسابات العملاء.`)) return;
  const { data, error } = await db.rpc('hr_confirm_invoices', { p_ids: ids }); if (error) return showToast('خطأ: ' + error.message);
  await logActivity('revenue', 'إصدار فواتير تلقائية', `${data} فاتورة`); showToast(`تم إصدار ${data} فاتورة ✓`); await reloadInvoices();
}
async function rejectDraft(id) {
  const i = draftInvoices.find(x => x.id === id); if (!i || !confirm(`رفض فاتورة ${i.client_name} عن ${i.period_label}؟ مش هتتولّد تاني لنفس الشهر.`)) return;
  const { error } = await db.from('invoices').update({ status: 'cancelled' }).eq('id', id); if (error) return showToast('خطأ: ' + error.message); await reloadInvoices();
}
async function cancelOldDrafts() {
  const ids = draftInvoices.filter(i => (i.period_key || '') < AUTO_INVOICE_START).map(i => i.id); if (!ids.length || !confirm(`إلغاء ${ids.length} مسودة لفترات قبل 2027؟`)) return;
  const { error } = await db.from('invoices').update({ status: 'cancelled' }).in('id', ids).eq('status', 'draft'); if (error) return showToast('خطأ: ' + error.message); showToast('تم الإلغاء ✓'); await reloadInvoices();
}
function openDraft(id) {
  const i = draftInvoices.find(x => x.id === id); if (!i) return;
  invDraft = { id, client_id: i.client_id, items: (i.items || []).map(x => ({ ...x })) };
  openVModal('draftForm', `✏️ مراجعة فاتورة — ${esc(i.client_name)}`, `<div class="form-group"><label>وصف الفترة</label><input id="drPeriod" value="${esc(i.period_label)}"></div>
    <div class="tablewrap"><table><thead><tr><th>البيان</th><th style="width:130px">المبلغ</th><th style="width:50px"></th></tr></thead><tbody id="invItems"></tbody></table></div><button class="btn-ghost btn-sm" style="margin:10px 0" onclick="addInvoiceLine()">＋ بند</button>
    <div class="dep-box" style="background:#e1f3e8;color:#167044;font-weight:700"><span>الإجمالي</span><span id="invTotal">0</span></div><div class="form-group"><label>ملاحظات</label><textarea id="drNotes">${esc(i.notes || '')}</textarea></div>
    <div class="actions" style="justify-content:flex-start"><button class="btn-primary" onclick="saveDraft(false)">حفظ التعديل</button><button class="btn-success" onclick="saveDraft(true)">✓ حفظ وتأكيد الإصدار</button></div>`, 720);
  renderInvItems();
}
async function saveDraft(confirmIt) {
  const items = invDraft.items.map(x => ({ code: x.code || 'custom', description: (x.description || '').trim(), amount: toAmount(x.amount) })).filter(x => x.description && x.amount); if (!items.length) return showToast('لازم بند واحد على الأقل بقيمة');
  const total = Math.round(items.reduce((a, x) => a + x.amount, 0) * 100) / 100, id = invDraft.id, { error } = await db.from('invoices').update({ items, total, period_label: document.getElementById('drPeriod').value.trim(), notes: document.getElementById('drNotes').value.trim() }).eq('id', id).eq('status', 'draft');
  if (error) return showToast('خطأ: ' + error.message);
  document.getElementById('draftForm').remove(); showToast('تم حفظ التعديل ✓'); await reloadInvoices(); if (confirmIt) await confirmDrafts([id]);
}

/* تحديث دوري احتياطي: التحديث اللحظي مش بيوصل للجداول المقفولة */
let _pollBusy = false;
setInterval(async () => {
  const a = document.activeElement;
  if (_pollBusy || !currentUser || document.visibilityState !== 'visible' || document.querySelector('.modal.show') || (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName))) return;
  _pollBusy = true;
  try {
    const before = JSON.stringify(tasks); await Promise.all([fetchTasks(), fetchNotifications()]);
    if (currentUser && JSON.stringify(tasks) !== before && ['dashboard', 'tasks-all', 'tasks-today', 'completed', 'my-tasks', 'my-today', 'my-completed'].includes(currentView) && !document.querySelector('.modal.show')) keepScroll(() => navigateTo(currentView));
  } finally { _pollBusy = false; }
}, 60000);
