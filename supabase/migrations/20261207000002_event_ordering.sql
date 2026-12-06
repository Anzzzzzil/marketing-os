-- MARKETING OS - reliable ordering of recorded events
--
-- now() returns the START time of the transaction, so every row written in
-- one transaction gets an identical timestamp (for example a status change
-- and the history entry for an edited field, or several notifications).
-- "Newest first" lists could then show those rows in any order.
-- clock_timestamp() returns the actual time each row is written, so events
-- recorded later always sort later.

alter table public.task_activity alter column created_at set default clock_timestamp();
alter table public.notifications alter column created_at set default clock_timestamp();
alter table public.audit_logs alter column created_at set default clock_timestamp();
alter table public.task_attachments alter column created_at set default clock_timestamp();
