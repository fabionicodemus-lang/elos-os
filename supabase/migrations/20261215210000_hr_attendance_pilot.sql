-- Piloto paralelo. Nenhum acesso, equipamento ou vínculo vem pré-ativado.
begin;
create schema rh_clock;
revoke all on schema rh_clock from public, anon, authenticated, service_role;

insert into public.permissions(key,module,action,description) values
  ('hr.attendance.view','hr','view_attendance','Consultar marcações de ponto nas obras autorizadas'),
  ('hr.attendance.mapping.manage','hr','map_attendance','Vincular colaboradores aos leitores de ponto autorizados')
on conflict (key) do nothing;

-- Uma instalação corresponde a uma geração física, um fluxo e uma obra imutáveis.
create table rh_clock.devices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies,
  project_id uuid not null references public.projects,
  label text not null,
  adapter text not null check (adapter='idface-access-7'),
  serial text not null check (length(serial)>0),
  firmware text not null check (length(firmware)>0),
  hardware_id text not null check (hardware_id ~ '^[1-9][0-9]{0,18}$'),
  enabled boolean not null default false,
  last_id bigint not null default 0,
  last_sync timestamptz,
  fault text check (fault in ('conflict','missing_anchor','clock','profile')),
  created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(company_id,project_id,id)
);
create unique index clock_one_generation on rh_clock.devices(serial) where enabled;

create table rh_clock.operators (
  company_id uuid not null, project_id uuid not null, device_id uuid not null,
  user_id uuid not null, can_map boolean not null default false,
  created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key(device_id,user_id),
  foreign key(company_id,project_id,device_id) references rh_clock.devices(company_id,project_id,id)
);

-- Vínculo explícito nesta obra. IDs externos não podem ser reciclados na mesma geração.
create table rh_clock.links (
  company_id uuid not null, project_id uuid not null, device_id uuid not null,
  external_id bigint not null check(external_id>0),
  employee_id uuid not null references public.hr_employees,
  ended_at timestamptz, ended_by uuid,
  created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key(device_id,external_id),
  foreign key(company_id,project_id,device_id) references rh_clock.devices(company_id,project_id,id)
);
create unique index clock_one_link on rh_clock.links(device_id,employee_id) where ended_at is null;
create index clock_employee on rh_clock.links(employee_id) where ended_at is null;

-- Sem JSON nativo. A origem em segundos fica preservada junto ao instante interpretado.
create table rh_clock.marks (
  company_id uuid not null, project_id uuid not null, device_id uuid not null,
  source_id bigint not null check(source_id>0), external_id bigint not null check(external_id>0),
  raw_time bigint not null, occurred_at timestamptz not null,
  employee_id uuid references public.hr_employees,
  created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key(device_id,source_id),
  foreign key(company_id,project_id,device_id) references rh_clock.devices(company_id,project_id,id)
);
create index clock_time on rh_clock.marks(device_id,occurred_at desc,source_id desc);
create index clock_pending on rh_clock.marks(device_id,occurred_at desc) where employee_id is null;
create table rh_clock.receipts (
  company_id uuid not null, project_id uuid not null, device_id uuid not null,
  nonce uuid not null,
  created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key(device_id,nonce),
  foreign key(company_id,project_id,device_id) references rh_clock.devices(company_id,project_id,id)
);
create index clock_window on rh_clock.receipts(device_id,created_at);
create table rh_clock.incidents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, project_id uuid not null, device_id uuid not null,
  reason text not null, last_id bigint not null, incoming_user bigint, incoming_time bigint,
  created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  foreign key(company_id,project_id,device_id) references rh_clock.devices(company_id,project_id,id)
);
alter table rh_clock.devices enable row level security;
alter table rh_clock.operators enable row level security;
alter table rh_clock.links enable row level security;
alter table rh_clock.marks enable row level security;
alter table rh_clock.receipts enable row level security;
alter table rh_clock.incidents enable row level security;
revoke all on all tables in schema rh_clock from public, anon, authenticated, service_role;

-- O status do RH encerra o vínculo prospectivamente, inclusive em caso de reativação futura.
create function rh_clock.close_links() returns trigger language plpgsql security definer set search_path='' as $$
begin
  update rh_clock.links set ended_at=now(), ended_by=auth.uid(), updated_at=now()
  where employee_id=old.id and company_id=old.company_id and ended_at is null;
  return new;
end $$;
create trigger attendance_suspend after update of status,company_id on public.hr_employees
for each row when (new.status <> 'active' or old.company_id <> new.company_id)
execute function rh_clock.close_links();

