do $$
declare definition text;
begin
  definition:=pg_get_functiondef('public.ai_submit_material_request(uuid,uuid,uuid,jsonb)'::regprocedure);
  if position('if auth.uid() is null' in definition)=0 then raise exception 'Verificar função de materiais.'; end if;
  execute replace(definition,'if auth.uid() is null',$change$if p_review->>'automatic'='true' then
    raise exception 'Confira a prévia e clique em Enviar para aprovação para criar a solicitação.';
  end if;
  if auth.uid() is null$change$);
end $$;
