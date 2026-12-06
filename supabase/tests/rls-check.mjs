import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Database security check. Runs every migration in an in-memory Postgres
 * (PGlite) with a stand-in for Supabase's auth schema, then signs in as
 * different team members and checks what each one can read and change.
 * Run with: npm run test:db
 */
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const migration = readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(join(dir, f), 'utf8'))
  .join('\n')
  // PGlite ships gen_random_uuid() built in; the extension line is for Supabase.
  .replace(/create extension[^;]*;/gi, '');

const db = new PGlite();

// Minimal stand-in for Supabase's auth schema.
await db.exec(`
  create schema auth;
  create table auth.users (id uuid primary key, raw_user_meta_data jsonb default '{}');
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create role authenticated;
`);
await db.exec(migration);
await db.exec(`
  grant usage on schema public, auth to authenticated;
  grant all on all tables in schema public to authenticated;
  grant all on all sequences in schema public to authenticated;
  grant execute on all functions in schema public, auth to authenticated;
`);

const U = {
  admin: '00000000-0000-0000-0000-000000000001',
  manager: '00000000-0000-0000-0000-000000000002',
  designer: '00000000-0000-0000-0000-000000000003',
  editor: '00000000-0000-0000-0000-000000000004',
  outsider: '00000000-0000-0000-0000-000000000005',
};
for (const [name, id] of Object.entries(U)) {
  await db.query(`insert into auth.users (id, raw_user_meta_data) values ($1, $2)`, [id, { full_name: name }]);
}

async function as(user, sql, params = []) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec('reset role;');
  }
}
let failures = 0;
async function expectOk(label, fn) {
  try { const r = await fn(); console.log('PASS', label); return r; }
  catch (e) { failures++; console.log('FAIL', label, '-', e.message); }
}
async function expectError(label, fn) {
  try { await fn(); failures++; console.log('FAIL', label, '- expected an error'); }
  catch (e) { console.log('PASS', label, `(${e.message})`); }
}
function check(label, cond) { if (cond) console.log('PASS', label); else { failures++; console.log('FAIL', label); } }

const profiles = await db.query('select count(*)::int n from public.profiles');
check('profiles created on signup', profiles.rows[0].n === 5);

const ws = (await as(U.admin, `select public.create_workspace('Simplex') as id`)).rows[0].id;
check('admin creates workspace', !!ws);

await expectOk('admin adds manager', () => as(U.admin, `insert into workspace_members values ($1, $2, 'marketing_manager')`, [ws, U.manager]));
await expectOk('manager adds designer', () => as(U.manager, `insert into workspace_members values ($1, $2, 'graphic_designer')`, [ws, U.designer]));
await expectOk('manager adds editor', () => as(U.manager, `insert into workspace_members values ($1, $2, 'video_editor')`, [ws, U.editor]));
await expectError('manager cannot create a super admin', () => as(U.manager, `insert into workspace_members values ($1, $2, 'super_admin')`, [ws, U.outsider]));
await expectError('designer cannot add members', () => as(U.designer, `insert into workspace_members values ($1, $2, 'viewer')`, [ws, U.outsider]));

const t1 = (await as(U.manager, `insert into tasks (workspace_id, title, assignee_id, reviewer_id) values ($1, 'Carousel', $2, $3) returning id`, [ws, U.designer, U.manager])).rows[0].id;
await as(U.manager, `insert into tasks (workspace_id, title, assignee_id) values ($1, 'Reel', $2)`, [ws, U.editor]);
await expectError('designer cannot create tasks', () => as(U.designer, `insert into tasks (workspace_id, title) values ($1, 'x')`, [ws]));

check('manager sees all tasks', (await as(U.manager, 'select * from tasks')).rows.length === 2);
check('designer sees only own task', (await as(U.designer, 'select title from tasks')).rows.map(r => r.title).join() === 'Carousel');
check('outsider sees no workspace', (await as(U.outsider, 'select * from workspaces')).rows.length === 0);
check('outsider sees no tasks', (await as(U.outsider, 'select * from tasks')).rows.length === 0);

await expectOk('designer starts task', () => as(U.designer, `update tasks set status='in_progress' where id=$1`, [t1]));
await expectError('designer cannot skip to completed', () => as(U.designer, `update tasks set status='completed' where id=$1`, [t1]));
await expectOk('designer submits', () => as(U.designer, `update tasks set status='submitted' where id=$1`, [t1]));
await expectError('designer cannot approve own work', () => as(U.designer, `update tasks set status='approved' where id=$1`, [t1]));
await expectError('designer cannot reassign', () => as(U.designer, `update tasks set assignee_id=$2 where id=$1`, [t1, U.editor]));
const editorUpdate = await as(U.editor, `update tasks set status='in_progress' where id=$1`, [t1]);
check("editor cannot touch designer's task (0 rows)", editorUpdate.affectedRows === 0);
await expectOk('manager requests revision', () => as(U.manager, `update tasks set status='needs_revision' where id=$1`, [t1]));

const task = (await db.query('select status, revision_count from tasks where id=$1', [t1])).rows[0];
check('revision counted', task.revision_count === 1 && task.status === 'needs_revision');

const activity = (await db.query(`select count(*)::int n from task_activity where task_id=$1`, [t1])).rows[0].n;
check('status changes logged in task_activity', activity === 3);
check('manager reads audit log', (await as(U.manager, 'select * from audit_logs')).rows.length > 0);
check('designer cannot read audit log', (await as(U.designer, 'select * from audit_logs')).rows.length === 0);
await expectError('nobody writes audit log directly', () => as(U.manager, `insert into audit_logs (workspace_id, action, entity) values ($1,'x','y')`, [ws]));

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