create function rh_clock.access_level(c uuid,p uuid,d uuid)
returns text language sql stable security definer set search_path='' as $$
  -- Sem leitor, qualquer obra da empresa pode exibir o painel vazio.
  -- Um dispositivo real continua exigindo autorização individual de operação.
  select 'view'::text where d is null
    and public.has_company_permission(c,'hr.attendance.view')
    and exists(select 1 from public.company_memberships m
      where m.user_id=auth.uid() and m.company_id=c and m.status='active')
    and exists(select 1 from public.projects w where w.company_id=c and w.id=p and w.status<>'archived')
    and not exists(select 1 from rh_clock.devices v where v.company_id=c and v.project_id=p)
  union all
  select case when o.can_map and public.has_company_permission(c,'hr.attendance.mapping.manage')
    and public.has_company_permission(c,'hr.employees.manage') then 'manage' else 'view' end
  from rh_clock.operators o
  join rh_clock.devices v on v.id=o.device_id and v.enabled
  join public.projects w on w.id=o.project_id and w.company_id=o.company_id and w.status<>'archived'
  join public.company_memberships m on m.company_id=c and m.user_id=o.user_id and m.status='active'
  where o.company_id=c and o.project_id=p and o.device_id=d and o.user_id=auth.uid()
    and public.has_company_permission(c,'hr.attendance.view')
$$;

create function public.hr_clock_access(c uuid,p uuid,d uuid)
returns text language sql stable security definer set search_path='' as $$
  select rh_clock.access_level(c,p,d)
$$;

