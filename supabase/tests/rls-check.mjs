import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Database security check. Runs every migration in an in-memory Postgres
 * (PGlite) with stand-ins for Supabase's auth and storage schemas, then signs
 * in as different team members and checks what each one can read and change.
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

// Minimal stand-ins for Supabase's auth and storage schemas.
await db.exec(`
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  create role authenticated;
`);
await db.exec(migration);
await db.exec(`
  grant usage on schema public, auth, storage to authenticated;
  grant all on all tables in schema public, storage to authenticated;
  grant all on all sequences in schema public to authenticated;
  grant execute on all functions in schema public, auth, storage to authenticated;
`);

const U = {
  admin: '00000000-0000-0000-0000-000000000001',
  manager: '00000000-0000-0000-0000-000000000002',
  designer: '00000000-0000-0000-0000-000000000003',
  editor: '00000000-0000-0000-0000-000000000004',
  outsider: '00000000-0000-0000-0000-000000000005',
  viewer: '00000000-0000-0000-0000-000000000006',
};
for (const [name, id] of Object.entries(U)) {
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
    id,
    `${name}@example.com`,
    { full_name: name[0].toUpperCase() + name.slice(1) },
  ]);
}

async function as(user, sql, params = []) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec('reset role;');
  }
}
const one = async (sql, params) => (await db.query(sql, params)).rows[0];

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

console.log('-- Phase 1: workspaces, members, tasks --');
const profiles = await one('select count(*)::int n, min(email) e from public.profiles');
check('profiles created on signup (with email)', profiles.n === 6 && profiles.e.endsWith('@example.com'));

const ws = (await as(U.admin, `select public.create_workspace('Simplex') as id`)).rows[0].id;
check('admin creates workspace', !!ws);

await expectOk('admin adds manager', () => as(U.admin, `insert into workspace_members values ($1, $2, 'marketing_manager')`, [ws, U.manager]));
await expectOk('manager adds designer', () => as(U.manager, `insert into workspace_members values ($1, $2, 'graphic_designer')`, [ws, U.designer]));
await expectOk('manager adds editor', () => as(U.manager, `insert into workspace_members values ($1, $2, 'video_editor')`, [ws, U.editor]));
await expectOk('manager adds viewer', () => as(U.manager, `insert into workspace_members values ($1, $2, 'viewer')`, [ws, U.viewer]));
await expectError('manager cannot create a super admin', () => as(U.manager, `insert into workspace_members values ($1, $2, 'super_admin')`, [ws, U.outsider]));
await expectError('designer cannot add members', () => as(U.designer, `insert into workspace_members values ($1, $2, 'viewer')`, [ws, U.outsider]));

const t1 = (await as(U.manager, `insert into tasks (workspace_id, title, assignee_id, reviewer_id, due_at) values ($1, 'Carousel', $2, $3, now() + interval '2 days') returning id`, [ws, U.designer, U.manager])).rows[0].id;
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
await expectOk('manager requests revision (with note)', () => as(U.manager, `select * from change_task_status($1, 'needs_revision', 'Use the new logo')`, [t1]));

const task = await one('select status, revision_count from tasks where id=$1', [t1]);
check('revision counted', task.revision_count === 1 && task.status === 'needs_revision');

const activity = (await one(`select count(*)::int n from task_activity where task_id=$1 and event='status_changed'`, [t1])).n;
check('status changes logged in task_activity', activity === 3);
check('manager reads audit log', (await as(U.manager, 'select * from audit_logs')).rows.length > 0);
check('designer cannot read audit log', (await as(U.designer, 'select * from audit_logs')).rows.length === 0);
await expectError('nobody writes audit log directly', () => as(U.manager, `insert into audit_logs (workspace_id, action, entity) values ($1,'x','y')`, [ws]));

