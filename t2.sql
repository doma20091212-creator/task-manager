create role anon; create role authenticated;
create table app_users(id text, name text, is_gm bool);
insert into app_users values('g','GM',true),('a','ACC',false),('b','REV',false),('z','OTHER',false);
create table billing_clients(id text primary key,name text); insert into billing_clients values('1','C1'),('2','C2');
create table taxpayer_files(id text, client_id text, accountant text); insert into taxpayer_files values('f','1','ACC');
create table tasks(id text primary key,title text,client text,assignee text,reviewer text,status text,exam jsonb,review_log jsonb);
create table claims(id text primary key,claim_no text,task_id text,client_id text,client_name text,items jsonb,total numeric,status text);
insert into tasks values('OLD','فحص ضريبة الدخل','C1','ACC','REV','مكتمل',null,null);
insert into claims values('c0','CLM-0','OLD','1','C1','[]',100,'open'),('c9','CLM-9','OLD','1','C1','[]',100,'invoiced');
create function app_uid() returns text language sql stable as $$ select nullif(current_setting('x.u',true),'') $$;
create function app_is_gm() returns bool language sql stable security definer as $$ select coalesce((select is_gm from app_users where id=app_uid()),false) $$;
create function tpf_mine(a text) returns bool language sql stable security definer as $$ select app_is_gm() or exists(select 1 from app_users where id=app_uid() and name=a) $$;
create function tax_pos_mine(c text) returns bool language sql stable security definer as $$ select app_is_gm() or exists(select 1 from tasks t join app_users u on u.id=app_uid() where t.client=c and (t.assignee=u.name or t.reviewer=u.name)) $$;
\i /tmp/w/re.sql
\i /tmp/w/re.sql
select id,needs_confirm from claims order by 1;
grant all on tasks,claims to anon;
insert into tasks values('T','فحص ضريبة الدخل','C1','ACC','REV','جديد','{}','[]');
set role anon; set x.u='a';
insert into exam_prep(id,client_id,client_name,tax,stage,docs) values('1|income','1','C1','income','docs','[{"t":"x","d":true}]');
\echo FAIL ready direct
update exam_prep set stage='ready';
update exam_prep set stage='review';
\echo FAIL sender approves
update exam_prep set stage='ready';
set x.u='z'; update exam_prep set stage='ready';
set x.u='b'; update exam_prep set stage='ready';
select stage,sent_by,ok_by,ok_at is not null from exam_prep;
update exam_prep set docs='[]'; select stage,ok_by from exam_prep;
\echo FAIL last_exam
update exam_prep set last_exam='2020';
\echo FAIL insert closed
insert into tasks values('T9','فحص ضريبة الدخل','C1','ACC','REV','مكتمل','{}','[]');
set x.u='g';
\echo FAIL x4 no ws / no report / no reviewer / not approved
update tasks set status='مكتمل' where id='T';
update tasks set exam='{"ws":{"done":"d"}}' where id='T'; update tasks set status='مكتمل' where id='T';
update tasks set exam='{"ws":{"done":"d"},"report":{"at":"x"}}', reviewer='' where id='T'; update tasks set status='مكتمل' where id='T';
update tasks set reviewer='REV',status='بانتظار الاعتماد',review_log='[{"by":"REV","action":"approve"},{"by":"ACC","action":"submit"}]' where id='T'; update tasks set status='مكتمل' where id='T';
\echo FAIL locked edit
update tasks set exam='{"ws":{"done":"zz"},"report":{"at":"x"}}' where id='T';
update tasks set review_log=review_log||'[{"by":"REV","action":"approve"}]' where id='T'; update tasks set status='مكتمل' where id='T'; select status from tasks where id='T';
insert into tasks values('G','مكافحة التهرب الضريبي','C1','ACC','GM','بانتظار الاعتماد','{"ws":{"done":"d"},"report":{"at":"x"}}','[]'); update tasks set status='مكتمل' where id='G'; select status from tasks where id='G';
insert into tasks values('N','إقرار','C1','ACC','','جديد',null,null); update tasks set status='مكتمل' where id='N';
update tasks set assignee='OTHER' where id='OLD'; select assignee from tasks where id='OLD';
insert into claims values('c1','CLM-1','T','1','C1','[]',100,'open',false,now(),'x'),('c2','CLM-2','N','1','C1','[]',5,'open',false,null,null);
\echo FAIL invoice unconfirmed
update claims set status='invoiced' where id='c1'; update claims set status='invoiced' where id='c2';
update claims set confirmed_at=now() where id='c1'; update claims set total=200 where id='c1'; select id,confirmed_by from claims where id='c1';
\echo FAIL again after edit
update claims set status='invoiced' where id='c1';
update claims set confirmed_at=now() where id='c1'; update claims set status='invoiced' where id='c1'; select id,status,needs_confirm,confirmed_by from claims order by 1;
