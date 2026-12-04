-- Removes the tasks feature. This deletes all task data: export it first.
drop table if exists public.task_updates;
drop table if exists public.tasks;
drop function if exists private.tasks_guard();
drop function if exists private.tasks_notify();
