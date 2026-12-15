/* ───────── تقرير إجمالي حسابات الممولين + إجمالي المصروفات والإيرادات ───────── */
async function renderAccountsSummary(el) {
  if (!can('revenue')) return;
  await Promise.all([fetchVoucherData(), fetchFinancialData()]);
  drawAccountsSummary(el);
}
let sumEl = null;
function accountsSummaryData() {
  const live = invoicesList.filter(i => i.status !== 'cancelled');
  const central = Object.fromEntries(billingClients.map(c => [c.name, (c.central_account || '').trim()]));
  const names = [...new Set([...billingClients.map(c => c.name), ...live.map(i => i.client_name), ...cashReceipts.map(r => r.client_name)])];
  const rows = names.map(n => { const billed = stmtSum(live.filter(i => i.client_name === n), 'total'), received = stmtSum(cashReceipts.filter(r => r.client_name === n), 'amount');
    return { name: n, central: central[n] || '', billed, received, balance: billed - received }; }).filter(r => r.billed || r.received).sort((a, b) => b.balance - a.balance);
  const revBy = {}; revenueItems().forEach(x => { revBy[x.name] = (revBy[x.name] || 0) + x.amount; });
  const revenue = stmtSum(live, 'total'), other = revenue - Object.values(revBy).reduce((s, v) => s + v, 0);
  if (other > 0.005) revBy['غير مصنّف'] = other;
  const expBy = {}; officeExpenses.forEach(x => { const k = x.category || 'بدون بند'; expBy[k] = (expBy[k] || 0) + Number(x.amount || 0); });
  const expenses = stmtSum(officeExpenses, 'amount');
  return { rows, revBy, expBy, revenue, expenses, net: revenue - expenses,
    debt: rows.reduce((s, r) => s + Math.max(r.balance, 0), 0), advance: rows.reduce((s, r) => s - Math.min(r.balance, 0), 0),
    billed: stmtSum(rows, 'billed'), received: stmtSum(rows, 'received') };
}
function summaryTables(d) {
  const clients = vTable(['الحساب المركزي', 'الممول', 'الفواتير', 'التوريدات', 'المديونية'],
    d.rows.map(r => `<tr><td>${esc(r.central || '—')}</td><td style="text-align:right">${esc(r.name)}</td><td>${fmtMoney(r.billed)}</td><td>${fmtMoney(r.received)}</td><td style="color:${r.balance > 0 ? 'var(--red)' : 'var(--green)'}"><b>${fmtMoney(r.balance)}</b></td></tr>`)
      .concat(`<tr class="stages-total"><td colspan="2">الإجمالي</td><td>${fmtMoney(d.billed)}</td><td>${fmtMoney(d.received)}</td><td>${fmtMoney(d.billed - d.received)}</td></tr>`), 'لا توجد فواتير أو توريدات بعد');
  const by = (o, tot) => vTable(['البند', 'الإجمالي'], Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td style="text-align:right">${esc(k)}</td><td>${fmtMoney(v)}</td></tr>`).concat(`<tr class="stages-total"><td>الإجمالي</td><td>${fmtMoney(tot)}</td></tr>`), 'لا توجد بيانات');
  return { clients, rev: by(d.revBy, d.revenue), exp: by(d.expBy, d.expenses) };
}
function drawAccountsSummary(el) {
  sumEl = el || sumEl || document.getElementById('mainContent');
  const d = accountsSummaryData(), t = summaryTables(d);
  sumEl.innerHTML = `<div class="section-title"><span class="accent">📊</span> إجمالي حسابات الممولين
      <span style="margin-right:auto;display:flex;gap:6px"><button class="btn-gold btn-sm" onclick="exportAccountsSummary()">📊 Excel</button><button class="btn-primary btn-sm" onclick="printAccountsSummary()">📄 PDF</button></span></div>
    ${financialSchemaNotice()}${voucherNotice()}
    <div class="stats"><div class="stat"><small>إجمالي المديونية على الممولين</small><div class="num" style="color:var(--red)">${fmtMoney(d.debt)}</div></div>
      <div class="stat"><small>أرصدة دائنة للممولين (مقدّمات)</small><div class="num" style="color:var(--green)">${fmtMoney(d.advance)}</div></div>
      <div class="stat"><small>إجمالي الإيرادات (الفواتير)</small><div class="num" style="color:var(--green)">${fmtMoney(d.revenue)}</div></div>
      <div class="stat"><small>إجمالي المصروفات (مكتب)</small><div class="num" style="color:var(--red)">${fmtMoney(d.expenses)}</div></div>
      <div class="stat"><small>الصافي (إيرادات − مصروفات)</small><div class="num">${fmtMoney(d.net)}</div></div></div>
    <p class="muted" style="margin:0 4px 10px">المديونية = الفواتير غير الملغاة − إذون التوريد · المصروفات = مصروفات المكتب شاملة أذون الصرف الموجّهة للمكتب.</p>
    <div class="panel"><h2>حسابات الممولين</h2>${t.clients}</div>
    <div class="panel"><h2>الإيرادات حسب الحساب</h2>${t.rev}</div>
    <div class="panel"><h2>المصروفات حسب البند</h2>${t.exp}</div>`;
}
function exportAccountsSummary() {
  const d = accountsSummaryData(), head = ['الحساب المركزي', 'الممول', 'الفواتير', 'التوريدات', 'المديونية'];
  const rows = d.rows.map(r => [r.central, r.name, r.billed, r.received, r.balance]);
  rows.push(['الإجمالي', '', d.billed, d.received, d.billed - d.received], [], ['إجمالي المديونية', '', '', '', d.debt], ['إجمالي الإيرادات', '', '', '', d.revenue], ['إجمالي المصروفات', '', '', '', d.expenses], ['الصافي', '', '', '', d.net], [], ['الإيرادات حسب الحساب']);
  Object.entries(d.revBy).forEach(([k, v]) => rows.push([k, '', '', '', v]));
  rows.push([], ['المصروفات حسب البند']);
  Object.entries(d.expBy).forEach(([k, v]) => rows.push([k, '', '', '', v]));
  exportRowsExcel('إجمالي_حسابات_الممولين', head, rows);
}
function printAccountsSummary() {
  const d = accountsSummaryData(), t = summaryTables(d);
  printFinancial('إجمالي حسابات الممولين', voucherMeta([['إجمالي المديونية', fmtMoney(d.debt) + ' ج.م'], ['أرصدة دائنة', fmtMoney(d.advance) + ' ج.م'], ['إجمالي الإيرادات', fmtMoney(d.revenue) + ' ج.م'], ['إجمالي المصروفات', fmtMoney(d.expenses) + ' ج.م'], ['الصافي', fmtMoney(d.net) + ' ج.م']])
    + `<h3 style="margin:14px 0 6px">حسابات الممولين</h3>${t.clients}<h3 style="margin:14px 0 6px">الإيرادات حسب الحساب</h3>${t.rev}<h3 style="margin:14px 0 6px">المصروفات حسب البند</h3>${t.exp}`);
}

/* ───────── تحميل PDF أو طباعة لأي تقرير (كل الأزرار اللي بتفتح الطباعة بتعرض الاختيارين) ───────── */
let reportDirectPrint = false, reportStash = null;
const _origPrint = window.print.bind(window);
window.print = function () {
  if (reportDirectPrint) { reportDirectPrint = false; return _origPrint(); }
  if (!document.body.classList.contains('printing-report')) return _origPrint();     // طباعة عادية (مثلاً نافذة المراحل)
  const area = document.getElementById('pdfPrintArea'), t = area.querySelector('[data-report-title]'), h1 = area.querySelector('.pdf-header h1');
  const title = (t ? t.getAttribute('data-report-title') : h1 ? h1.textContent : 'تقرير').replace(/^Hamada Ahmed Ali\s*[—-]\s*/, '').trim() || 'تقرير';
  reportStash = { title, html: area.innerHTML, opts: { watermark: area.innerHTML.includes('stmt-wm') } };
  document.body.classList.remove('printing-report');
  openVModal('rpChoose', '📄 ' + esc(title), `<p class="muted" style="margin-bottom:12px">اختار طريقة إخراج التقرير:</p>
    <div class="actions"><button class="btn-gold" onclick="reportChoose('preview')">👁 معاينة</button><button class="btn-primary" id="rpPdf" onclick="reportChoose('pdf')">⬇ تحميل PDF</button><button class="btn-ghost" onclick="reportChoose('print')">🖨 طباعة</button></div>`, 460);
};
// طباعة مستند كامل له هيدره الخاص (من غير هيدر التقارير العادي)
function printDocument(html) {
  document.getElementById('pdfPrintArea').innerHTML = html;
  document.body.classList.add('printing-report');
  const c = () => document.body.classList.remove('printing-report');
  window.addEventListener('afterprint', c, { once: true });
  setTimeout(() => { window.print(); setTimeout(c, 1000); }, 150);
}
async function reportChoose(kind, btnId) {
  const r = reportStash; if (!r) return;
  if (kind === 'preview') return openReportPreview(r.title, r.html, r.opts);
  if (kind === 'pdf') {
    const res = await downloadPdf(r.html, `${r.title}_${todayStr()}`, btnId || 'rpPdf', r.opts);
    if (res === 'ok') { document.getElementById('rpChoose')?.remove(); return document.getElementById('rpPreview')?.remove(); }
    if (res !== 'fallback') return;
  }
  document.getElementById('rpChoose')?.remove(); document.getElementById('rpPreview')?.remove();
  document.getElementById('pdfPrintArea').innerHTML = r.html;
  document.body.classList.add('printing-report');
  const cleanup = () => document.body.classList.remove('printing-report');
  window.addEventListener('afterprint', cleanup, { once: true });
  setTimeout(() => { _origPrint(); setTimeout(cleanup, 1000); }, 150);
}
function loadScriptOnce(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('load failed'));
    document.head.appendChild(s);
  });
}
async function ensureHtml2pdf() {
  if (typeof html2pdf !== 'undefined') return true;
  try { await loadScriptOnce('https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js'); } catch (e) { return false; }
  return typeof html2pdf !== 'undefined';
}
const LOGO_URL = 'https://hamada-portal.onrender.com/assets/logo-white.png';
const PDF_CSS = `<style>.mrep{direction:rtl;font-family:inherit;color:#1d2a44;padding:6px;background:#fff}
  .mrep .pdf-header{display:flex;justify-content:space-between;align-items:center;background:#1b2a4e;color:#fff;border-bottom:3px solid #c9a23c;padding:10px 14px;border-radius:8px;margin-bottom:12px}
  .mrep .pdf-header h1{font-size:18px;margin:0;color:#fff}.mrep .pdf-header .sub{font-size:10px;color:#e2cc8a;letter-spacing:1.5px}.mrep .pdf-header .meta{font-size:11px;color:#f7f5f0}
  .mrep .tablewrap{overflow:visible;border:0}.mrep table{width:100%;border-collapse:collapse;font-size:12px}
  .mrep th{background:#1b2a4e;color:#fff;padding:7px 6px;border:1px solid #1b2a4e}
  .mrep td{padding:6px;border:1px solid #d9d5c8;text-align:center;vertical-align:top}.mrep tr{page-break-inside:avoid}</style>`;
// علامة مائية للـ PDF: اللوجو الأبيض بيتحوّل لنسخة كحلي شفافة (محتاج السيرفر يسمح بتحميل الصورة CORS)
let _wmPromise = null;
function logoWatermark() {
  if (_wmPromise) return _wmPromise;
  _wmPromise = new Promise(res => {
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height);
        for (let i = 0; i < d.data.length; i += 4) { d.data[i] = 27; d.data[i + 1] = 42; d.data[i + 2] = 78; }
        x.putImageData(d, 0, 0); res({ url: c.toDataURL('image/png'), ratio: c.height / c.width });
      } catch (e) { res(null); }
    };
    img.onerror = () => res(null);
    img.src = LOGO_URL;
  });
  return _wmPromise;
}
function addPdfWatermark(pdf, wm) {
  const n = pdf.internal.getNumberOfPages(), W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight(), w = W * 0.5, h = w * wm.ratio;
  for (let i = 1; i <= n; i++) {
    pdf.setPage(i); pdf.saveGraphicsState(); pdf.setGState(new pdf.GState({ opacity: 0.07 }));
    pdf.addImage(wm.url, 'PNG', (W - w) / 2, (H - h) / 2, w, h); pdf.restoreGraphicsState();
  }
}
// html = محتوى التقرير بالهيدر. بيرجّع: ok | fallback (يتحوّل للطباعة) | error
async function downloadPdf(html, base, btnId, opts = {}) {
  const btn = btnId && document.getElementById(btnId), label = btn ? btn.textContent : '';
  const reset = () => { if (btn) { btn.disabled = false; btn.textContent = label; } };
  const rows = (html.match(/<tr/g) || []).length;
  if (rows > 900) { showToast('التقرير كبير جداً — اتفتحت الطباعة بدلاً من PDF المباشر'); return 'fallback'; }
  if (btn) { btn.disabled = true; btn.textContent = 'جاري تجهيز الملف…'; }
  if (!(await ensureHtml2pdf())) { reset(); showToast('تعذر تحميل مكتبة الـ PDF — اتفتحت الطباعة بدلاً منها'); return 'fallback'; }
  const wm = opts.watermark ? await logoWatermark() : null;
  const clean = opts.watermark ? html.replace(/<img class="stmt-wm"[^>]*>/, '') : html;      // العلامة بتتحط في كل صفحة بعد التوليد
  const cols = (((clean.match(/<thead>[\s\S]*?<\/thead>/) || [''])[0]).match(/<th[\s>]/g) || []).length, wide = cols > 7;
  const el = document.createElement('div');
  el.innerHTML = `${PDF_CSS}<div class="mrep" style="width:${wide ? 1040 : 740}px">${clean}</div>`;
  try {
    let w = html2pdf().set({ margin: [8, 8, 10, 8], filename: base.replace(/[\\\/:*?"<>|]/g, ' ') + '.pdf', image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: rows > 250 ? 1.4 : 2, useCORS: true, backgroundColor: '#ffffff' }, jsPDF: { unit: 'mm', format: 'a4', orientation: wide ? 'landscape' : 'portrait' },
      pagebreak: { mode: ['css', 'legacy'], avoid: 'tr' } }).from(el);
    if (wm) w = w.toPdf().get('pdf').then(pdf => addPdfWatermark(pdf, wm));
    await w.save();
    showToast(opts.watermark && !wm ? 'تم تحميل الملف — من غير علامة مائية (سيرفر اللوجو مش بيسمح بتحميله)' : 'تم تحميل ملف الـ PDF ✓'); return 'ok';
  } catch (e) { reset(); showToast('تعذر إنشاء الملف: ' + e.message); return 'error'; }
}
// معاينة أي تقرير قبل التحميل أو الطباعة
function openReportPreview(title, html, opts) {
  reportStash = { title, html, opts: opts || {} };
  const wide = (((html.match(/<thead>[\s\S]*?<\/thead>/) || [''])[0]).match(/<th[\s>]/g) || []).length > 7;
  document.getElementById('rpChoose')?.remove(); document.getElementById('rpPreview')?.remove();
  document.getElementById('mainContent').insertAdjacentHTML('beforeend', `<div class="modal show" id="rpPreview" style="z-index:9999"><div class="modalbox" style="width:min(${wide ? 1180 : 900}px,98vw);max-height:94vh;overflow:auto;padding:14px;background:#e9e6de">
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;position:sticky;top:-14px;background:#e9e6de;padding:8px 0;z-index:5"><b style="flex:1">👁 معاينة — ${esc(title)}</b>
      <button class="btn-primary btn-sm" id="rpPvPdf" onclick="reportChoose('pdf','rpPvPdf')">⬇ تحميل PDF</button><button class="btn-ghost btn-sm" onclick="reportChoose('print')">🖨 طباعة</button><button class="btn-ghost btn-sm" onclick="document.getElementById('rpPreview').remove()">إغلاق ✕</button></div>
    <div class="pv-paper" style="background:#fff;box-shadow:0 2px 14px rgba(0,0,0,.2);padding:22px;margin:0 auto;direction:rtl;overflow:hidden">${PDF_CSS}<div class="mrep">${html}</div></div></div></div>`);
}
