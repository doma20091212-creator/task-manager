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
    billing_clients: [{ id: 1, name: 'ممول تجريبي', code: 'C-1', central_account: 'مركزي', fees: [] }],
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
  function rpcResult(name) {
    if (name === 'app_me') return { data: who(), error: null };
    if (name === 'tax_pos_clients') return { data: [{ id: '1', name: 'ممول تجريبي', legal_entity: 'الشركات', activity_start: '2019-03-01', vat_reg_date: null, tax_period: 'calendar', period_start: '', period_end: '' }], error: null };
    if (name === 'att_gate') return { data: JSON.parse(localStorage.getItem('__mock_gate') || 'null'), error: null };
    if (name === 'hr_punch') { localStorage.setItem('__mock_gate', '{"req":true,"ok":true}'); return { data: { check_in: '10:00' }, error: null }; }
    if (name === 'sus_mine') return { data: JSON.parse(localStorage.getItem('__mock_sus') || 'null'), error: null };
    if (name === 'sus_list') return { data: JSON.parse(localStorage.getItem('__mock_sus_list') || '[]'), error: null };
    if (name === 'sus_lift') { localStorage.setItem('__mock_sus_list', '[]'); return { data: null, error: null }; }
    if (name === 'hw_state') return { data: JSON.parse(localStorage.getItem('__mock_hw') || 'null'), error: null };
    if (name === 'app_schema_status') return { data: STATUS, error: null };
    if (name === 'app_schema_dump') return { data: '-- test', error: null };
    return { data: null, error: null };
  }
  function rpcBuilder(name) {
    const b = new Proxy({}, {
      get(_, k) {
        if (k === 'then') return (ok, bad) => Promise.resolve(rpcResult(name)).then(ok, bad);
        return () => b;
      }
    });
    return b;
  }
  const channel = () => { const c = { on: () => c, subscribe: () => c, unsubscribe: () => c }; return c; };
  window.supabase = {
    createClient() {
      return { from: builder, rpc: (n, a) => { (window.__rpc = window.__rpc || []).push([n, a]); return rpcBuilder(n); }, channel, removeChannel() {}, removeAllChannels() {} };
    }
  };
})();
