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
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid default auth.uid());
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  -- Like Supabase: new functions are executable by default, so a migration's
  -- own REVOKE statements are what restrict them (and are tested below).
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  grant usage on schema auth, storage to anon, authenticated, service_role;
  grant execute on all functions in schema auth, storage to anon, authenticated, service_role;
`);
await db.exec(migration);
await db.exec(`
  grant usage on schema public to anon, authenticated, service_role;
  grant all on all tables in schema public, storage to authenticated, service_role;
  grant all on all sequences in schema public to authenticated, service_role;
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
/** Run as the API server's service role (no user session). */
async function asService(sql, params = []) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); set role service_role;`);
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec('reset role;');
  }
}
/** Run with no session at all (Supabase's anon key). */
async function asAnon(sql, params = []) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); set role anon;`);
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

console.log('\n-- Phase 3: campaigns --');
await expectOk('manager adds a content creator and an executive', async () => {
  for (const [name, id] of [['creator', '00000000-0000-0000-0000-000000000007'], ['exec', '00000000-0000-0000-0000-000000000008']]) {
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name}@example.com`, { full_name: name }]);
  }
  await as(U.admin, `insert into workspace_members values ($1, '00000000-0000-0000-0000-000000000007', 'content_creator')`, [ws]);
  await as(U.admin, `insert into workspace_members values ($1, '00000000-0000-0000-0000-000000000008', 'social_media_executive')`, [ws]);
});
U.creator = '00000000-0000-0000-0000-000000000007';
U.exec = '00000000-0000-0000-0000-000000000008';

const camp = (await as(U.manager, `insert into campaigns (workspace_id, name, start_date, end_date) values ($1, 'Monsoon', '2027-06-01', '2027-07-31') returning id`, [ws])).rows[0].id;
check('manager creates a campaign', !!camp);
await expectError('creator cannot create campaigns', () => as(U.creator, `insert into campaigns (workspace_id, name) values ($1, 'x')`, [ws]));
await expectError('campaign end must follow its start', () => as(U.manager, `insert into campaigns (workspace_id, name, start_date, end_date) values ($1, 'x', '2027-02-01', '2027-01-01')`, [ws]));
check('outsider sees no campaigns', (await as(U.outsider, 'select * from campaigns')).rows.length === 0);

console.log('\n-- Phase 3: content items --');
const c1 = (await as(U.creator, `insert into content_items (workspace_id, campaign_id, title, status, revision_count) values ($1, $2, 'Monsoon reel', 'approved', 7) returning *`, [ws, camp])).rows[0];
check('new content starts as draft, owned by its creator', c1.status === 'draft' && c1.owner_id === U.creator && c1.revision_count === 0 && c1.created_by === U.creator);
await expectError('designer cannot create content', () => as(U.designer, `insert into content_items (workspace_id, title) values ($1, 'x')`, [ws]));
await expectError('a viewer cannot be the owner', () => as(U.manager, `insert into content_items (workspace_id, title, owner_id) values ($1, 'x', $2)`, [ws, U.viewer]));
await expectError('the reviewer must differ from the owner', () => as(U.creator, `insert into content_items (workspace_id, title, reviewer_id) values ($1, 'x', $2)`, [ws, U.creator]));
check('viewer can read the content calendar', (await as(U.viewer, 'select * from content_items')).rows.length === 1);
check('outsider sees no content', (await as(U.outsider, 'select * from content_items')).rows.length === 0);
check('creation is recorded in history', (await one(`select count(*)::int n from content_activity where content_id=$1 and event='created'`, [c1.id])).n === 1);

await expectOk('owner sets the reviewer and brief', () => as(U.creator, `update content_items set reviewer_id=$2, brief='Rain test' where id=$1`, [c1.id, U.manager]));
await expectError('designer cannot edit content', async () => {
  const r = await as(U.designer, `update content_items set title='x' where id=$1`, [c1.id]);
  if (r.affectedRows === 0) throw new Error('0 rows (hidden by policy)');
});
await expectError('owner cannot reassign ownership', () => as(U.creator, `update content_items set owner_id=$2 where id=$1`, [c1.id, U.manager]));
await expectError('cannot submit without a platform version', () => as(U.creator, `update content_items set status='submitted' where id=$1`, [c1.id]));

console.log('\n-- Phase 3: platform versions and media --');
const v1 = (await as(U.creator, `insert into content_variants (content_id, platform, format, caption, hashtags) values ($1, 'instagram', 'reel', 'Rain-proof', '{steel}') returning *`, [c1.id])).rows[0];
check('owner adds a platform version (workspace filled in)', v1.workspace_id === ws);
await expectError('format must fit the platform', () => as(U.creator, `insert into content_variants (content_id, platform, format) values ($1, 'youtube', 'reel')`, [c1.id]));
await expectError('designer cannot add versions', () => as(U.designer, `insert into content_variants (content_id, platform, format) values ($1, 'facebook', 'post')`, [c1.id]));

const m1 = (await as(U.designer, `insert into media_assets (workspace_id, name, kind, mime_type, size_bytes, width, height, duration_seconds, storage_path) values ($1, 'reel.mp4', 'video', 'video/mp4', 1000, 1080, 1920, 20, $2) returning *`, [ws, `${ws}/reel.mp4`])).rows[0];
check('designer uploads to the media library', m1.uploaded_by === U.designer);
await expectError('viewer cannot upload media', () => as(U.viewer, `insert into media_assets (workspace_id, name, kind, mime_type, size_bytes, storage_path) values ($1, 'x', 'image', 'image/png', 1, 'x')`, [ws]));
check('viewer cannot browse the media library', (await as(U.viewer, 'select * from media_assets')).rows.length === 0);
await as(U.designer, `update media_assets set rights_notes='Own footage', size_bytes=1, storage_path='hack' where id=$1`, [m1.id]);
const m1after = await one('select rights_notes, size_bytes, storage_path from media_assets where id=$1', [m1.id]);
check('uploader edits notes but not file facts', m1after.rights_notes === 'Own footage' && Number(m1after.size_bytes) === 1000 && m1after.storage_path.endsWith('reel.mp4'));
check("editor cannot edit someone else's media (0 rows)", (await as(U.editor, `update media_assets set name='x' where id=$1`, [m1.id])).affectedRows === 0);
await expectOk('owner attaches media to the version', () => as(U.creator, `insert into variant_media (variant_id, media_id, position) values ($1, $2, 0)`, [v1.id, m1.id]));
await expectError('media in use cannot be deleted', () => as(U.designer, `delete from media_assets where id=$1`, [m1.id]));
await expectOk('designer uploads a media file to storage', () => as(U.designer, `insert into storage.objects (bucket_id, name) values ('media', $1)`, [`${ws}/reel.mp4`]));
check('viewer cannot read media files', (await as(U.viewer, `select * from storage.objects where bucket_id='media'`)).rows.length === 0);

console.log('\n-- Phase 3: workflow --');
await expectOk('owner submits', () => as(U.creator, `update content_items set status='submitted' where id=$1`, [c1.id]));
check('reviewer notified of submission', (await as(U.manager, `select 1 from notifications where kind='content_submitted' and content_id=$1`, [c1.id])).rows.length === 1);
await expectError('owner cannot edit after submitting', () => as(U.creator, `update content_items set title='changed' where id=$1`, [c1.id]));
check('owner cannot change versions after submitting (0 rows)', (await as(U.creator, `update content_variants set caption='x' where id=$1`, [v1.id])).affectedRows === 0);
await expectError('owner cannot approve own content', () => as(U.creator, `update content_items set status='approved' where id=$1`, [c1.id]));
await expectError('revision request needs a note', () => as(U.manager, `update content_items set status='needs_revision' where id=$1`, [c1.id]));
await expectOk('reviewer requests changes with a note', () => as(U.manager, `select * from change_content_status($1, 'needs_revision', 'Shorter hook')`, [c1.id]));
check('owner notified with the note', (await as(U.creator, `select message from notifications where kind='content_revision_requested'`)).rows[0]?.message.includes('Shorter hook'));
check('revision counted', (await one('select revision_count from content_items where id=$1', [c1.id])).revision_count === 1);
await expectOk('owner resubmits', () => as(U.creator, `update content_items set status='submitted' where id=$1`, [c1.id]));
await expectOk('reviewer approves', () => as(U.manager, `update content_items set status='approved' where id=$1`, [c1.id]));
check('owner notified of approval', (await as(U.creator, `select 1 from notifications where kind='content_approved'`)).rows.length === 1);
await expectError('creator cannot schedule', () => as(U.creator, `update content_items set status='scheduled', publish_at=now() + interval '1 day' where id=$1`, [c1.id]));
await expectError('cannot schedule without a future publish time', () => as(U.exec, `update content_items set status='scheduled' where id=$1`, [c1.id]));
await expectOk('executive schedules for tomorrow', () => as(U.exec, `update content_items set status='scheduled', publish_at=now() + interval '1 day' where id=$1`, [c1.id]));
await expectError('creator cannot reschedule scheduled content', () => as(U.creator, `update content_items set publish_at=now() + interval '2 days' where id=$1`, [c1.id]));
await expectError('cannot move scheduled content into the past', () => as(U.exec, `update content_items set publish_at=now() - interval '1 day' where id=$1`, [c1.id]));
await expectOk('executive reschedules', () => as(U.exec, `update content_items set publish_at=now() + interval '3 days' where id=$1`, [c1.id]));
check('reschedule recorded in history', (await one(`select count(*)::int n from content_activity where content_id=$1 and event='rescheduled'`, [c1.id])).n >= 1);
await expectOk('executive marks it published with the link', () => as(U.exec, `select * from change_content_status($1, 'published', null, 'https://instagram.com/p/abc')`, [c1.id]));
check('published link stored', (await one('select published_url from content_items where id=$1', [c1.id])).published_url === 'https://instagram.com/p/abc');
await expectError('published content is final', () => as(U.admin, `update content_items set title='late edit' where id=$1`, [c1.id]));
check('every status change audited (6 moves)', (await one(`select count(*)::int n from audit_logs where entity='content' and entity_id=$1`, [c1.id])).n === 6);
await expectError('nobody writes content history directly', () => as(U.manager, `insert into content_activity (workspace_id, content_id, event) values ($1, $2, 'created')`, [ws, c1.id]));

console.log('\n-- Phase 3: duplicate, tasks, delete --');
const dup = (await as(U.creator, `select * from duplicate_content($1)`, [c1.id])).rows[0];
check('duplicate is a fresh draft owned by the duplicator', dup.status === 'draft' && dup.owner_id === U.creator && dup.title === 'Copy of Monsoon reel' && dup.publish_at === null);
check('duplicate copies versions and media', (await one(`select count(*)::int n from variant_media vm join content_variants v on v.id = vm.variant_id where v.content_id=$1`, [dup.id])).n === 1);
check('duplicate recorded in history', (await one(`select count(*)::int n from content_activity where content_id=$1 and event='duplicated'`, [dup.id])).n === 1);
const linked = (await as(U.manager, `insert into tasks (workspace_id, title, assignee_id, content_id) values ($1, 'Edit monsoon reel', $2, $3) returning content_id`, [ws, U.editor, dup.id])).rows[0];
check('manager creates a production task for content', linked.content_id === dup.id);
check('task creation recorded on the content', (await one(`select count(*)::int n from content_activity where content_id=$1 and event='task_created'`, [dup.id])).n === 1);
const otherWs = (await as(U.outsider, `select public.create_workspace('Other') as id`)).rows[0].id;
await expectError("a task can't link to another workspace's content", () => as(U.outsider, `insert into tasks (workspace_id, title, content_id) values ($1, 'x', $2)`, [otherWs, dup.id]));
check("editor can't delete content (0 rows)", (await as(U.editor, `delete from content_items where id=$1`, [dup.id])).affectedRows === 0);
await expectOk('owner deletes own draft', () => as(U.creator, `delete from content_items where id=$1`, [dup.id]));
check('linked task kept, link cleared', (await one(`select content_id from tasks where title='Edit monsoon reel'`)).content_id === null);

console.log('\n-- Phase 4: metric catalogue --');
const catalog = await import('../../packages/shared/src/metric-catalog.ts');
const sqlKeys = (await one('select public.metric_keys() k')).k;
const sqlManual = (await one('select public.manual_metric_keys() k')).k;
check('database metric keys match the shared catalogue', JSON.stringify([...sqlKeys].sort()) === JSON.stringify(catalog.METRIC_KEYS.slice().sort()));
check('database manual metrics match the shared catalogue',
  JSON.stringify([...sqlManual].sort()) === JSON.stringify(catalog.METRICS.filter((m) => m.origin === 'manual').map((m) => m.key).sort()));

console.log('\n-- Phase 4: targets --');
const tgCols = `(workspace_id, scope, platform, employee_id, metric_key, display_name, unit, source, period_type, start_date, end_date, target_value, owner_id, created_by)`;
const insertTarget = (user, v) => as(user, `insert into targets ${tgCols} values ($1,$2,$3,$4,$5,$6,$7,$8,'month','2026-12-01','2026-12-31',$9,$10,$11) returning *`,
  [ws, v.scope ?? 'company', v.platform ?? null, v.employee ?? null, v.metric ?? 'reels_published', v.name ?? 'Reels', v.unit ?? 'reels', v.source ?? 'calculated', v.value ?? 16, v.owner ?? null, v.createdBy ?? null]);
const companyTarget = (await insertTarget(U.manager, { createdBy: U.designer, owner: U.exec })).rows[0];
check('manager creates a company target (creator recorded as the manager)', companyTarget.created_by === U.manager);
await expectError('designer cannot create targets', () => insertTarget(U.designer, {}));
await expectError('source must match the metric (calculated metric marked manual)', () => insertTarget(U.manager, { source: 'manual' }));
await expectError('unknown metrics are refused', () => insertTarget(U.manager, { metric: 'made_up', source: 'manual' }));
await expectError('company targets cannot name a platform', () => insertTarget(U.manager, { platform: 'instagram' }));
await expectError('target value must be positive', () => insertTarget(U.manager, { value: 0 }));
const platformTarget = (await insertTarget(U.manager, { scope: 'platform', platform: 'instagram', metric: 'reach', source: 'manual', unit: 'accounts', value: 50000 })).rows[0];
const designerTarget = (await insertTarget(U.manager, { scope: 'employee', employee: U.designer, metric: 'designs_completed', unit: 'designs', value: 8 })).rows[0];
await insertTarget(U.manager, { scope: 'employee', employee: U.editor, metric: 'videos_edited', unit: 'videos', value: 6 });
await expectError('a viewer cannot have an employee target', () => insertTarget(U.manager, { scope: 'employee', employee: U.viewer }));
await expectError('a viewer cannot own a target', () => insertTarget(U.manager, { owner: U.viewer }));
await expectError('an outsider cannot have an employee target', () => insertTarget(U.manager, { scope: 'employee', employee: U.outsider }));
await expectError('the period must not end before it starts', () => as(U.manager,
  `insert into targets (workspace_id, scope, metric_key, display_name, unit, source, period_type, start_date, end_date, target_value) values ($1,'company','reels_published','x','reels','calculated','custom','2026-12-10','2026-12-01',5)`, [ws]));

const names = async (user) => (await as(user, 'select metric_key from targets order by metric_key')).rows.map((r) => r.metric_key).join();
check('manager sees every target', (await names(U.manager)) === 'designs_completed,reach,reels_published,videos_edited');
check('designer sees shared targets and their own only', (await names(U.designer)) === 'designs_completed,reach,reels_published');
check('editor sees shared targets and their own only', (await names(U.editor)) === 'reach,reels_published,videos_edited');
check('viewer sees company and platform targets only', (await names(U.viewer)) === 'reach,reels_published');
check('outsider sees no targets', (await names(U.outsider)) === '');
check('viewer can open a platform target', (await as(U.viewer, 'select id from targets where id=$1', [platformTarget.id])).rows.length === 1);

await expectOk('manager raises a target', () => as(U.manager, `update targets set target_value = 20 where id=$1`, [companyTarget.id]));
await expectError("the metric of a target can't change", () => as(U.manager, `update targets set metric_key='posts_published' where id=$1`, [companyTarget.id]));
await expectError("the person of a target can't change", () => as(U.manager, `update targets set employee_id=$2 where id=$1`, [designerTarget.id, U.editor]));
check('designer cannot edit their own target (0 rows)', (await as(U.designer, `update targets set target_value=1 where id=$1`, [designerTarget.id])).affectedRows === 0);
check('executive cannot delete targets (0 rows)', (await as(U.exec, `delete from targets where id=$1`, [companyTarget.id])).affectedRows === 0);
check('target changes are audited', (await one(`select count(*)::int n from audit_logs where entity='target' and entity_id=$1`, [companyTarget.id])).n === 2);

console.log('\n-- Phase 4: manual metric values --');
const entryCols = `(workspace_id, metric_key, scope, platform, employee_id, period_start, period_end, value, recorded_by)`;
const insertEntry = (user, v) => as(user, `insert into metric_entries ${entryCols} values ($1,$2,$3,$4,$5,'2026-12-01','2026-12-07',$6,$7) returning *`,
  [ws, v.metric ?? 'reach', v.scope ?? 'platform', v.platform === undefined ? 'instagram' : v.platform, v.employee ?? null, v.value ?? 1200, v.recordedBy ?? null]);
const reachEntry = (await insertEntry(U.exec, { recordedBy: U.manager })).rows[0];
check('executive records platform reach (recorded as themselves)', reachEntry.recorded_by === U.exec && reachEntry.source === 'manual');
await expectError('designer cannot record platform figures', () => insertEntry(U.designer, {}));
await expectError('viewer cannot record values', () => insertEntry(U.viewer, {}));
const ownEntry = (await insertEntry(U.designer, { metric: 'replies_sent', scope: 'employee', platform: null, employee: U.designer, value: 14 })).rows[0];
check('designer records a value for their own personal target', !!ownEntry);
await expectError("designer cannot record a colleague's values", () => insertEntry(U.designer, { metric: 'replies_sent', scope: 'employee', platform: null, employee: U.editor }));
await expectError("executive cannot record a colleague's personal values", () => insertEntry(U.exec, { metric: 'replies_sent', scope: 'employee', platform: null, employee: U.designer }));
await expectError('calculated metrics cannot be entered by hand', () => insertEntry(U.manager, { metric: 'reels_published' }));
await expectError('negative values are refused', () => insertEntry(U.manager, { value: -5 }));
check('editor cannot see the designer personal value', (await as(U.editor, `select * from metric_entries where id=$1`, [ownEntry.id])).rows.length === 0);
check('viewer sees platform values only', (await as(U.viewer, 'select metric_key from metric_entries')).rows.map((r) => r.metric_key).join() === 'reach');
check('values cannot be edited, only re-recorded (0 rows)', (await as(U.exec, `update metric_entries set value=99999 where id=$1`, [reachEntry.id])).affectedRows === 0);
check("designer cannot delete the executive's value (0 rows)", (await as(U.designer, `delete from metric_entries where id=$1`, [reachEntry.id])).affectedRows === 0);
check('designer deletes their own value', (await as(U.designer, `delete from metric_entries where id=$1`, [ownEntry.id])).affectedRows === 1);
const auditN = await one(`select string_agg(action, ',' order by created_at) a from audit_logs where entity='metric_entry'`);
check('recording and deleting values is audited', auditN.a === 'metric_entry.recorded,metric_entry.recorded,metric_entry.deleted');

console.log('\n-- Phase 4: calculated facts and team report --');
const design = (await as(U.manager, `insert into tasks (workspace_id, title, assignee_id, deliverable, due_at) values ($1, 'Diwali poster', $2, 'design', now() + interval '1 day') returning id`, [ws, U.designer])).rows[0].id;
await expectError('assignee cannot change the deliverable type', () => as(U.designer, `update tasks set deliverable='script' where id=$1`, [design]));
for (const st of ['in_progress', 'submitted', 'approved', 'completed']) await as(U.manager, `update tasks set status=$2 where id=$1`, [design, st]);
const window = [ws, new Date(Date.now() - 86_400_000).toISOString(), new Date(Date.now() + 10 * 86_400_000).toISOString()];
const mFacts = (await as(U.manager, `select public.metric_facts($1, $2, $3) f`, window)).rows[0].f;
check('facts include published platform versions', mFacts.published.length >= 1 && mFacts.published.every((p) => p.platform && p.format && p.at));
const doneDesign = mFacts.completedTasks.find((t) => t.deliverable === 'design');
check('facts include the completed design with its assignee for managers', doneDesign?.assigneeId === U.designer && doneDesign.taskId === design);
const eFacts = (await as(U.editor, `select public.metric_facts($1, $2, $3) f`, window)).rows[0].f;
const masked = eFacts.completedTasks.find((t) => t.deliverable === 'design');
check("colleagues see the count but not whose task it was", !!masked && masked.assigneeId === null && masked.taskId === null);
const dFacts = (await as(U.designer, `select public.metric_facts($1, $2, $3) f`, window)).rows[0].f;
check('people see their own completed tasks', dFacts.completedTasks.find((t) => t.deliverable === 'design')?.assigneeId === U.designer);
await expectError('outsiders cannot read facts', () => as(U.outsider, `select public.metric_facts($1, $2, $3)`, window));
await expectError('facts need a sensible date window', () => as(U.manager, `select public.metric_facts($1, $3, $2)`, window));
const teamM = (await as(U.manager, `select * from public.team_report($1, $2, $3)`, window)).rows;
check('managers get one team row per person', teamM.length >= 2 && teamM.every((r) => r.user_id !== null) && Number(teamM.find((r) => r.user_id === U.designer)?.completed) >= 1);
const teamV = (await as(U.viewer, `select * from public.team_report($1, $2, $3)`, window)).rows;
check('viewers get team totals only', teamV.length === 1 && teamV[0].user_id === null && Number(teamV[0].completed) >= 1);
await expectError('team members cannot open reports', () => as(U.designer, `select * from public.team_report($1, $2, $3)`, window));

console.log('\n-- Phase 5: brand profile --');
const brandCols = `(workspace_id, name, voice, languages, approved_facts, prohibited_claims)`;
const brand = (await as(U.manager, `insert into brand_profiles ${brandCols} values ($1, 'Simplex', 'Warm', array['en','ml'], '["Steel frames"]', '["Unbreakable"]') returning *`, [ws])).rows[0];
check('manager saves the brand profile (recorded as the manager)', brand.updated_by === U.manager && brand.is_default === true);
await expectError('designer cannot edit the brand profile', () => as(U.designer, `update brand_profiles set voice='x' where id=$1 returning id`, [brand.id]).then((r) => { if (r.rows.length === 0) throw new Error('0 rows'); }));
await expectError('only one default brand profile per workspace', () => as(U.manager, `insert into brand_profiles (workspace_id, name) values ($1, 'Second')`, [ws]));
await expectError('only English and Malayalam are allowed', () => as(U.manager, `update brand_profiles set languages=array['fr'] where id=$1`, [brand.id]));
check('team members can read the brand profile', (await as(U.designer, 'select id from brand_profiles')).rows.length === 1);
check('outsiders cannot read it', (await as(U.outsider, 'select id from brand_profiles where workspace_id=$1', [ws])).rows.length === 0);
check('brand profile changes are audited', (await one(`select count(*)::int n from audit_logs where entity='brand_profile'`)).n >= 1);

console.log('\n-- Phase 5: AI settings and the generation log --');
await expectOk('manager sets the monthly AI budget', () => as(U.manager, `insert into ai_settings (workspace_id, monthly_token_budget) values ($1, 1000)`, [ws]));
check('creator cannot change the AI budget (0 rows)', (await as(U.creator, `update ai_settings set monthly_token_budget=999999 where workspace_id=$1`, [ws])).affectedRows === 0);
check('budget change audited', (await one(`select count(*)::int n from audit_logs where entity='ai_settings'`)).n === 1);
await expectError('nobody inserts AI generations directly', () => as(U.manager, `insert into ai_generations (workspace_id, feature, model, reserved_tokens) values ($1, 'ideas', 'm', 10)`, [ws]));

const reserve = (actor, tokens, wsId = ws) => asService(`select public.ai_reserve($1, $2, 'ideas', 'claude-sonnet-5-5', 'en', 'test', $3, 5000) id`, [wsId, actor, tokens]);
const settle = (id, status, input, output, uncertain = false, wsId = ws) =>
  asService(`select public.ai_settle($1, $2, $3, $4, $5, $6, '{"ok":true}', '[]', 0.001, 'USD', '{}', null)`, [id, wsId, status, input, output, uncertain]);

await expectError('signed-in users cannot call ai_reserve', () => as(U.manager, `select public.ai_reserve($1, $2, 'ideas', 'm', 'en', '', 10, 5000)`, [ws, U.manager]));
await expectError('signed-in users cannot call ai_settle', () => as(U.manager, `select public.ai_settle(gen_random_uuid(), $1, 'draft', 1, 1, false, null, '[]', null, null, null, null)`, [ws]));
await expectError('forged actor: an outsider cannot reserve', () => reserve(U.outsider, 10));
await expectError('forged actor: a viewer cannot reserve', () => reserve(U.viewer, 10));
await expectError('forged actor: a designer (no AI access) cannot reserve', () => reserve(U.designer, 10));
await expectError('forged actor: an admin of another workspace cannot reserve here', () => reserve(U.outsider, 10, ws));
await expectError('a reservation must be positive', () => reserve(U.creator, 0));

console.log('\n-- Phase 5: budget reservation and settlement --');
const g1 = (await reserve(U.creator, 600)).rows[0].id;
check('creator reserves 600 of 1000 tokens', !!g1);
await expectError('a second reservation that would pass the budget is refused', () => reserve(U.exec, 500));
await expectOk('settle the first with actual usage (150 tokens)', () => settle(g1, 'draft', 100, 50));
const g2 = (await reserve(U.exec, 800)).rows[0].id;
check('after settling, 150 used + 800 reserved fits the budget', !!g2);
await expectError('150 used + 800 held + 100 more is refused', () => reserve(U.creator, 100));
await expectOk('a request that failed before sending releases its reservation', () => settle(g2, 'failed', 0, 0, false));
const g3 = (await reserve(U.creator, 100)).rows[0].id;
check('released tokens can be reserved again', !!g3);
await expectOk('a timed-out request keeps its reservation as used', () => settle(g3, 'failed', 0, 0, true));
const budgetNow = (await as(U.designer, `select * from public.ai_budget($1, 5000)`, [ws])).rows[0];
check('budget totals: 150 actual + 100 uncertain = 250 used, none held', Number(budgetNow.used_tokens) === 250 && Number(budgetNow.reserved_tokens) === 0 && Number(budgetNow.monthly_token_budget) === 1000);
await expectError('a generation can only be settled once', () => settle(g1, 'draft', 1, 1));
const g4 = (await reserve(U.creator, 50)).rows[0].id;
await expectError('a generation cannot be settled under another workspace', () => settle(g4, 'draft', 1, 1, false, otherWs));
await db.query(`update ai_generations set created_at = clock_timestamp() - interval '11 minutes' where id=$1`, [g4]);
await reserve(U.creator, 10);
const stale = await one('select status, usage_uncertain from ai_generations where id=$1', [g4]);
check('a request stuck for 10+ minutes is closed out and its reservation kept', stale.status === 'failed' && stale.usage_uncertain === true);
check('outsiders cannot read the budget', await as(U.outsider, `select * from public.ai_budget($1, 5000)`, [ws]).then(() => false, () => true));

console.log('\n-- Phase 5: who can see and reject generations --');
const seen = async (user) => (await as(user, 'select id from ai_generations')).rows.length;
check('managers see every generation', (await seen(U.manager)) >= 5);
check('the creator sees only their own', (await as(U.creator, 'select created_by from ai_generations')).rows.every((r) => r.created_by === U.creator));
check('a designer sees none', (await seen(U.designer)) === 0);
check('outsiders see none', (await seen(U.outsider)) === 0);
check('generations cannot be edited directly (0 rows)', (await as(U.manager, `update ai_generations set status='applied' where id=$1`, [g1])).affectedRows === 0);
check('generations cannot be deleted (0 rows)', (await as(U.manager, `delete from ai_generations where id=$1`, [g1])).affectedRows === 0);
await expectError("the executive cannot reject the creator's draft", () => as(U.exec, `select public.ai_reject($1, 'no')`, [g1]));
await expectError('a designer cannot reject drafts', () => as(U.designer, `select public.ai_reject($1, 'no')`, [g1]));
await expectError('an outsider cannot reject drafts', () => as(U.outsider, `select public.ai_reject($1, 'no')`, [g1]));
await expectOk('the creator rejects their own draft', () => as(U.creator, `select public.ai_reject($1, 'Off brand')`, [g1]));
const rej = await one('select status, reviewed_by, review_note from ai_generations where id=$1', [g1]);
check('rejection records who and why (from the session, not a parameter)', rej.status === 'rejected' && rej.reviewed_by === U.creator && rej.review_note === 'Off brand');
await expectError('a rejected draft cannot be rejected again', () => as(U.creator, `select public.ai_reject($1, '')`, [g1]));
await expectError('failed requests are not drafts', () => as(U.manager, `select public.ai_reject($1, '')`, [g2]));
check('usage summary is for managers', (await as(U.manager, `select * from public.ai_usage_summary($1)`, [ws])).rows.length >= 1);
await expectError('creators cannot read the usage summary', () => as(U.creator, `select * from public.ai_usage_summary($1)`, [ws]));
check('AI settlements are audited', (await one(`select count(*)::int n from audit_logs where entity='ai_generation'`)).n >= 5);

console.log('\n-- Phase 5 M2: SECURITY DEFINER functions and EXECUTE rights --');
const definers = (await db.query(`
  select p.oid::regprocedure::text sig, p.proname, coalesce(array_to_string(p.proconfig, ','), '') cfg
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef`)).rows;
const unpinned = definers.filter((d) => !d.cfg.includes('search_path='));
check(`every SECURITY DEFINER function pins its search_path (${definers.length} checked)`, unpinned.length === 0 || console.log('  unpinned:', unpinned.map((d) => d.sig)));
const M2_FUNCS = ['ai_reserve', 'ai_settle', 'ai_save_edit', 'ai_acknowledge_flags', 'ai_apply_generation', 'protect_ai_marker', 'ai_is_manager_of'];
const m2defs = definers.filter((d) => M2_FUNCS.includes(d.proname));
check('M2 functions (and recreated ai_reserve/ai_settle) use an empty search_path', m2defs.length === M2_FUNCS.length && m2defs.every((d) => d.cfg === 'search_path=""'));

const SIG = {
  reserve: 'public.ai_reserve(uuid, uuid, text, text, text, text, integer, bigint, jsonb, uuid)',
  settle: 'public.ai_settle(uuid, uuid, text, integer, integer, boolean, jsonb, jsonb, numeric, text, jsonb, text, jsonb)',
  saveEdit: 'public.ai_save_edit(uuid, uuid, uuid, jsonb, jsonb, jsonb)',
  ack: 'public.ai_acknowledge_flags(uuid, integer, text, text[])',
  apply: 'public.ai_apply_generation(uuid, integer, text, text, uuid, text, uuid, boolean)',
  marker: 'public.protect_ai_marker()',
  isManager: 'public.ai_is_manager_of(uuid, uuid)',
  flagIds: 'public.ai_flag_ids(jsonb)',
};
const may = async (role, fn) => (await one(`select has_function_privilege($1, $2, 'execute') ok`, [role, fn])).ok;
const expected = {
  reserve: [false, false, true], settle: [false, false, true], saveEdit: [false, false, true],
  ack: [false, true, false], apply: [false, true, false],
  marker: [false, false, false], isManager: [false, false, false], flagIds: [false, false, false],
};
for (const [key, [anon, auth, service]] of Object.entries(expected)) {
  const got = [await may('anon', SIG[key]), await may('authenticated', SIG[key]), await may('service_role', SIG[key])];
  check(`EXECUTE on ${key}: anon=${anon} authenticated=${auth} service_role=${service}`, JSON.stringify(got) === JSON.stringify([anon, auth, service]));
}
const publicGrants = (await db.query(`
  select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(p.proacl) a
  where n.nspname = 'public' and p.proname = any($1) and a.grantee = 0`, [Object.values(SIG).map((s) => s.slice(7, s.indexOf('(')))])).rows;
check('no M2 function is executable by PUBLIC', publicGrants.length === 0);
const denied = async (label, fn) => {
  try { await fn(); failures++; console.log('FAIL', label, '- expected permission denied'); }
  catch (e) { if (/permission denied/i.test(e.message)) console.log('PASS', label); else { failures++; console.log('FAIL', label, '-', e.message); } }
};
const fakeHash = 'f'.repeat(64);
for (const [who, run] of [['anon', asAnon], ['a signed-in manager', (q, p) => as(U.manager, q, p)]]) {
  await denied(`${who} cannot call ai_reserve`, () => run(`select public.ai_reserve($1, $2, 'caption', 'm', 'en', '', 10, 5000, null, null)`, [ws, U.manager]));
  await denied(`${who} cannot call ai_settle`, () => run(`select public.ai_settle(gen_random_uuid(), $1, 'draft', 1, 1, false, '{}', '[]', null, null, null, null, '[]')`, [ws]));
  await denied(`${who} cannot call ai_save_edit (even naming themselves)`, () => run(`select public.ai_save_edit(gen_random_uuid(), $1, $2, '{}', '[]', '[]')`, [ws, U.manager]));
  await denied(`${who} cannot call internal helpers`, () => run(`select public.ai_is_manager_of($1, $2)`, [ws, U.manager]));
}
await denied('anon cannot acknowledge flags', () => asAnon(`select public.ai_acknowledge_flags(gen_random_uuid(), 0, $1, '{}')`, [fakeHash]));
await denied('anon cannot apply drafts', () => asAnon(`select public.ai_apply_generation(gen_random_uuid(), 0, $1, 'new_content')`, [fakeHash]));

console.log('\n-- Phase 5 M2: drafts, edits and acknowledgements --');
const { createHash } = await import('node:crypto');
const sha = (s) => createHash('sha256').update(s).digest('hex');
await db.query(`update ai_settings set monthly_token_budget = 10000000 where workspace_id = $1`, [ws]);
const variantPayload = (over = {}) => ({ kind: 'variant', platform: 'youtube', format: 'short', title: 'Rain test', caption: 'Steel holds.', hashtags: ['കേരളം'], tags: ['steel windows'], brief: 'Script', ...over });
const reviewItem = (index, payload, flags = [], blocked = false) => ({ index, hash: sha(JSON.stringify(payload) + index), payload, flags, issues: [], blocked });
const priceFlag = { id: 'price:0', category: 'price', match: '₹999', reason: 'r', approvedFact: false };
const draftReview = (seed = '') => [
  reviewItem(0, variantPayload({ caption: `Only ₹999 ${seed}` }), [priceFlag]),
  reviewItem(1, variantPayload({ caption: `No claims ${seed}` })),
  reviewItem(2, variantPayload({ title: 'T'.repeat(120) }), [], true),
];
const newDraft = async (actor, review, wsId = ws, parent = null) => {
  const id = (await asService(`select public.ai_reserve($1, $2, 'youtube_description', 'm', 'en', 'test', 100, 5000, $3, $4) id`,
    [wsId, actor, { feature: 'youtube_description', platform: 'youtube', format: 'short' }, parent])).rows[0].id;
  await asService(`select public.ai_settle($1, $2, 'draft', 10, 10, false, '{"variations":[]}', '[]', null, null, null, null, $3)`, [id, wsId, JSON.stringify(review)]);
  return id;
};
const rev1 = draftReview('a');
const d1 = await newDraft(U.creator, rev1);
check('a settled draft stores its review records', (await one('select jsonb_array_length(review_state) n, request->>$2 f from ai_generations where id=$1', [d1, 'feature'])).n === 3);
const ack = (user, gen, i, hash, ids) => as(user, `select public.ai_acknowledge_flags($1, $2, $3, $4)`, [gen, i, hash, ids]);
const apply = (user, gen, i, hash, target = 'new_content', content = null, title = null, campaign = null, replace = false) =>
  as(user, `select public.ai_apply_generation($1, $2, $3, $4, $5, $6, $7, $8) r`, [gen, i, hash, target, content, title, campaign, replace]);
const refused = async (label, code, fn) => {
  try { await fn(); failures++; console.log('FAIL', label, '- expected', code); }
  catch (e) { if (e.message.includes(code)) console.log('PASS', label); else { failures++; console.log('FAIL', label, '-', e.message); } }
};

await refused('apply without acknowledging the flags is refused', 'acknowledgement_required', () => apply(U.creator, d1, 0, rev1[0].hash));
await refused('acknowledging with an old or made-up hash is refused', 'stale_content', () => ack(U.creator, d1, 0, fakeHash, ['price:0']));
await refused('acknowledging only some of the flags is refused', 'flags_mismatch', () => ack(U.creator, d1, 0, rev1[0].hash, []));
await refused('acknowledging extra flags is refused', 'flags_mismatch', () => ack(U.creator, d1, 0, rev1[0].hash, ['price:0', 'absolute:0']));
await expectError("the executive cannot review the creator's draft", () => ack(U.exec, d1, 0, rev1[0].hash, ['price:0']));
await expectError('a designer cannot review drafts', () => ack(U.designer, d1, 0, rev1[0].hash, ['price:0']));
await expectError('an outsider cannot review drafts', () => ack(U.outsider, d1, 0, rev1[0].hash, ['price:0']));
await refused('a variation that does not exist is refused', 'variation_not_found', () => ack(U.creator, d1, 7, rev1[0].hash, []));
await expectOk('the creator acknowledges exactly the current flags', () => ack(U.creator, d1, 0, rev1[0].hash, ['price:0']));
check('acknowledgements cannot be written directly (insert refused)', await as(U.creator,
  `insert into ai_flag_acknowledgements (generation_id, workspace_id, variation_index, content_hash, acknowledged_by) values ($1, $2, 1, $3, $4)`,
  [d1, ws, rev1[1].hash, U.creator]).then(() => false, () => true));
check('acknowledgements cannot be changed directly (0 rows)', (await as(U.creator, `update ai_flag_acknowledgements set content_hash=$2 where generation_id=$1`, [d1, fakeHash])).affectedRows === 0);
check('the creator sees their acknowledgement; the designer does not', (await as(U.creator, 'select 1 from ai_flag_acknowledgements where generation_id=$1', [d1])).rows.length === 1
  && (await as(U.designer, 'select 1 from ai_flag_acknowledgements where generation_id=$1', [d1])).rows.length === 0);
check('review records cannot be written directly (0 rows)', (await as(U.creator, `update ai_generations set review_state='[]' where id=$1`, [d1])).affectedRows === 0);

// Regenerating: the parent keeps its acknowledgements.
const child = await newDraft(U.creator, draftReview('child'), ws, d1);
check('regenerating links the child to its parent', (await one('select parent_id from ai_generations where id=$1', [child])).parent_id === d1);
check("regenerating leaves the parent's acknowledgements untouched", (await one('select count(*)::int n from ai_flag_acknowledgements where generation_id=$1', [d1])).n === 1);
check('the child starts with no acknowledgements', (await one('select count(*)::int n from ai_flag_acknowledgements where generation_id=$1', [child])).n === 0);
await expectError("the executive cannot regenerate the creator's draft", () => newDraft(U.exec, draftReview(), ws, d1));
await expectError('a parent from another workspace is refused', () => asService(`select public.ai_reserve($1, $2, 'youtube_description', 'm', 'en', '', 10, 5000, null, $3)`, [otherWs, U.outsider, d1]));

// Editing: only the creator; resets this generation's acknowledgements only.
await expectOk('the creator acknowledges the child too', () => ack(U.creator, child, 0, draftReview('child')[0].hash, ['price:0']));
const rev2 = draftReview('edited');
const saveEdit = (gen, actor, review) => asService(`select public.ai_save_edit($1, $2, $3, '{"variations":[]}', $4, '[]')`, [gen, ws, actor, JSON.stringify(review)]);
await expectError('forged actor: a manager cannot save edits to the creator draft', () => saveEdit(d1, U.manager, rev2));
await expectError('forged actor: an outsider cannot save edits', () => saveEdit(d1, U.outsider, rev2));
await expectError('an edit with a malformed review is refused', () => saveEdit(d1, U.creator, [{ hash: 'x', payload: {} }]));
await expectOk('the creator saves an edit (through the server)', () => saveEdit(d1, U.creator, rev2));
check('editing resets that generation’s acknowledgements', (await one('select count(*)::int n from ai_flag_acknowledgements where generation_id=$1', [d1])).n === 0);
check("editing the parent leaves the child's acknowledgements alone", (await one('select count(*)::int n from ai_flag_acknowledgements where generation_id=$1', [child])).n === 1);
check('edits are recorded with who and when', (await one('select edited_by, edited_at is not null e from ai_generations where id=$1', [d1])).edited_by === U.creator);
await refused('applying the text reviewed before the edit is refused', 'stale_content', () => apply(U.creator, d1, 0, rev1[0].hash));
await refused('an acknowledgement of the old text does not carry over', 'acknowledgement_required', () => apply(U.creator, d1, 0, rev2[0].hash));
await refused('a blocked variation cannot be applied', 'apply_blocked', () => apply(U.creator, d1, 2, rev2[2].hash));

console.log('\n-- Phase 5 M2: applying drafts --');
const notesBefore = (await one('select count(*)::int n from notifications')).n;
await expectOk('the creator re-acknowledges the edited text', () => ack(U.creator, d1, 0, rev2[0].hash, ['price:0']));
await expectError('the executive cannot apply the creator draft', () => apply(U.exec, d1, 0, rev2[0].hash));
await expectError('an outsider cannot apply it', () => apply(U.outsider, d1, 0, rev2[0].hash));
await expectError('a campaign from another workspace is refused', async () => {
  const otherCamp = (await as(U.outsider, `insert into campaigns (workspace_id, name) values ($1, 'x') returning id`, [otherWs])).rows[0].id;
  await apply(U.creator, d1, 0, rev2[0].hash, 'new_content', null, 'x', otherCamp);
});
const refs = (await apply(U.creator, d1, 0, rev2[0].hash, 'new_content', null, 'Rain test short', camp)).rows[0].r;
const made = await one('select * from content_items where id=$1', [refs.contentId]);
check('applying creates a Draft owned by the person applying, with no reviewer, dates or URL', made.status === 'draft' && made.owner_id === U.creator
  && made.reviewer_id === null && made.publish_at === null && made.due_at === null && made.published_url === null && made.campaign_id === camp);
check('the content and its version carry the AI marker', made.ai_generation_id === d1
  && (await one('select ai_generation_id g from content_variants where id=$1', [refs.variantId])).g === d1);
const madeVariant = await one('select caption, hashtags, tags from content_variants where id=$1', [refs.variantId]);
check('the version holds exactly the stored, reviewed text (with Malayalam hashtags and YouTube tags)', madeVariant.caption === rev2[0].payload.caption
  && madeVariant.hashtags[0] === 'കേരളം' && madeVariant.tags[0] === 'steel windows');
check('applying sends no notifications', (await one('select count(*)::int n from notifications')).n === notesBefore);
const applied = await one('select status, applied_by, applied_hash, applied_variation from ai_generations where id=$1', [d1]);
check('the generation records who applied which version', applied.status === 'applied' && applied.applied_by === U.creator && applied.applied_hash === rev2[0].hash && applied.applied_variation === 0);
await refused('a generation cannot be applied twice', 'already_applied', () => apply(U.creator, d1, 1, rev2[1].hash));
await expectError('an applied draft cannot be edited', () => saveEdit(d1, U.creator, rev1));
await expectError('the AI marker cannot be removed', () => as(U.manager, `update content_items set ai_generation_id = null where id=$1`, [refs.contentId]));
await expectError('the AI marker cannot be set by hand', () => as(U.creator, `insert into content_items (workspace_id, title, ai_generation_id) values ($1, 'x', $2)`, [ws, child]));
await expectOk('the owner can still edit the AI-drafted text', () => as(U.creator, `update content_variants set caption='Edited by a person' where id=$1`, [refs.variantId]));
check('the marker survives the edit', (await one('select ai_generation_id g from content_variants where id=$1', [refs.variantId])).g === d1);
await expectError('the unique index stops a second row for the same generation', async () => {
  await db.exec('begin');
  try {
    await db.query(`select set_config('mos.ai_apply', $1, true)`, [d1]);
    await db.query(`insert into content_items (workspace_id, title, ai_generation_id) values ($1, 'dup', $2)`, [ws, d1]);
  } finally { await db.exec('rollback'); }
});

// Existing content: Draft only, same workspace, replace needs confirmation.
const d2 = await newDraft(U.creator, draftReview('d2'));
const rev3 = draftReview('d2');
const draftItem = (await as(U.creator, `insert into content_items (workspace_id, title) values ($1, 'Draft for AI') returning id`, [ws])).rows[0].id;
await as(U.creator, `insert into content_variants (content_id, platform, format, caption) values ($1, 'youtube', 'short', 'Old text')`, [draftItem]);
const otherItem = (await as(U.outsider, `insert into content_items (workspace_id, title) values ($1, 'Other') returning id`, [otherWs])).rows[0].id;
await refused('content that is not a Draft is refused (c1 was submitted/approved)', 'content_not_draft', () => apply(U.creator, d2, 1, rev3[1].hash, 'existing_content', c1.id));
await expectError('content from another workspace is not found', () => apply(U.creator, d2, 1, rev3[1].hash, 'existing_content', otherItem));
await refused('an existing platform version needs confirmation to replace', 'variant_exists', () => apply(U.creator, d2, 1, rev3[1].hash, 'existing_content', draftItem));
const replaced = (await apply(U.creator, d2, 1, rev3[1].hash, 'existing_content', draftItem, null, null, true)).rows[0].r;
const after = await one('select caption, ai_generation_id g from content_variants where id=$1', [replaced.variantId]);
check('replacing writes the reviewed text and marks the version', after.caption === rev3[1].payload.caption && after.g === d2);
check('adding to existing content leaves its status as Draft', (await one('select status, ai_generation_id g from content_items where id=$1', [draftItem])).status === 'draft');

// Managers can apply someone else's draft (with their own acknowledgement); executives can't create content.
const d3 = await newDraft(U.creator, draftReview('d3'));
const rev4 = draftReview('d3');
await refused("the creator's acknowledgement does not count for the manager", 'acknowledgement_required', async () => {
  await ack(U.creator, d3, 0, rev4[0].hash, ['price:0']);
  await apply(U.manager, d3, 0, rev4[0].hash);
});
await expectOk('a manager reviews and applies a team member’s draft', async () => {
  await ack(U.manager, d3, 0, rev4[0].hash, ['price:0']);
  await apply(U.manager, d3, 0, rev4[0].hash);
});
const d4 = await newDraft(U.exec, draftReview('d4'));
await expectError('the executive cannot create content from their own draft', () => apply(U.exec, d4, 1, draftReview('d4')[1].hash));

// A failure part-way through rolls everything back.
const badReview = [reviewItem(0, variantPayload({ platform: 'instagram', format: 'post', tags: ['not allowed'] }))];
const d5 = await newDraft(U.creator, badReview);
await expectError('a database rule failing mid-apply raises an error', () => apply(U.creator, d5, 0, badReview[0].hash));
check('...and nothing is left behind: no content, generation still a draft',
  (await one('select count(*)::int n from content_items where ai_generation_id=$1', [d5])).n === 0
  && (await one('select status from ai_generations where id=$1', [d5])).status === 'draft');
await expectError('tags are refused on non-YouTube versions', () => as(U.creator, `insert into content_variants (content_id, platform, format, tags) values ($1, 'instagram', 'post', '{x}')`, [draftItem]));
await expectOk('Malayalam hashtags save on a platform version', () => as(U.creator, `insert into content_variants (content_id, platform, format, hashtags) values ($1, 'instagram', 'post', '{കേരളം,സ്റ്റീൽ_ജനാല}')`, [draftItem]));
check('applying, editing and acknowledging are audited', (await one(`select count(*)::int n from audit_logs where action in ('ai_generation.applied','ai_generation.edited','ai_generation.flags_acknowledged')`)).n >= 6);


console.log('\n-- Reopen for changes: Approved -> Needs Revision --');
const ro = (await as(U.creator, `insert into content_items (workspace_id, title, reviewer_id) values ($1, 'Reopen test', $2) returning id`, [ws, U.exec])).rows[0].id;
await as(U.creator, `insert into content_variants (content_id, platform, format, title, caption) values ($1, 'youtube', 'short', 'Rain test', 'x')`, [ro]);
await as(U.creator, `update content_items set status='submitted' where id=$1`, [ro]);
await expectOk('the reviewer approves', () => as(U.exec, `update content_items set status='approved' where id=$1`, [ro]));
const roTasks = (await one('select count(*)::int n from tasks')).n;
const roAudit = (await one(`select count(*)::int n from audit_logs where entity='content' and entity_id=$1`, [ro])).n;
for (const [who, id] of [['manager', U.manager], ['admin', U.admin], ['owner', U.creator]]) {
  await expectError(`approved content can't go straight to In Production (${who})`, () => as(id, `update content_items set status='in_production' where id=$1`, [ro]));
}
await expectError('the owner cannot reopen approved content', () => as(U.creator, `select * from change_content_status($1, 'needs_revision', 'x')`, [ro]));
await expectError('the reviewer (not a manager) cannot reopen it', () => as(U.exec, `select * from change_content_status($1, 'needs_revision', 'x')`, [ro]));
await expectError('reopening needs a note', () => as(U.manager, `update content_items set status='needs_revision' where id=$1`, [ro]));
await expectOk('a manager reopens it with a note', () => as(U.manager, `select * from change_content_status($1, 'needs_revision', 'New photo please')`, [ro]));
const reopened = await one('select status, revision_count from content_items where id=$1', [ro]);
check('it lands on Needs Revision with the revision counted', reopened.status === 'needs_revision' && reopened.revision_count === 1);
check('the owner is notified with the note', (await as(U.creator, `select 1 from notifications where kind='content_revision_requested' and content_id=$1 and message like '%New photo please%'`, [ro])).rows.length === 1);
check('history shows approved -> needs_revision only', (await one(`select string_agg(to_status::text, ',' order by created_at) s from content_activity where content_id=$1 and event='status_changed'`, [ro])).s === 'submitted,approved,needs_revision');
check('no production tasks are created', (await one('select count(*)::int n from tasks')).n === roTasks);
check('the reopen is audited once', (await one(`select count(*)::int n from audit_logs where entity='content' and entity_id=$1`, [ro])).n === roAudit + 1);

const revNotes = async (id) => (await one(`select count(*)::int n from notifications where kind='content_revision_requested' and content_id=$1`, [id])).n;
check('only the owner got a revision notification (none for anyone else)', (await one(`select count(*)::int n from notifications where kind='content_revision_requested' and content_id=$1 and user_id <> $2`, [ro, U.creator])).n === 0 && (await revNotes(ro)) === 1);
await as(U.creator, `update content_items set status='submitted' where id=$1`, [ro]);
await as(U.exec, `update content_items set status='approved' where id=$1`, [ro]);
await expectOk('a manager reopens it a second time', () => as(U.manager, `select * from change_content_status($1, 'needs_revision', 'Second round')`, [ro]));
check('each reopen gives the owner one separate notification (2 in total)', (await revNotes(ro)) === 2
  && (await as(U.creator, `select 1 from notifications where content_id=$1 and message like '%Second round%'`, [ro])).rows.length === 1);
check('revision count follows each reopen (2)', (await one('select revision_count from content_items where id=$1', [ro])).revision_count === 2);
check('still no production tasks', (await one('select count(*)::int n from tasks')).n === roTasks);
await expectOk('the owner can then resume production as before', () => as(U.creator, `update content_items set status='in_production' where id=$1`, [ro]));
const selfOwned = (await as(U.manager, `insert into content_items (workspace_id, title) values ($1, 'Manager-owned') returning id`, [ws])).rows[0].id;
await as(U.manager, `insert into content_variants (content_id, platform, format, caption) values ($1, 'facebook', 'post', 'x')`, [selfOwned]);
await as(U.manager, `update content_items set status='submitted' where id=$1`, [selfOwned]);
await as(U.manager, `update content_items set status='approved' where id=$1`, [selfOwned]);
await expectOk('a manager reopens their own approved content', () => as(U.manager, `select * from change_content_status($1, 'needs_revision', 'Note to self')`, [selfOwned]));
check('nobody is notified about their own reopen', (await revNotes(selfOwned)) === 0);
check('the note is still in the history and counted', (await one(`select comment from content_activity where content_id=$1 and to_status='needs_revision'`, [selfOwned])).comment === 'Note to self'
  && (await one('select revision_count from content_items where id=$1', [selfOwned])).revision_count === 1);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
