// نسخة وهمية من Supabase للاختبار التلقائي: مفيش اتصال بقاعدة البيانات الحقيقية خالص.
(function () {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });      // يوم القاهرة زي البرنامج، وإلا الاختبار بيقع بين 12 و2 بالليل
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
  Object.assign(FIX, JSON.parse(localStorage.getItem('__mock_tables') || '{}'));
  FIX.tasks.push(...JSON.parse(localStorage.getItem('__mock_exam') || '[]'));
  if (localStorage.getItem('__mock_card')) Object.assign(FIX.taxpayer_files[0], { reviewer: null, accountant: WORKER.name, card: JSON.parse(localStorage.getItem('__mock_card')) });      // بعد sql/taxpayer-card.sql
  const STATUS = { fn: ['app_schema_status', 'app_schema_dump', 'app_login'], tbl: ['tasks'], col: ['tasks.id'], pol: [], rls: ['tasks'], trg: [] };
  function result(table, single) {
    const pay = table === 'hr_payslips' && JSON.parse(localStorage.getItem('__mock_pay') || 'null');
    const rows = pay ? pay.rows : JSON.parse(JSON.stringify(FIX[table] || []));
    const data = single ? (rows[0] || null) : rows;
    return { data, error: null, count: rows.length, status: 200 };
  }
  function builder(table) {
    let single = false, patch = null;
    const b = new Proxy({}, {
      get(_, k) {
        if (k === 'update' && table === 'hr_payslips') return v => { patch = v; return b; };
        if (k === 'eq' && patch && patch.status) return (c, id) => { const S = JSON.parse(localStorage.getItem('__mock_pay') || 'null'); if (S && c === 'id') { S.rows.forEach(x => { if (x.id === id) x.status = patch.status; }); localStorage.setItem('__mock_pay', JSON.stringify(S)); } return b; };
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
    if (name === 'exam_data_save') window.__exSaved = args;
    if (name === 'tpf_card_save') { localStorage.setItem('__mock_card_saved', JSON.stringify(args)); return { data: null, error: null }; }
    if (name === 'card_fill_list') { const f = localStorage.getItem('__mock_fill'); return f ? { data: JSON.parse(f), error: null } : { data: null, error: { message: 'Could not find the function' } }; }
    if (/^fill_/.test(name)) {      // مواعيد الاستكمال: شغالة بس لو الاختبار حط __mock_win = { from, to, always, open }
      const raw = localStorage.getItem('__mock_win'); if (!raw) return { data: null, error: { message: 'Could not find the function' } };
      const S = JSON.parse(raw), a = args || {};
      if (name === 'fill_set') Object.assign(S, { from: a.p_from, to: a.p_to });
      if (name === 'fill_open_set') { if (a.p_on) S.open[a.p_user] = new Date(Date.now() + 36e5).toISOString(); else delete S.open[a.p_user]; }
      localStorage.setItem('__mock_win', JSON.stringify(S)); return { data: { ...S, now: new Date().toISOString() }, error: null };
    }
    if (name === 'work_add') { const l = JSON.parse(localStorage.getItem('__mock_work') || '[]'); l.push(args); localStorage.setItem('__mock_work', JSON.stringify(l)); return { data: null, error: null }; }
    if (name === 'work_list') { const t = localStorage.getItem('__mock_trail'); return t ? { data: JSON.parse(t), error: null } : { data: null, error: { message: 'Could not find the function' } }; }
    if (name === 'app_login') return { data: args.p_password === 'right-pass' ? { token: 'tmp', user: who() } : null, error: null };
    if (name === 'app_me') return { data: who(), error: null };
    if (name === 'tax_pos_clients') return { data: [{ id: '1', name: 'ممول تجريبي', legal_entity: 'الشركات', activity_start: '2019-03-01', vat_reg_date: null, payroll_reg_date: null, tax_period: 'calendar', period_start: '', period_end: '' }], error: null };
    if (name === 'att_gate') return { data: JSON.parse(localStorage.getItem('__mock_gate') || 'null'), error: null };
    if (name === 'task_gate') return { data: JSON.parse(localStorage.getItem('__mock_out') || 'null'), error: null };
    if (name === 'task_try') return { data: { ...JSON.parse(localStorage.getItem('__mock_out') || '{}'), at }, error: null };
    if (name === 'task_tries_list') return { data: JSON.parse(localStorage.getItem('__mock_tries') || '[]'), error: null };
    if (name === 'hr_punch') { localStorage.setItem('__mock_gate', '{"req":true,"ok":true}'); return { data: { check_in: '10:00' }, error: null }; }
    if (name === 'punch_pc') { const p = localStorage.getItem('__mock_pc'); return p ? { data: { on: p === '1' }, error: null } : { data: null, error: { message: 'Could not find the function' } }; }
    if (/^sapd_/.test(name)) {      // المتابعة اليومية للساب: شغالة بس لو الاختبار حط __mock_sapd = { state, all }
      const raw = localStorage.getItem('__mock_sapd'); if (!raw) return { data: null, error: { message: 'Could not find the function' } };
      const S = JSON.parse(raw), st = S.state;
      if (name === 'sapd_state') return { data: st, error: null };
      if (name === 'sapd_all') return { data: S.all, error: null };
      if (name === 'sapd_start') { Object.assign(st, { can_start: false, open: true }); st.days.unshift({ day: st.today, by: st.user.name, at, n: st.files.length, done: 0, docs: 0, last: null }); }
      localStorage.setItem('__mock_sapd', JSON.stringify(S)); return { data: null, error: null };
    }
    if (/^sapc_/.test(name)) {      // تأكيد حركات الساب: شغالة بس لو الاختبار حط __mock_sapc = { since, list }، وبنفس قواعد sql/sap-daily.sql
      const raw = localStorage.getItem('__mock_sapc'); if (!raw) return { data: null, error: { message: 'Could not find the function' } };
      const S = JSON.parse(raw), a = args || {}, hit = c => c.file_id === a.p_file && c.keys.some(k => a.p_keys.includes(k)), done = data => { localStorage.setItem('__mock_sapc', JSON.stringify(S)); return { data, error: null }; };
      if (name === 'sapc_state') return { data: { since: S.since, list: S.list.filter(c => who().is_gm || (c.status !== 'edit' && a.p_files.includes(c.file_id) && c.keys.some(k => a.p_keys.includes(k)))) }, error: null };
      if (name === 'sapc_task') { S.list.find(c => c.id === a.p_id).task_id = a.p_task; return done(null); }
      if (name === 'sapc_undo') { S.list = S.list.filter(c => c.id !== a.p_id); return done(null); }
      if (S.list.some(c => c.status !== 'edit' && hit(c))) return { data: null, error: { message: 'الحركة دي اتاخد فيها قرار قبل كده' } };
      S.list = S.list.filter(c => !hit(c)); const id = (S.n = (S.n || 0) + 1);
      S.list.unshift({ id, file_id: a.p_file, keys: a.p_keys, doc: a.p_doc, src: a.p_src, status: a.p_status, edited: a.p_edited, reason: a.p_reason, task_id: null, at: new Date().toISOString() }); return done(id);
    }
    if (name === 'sus_mine') return { data: JSON.parse(localStorage.getItem('__mock_sus') || 'null'), error: null };
    if (name === 'sus_list') return { data: JSON.parse(localStorage.getItem('__mock_sus_list') || '[]'), error: null };
    if (name === 'sus_lift') { localStorage.setItem('__mock_sus_list', '[]'); return { data: null, error: null }; }
    if (/^(mv|bonus)_/.test(name)) {      // بديل الموظف الموقوف: شغالة بس لو الاختبار حط __mock_mv = { inv, state, holds }
      const raw = localStorage.getItem('__mock_mv'); if (!raw) return { data: null, error: { message: 'Could not find the function' } };
      const S = JSON.parse(raw), a = args || {}, done = data => { localStorage.setItem('__mock_mv', JSON.stringify(S)); return { data, error: null }; }, find = id => [...S.state.mine, ...S.state.moves.flatMap(m => m.items)].filter(i => i.id === id);
      if (name === 'mv_inv') return { data: S.inv, error: null };
      if (name === 'mv_ghosts') return { data: S.ghosts || [], error: null };
      if (name === 'mv_state') return { data: S.state, error: null };
      if (name === 'bonus_holds') return { data: S.holds || [], error: null };
      if (name === 'mv_got') a.p_ids.forEach(id => find(id).forEach(i => { i.got_at = at; }));
      if (name === 'mv_ask') find(a.p_id).forEach(i => { i.ask = a.p_text; i.ask_at = at; });
      if (name === 'mv_answer') find(a.p_id).forEach(i => { i.answer = a.p_text; });
      if (name === 'mv_apply') { S.state = S.after || S.state; return done({ id: 1, n: a.p.items.length, lost: 0 }); }
      if (name === 'mv_return') { S.state.moves = []; return done({ back: 3, stay: 0, errors: [] }); }
      if (name === 'bonus_decide') S.holds = S.holds.filter(b => b.id !== a.p_id);
      return done(null);
    }
    if (/^pay_grace_/.test(name)) {      // سماح التأخير: شغالة بس لو الاختبار حط __mock_grace = { mine, range }
      const raw = localStorage.getItem('__mock_grace'); if (!raw) return { data: null, error: { message: 'Could not find the function' } };
      const S = JSON.parse(raw); return { data: name === 'pay_grace_mine' ? S.mine : S.range || [], error: null };
    }
    if (/^staff_/.test(name)) {      // الموظفون السابقون: شغالة بس لو الاختبار حط __mock_staff = [قايمة السابقين]
      const raw = localStorage.getItem('__mock_staff'); if (!raw) return { data: null, error: { message: 'Could not find the function' } };
      const L = JSON.parse(raw), a = args || {};
      if (name === 'staff_former_list') return { data: L, error: null };
      if (name === 'staff_back') localStorage.setItem('__mock_staff', JSON.stringify(L.filter(u => u.id !== a.p_user)));
      return { data: null, error: null };
    }
    if (/^nb_/.test(name)) {      // حضور الموظف الجديد بأثر رجعي: شغالة بس لو الاختبار حط __mock_nb = { state, list }
      const raw = localStorage.getItem('__mock_nb'); if (!raw) return { data: null, error: { message: 'Could not find the function' } };
      const S = JSON.parse(raw), a = args || {}, done = data => { localStorage.setItem('__mock_nb', JSON.stringify(S)); return { data, error: null }; };
      if (name === 'nb_state') return { data: S.state, error: null };
      if (name === 'nb_save') { a.p_days.forEach(x => { const d = S.state.days.find(y => y.d === x.d); d.req = { id: 9, i: x.i, o: x.o, e: x.e || null, f: x.f || null, s: 'wait' }; }); return done(S.state); }
      if (name === 'nb_list') return { data: S.list, error: null };
      if (name === 'nb_decide') { S.list.rows.forEach(r => { if (a.p_ids.includes(r.id)) r.s = a.p_do; }); return done(S.list); }
      return done(S.list);
    }
    if (name === 'hw_state') return { data: JSON.parse(localStorage.getItem('__mock_hw') || 'null'), error: null };
    if (name.startsWith('msg_')) {
      if (localStorage.getItem('__mock_nomsg')) return { data: null, error: { message: 'Could not find the function' } };
      return { data: window.__msg(name, args || {}), error: null };
    }
    if (name === 'rating_data' && localStorage.getItem('__mock_rating')) return { data: { settings: null, grace: 15,
      users: [{ id: 'u-w1', name: WORKER.name, role: 'worker' }, { id: 'u-w2', name: 'محاسب تاني', role: 'worker' }],
      att: [{ emp: 'u-w1', d: today, s: 'present', late: 0, early: 0 }, { emp: 'u-w2', d: today, s: 'present', late: 40, early: 0 }], logs: [],
      tasks: [{ id: 't-2', title: 'فحص ضريبي', who: WORKER.name, created: today, due: today, done: today, quality: 90, returns: 0 }] }, error: null };
    if (/^data_job/.test(name)) {      // التكليفات: شغالة بس لو الاختبار حط __mock_jobs
      const raw = localStorage.getItem('__mock_jobs'); if (!raw) return { data: null, error: { message: 'Could not find the function' } };
      const J = JSON.parse(raw), a = args || {}, me = who(), done = data => { localStorage.setItem('__mock_jobs', JSON.stringify(J)); return { data, error: null }; };
      if (name === 'data_jobs_state') return { data: J.filter(j => me.is_gm ? j.status !== 'cancelled' : j.status === 'open' && j.user_id === me.id), error: null };
      if (name === 'data_jobs_give') { a.p_items.forEach(x => J.push({ id: J.length + 1, kind: x.k, rec_id: x.i, title: x.t, must: x.m, opt: x.o, user_id: a.p_user, user_name: [GM, WORKER].find(u => u.id === a.p_user).name, due: a.p_due, note: a.p_note, status: 'open', reply: '' })); return done(a.p_items.length); }
      if (name === 'data_jobs_close') { J.forEach(j => { if (a.p_ids.includes(j.id)) j.status = a.p_done ? 'done' : 'cancelled'; }); return done(null); }
      const j = J.find(x => x.id === a.p_id); if (name === 'data_job_reply') j.reply = a.p_text; else Object.assign(j, { status: 'done', filled: a.p_values }); return done(null);
    }
    if (/^data_/.test(name)) {      // استكمال البيانات: شغالة بس لو الاختبار حط __mock_dq
      const raw = localStorage.getItem('__mock_dq'); if (!raw) return { data: null, error: { message: 'Could not find the function' } };
      const S = JSON.parse(raw), save = () => { localStorage.setItem('__mock_dq', JSON.stringify(S)); return { data: null, error: null }; };
      if (name === 'data_check_state') return { data: S, error: null };
      if (name === 'data_check_from_set') { S.from = args.p_from; return save(); }
      S.na = S.na.filter(x => !(x.k === args.p_kind && x.f === args.p_field && args.p_ids.includes(x.i)));
      if (args.p_on) args.p_ids.forEach(i => S.na.push({ k: args.p_kind, i, f: args.p_field, r: args.p_reason, by: who().name, at }));
      return save();
    }
    if (/^(tpm_|tps_)/.test(name)) {      // صلاحيات الممولين: شغالة بس لو الاختبار حط __mock_tpm = { base, rows, sec }
      const raw = localStorage.getItem('__mock_tpm'); if (!raw) return { data: null, error: { message: 'Could not find the function' } };
      const S = JSON.parse(raw), a = args || {};
      if (name === 'tps_mine') return { data: S.sec || [], error: null };
      if (name === 'tps_save') { S.saved = a; localStorage.setItem('__mock_tpm', JSON.stringify(S)); return { data: null, error: null }; }
      if (name === 'tpm_save') { S.sent = a.p_rows; S.base = (a.p_rows.find(x => x.id === '*') || { p: {} }).p; S.rows.forEach(r => { r.p = (a.p_rows.find(x => x.id === r.id) || { p: {} }).p; }); localStorage.setItem('__mock_tpm', JSON.stringify(S)); }
      return { data: { base: S.base, rows: S.rows }, error: null };
    }
    if (/^resp_/.test(name)) {      // توزيع المسؤولية: شغال بس لو الاختبار حط __mock_resp = { roles, people, pw }
      const raw = localStorage.getItem('__mock_resp'); if (!raw) return { data: null, error: { message: 'Could not find the function' } };
      if (name === 'resp_save') localStorage.setItem('__mock_resp_sent', JSON.stringify(args.p));
      return { data: JSON.parse(raw), error: null };
    }
    if (/^fin_/.test(name)) {      // الإدارة المالية: شغالة بس لو الاختبار حط __mock_fin = { data, resp }
      const raw = localStorage.getItem('__mock_fin'); if (!raw) return { data: null, error: { message: 'Could not find the function' } };
      const S = JSON.parse(raw), a = args || {}, c = S.data && S.data.claims.find(x => x.id === a.p_id), save = data => { S.sent = [...(S.sent || []), [name, a]]; localStorage.setItem('__mock_fin', JSON.stringify(S)); return { data, error: null }; };
      if (name === 'fin_data') return { data: S.data, error: null };
      if (name === 'fin_resp_list') return { data: S.resp || [], error: null };
      if (name === 'fin_resp_save') { S.resp = a.p.filter(x => x.own); return save(S.resp); }
      if (name === 'fin_claim_save') { const t = S.data.tasks.find(x => x.id === a.p_task), n = { claim_no: 'CLM-9', id: 'c9', task_id: a.p_task, client_id: '1', client_name: t && t.client, task_title: t && t.title, status: 'open', needs_confirm: true, claim_date: a.p_date, created_by: who().name, created_at: a.p_date }; const x = c || n; Object.assign(x, { items: a.p_items, total: a.p_items.reduce((s, i) => s + i.amount, 0), fin_step: 'rev', fin_note: null }); if (!c) S.data.claims.push(x); return save(x); }
      if (name === 'fin_claim_act') { Object.assign(c, a.p_act === 'ok' ? { fin_step: 'gm', fin_rev_by: who().name } : a.p_act === 'back' ? { fin_step: 'back', fin_note: { by: who().name, text: a.p_note } } : a.p_act === 'invoice' ? { status: 'invoiced', inv_status: 'draft' } : { status: 'cancelled' }); return save(c); }
      if (name === 'fin_note_save') { S.data.notes.unshift({ id: 'n9', client_id: a.p_client, note_date: a.p_date, note: a.p_note, promise_date: a.p_promise, promise_amount: a.p_amount, created_by: who().name }); return save(null); }
      return save(null);
    }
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
    if (/^pay_(month|mine|ack|decide|people_set|rating_set)$/.test(name)) {      // المرتبات: بتشتغل بس لو الاختبار حط __mock_pay
      const raw = localStorage.getItem('__mock_pay'); if (!raw) return { data: null, error: null };
      const S = JSON.parse(raw), a = args || {}, own = S.rows.filter(r => r.employee_id === who().id && r.status !== 'draft');
      if (name === 'pay_month') return { data: { today: '2027-02-01', people: S.people, slips: S.slips, flow: S.flow || {}, exp: S.exp || {}, at: S.at || null }, error: null };
      if (name === 'pay_mine') return { data: { rows: own, flow: S.flow || {}, bal: S.people.find(p => p.id === who().id) || null, slips: Object.fromEntries(own.map(r => [r.id, S.slips[r.id]])) }, error: null };
      if (name === 'pay_decide') Object.values(S.slips).forEach(x => x.ev.forEach(e => { if (e.d === a.p_day && e.g === a.p_grp) Object.assign(e, { s: a.p_do, note: a.p_note }); }));
      if (name === 'pay_ack') { const f = (S.flow = S.flow || {})[a.p_slip] = { ...(S.flow || {})[a.p_slip], [a.p_do]: a.p_do === 'ask' ? a.p_note : new Date().toISOString() }; localStorage.setItem('__mock_pay', JSON.stringify(S)); return { data: f, error: null }; }
      if (name === 'pay_people_set') S.saved = a.p_rows;
      if (name === 'pay_rating_set') S.rating = a;
      localStorage.setItem('__mock_pay', JSON.stringify(S)); return { data: null, error: null };
    }
    if (name.startsWith('reg_') || name.startsWith('perm_')) {      // اللائحة وطلبات الإذن: بتشتغل بس لو الاختبار حط __mock_reg
      const raw = localStorage.getItem('__mock_reg'); if (!raw) return { data: null, error: null };
      const S = { signs: {}, pages: {}, items: [], perms: [], on: true, ...JSON.parse(raw) }, me = who(), a = args || {}, fail = m => ({ data: null, error: { message: m } });
      const DOCS = [{ id: 1, code: 'reg', no: 1, title: 'اللائحة الداخلية لتنظيم العمل', effective: '2027-01-01', pages: [{ t: 'أحكام عامة', md: '### الباب الأول\n\n**مادة 1.** نص <b>تجريبي</b>\n\n- نقطة' }, { t: 'الجزاءات', md: '| المخالفة | المرة الأولى |\n| --- | --- |\n| التأخير | إنذار |' }] },
        { id: 2, code: 'secrecy', no: 2, title: 'إقرار سرية بيانات الممولين', pages: [{ t: 'السرية', md: 'أقر بما يلي:\n\n1. بند أول\n2. بند تاني' }] },
        { id: 7, code: 'visa', no: 7, title: 'إقرار استلام بطاقة سداد بنكية (فيزا)', pages: [{ t: 'الفيزا', md: 'استلمت:\n\n{{item}}' }] }].map(d => ({ version: 1, major: true, published_at: at, ...d }));
      const full = i => ({ receipts: [], returned_at: null, ...i, sign_id: (S.signs['7-' + i.id] || {}).id || null, signed_at: (S.signs['7-' + i.id] || {}).at || null });
      const mine = () => DOCS.flatMap(d => (d.code === 'visa' ? S.items.filter(i => !i.returned_at).map(full) : [null]).map(item => { const g = S.signs[d.id + '-' + (item ? item.id : 0)] || {}; return { ...d, n: d.pages.length, pages: S.pages[d.id] || {}, item, sign: g.id || null, signed_at: g.at || null }; }));
      const state = () => ({ req: !me.is_gm && S.on, ok: me.is_gm || !S.on || mine().every(d => d.sign), docs: me.is_gm ? [] : mine(), pend: me.is_gm ? S.perms.filter(q => q.status === 'wait').length : 0, last: 0 });
      const save = data => { localStorage.setItem('__mock_reg', JSON.stringify(S)); return { data, error: null }; };
      const perm = q => ({ used: S.perms.filter(x => x.status === 'ok' && x.kind !== 'absent').length, taken: 3, quota: 15, file_name: null, no_punch: true, late_ask: false, by: GM.name, ...q });
      const myPerms = () => ({ used: perm({}).used, taken: 3, quota: 15, list: S.perms.slice().reverse().map(perm) });
      if (name === 'reg_state') return { data: state(), error: null };
      if (name === 'reg_doc') return { data: DOCS.find(d => d.id === a.p_id), error: null };
      if (name === 'reg_page_ok') { const pg = S.pages[a.p_doc] = S.pages[a.p_doc] || {}; if (a.p_page > 1 && !pg[a.p_page - 1]) return fail('وافق على الصفحة اللي قبلها الأول'); pg[a.p_page] = at; return save(state()); }
      if (name === 'reg_sign') { S.signs[a.p_doc + '-' + (a.p_item || 0)] = { id: Object.keys(S.signs).length + 1, at }; return save(state()); }
      if (name === 'reg_admin') return { data: { on: S.on, docs: DOCS, people: [{ id: WORKER.id, name: WORKER.name, docs: mine() }], items: S.items.map(i => ({ name: WORKER.name, ...full(i) })) }, error: null };
      if (name === 'reg_signed') { const k = Object.keys(S.signs).find(x => S.signs[x].id === a.p_id); return { data: { sign: { ...S.signs[k], user_name: WORKER.name, user_role: 'موظف', user_email: WORKER.email }, doc: DOCS.find(d => d.id === +k.split('-')[0]), item: null, pages: S.pages[+k.split('-')[0]] || {} }, error: null }; }
      if (name === 'reg_item_give') { S.items.push({ id: S.items.length + 1, kind: a.p_kind, user: a.p_user, info: a.p_info, given_at: at, due_at: a.p_due }); return save(S.items.length); }
      if (name === 'reg_item_return') { S.items.find(i => i.id === a.p_id).returned_at = at; return save(null); }
      if (name === 'perm_mine') return { data: myPerms(), error: null };
      if (name === 'perm_send') { S.perms.push({ id: S.perms.length + 1, user_id: me.id, kind: a.p_kind, day: a.p_day, day_to: a.p_day_to || a.p_day, at_time: a.p_time, reason: a.p_reason, status: 'wait', created_at: at }); return save(myPerms()); }
      if (name === 'perm_list') return { data: { list: S.perms.map(q => ({ name: WORKER.name, ...perm(q) })), people: [{ id: WORKER.id, name: WORKER.name, quota: 15, taken: 3 }] }, error: null };
      if (name === 'perm_decide') { Object.assign(S.perms.find(q => q.id === a.p_id), { status: a.p_ok ? 'ok' : 'no', decision_note: a.p_note, decided_at: at }); return save(null); }
      if (name === 'perm_days') return { data: { mis: S.mis || [], ok: S.perms.filter(q => q.status === 'ok' && q.kind !== 'absent').map(q => ({ emp: q.user_id, d: q.day, k: q.kind, t: q.at_time })) }, error: null };
      return save(null);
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
