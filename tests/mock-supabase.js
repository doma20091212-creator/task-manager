// نسخة وهمية من Supabase للاختبار التلقائي: مفيش اتصال بقاعدة البيانات الحقيقية خالص.
(function () {
  const today = new Date().toISOString().slice(0, 10);
  const GM = { id: 'u-gm', name: 'المدير العام', email: 'gm@test.local', role: 'admin', is_gm: true, status: 'approved', perms: {} };
  const WORKER = { id: 'u-w1', name: 'محاسب تجريبي', email: 'w1@test.local', role: 'worker', is_gm: false, status: 'approved', perms: {} };
  const who = () => (localStorage.getItem('__mock_role') === 'worker' ? WORKER : GM);
  const FIX = {
    app_users: [GM, WORKER],
    tasks: [
      { id: 't-1', name: 'إقرار قيمة مضافة', client: 'ممول تجريبي', assignee: WORKER.name, reviewer: GM.name, status: 'قيد التنفيذ', category: 'ضرائب', due: today, created_at: today, stages: [] },
      { id: 't-2', name: 'فحص ضريبي', client: 'ممول تجريبي', assignee: WORKER.name, reviewer: GM.name, status: 'مكتمل', category: 'الفحوصات', due: today, created_at: today, completed_at: today, stages: [] }],
    billing_clients: [{ id: '1', name: 'ممول تجريبي', code: 'C-1', central_account: 'مركزي', fees: [], active: true, portal_email: 'c1@test.local', portal_phone: '01011111111' }],
    taxpayer_lists: [{ id: 'S1', kind: 'status', value: 'مستمر', code: 'A', sort: 1 }, { id: 'E1', kind: 'entity', value: 'فردي', code: 'F', sort: 1 }],
    taxpayer_files: [{ id: 'TPF-1', client_id: '1', serial: 1, code: 'F-A-001', approved_name: 'ممول تجريبي', file_status: 'مستمر', legal_entity: 'فردي', extra: {} }],
    chart_accounts: [{ id: 1, code: '1', name: 'ممول تجريبي', type: 'client' }],
    exam_prep: [{ id: '1|payroll', client_id: '1', client_name: 'ممول تجريبي', tax: 'payroll', stage: 'ready', stage_to: 2024, last_exam: '2020', note: '' },
      { id: '1|stamp', client_id: '1', client_name: 'ممول تجريبي', tax: 'stamp', stage: 'none', last_exam: 'na', note: '' }],
    hr_settings: []
  };
  const STATUS = { fn: ['app_schema_status', 'app_schema_dump', 'app_login'], tbl: ['tasks'], col: ['tasks.id'], pol: [], rls: ['tasks'], trg: [] };
  function result(table, single) {
    const rows = JSON.parse(JSON.stringify(FIX[table] || []));
    const data = single ? (rows[0] || null) : rows;
    return { data, error: null, count: rows.length, status: 200 };
  }
  function builder(table) {
    let single = false;
    const b = new Proxy({}, {
      get(_, k) {
        if (k === 'then') return (ok, bad) => Promise.resolve(result(table, single)).then(ok, bad);
        if (k === 'single' || k === 'maybeSingle') return () => { single = true; return b; };
        return () => b;
      }
    });
    return b;
  }
  // رسايل وهمية: نفس شكل اللي بترجّعه sql/messages.sql
  const at = new Date().toISOString();
  window.__msgs = [
    { id: 1, from: 'u-gm', to: null, body: 'تنبيه للكل', task: null, file: null, at, read: 1 },
    { id: 2, from: 'u-gm', to: 'u-w1', body: 'وصلت لفين؟', task: { id: 't-1', title: 'إقرار قيمة مضافة', client: 'ممول تجريبي', due: today }, file: null, at, read: 0 }];
  window.__msg = (name, a) => {
    const me = who().id, all = window.__msgs, inChat = (m, w) => w ? m.to && [m.from, m.to].includes(w) && [m.from, m.to].includes(me) : m.to === null;
    if (name === 'msg_list') {
      const chats = [...new Set(all.filter(m => m.to && [m.from, m.to].includes(me)).map(m => m.from === me ? m.to : m.from))];
      return { office: { last: all.filter(m => !m.to).pop() || null, unread: 0 }, online: ['u-gm'], chats: chats.map(uid => ({ uid, last: all.filter(m => inChat(m, uid)).pop(), unread: all.filter(m => m.from === uid && m.to === me && !m.read).length })) };
    }
    if (name === 'msg_thread') return all.filter(m => inChat(m, a.p_with) && (!a.p_before || m.id < a.p_before));
    if (name === 'msg_read') { all.forEach(m => { if (m.from === a.p_with && m.to === me && m.id <= a.p_upto) m.read = 1; }); return null; }
    if (name === 'msg_find') return all.filter(m => m.body.includes(a.p_q));
    if (name === 'msg_file') return btoa('hello');
    const t = a.p_task && FIX.tasks.find(x => x.id === a.p_task);
    const m = { id: all.length + 1, from: me, to: a.p_to, body: a.p_body, task: t ? { id: t.id, title: t.name, client: t.client, due: t.due } : null, file: a.p_file_name ? { name: a.p_file_name, type: a.p_file_type, size: 5 } : null, at, read: 0 };
    all.push(m); return m;
  };
  function rpcResult(name, args) {
    if (name === 'app_me') return { data: who(), error: null };
    if (name === 'tax_pos_clients') return { data: [{ id: '1', name: 'ممول تجريبي', legal_entity: 'الشركات', activity_start: '2019-03-01', vat_reg_date: null, payroll_reg_date: null, tax_period: 'calendar', period_start: '', period_end: '' }], error: null };
    if (name === 'att_gate') return { data: JSON.parse(localStorage.getItem('__mock_gate') || 'null'), error: null };
    if (name === 'task_gate') return { data: JSON.parse(localStorage.getItem('__mock_out') || 'null'), error: null };
    if (name === 'task_try') return { data: { ...JSON.parse(localStorage.getItem('__mock_out') || '{}'), at }, error: null };
    if (name === 'task_tries_list') return { data: JSON.parse(localStorage.getItem('__mock_tries') || '[]'), error: null };
    if (name === 'hr_punch') { localStorage.setItem('__mock_gate', '{"req":true,"ok":true}'); return { data: { check_in: '10:00' }, error: null }; }
    if (name === 'sus_mine') return { data: JSON.parse(localStorage.getItem('__mock_sus') || 'null'), error: null };
    if (name === 'sus_list') return { data: JSON.parse(localStorage.getItem('__mock_sus_list') || '[]'), error: null };
    if (name === 'sus_lift') { localStorage.setItem('__mock_sus_list', '[]'); return { data: null, error: null }; }
    if (name === 'hw_state') return { data: JSON.parse(localStorage.getItem('__mock_hw') || 'null'), error: null };
    if (name.startsWith('msg_')) {
      if (localStorage.getItem('__mock_nomsg')) return { data: null, error: { message: 'Could not find the function' } };
      return { data: window.__msg(name, args || {}), error: null };
    }
    if (name === 'rating_data' && localStorage.getItem('__mock_rating')) return { data: { settings: null, grace: 15,
      users: [{ id: 'u-w1', name: WORKER.name, role: 'worker' }, { id: 'u-w2', name: 'محاسب تاني', role: 'worker' }],
      att: [{ emp: 'u-w1', d: today, s: 'present', late: 0, early: 0 }, { emp: 'u-w2', d: today, s: 'present', late: 40, early: 0 }], logs: [],
      tasks: [{ id: 't-2', title: 'فحص ضريبي', who: WORKER.name, created: today, due: today, done: today, quality: 90, returns: 0 }] }, error: null };
    if (name === 'app_taxpayer_delete') return { data: { blocked: { tasks: 2 } }, error: null };
    if (name === 'app_schema_status') return { data: STATUS, error: null };
    if (name.startsWith('emp_photo')) {
      if (localStorage.getItem('__mock_nophoto')) return { data: null, error: { message: 'Could not find the function' } };
      const ph = JSON.parse(localStorage.getItem('__mock_ph') || '{}');
      if (name === 'emp_photos_list') return { data: Object.fromEntries(Object.entries(ph).map(([k, v]) => [k, v[0]])), error: null };
      if (name === 'emp_photo_get') return { data: (ph[args.p_user] || [])[1] || null, error: null };
      if (args.p_photo) ph[args.p_user] = [args.p_thumb, args.p_photo]; else delete ph[args.p_user];
      localStorage.setItem('__mock_ph', JSON.stringify(ph)); return { data: null, error: null };
    }
    if (name.startsWith('hire_')) {
      if (localStorage.getItem('__mock_nohire')) return { data: null, error: { message: 'Could not find the function' } };
      const db = JSON.parse(localStorage.getItem('__mock_hire') || '{}'), one = id => ({ id, name: [GM, WORKER].find(u => u.id === id).name, status: 'approved', gender: null, docs: {}, ...db[id] });
      const p = args && args.p_user ? one(args.p_user) : null, gm = who().is_gm, save = () => { db[p.id] = p; localStorage.setItem('__mock_hire', JSON.stringify(db)); return { data: p, error: null }; };
      if (name === 'hire_state') return { data: { me: one(who().id), can: gm, pend: gm ? Object.values(one('u-w1').docs).filter(d => d.status === 'review').length : 0, soon: 0 }, error: null };
      if (name === 'hire_list') return { data: { people: [one('u-w1')], reviewers: [] }, error: null };
      if (name === 'hire_get') return { data: p, error: null };
      if (name === 'hire_file') return { data: '/9j/4AAQ', error: null };
      if (name === 'hire_gender') { p.gender = args.p_gender; return save(); }
      if (name === 'hire_put') { p.docs[args.p_doc] = { status: gm ? 'ok' : 'review', expires: args.p_expires, files: args.p_files.map((f, i) => ({ id: i + 1, name: f.name, size: 9, type: /pdf$/.test(f.name) ? 'application/pdf' : 'image/jpeg' })) }; return save(); }
      if (name === 'hire_review') { Object.assign(p.docs[args.p_doc], { status: args.p_ok ? 'ok' : 'bad', reason: args.p_reason, expires: args.p_expires }); return save(); }
      if (name === 'hire_waive') { if (args.p_on) p.docs[args.p_doc] = { status: 'waived', files: [] }; else delete p.docs[args.p_doc]; return save(); }
      return { data: null, error: null };
    }
    if (name === 'app_schema_dump') return { data: '-- test', error: null };
    return { data: null, error: null };
  }
  function rpcBuilder(name, args) {
    const b = new Proxy({}, {
      get(_, k) {
        if (k === 'then') return (ok, bad) => Promise.resolve(rpcResult(name, args)).then(ok, bad);
        return () => b;
      }
    });
    return b;
  }
  const channel = () => { const c = { on: () => c, subscribe: () => c, unsubscribe: () => c }; return c; };
  window.supabase = {
    createClient() {
      return { from: builder, rpc: (n, a) => { (window.__rpc = window.__rpc || []).push([n, a]); return rpcBuilder(n, a); }, channel, removeChannel() {}, removeAllChannels() {} };
    }
  };
})();
