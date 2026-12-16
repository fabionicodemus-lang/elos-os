-- Documentos externos. Não armazena os arquivos nem credenciais dos provedores.
begin;
create schema eng_docs;
revoke all on schema eng_docs from public,anon,authenticated,service_role;

insert into public.permissions(key,module,action,description) values
 ('drawings.view','engineering_drawings','view','Consultar projetos, conferir QR e confirmar recebimento'),
 ('drawings.manage','engineering_drawings','manage','Cadastrar projetos, pranchas e revisões e distribuir emissões'),
 ('drawings.approve','engineering_drawings','approve','Liberar ou devolver revisões de projetos')
on conflict(key) do nothing;

-- Nunca realizar download ou prévia no servidor. Links externos somente HTTPS.
create function eng_docs.web_address(u text) returns boolean immutable language sql set search_path='' as $$
  select length(u) between 12 and 2048
    and u ~ '^https://([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,63}(/[^[:space:]]*)?$'
    and strpos(u,chr(92))=0 and u !~ '[[:cntrl:]]'
    and u !~* '[?&](access_token|refresh_token|x-amz-signature|x-goog-signature|sig|password)='
$$;

create table eng_docs.designs(
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies, project_id uuid not null references public.projects,
 name text not null check(length(name) between 2 and 120),
 discipline text not null check(length(discipline) between 2 and 80),
 designer text not null check(length(designer) between 2 and 120),
 folder text check(eng_docs.web_address(folder)),
 created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(company_id,project_id,id)
);
create unique index designs_names on eng_docs.designs(company_id,project_id,lower(name),lower(discipline));