console.log('\n-- Phase 2: workflow details --');
await expectError('revision request without a note is refused', async () => {
  await as(U.designer, `update tasks set status='in_progress' where id=$1`, [t1]);
  await as(U.designer, `update tasks set status='submitted' where id=$1`, [t1]);
  await as(U.manager, `update tasks set status='needs_revision' where id=$1`, [t1]);
});
const noteRow = await one(`select comment from task_activity where task_id=$1 and to_status='needs_revision' order by created_at limit 1`, [t1]);
check('revision note stored in history', noteRow?.comment === 'Use the new logo');

const afterResubmit = await one('select submitted_at, status from tasks where id=$1', [t1]);
const firstSubmit = (await one(`select min(created_at) m from task_activity where task_id=$1 and to_status='submitted'`, [t1])).m;
check('submitted_at keeps the first submission time', afterResubmit.status === 'submitted' && afterResubmit.submitted_at.getTime() <= new Date(firstSubmit).getTime() + 1000);

await as(U.designer, `update tasks set revision_count = 0, submitted_at = null where id=$1`, [t1]);
const guarded = await one('select revision_count, submitted_at from tasks where id=$1', [t1]);
check('system columns cannot be overwritten', guarded.revision_count === 1 && guarded.submitted_at !== null);

const t3 = (await as(U.manager, `insert into tasks (workspace_id, title, assignee_id, status, revision_count) values ($1, 'Thumbnail', $2, 'completed', 9) returning id, status, revision_count, created_by`, [ws, U.designer])).rows[0];
check('new tasks always start as assigned with a clean history', t3.status === 'assigned' && t3.revision_count === 0 && t3.created_by === U.manager);
await expectOk('assignee updates progress', () => as(U.designer, `update tasks set progress=40 where id=$1`, [t3.id]));
const upd = await one(`select detail from task_activity where task_id=$1 and event='updated'`, [t3.id]);
check('field edits recorded in history', JSON.stringify(upd?.detail) === '{"fields":["progress"]}');
await expectError('assignee cannot move the due date', () => as(U.designer, `update tasks set due_at=now() + interval '9 days' where id=$1`, [t3.id]));
check('a different member cannot update progress (0 rows)', (await as(U.editor, `update tasks set progress=90 where id=$1`, [t3.id])).affectedRows === 0);

console.log('\n-- Phase 2: notifications --');
const designerNotes = (await as(U.designer, `select kind, message from notifications order by created_at`)).rows;
check('assignee notified of new tasks', designerNotes.filter(n => n.kind === 'task_assigned').length === 2);
check('assignee notified of revision request with the note', designerNotes.some(n => n.kind === 'revision_requested' && n.message.includes('Use the new logo')));
const managerNotes = (await as(U.manager, `select kind from notifications`)).rows;
check('reviewer notified on submission', managerNotes.filter(n => n.kind === 'task_submitted').length === 2);
check('nobody is notified about their own action', !managerNotes.some(n => n.kind === 'task_assigned'));
check('users only see their own notifications', (await as(U.editor, `select * from notifications where user_id <> $1`, [U.editor])).rows.length === 0);
await expectError('users cannot create notifications directly', () => as(U.designer, `insert into notifications (workspace_id, user_id, kind, message) values ($1, $2, 'task_comment', 'x')`, [ws, U.editor]));
await as(U.designer, `update notifications set read_at = now() where read_at is null`);
check('user can mark notifications read', (await as(U.designer, `select count(*)::int n from notifications where read_at is null`)).rows[0].n === 0);

await as(U.manager, `select * from change_task_status($1, 'approved')`, [t1]);
check('assignee notified on approval', (await as(U.designer, `select 1 from notifications where kind='task_approved'`)).rows.length === 1);

