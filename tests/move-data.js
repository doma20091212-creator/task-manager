// بيانات تجريبية مشتركة بين الاختبار والصور
module.exports = () => {
  const day = n => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }), at = new Date().toISOString();
  const U = (id, name, x = {}) => ({ id, name, email: id + '@test.local', role: 'worker', is_gm: false, status: 'approved', perms: {}, ...x });
  const users = [U('u-gm', 'المدير العام', { role: 'admin', is_gm: true }), U('u-w1', 'محاسب تجريبي'), U('u-w2', 'محاسب تاني'), U('u-w3', 'محاسب تالت'), U('u-w4', 'محاسب رابع'), U('u-w5', 'محاسب خامس')];
  const A = 'محاسب تجريبي', B = 'محاسب تاني', C = 'محاسب تالت', D = 'محاسب رابع', G = 'المدير العام';
  const T = (id, client, title, assignee, reviewer, due, x = {}) => ({ id, client, title, assignee, reviewer, due_date: due, status: 'قيد التنفيذ', category: 'الالتزامات الضريبية', created_date: day(-20), notes: '', stages: [], ...x });
  const tasks = [
    T('a1', 'شركة النور للتجارة', 'إقرار القيمة المضافة', A, G, day(2), { stages: [{ date: day(-2), time: '11:00', action: 'راجعت فواتير المبيعات', documents: 'كشف المبيعات', notes: 'المشتريات ناقصها 3 فواتير، والممول وعد يبعتها بكرة', by: A }] }),
    T('a2', 'شركة النور للتجارة', 'تسوية المرتبات', A, G, day(20)), T('a3', 'شركة الدلتا للمقاولات', 'إقرار القيمة المضافة', A, B, day(3)),
    T('a4', 'صيدلية الشفاء', 'إقرار الدمغة', A, G, day(-1)), T('a5', 'مؤسسة الأمل', 'إقرار القيمة المضافة', A, G, day(9), { status: 'بانتظار المراجعة' }),
    T('r1', 'مصنع الصفوة', 'إقرار الدخل', C, A, day(12)),
    ...['شركة النور للتجارة', 'شركة الدلتا للمقاولات'].map((c, i) => T('b' + i, c, 'إقرار القيمة المضافة', B, G, day(-40), { status: 'مكتمل', completed_date: day(-41) })),
    T('c0', 'صيدلية الشفاء', 'إقرار القيمة المضافة', C, G, day(-40), { status: 'مكتمل', completed_date: day(-41) }), T('d0', 'مصنع الصفوة', 'إقرار الدخل', D, G, day(-5)), T('d1', 'مصنع الصفوة', 'إقرار الدخل', D, G, day(-6)), T('d2', 'مصنع الصفوة', 'إقرار الدخل', D, G, day(-7))];
  const names = ['شركة النور للتجارة', 'شركة الدلتا للمقاولات', 'صيدلية الشفاء', 'مؤسسة الأمل', 'مصنع الصفوة'], cid = c => String(names.indexOf(c) + 11);
  const files = names.map((n, i) => ({ id: 'F' + i, client_id: cid(n), approved_name: n, accountant: i < 3 ? A : D, reviewer: i === 1 ? B : G, file_status: 'مستمر', extra: {} }));
  const row = (k, ref, l, c, st = null, due = null) => ({ k, ref, l, c, cid: c ? cid(c) : null, st, due });
  const rows = [...tasks.slice(0, 4).map(t => row('task', t.id, t.title, t.client, t.status, t.due_date)), row('sent', 'a5', 'إقرار القيمة المضافة', 'مؤسسة الأمل', 'بانتظار المراجعة'), row('review', 'r1', 'إقرار الدخل', 'مصنع الصفوة'),
    ...names.slice(0, 3).map(n => row('resp', cid(n), n, n)), row('role', 'ob|*', '', '', 'ob'), row('fin', '11', names[0], names[0], '1'), row('perm', '7', 'ظرف', '', 'late', day(1)), row('item', '3', '', '', 'laptop')];
  const item = (id, kind, ref, label, client, to, to_name, x = {}) => ({ id, move_id: 1, kind, ref, label, client, from_id: 'u-w1', from_name: A, to_id: to, to_name, state: 'moved', at, got_at: null, ask: null, answer: null, ...x });
  const items = [item(1, 'task', 'a1', 'إقرار القيمة المضافة', names[0], 'u-w2', B, { got_at: at }), item(2, 'task', 'a2', 'تسوية المرتبات', names[0], 'u-w2', B, { got_at: at }), item(3, 'task', 'a4', 'إقرار الدمغة', names[2], 'u-w3', C, { ask: 'الإقرار اتقدم ولا لسه؟', ask_at: at }), item(4, 'resp', '11', names[0], names[0], 'u-w2', B, { got_at: at }), item(5, 'resp', '13', names[2], names[2], 'u-w3', C)];
  const move = { id: 1, user_id: 'u-w1', user_name: A, term: 'temp', date_from: day(0), date_to: day(15), by_name: G, over: false, items };
  const holds = [{ id: 'BON-1', emp: 'u-w1', name: A, reason: 'إقرار', task: 'b0', hold: 'wait', role: 'accountant', amount: 270, day: day(-4), done: day(-4), need: { w: 'sus', id: 'u-w1', name: A, term: 'temp', from: day(0), to: day(15) }, alt: 'u-w2', note: null },
    { id: 'BON-2', emp: 'u-w3', name: C, reason: 'إقرار', task: 'c0', hold: 'wait', role: 'accountant', amount: 800, day: day(-4), done: day(-1), need: { w: 'move', id: 'u-w1', name: A, term: 'temp', from: day(0) }, alt: null, note: null }];
  return { tables: { app_users: users, tasks, taxpayer_files: files, billing_clients: names.map(n => ({ id: cid(n), name: n, active: true, fees: [] })), custody_deposits: [{ id: 1, user_id: 'u-w1', amount: 1500, deposit_date: day(-9), method: 'cash' }] },
    inv: { rows, off: { 'u-w5': { w: 'leave', to: day(4) } } }, move, holds, mine: items.slice(0, 2).concat(items[3]).map(i => ({ ...i, got_at: null, term: 'temp', from: day(0), to: day(15), by: G, who: B })) };
};