create function public.hr_clock_link(c uuid,p uuid,d uuid,employee uuid,external_user text,closing boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if rh_clock.access_level(c,p,d) is distinct from 'manage'
    or external_user is null or external_user !~ '^[1-9][0-9]{0,18}$' or closing is null
    then raise exception 'denied'; end if;
  perform 1 from rh_clock.devices where id=d and company_id=c and project_id=p and enabled for update;
  if not found then raise exception 'disabled'; end if;
  if closing then
    update rh_clock.links set ended_at=now(),ended_by=auth.uid(),updated_at=now()
    where device_id=d and external_id=external_user::bigint and employee_id=employee and ended_at is null;
    if not found then raise exception 'expired'; end if;
  else
    perform 1 from public.hr_employees where id=employee and company_id=c and status='active'
      and (termination_date is null or termination_date >= (now() at time zone 'America/Sao_Paulo')::date) for update;
    if not found then raise exception 'invalid employee'; end if;
    insert into rh_clock.links(company_id,project_id,device_id,external_id,employee_id,created_by)
      values(c,p,d,external_user::bigint,employee,auth.uid());
  end if;
end $$;

-- O relatório não infere entrada, saída ou horas extras. Pendências são visíveis inclusive em dias anteriores.
create function public.hr_clock_report(c uuid,p uuid,d uuid,day_local date,page_no int,pending boolean,employee uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  lvl text:=rh_clock.access_level(c,p,d);
  lo timestamptz:=day_local::timestamp at time zone 'America/Sao_Paulo';
  hi timestamptz:=(day_local+1)::timestamp at time zone 'America/Sao_Paulo';
  selected jsonb;
begin
  if lvl is null or day_local is null or pending is null or page_no is null or page_no not between 1 and 10000
    then raise exception 'denied'; end if;
  if lvl='manage' and employee is not null then
    select jsonb_build_object('id',e.id,'name',e.full_name,'code',e.employee_code,'external',l.external_id::text)
      into selected from public.hr_employees e left join rh_clock.links l
      on l.device_id=d and l.employee_id=e.id and l.ended_at is null
      where e.company_id=c and e.id=employee and e.status='active';
  end if;
  return jsonb_build_object(
    'employee',selected,
    'device',case when d is null then
      (select jsonb_build_object('project',w.name,'label','Leitor de ponto','cursor','0',
        'active',false,'last',null,'fault',null) from public.projects w where w.id=p and w.company_id=c)
      else (select jsonb_build_object('label',v.label,'last',v.last_sync,'cursor',v.last_id::text,
      'active',v.last_sync>now()-interval '1 minute','fault',v.fault,'project',w.name) from rh_clock.devices v join public.projects w on w.id=v.project_id where v.id=d) end,
    'links',(select count(*) from rh_clock.links where device_id=d and ended_at is null),
    'pending',(select count(*) from rh_clock.marks where device_id=d and employee_id is null),
    'daily',(select count(*) from rh_clock.marks where device_id=d and occurred_at>=lo and occurred_at<hi),
    'people',(select count(distinct employee_id) from rh_clock.marks where device_id=d and occurred_at>=lo and occurred_at<hi),
    'rows',coalesce((select jsonb_agg(x order by x.at_time desc,x.sequence desc) from (
      select m.source_id::text as source,m.external_id::text as external,m.occurred_at as at_time,
        m.created_at as received,e.full_name as name,e.employee_code as code,
        row_number() over (order by m.occurred_at desc,m.source_id desc) as sequence
      from rh_clock.marks m left join public.hr_employees e on e.id=m.employee_id and e.company_id=c
      where m.device_id=d and m.company_id=c and m.project_id=p and
        ((pending and m.employee_id is null) or (not pending and m.occurred_at>=lo and m.occurred_at<hi))
      order by m.occurred_at desc,m.source_id desc limit 51 offset (page_no-1)*50
    ) x),'[]'::jsonb));
end $$;

-- Apenas o servidor, depois de verificar a assinatura do gateway. O bloqueio da linha
-- serializa leituras concorrentes e a âncora evita avançar após reset ou página obsoleta.
create function public.hr_clock_receive(c uuid,p uuid,d uuid,request_nonce uuid,packet jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v rh_clock.devices%rowtype;
  rec jsonb;
  seq bigint; who bigint; seconds bigint; moment timestamptz; local_day date;
  previous bigint:=0; worker uuid; issue text; added int:=0;
begin
  select * into v from rh_clock.devices where id=d and company_id=c and project_id=p
    and enabled and adapter='idface-access-7' and serial=packet->>'serial'
    and hardware_id=packet->>'hardwareId' and firmware=packet->>'firmware'
    and exists(select 1 from public.projects where id=p and company_id=c and status<>'archived')
    for update;
  if not found then return '{"status":"denied"}'; end if;
  if v.fault is not null then return '{"status":"blocked"}'; end if;
  delete from rh_clock.receipts where device_id=d and created_at<now()-interval '10 minutes';
  if (select count(*) from rh_clock.receipts where device_id=d and created_at>=now()-interval '1 minute')>=120
    then return '{"status":"limited"}'; end if;
  insert into rh_clock.receipts(company_id,project_id,device_id,nonce,created_by)
    values(c,p,d,request_nonce,d) on conflict do nothing;
  if not found then return '{"status":"replay"}'; end if;
  if packet->>'kind'='seek' then
    return jsonb_build_object('status','ok','cursor',v.last_id::text);
  end if;
  if packet->>'cursor' is distinct from v.last_id::text then return '{"status":"stale"}'; end if;
  if packet->>'kind'='fault' and packet->>'reason' in ('clock','profile','missing_anchor') then
    issue:=packet->>'reason';
  elsif packet->>'kind'='page' and jsonb_typeof(packet->'rows')='array'
    and jsonb_array_length(packet->'rows')<=100 then
    if v.last_id>0 and (packet#>>'{rows,0,id}') is distinct from v.last_id::text then
      issue:='missing_anchor';
    else
      for rec in select value from jsonb_array_elements(packet->'rows') loop
        seq:=(rec->>'id')::bigint; who:=(rec->>'user')::bigint; seconds:=(rec->>'time')::bigint;
        if seq is null or seq<=previous or who is null or who<=0 or seconds is null
           or seconds not between 946684800 and 4102444799 then raise exception 'invalid mark'; end if;
        previous:=seq;
        moment:=to_timestamp(seconds);
        if seq=v.last_id then
          if not exists(select 1 from rh_clock.marks where device_id=d and source_id=seq
            and external_id=who and raw_time=seconds) then issue:='conflict'; exit; end if;
          continue;
        end if;
        local_day:=(moment at time zone 'America/Sao_Paulo')::date;
        select l.employee_id into worker from rh_clock.links l
          join public.hr_employees e on e.id=l.employee_id and e.company_id=c
          where l.device_id=d and l.external_id=who and l.created_at<=moment
          and (l.ended_at is null or moment<l.ended_at)
          and (e.admission_date is null or e.admission_date<=local_day)
          and (e.termination_date is null or e.termination_date>=local_day)
          and moment<=now()+interval '2 minutes';
        insert into rh_clock.marks(company_id,project_id,device_id,source_id,external_id,raw_time,occurred_at,employee_id,created_by)
          values(c,p,d,seq,who,seconds,moment,worker,d);
        added:=added+1;
      end loop;
    end if;
  else raise exception 'invalid request'; end if;
  if issue is not null then
    insert into rh_clock.incidents(company_id,project_id,device_id,reason,last_id,incoming_user,incoming_time,created_by)
      values(c,p,d,issue,v.last_id,who,seconds,d);
    update rh_clock.devices set fault=issue,updated_at=now() where id=d;
    return '{"status":"blocked"}';
  end if;
  update rh_clock.devices set last_id=greatest(last_id,previous),last_sync=now(),updated_at=now() where id=d;
  return jsonb_build_object('status','ok','cursor',greatest(v.last_id,previous)::text,'added',added);
end $$;

revoke all on all functions in schema rh_clock from public,anon,authenticated,service_role;
revoke all on function public.hr_clock_access(uuid,uuid,uuid),
  public.hr_clock_report(uuid,uuid,uuid,date,int,boolean,uuid),
  public.hr_clock_link(uuid,uuid,uuid,uuid,text,boolean),
  public.hr_clock_receive(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.hr_clock_access(uuid,uuid,uuid),
  public.hr_clock_report(uuid,uuid,uuid,date,int,boolean,uuid),
  public.hr_clock_link(uuid,uuid,uuid,uuid,text,boolean) to authenticated;
grant execute on function public.hr_clock_receive(uuid,uuid,uuid,uuid,jsonb) to service_role;
commit;