console.log('\n-- Phase 2: comments --');
await expectOk('assignee comments on own task', () => as(U.designer, `insert into task_activity (workspace_id, task_id, actor_id, event, comment) values ($1, $2, $3, 'comment', 'Final files attached')`, [ws, t1, U.designer]));
check('reviewer notified of comment', (await as(U.manager, `select 1 from notifications where kind='task_comment'`)).rows.length === 1);
await expectError("other member cannot comment on a task they can't see", () => as(U.editor, `insert into task_activity (workspace_id, task_id, actor_id, event, comment) values ($1, $2, $3, 'comment', 'hi')`, [ws, t1, U.editor]));
await expectError('cannot comment as someone else', () => as(U.designer, `insert into task_activity (workspace_id, task_id, actor_id, event, comment) values ($1, $2, $3, 'comment', 'fake')`, [ws, t1, U.manager]));
await expectError('cannot forge a status_changed history entry', () => as(U.designer, `insert into task_activity (workspace_id, task_id, actor_id, event) values ($1, $2, $3, 'status_changed')`, [ws, t1, U.designer]));

await expectError('cannot assign a task to someone outside the workspace', () => as(U.manager, `insert into tasks (workspace_id, title, assignee_id) values ($1, 'x', $2)`, [ws, U.outsider]));
const counts = await one('select comment_count, attachment_count from tasks where id=$1', [t1]);
check('comment count maintained', counts.comment_count === 1);
await as(U.designer, `update tasks set comment_count = 99 where id=$1`, [t1]);
check('clients cannot fake counts', (await one('select comment_count from tasks where id=$1', [t1])).comment_count === 1);

console.log('\n-- Phase 2: attachments and storage --');
await expectOk('assignee adds a link', () => as(U.designer, `insert into task_attachments (workspace_id, task_id, kind, name, url) values ($1, $2, 'link', 'Drive folder', 'https://drive.example.com/x')`, [ws, t1]));
await expectError('javascript: links are rejected', () => as(U.designer, `insert into task_attachments (workspace_id, task_id, kind, name, url) values ($1, $2, 'link', 'bad', 'javascript:alert(1)')`, [ws, t1]));
await expectError("member cannot attach to a task they can't see", () => as(U.editor, `insert into task_attachments (workspace_id, task_id, kind, name, url) values ($1, $2, 'link', 'x', 'https://x.com')`, [ws, t1]));
check("member cannot see another task's attachments", (await as(U.editor, `select * from task_attachments`)).rows.length === 0);
check('attachment count maintained', (await one('select attachment_count n from tasks where id=$1', [t1])).n === 1);
check('file_added logged', (await one(`select count(*)::int n from task_activity where task_id=$1 and event='file_added'`, [t1])).n === 1);
await expectOk('assignee uploads to task folder', () => as(U.designer, `insert into storage.objects (bucket_id, name) values ('task-files', $1)`, [`${ws}/${t1}/proof.png`]));
await expectError("other member cannot upload to someone else's task folder", () => as(U.editor, `insert into storage.objects (bucket_id, name) values ('task-files', $1)`, [`${ws}/${t1}/x.png`]));
check("other member cannot read someone else's task files", (await as(U.editor, `select * from storage.objects`)).rows.length === 0);
check('assignee can read own task files', (await as(U.designer, `select * from storage.objects`)).rows.length === 1);

console.log('\n-- Event ordering --');
// One transaction that writes several events must still record them in order.
await db.exec('begin');
await as(U.designer, `insert into task_activity (workspace_id, task_id, actor_id, event, comment) values ($1, $2, $3, 'comment', 'first in tx')`, [ws, t1, U.designer]);
await as(U.designer, `insert into task_activity (workspace_id, task_id, actor_id, event, comment) values ($1, $2, $3, 'comment', 'second in tx')`, [ws, t1, U.designer]);
await db.exec('commit');
const inTx = (await db.query(`select comment from task_activity where comment in ('first in tx', 'second in tx') order by created_at desc`)).rows.map(r => r.comment);
check('events in one transaction keep their order (newest first)', inTx.join() === 'second in tx,first in tx');
const notes = (await db.query(`select message from notifications where user_id = $1 and message like '%in tx%' order by created_at desc`, [U.manager])).rows.map(r => r.message);
check('notifications from one transaction keep their order', notes.length === 2 && notes[0].includes('second in tx'));

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