create table eng_docs.sheets(
 id uuid primary key default gen_random_uuid(), company_id uuid not null, project_id uuid not null,
 design_id uuid not null, code text not null check(code ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
 title text not null check(length(title) between 2 and 180), due_on date,
 created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(company_id,project_id,id),unique(company_id,project_id,code),
 foreign key(company_id,project_id,design_id) references eng_docs.designs(company_id,project_id,id)
);
create index sheets_design on eng_docs.sheets(design_id);

create table eng_docs.issues(
 id uuid primary key default gen_random_uuid(),company_id uuid not null, project_id uuid not null,
 sheet_id uuid not null, seq int not null check(seq between 0 and 9999),
 link text not null check(eng_docs.web_address(link)),
 changes text not null check(length(changes) between 2 and 1500),
 state text not null default 'pending' check(state in ('pending','approved','returned','superseded')),
 decided_by uuid, decided_at timestamptz, reason text check(length(reason)<=1000),
 created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(company_id,project_id,id), unique(sheet_id,seq),
 foreign key(company_id,project_id,sheet_id) references eng_docs.sheets(company_id,project_id,id)
);
create unique index one_release on eng_docs.issues(sheet_id) where state='approved';
create unique index one_proposal on eng_docs.issues(sheet_id) where state='pending';
create index issues_project on eng_docs.issues(company_id,project_id,state);
create table eng_docs.deliveries(
 company_id uuid not null, project_id uuid not null, issue_id uuid not null,
 recipient uuid not null, acknowledged_at timestamptz,
 created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 primary key(issue_id,recipient),
 foreign key(company_id,project_id,issue_id) references eng_docs.issues(company_id,project_id,id)
);
create index deliveries_inbox on eng_docs.deliveries(company_id,project_id,recipient) where acknowledged_at is null;
alter table eng_docs.designs enable row level security;
alter table eng_docs.sheets enable row level security;
alter table eng_docs.issues enable row level security;
alter table eng_docs.deliveries enable row level security;
revoke all on all tables in schema eng_docs from public,anon,authenticated,service_role;

-- Proprietário e administrador enxergam a empresa. Demais perfis precisam de permissão
-- explícita e, quando houver alocações por obra nesta empresa, da alocação correspondente.
create function eng_docs.permitted(c uuid,p uuid,u uuid,k text)
returns boolean stable language sql set search_path='' as $$
 select exists(
   select from public.company_memberships m
   join public.roles r on r.id=m.role_id and r.company_id=m.company_id and r.status='active'
   join public.projects w on w.company_id=m.company_id and w.id=p and w.status<>'archived'
   where m.user_id=u and m.company_id=c and m.status='active' and (
     r.key in ('owner','admin') or (
       exists(select from public.role_permissions a where a.role_id=r.id and a.permission_key=k and a.allowed)
       and (exists(select from public.project_memberships pm where pm.user_id=u and pm.project_id=p)
         or not exists(select from public.project_memberships pm join public.projects z on z.id=pm.project_id
           where pm.user_id=u and z.company_id=c))
     )
   )
 )
$$;

create function eng_docs.person(u uuid) returns text stable language sql set search_path='' as $$
 select coalesce((select coalesce(nullif(btrim(full_name),''),email) from public.profiles where id=u),'Usuário')
$$;

-- A prancha é bloqueada durante as decisões. Uma revisão nova não substitui a vigente
-- até a aprovação. Devoluções, emissões e recebimentos conservam autor e data.
create function public.drawing_command(c uuid,p uuid,op text,args jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); sheet uuid; target uuid; prev_id uuid; draft eng_docs.issues%rowtype;
 result uuid; next_seq int; addr text; note text; design uuid;
begin
 if actor is null or not eng_docs.permitted(c,p,actor,'drawings.view') or op is null or
   op not in ('design','sheet','submit','approve','return','send','ack')
   or (op in ('design','sheet','submit','send') and not eng_docs.permitted(c,p,actor,'drawings.manage'))
   or (op in ('approve','return') and not eng_docs.permitted(c,p,actor,'drawings.approve'))
   then raise exception 'denied'; end if;
 if op='design' then
   insert into eng_docs.designs(company_id,project_id,name,discipline,designer,folder,created_by)
     values(c,p,btrim(args->>'name'),btrim(args->>'discipline'),btrim(args->>'designer'),
       nullif(btrim(args->>'folder'),''),actor) returning id into result;
   return result;
 end if;
 if op='sheet' then
   design:=(args->>'design')::uuid;
   insert into eng_docs.sheets(company_id,project_id,design_id,code,title,due_on,created_by)
     values(c,p,design,upper(btrim(args->>'code')),btrim(args->>'title'),nullif(args->>'due','')::date,actor)
     returning id into sheet;
   return sheet;
 end if;
 sheet:=(args->>'sheet')::uuid;
 perform 1 from eng_docs.sheets where id=sheet and company_id=c and project_id=p for update;
 if not found then raise exception 'denied'; end if;
 if op='submit' then
   addr:=btrim(args->>'link');
   select max(seq)+1 into next_seq from eng_docs.issues where sheet_id=sheet;
   if next_seq is null then next_seq:=coalesce(nullif(args->>'initial','')::int,0); end if;
   if exists(select from eng_docs.issues where sheet_id=sheet and state='pending') then raise exception 'pending'; end if;
   if exists(select from eng_docs.issues where sheet_id=sheet and split_part(link,'#',1)=split_part(addr,'#',1)) then
     raise exception 'reused_link'; end if;
   insert into eng_docs.issues(company_id,project_id,sheet_id,seq,link,changes,created_by)
     values(c,p,sheet,next_seq,addr,btrim(args->>'changes'),actor);
 else
   select * into draft from eng_docs.issues where id=(args->>'issue')::uuid and sheet_id=sheet for update;
   if not found then raise exception 'stale'; end if;
   if op in ('approve','return') then
     if draft.state<>'pending' then raise exception 'stale'; end if;
     note:=nullif(btrim(args->>'reason'),'');
     if op='return' and note is null then raise exception 'reason'; end if;
     if op='approve' then
       update eng_docs.issues set state='superseded',updated_at=now()
         where sheet_id=sheet and state='approved' returning id into prev_id;
     end if;
     update eng_docs.issues set state=case when op='approve' then 'approved' else 'returned' end,
       decided_by=actor,decided_at=now(),updated_at=now(),reason=note where id=draft.id;
     if prev_id is not null then
       insert into eng_docs.deliveries(company_id,project_id,issue_id,recipient,created_by)
         select c,p,draft.id,recipient,actor from eng_docs.deliveries
         where issue_id=prev_id and eng_docs.permitted(c,p,recipient,'drawings.view');
     end if;
   elsif draft.state<>'approved' then raise exception 'stale';
   elsif op='send' then
     if jsonb_typeof(args->'recipients') is distinct from 'array' or jsonb_array_length(args->'recipients') not between 1 and 100
       then raise exception 'recipient'; end if;
     for target in select distinct value::uuid from jsonb_array_elements_text(args->'recipients') loop
       if not eng_docs.permitted(c,p,target,'drawings.view') then raise exception 'recipient'; end if;
       insert into eng_docs.deliveries(company_id,project_id,issue_id,recipient,created_by)
         values(c,p,draft.id,target,actor) on conflict do nothing;
     end loop;
   else
     update eng_docs.deliveries set acknowledged_at=now(),updated_at=now()
       where issue_id=draft.id and recipient=actor and acknowledged_at is null;
     if not found then raise exception 'stale'; end if;
   end if;
 end if;
 update eng_docs.sheets set updated_at=now() where id=sheet;
 return sheet;
end $$;

create function public.drawing_inbox(c uuid,p uuid)
returns bigint language sql stable security definer set search_path='' as $$
 select case when eng_docs.permitted(c,p,auth.uid(),'drawings.view') then (
   select count(*) from eng_docs.deliveries d join eng_docs.issues i on i.id=d.issue_id and i.state='approved'
   where d.company_id=c and d.project_id=p and d.recipient=auth.uid() and d.acknowledged_at is null
 ) end
$$;

create function public.drawing_location(s uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('company',x.company_id,'project',x.project_id,'name',w.name)
 from eng_docs.sheets x join public.projects w on w.id=x.project_id and w.company_id=x.company_id
 where x.id=s and eng_docs.permitted(x.company_id,x.project_id,auth.uid(),'drawings.view')
$$;

-- Uma consulta por tela, paginada. Para a equipe de execução só há link da emissão vigente.
create function public.drawing_read(c uuid,p uuid,filters jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); manager boolean; reviewer boolean;
 pg int:=least(10000,greatest(1,coalesce((filters->>'page')::int,1)));
 term text:=left(lower(btrim(coalesce(filters->>'q',''))),100);
 mode text:=coalesce(filters->>'tab','sheets');
 sid uuid:=nullif(filters->>'sheet','')::uuid;
 did uuid:=nullif(filters->>'design','')::uuid;
 scanned uuid:=nullif(filters->>'copy','')::uuid;
 detail jsonb; listing jsonb; history jsonb; group_info jsonb; people jsonb; receipts jsonb; stats jsonb; result jsonb;
begin
 if not eng_docs.permitted(c,p,actor,'drawings.view') then raise exception 'denied'; end if;
 manager:=eng_docs.permitted(c,p,actor,'drawings.manage');
 reviewer:=eng_docs.permitted(c,p,actor,'drawings.approve');
 result:=jsonb_build_object('manage',manager,'approve',reviewer,'project',(select name from public.projects where id=p),
   'inbox',public.drawing_inbox(c,p));
 if sid is not null then
   select jsonb_build_object('id',s.id,'code',s.code,'title',s.title,'due',s.due_on,
     'design',g.name,'designId',g.id,'discipline',g.discipline,'designer',g.designer,
     'current',live.id,'seq',live.seq,'link',live.link,'approvedAt',live.decided_at,
     'pending',draft.id,'next',last.seq+1,'pendingSeq',draft.seq,'pendingChanges',draft.changes,
     'pendingLink',case when manager or reviewer then draft.link end,
     'scanSeq',(select seq from eng_docs.issues where sheet_id=s.id and id=scanned),
     'mustAck',exists(select from eng_docs.deliveries where issue_id=live.id and recipient=actor and acknowledged_at is null))
   into detail from eng_docs.sheets s join eng_docs.designs g on g.id=s.design_id
   left join eng_docs.issues live on live.sheet_id=s.id and live.state='approved'
   left join eng_docs.issues draft on draft.sheet_id=s.id and draft.state='pending'
   left join lateral (select seq from eng_docs.issues where sheet_id=s.id order by seq desc limit 1) last on true
   where s.id=sid and s.company_id=c and s.project_id=p;
   if detail is null then raise exception 'denied'; end if;
   select jsonb_agg(x order by x.seq desc) into history from (
     select i.id,i.seq,i.changes,i.state,i.reason,i.created_at,i.decided_at,
       eng_docs.person(i.created_by) author,case when i.decided_by is not null then eng_docs.person(i.decided_by) end decider,
       case when manager or reviewer or i.state='approved' then i.link end link,
       (select count(*) from eng_docs.deliveries where issue_id=i.id) sent,
       (select count(*) from eng_docs.deliveries where issue_id=i.id and acknowledged_at is not null) confirmed
     from eng_docs.issues i where i.sheet_id=sid order by i.seq desc limit 21 offset (pg-1)*20
   ) x;
   if manager or reviewer then
     select jsonb_agg(x order by x.created_at desc) into receipts from (
       select i.seq,eng_docs.person(d.recipient) recipient,d.created_at,d.acknowledged_at,eng_docs.person(d.created_by) sender
       from eng_docs.deliveries d join eng_docs.issues i on i.id=d.issue_id
       where i.sheet_id=sid order by d.created_at desc,i.seq desc,d.recipient limit 21
       offset (least(10000,greatest(1,coalesce((filters->>'rp')::int,1)))-1)*20
     ) x;
   end if;
   if manager and detail->>'current' is not null then
     select jsonb_agg(x) into people from (
       select m.user_id id,eng_docs.person(m.user_id) name from public.company_memberships m
       where m.company_id=c and m.status='active' and eng_docs.permitted(c,p,m.user_id,'drawings.view')
       and not exists(select from eng_docs.deliveries where issue_id=(detail->>'current')::uuid and recipient=m.user_id)
       and strpos(lower(eng_docs.person(m.user_id)),left(lower(coalesce(filters->>'person','')),100))>0
       order by name,m.user_id limit 100
     ) x;
   end if;
   return result||jsonb_build_object('sheet',detail,'history',coalesce(history,'[]'),'receipts',coalesce(receipts,'[]'),'people',coalesce(people,'[]'));
 end if;
 if did is not null then
   select jsonb_build_object('id',g.id,'name',g.name,'discipline',g.discipline,'designer',g.designer,
     'folder',case when manager or reviewer then g.folder end) into group_info
     from eng_docs.designs g where g.id=did and g.company_id=c and g.project_id=p;
   if group_info is null then raise exception 'denied'; end if;
 end if;
 if mode='designs' then
   select jsonb_agg(x order by x.discipline,x.name) into listing from (
     select g.id,g.name,g.discipline,g.designer,case when manager or reviewer then g.folder end folder,
       count(s.id) total,count(l.id) released
     from eng_docs.designs g left join eng_docs.sheets s on s.design_id=g.id
     left join eng_docs.issues l on l.sheet_id=s.id and l.state='approved'
     where g.company_id=c and g.project_id=p and strpos(lower(concat_ws(' ',g.name,g.discipline,g.designer)),term)>0
     group by g.id order by g.discipline,g.name,g.id limit 26 offset (pg-1)*25
   ) x;
 else
   select jsonb_agg(x order by x.code) into listing from (
     select s.id,s.code,s.title,s.due_on due,g.name,g.discipline,g.designer,l.seq,l.link,
       recent.state,recent.seq latest, a.recipient is not null must_ack,
       exists(select from eng_docs.deliveries d where d.issue_id=l.id and d.acknowledged_at is null) waiting
     from eng_docs.sheets s join eng_docs.designs g on s.design_id=g.id
     left join eng_docs.issues l on l.sheet_id=s.id and l.state='approved'
     left join lateral (select i.seq,i.state from eng_docs.issues i where i.sheet_id=s.id order by i.seq desc limit 1) recent on true
     left join eng_docs.deliveries a on a.issue_id=l.id and a.recipient=actor and a.acknowledged_at is null
     where s.company_id=c and s.project_id=p and (did is null or g.id=did)
       and strpos(lower(concat_ws(' ',s.code,s.title,g.name,g.discipline,g.designer)),term)>0
       and case mode when 'review' then recent.state='pending'
          when 'open' then l.id is null or recent.state='returned'
          when 'inbox' then a.recipient is not null
          when 'released' then l.id is not null
          when 'distribution' then l.id is not null and (manager or reviewer)
          else true end
     order by s.code limit 26 offset (pg-1)*25
   ) x;
 end if;
 with summary as (
   select g.discipline,count(distinct g.id) designs,count(s.id) total,count(l.id) released,count(r.id) review,
     count(s.id) filter(where l.id is null and s.due_on<(now() at time zone 'America/Sao_Paulo')::date) late
   from eng_docs.designs g left join eng_docs.sheets s on s.design_id=g.id
   left join eng_docs.issues l on l.sheet_id=s.id and l.state='approved'
   left join eng_docs.issues r on r.sheet_id=s.id and r.state='pending'
   where g.company_id=c and g.project_id=p group by g.discipline
 )
 select jsonb_build_object('designs',coalesce(sum(designs),0),'total',coalesce(sum(total),0),
    'released',coalesce(sum(released),0),'review',coalesce(sum(review),0),'late',coalesce(sum(late),0),
    'disciplines',coalesce((select jsonb_agg(a) from (select * from summary order by discipline limit 26
       offset (least(10000,greatest(1,coalesce((filters->>'dp')::int,1)))-1)*25) a),'[]'))
 into stats from summary;
 return result||jsonb_build_object('design',group_info,'stats',stats,'rows',coalesce(listing,'[]'));
end $$;
revoke all on all functions in schema eng_docs from public,anon,authenticated,service_role;
revoke all on function public.drawing_location(uuid),public.drawing_inbox(uuid,uuid),
 public.drawing_command(uuid,uuid,text,jsonb),public.drawing_read(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.drawing_location(uuid),public.drawing_inbox(uuid,uuid),
 public.drawing_command(uuid,uuid,text,jsonb),public.drawing_read(uuid,uuid,jsonb) to authenticated;
commit;
