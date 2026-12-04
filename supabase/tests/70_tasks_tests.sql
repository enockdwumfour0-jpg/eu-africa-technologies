-- Tasks: who can create, assign, see, edit and delete.
insert into auth.users(id, email, raw_app_meta_data) values
  (gen_random_uuid(), 'tadm@x.test', '{"provisioned_role":"admin"}'),
  (gen_random_uuid(), 'tpm@x.test',  '{"provisioned_role":"project_manager"}'),
  (gen_random_uuid(), 'tsup@x.test', '{"provisioned_role":"support_officer"}'),
  (gen_random_uuid(), 'tacc@x.test', '{"provisioned_role":"accountant"}');
insert into t.u select split_part(email,'@',1), id, email from auth.users where email in ('tadm@x.test','tpm@x.test','tsup@x.test','tacc@x.test');
create function t.id(n text) returns uuid language sql stable as $$ select id from t.u where name = n $$;
grant execute on function t.id(text) to public;

select t.act('tadm');
select t.allowed('admin assigns a task', $q$ insert into public.tasks(title, assignee_id) values ('Prepare report', t.id('tsup')) returning id $q$);
select t.denied('cannot assign to a client', $q$ insert into public.tasks(title, assignee_id) values ('x', t.id('a')) $q$);
select t.denied('blank title', $q$ insert into public.tasks(title) values ('   ') $q$);
select t.back();
select t.eq('assignee is notified', (select count(*) from public.notifications where type = 'task_assigned' and user_id = t.id('tsup')), 1);

select t.act('tsup');
select t.eq('assignee sees the task', t.n('select id from public.tasks'), 1);
select t.allowed('assignee updates status', $q$ update public.tasks set status = 'completed' $q$);
select t.eq('completion time recorded', t.n('select id from public.tasks where completed_at is not null'), 1);
select t.denied('assignee cannot rename', $q$ update public.tasks set title = 'changed' $q$);
select t.denied('assignee cannot reassign', $q$ update public.tasks set assignee_id = t.id('tacc') $q$);
select t.denied('assignee cannot delete', $q$ delete from public.tasks $q$);
select t.allowed('assignee adds an update', $q$ insert into public.task_updates(task_id, note) select id, 'Done' from public.tasks $q$);
select t.allowed('staff make their own task', $q$ insert into public.tasks(title, assignee_id) values ('My note', t.id('tsup')) returning id $q$);
select t.denied('staff cannot assign others without a project', $q$ insert into public.tasks(title, assignee_id) values ('x', t.id('tacc')) $q$);
select t.denied('cannot fake the creator', $q$ update public.tasks set created_by = t.id('tacc') $q$);
select t.back();
select t.eq('creator told about completion', (select count(*) from public.notifications where type = 'task_status' and user_id = t.id('tadm')), 1);

select t.act('tacc');
select t.eq('unrelated staff see nothing', t.n('select id from public.tasks'), 0);
select t.eq('unrelated staff see no updates', t.n('select id from public.task_updates'), 0);
select t.back();
select t.act('a');
select t.eq('clients see no tasks', t.n('select id from public.tasks'), 0);
select t.denied('clients cannot create tasks', $q$ insert into public.tasks(title) values ('x') $q$);
select t.back();

insert into public.projects(title, client_id) select 'Task project', id from public.clients limit 1;
insert into public.project_members(project_id, user_id, member_role) select id, t.id('tpm'), 'manager' from public.projects where title = 'Task project';
select t.act('tpm');
select t.allowed('project manager assigns within own project', $q$ insert into public.tasks(title, assignee_id, project_id) select 'Site check', t.id('tacc'), id from public.projects where title = 'Task project' returning id $q$);
select t.denied('project manager cannot assign outside a project', $q$ insert into public.tasks(title, assignee_id) values ('x', t.id('tacc')) $q$);
select t.back();
select t.act('tadm');
select t.eq('admin sees all tasks', t.n('select id from public.tasks'), 3);
select t.allowed('admin deletes', $q$ delete from public.tasks where title = 'My note' $q$);
select t.back();
