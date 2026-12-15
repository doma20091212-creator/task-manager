/* ═══════════════════ DATA LAYER (SUPABASE) ═══════════════════ */
async function fetchUsers() {
  const { data, error } = await db.from('app_users').select('*').order('created_at', { ascending: false });
  if (error) { console.error('fetchUsers error:', error); return; }
  users = data || [];
}

async function fetchTasks() {
  const { data, error } = await db.from('tasks').select('*').order('created_date', { ascending: false });
  if (error) { console.error('fetchTasks error:', error); return; }
  tasks = data || [];
  if (tasks.length > 0) {
    if (hasStagesColumn === null) hasStagesColumn = Object.prototype.hasOwnProperty.call(tasks[0], 'stages');
    if (hasProcedureNoColumn === null) hasProcedureNoColumn = Object.prototype.hasOwnProperty.call(tasks[0], 'procedure_no');
    hasReview = Object.prototype.hasOwnProperty.call(tasks[0], 'reviewer');
  } else if (hasReview === null) hasReview = !(await db.from('tasks').select('reviewer').limit(1)).error;
}

async function fetchAll() {
  await Promise.all([fetchUsers(), fetchTasks(), fetchNotifications()]);
}
