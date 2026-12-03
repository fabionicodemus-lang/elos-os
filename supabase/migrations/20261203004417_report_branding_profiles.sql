-- Additive metadata only. Existing companies/projects and their RLS are retained.
begin;
alter table public.companies
  add column if not exists legal_name text,
  add column if not exists contact_email text,
  add column if not exists contact_phone text,
  add column if not exists website text,
  add column if not exists postal_code text,
  add column if not exists street text,
  add column if not exists address_number text,
  add column if not exists complement text,
  add column if not exists district text,
  add column if not exists city text,
  add column if not exists state text,
  add column if not exists report_logo_png text;
alter table public.projects add column if not exists report_logo_png text;

-- The column holds bounded PNG base64 only; never external URLs or SVG/HTML.
-- Logos are normal company/project data under the existing membership policies.
do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public.companies'::regclass and conname='companies_report_logo_png_valid') then
    alter table public.companies add constraint companies_report_logo_png_valid check(report_logo_png is null or (length(report_logo_png)<=350000 and report_logo_png ~ '^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$'));
  end if;
  if not exists(select 1 from pg_constraint where conrelid='public.projects'::regclass and conname='projects_report_logo_png_valid') then
    alter table public.projects add constraint projects_report_logo_png_valid check(report_logo_png is null or (length(report_logo_png)<=350000 and report_logo_png ~ '^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$'));
  end if;
  if not (select relrowsecurity from pg_class where oid='public.companies'::regclass) or not (select relrowsecurity from pg_class where oid='public.projects'::regclass) then
    raise exception 'RLS precisa estar ativo nos cadastros de empresa e projeto';
  end if;
end $$;
notify pgrst,'reload schema';
commit;
