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

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
