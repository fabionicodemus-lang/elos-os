-- Apply after the server-side metering deployment is ready.
begin;
revoke all on public.ai_usage_log from public,anon,authenticated;
revoke all on function public.ai_usage_totals(uuid) from public,anon,authenticated;
commit;
