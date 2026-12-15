// ═══════════ فاتورة الأتعاب + إذن صرف/توريد نقدية + دليل الحسابات ═══════════
// الصق الكتلة كاملة داخل <script> في index.html، قبل التعليق "TASK HELPERS"
// (أي بعد قسم الفواتير). بعدها نفّذ التعديلات الصغيرة في EDITS.md

/* ───────── فاتورة اتعاب ومستحقات الممول ───────── */
const INVOICE_TITLE = 'فاتورة اتعاب ومستحقات الممول';
function invoiceClient() { return billingClients.find(x => x.id === document.getElementById('invClient')?.value); }
function clientOpenTasks(c) { return c ? tasks.filter(t => isOpen(t) && t.client === c.name) : []; }
function taskStagesTotal(t) { return getTaskStages(t).reduce((a, s) => a + toAmount(s.expense_amount) + toAmount(s.fee_amount), 0); }

// تحل محل النسخ القديمة (امسح القديمة أو سيبها: آخر تعريف هو اللي بيشتغل)
function renderInvoiceItemTypes() {
  const g = document.getElementById('invItemGroup').value, s = document.getElementById('invItemType');
  const cfg = INVOICE_ITEM_CATALOG[g], items = cfg?.items || [];
  if (cfg?.openTasks) { s.disabled = true; s.innerHTML = '<option value="">— اختر الإجراء من القائمة التالية —</option>'; }
  else { s.disabled = !items.length; s.innerHTML = items.length ? `<option value="">اختر البند</option>${items.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('')}` : '<option>اختر النوع أولاً</option>'; }
  renderInvoiceOpenTasks();
}
function renderInvoiceOpenTasks() {
  const list = document.getElementById('invOpenTask'); if (!list) return;
  const g = document.getElementById('invItemGroup')?.value, type = document.getElementById('invItemType')?.value;
  const proc = INVOICE_ITEM_CATALOG[g]?.openTasks;
  const open = (proc || (g && type)) ? clientOpenTasks(invoiceClient()) : [];
  list.disabled = !open.length;
  list.innerHTML = open.length
    ? `<option value="">اختر الإجراء المفتوح</option>${open.map(t => `<option value="${t.id}">${esc(getProcedureNo(t))} — ${esc(t.title)}${t.category ? ' (' + esc(t.category) + ')' : ''}</option>`).join('')}`
    : '<option value="">لا توجد إجراءات مفتوحة لهذا الممول</option>';
}
function addCatalogInvoiceItem() {
  const g = document.getElementById('invItemGroup').value, type = document.getElementById('invItemType').value, taskId = document.getElementById('invOpenTask').value;
  if (!g) return showToast('اختر نوع الإجراء');
  const cfg = INVOICE_ITEM_CATALOG[g], proc = !!cfg.openTasks, manual = g === 'other_revenue';
  if (!proc && !type) return showToast('اختر البند التفصيلي');
  if ((proc || !manual) && !taskId) return showToast('اختر الإجراء المفتوح الذي سيُضاف للفاتورة');
  const t = tasks.find(x => x.id === taskId);
  const desc = manual ? '' : proc ? `${cfg.label} — ${getProcedureNo(t)} — ${t.title}` : `${cfg.label} — ${type} | ${getProcedureNo(t)} — ${t.title}`;
  invDraft.items.push({ code: proc ? `procedures:${t.id}` : `${g}:${type}${t ? ':' + t.id : ''}`, description: desc, amount: proc ? (taskStagesTotal(t) || '') : '' });
  renderInvItems();
}
function openInvoiceFor(clientId) {
  openInvoiceBuilder();
  const s = document.getElementById('invClient'); if (!s) return;
  s.value = clientId; invDraft.client_id = clientId; invDraft.items = []; renderInvItems(); renderInvoiceOpenTasks();
}
