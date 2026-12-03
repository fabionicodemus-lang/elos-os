"use client";

import { useEffect, useRef, useState } from "react";

export function BrandingLogoField({initialUrl,name,editable=true}:{initialUrl:string|null;name:string;editable?:boolean}) {
  const [preview,setPreview]=useState(initialUrl);
  const [remove,setRemove]=useState(false);
  const url=useRef<string|null>(null);
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>()=>{if(url.current)URL.revokeObjectURL(url.current);},[]);
  return <div className="branding-logo-field">
    <div className="branding-logo-preview">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {preview?<img src={preview} alt={`Logo ${name}`}/>:<span>Sem logo cadastrada</span>}
    </div>
    <div><strong>Logo {name}</strong><p>PNG, JPG ou WebP, até 5 MB. Prefira PNG com fundo transparente. A imagem será otimizada para impressão.</p>
      {editable?<><label className="branding-file-label">Selecionar imagem<input ref={input} name="logo_image" type="file" accept="image/png,image/jpeg,image/webp" onChange={event=>{
        if(url.current)URL.revokeObjectURL(url.current);
        const file=event.target.files?.[0];url.current=file?URL.createObjectURL(file):null;setPreview(url.current??initialUrl);setRemove(false);
      }}/></label>{initialUrl?<label className="branding-remove"><input type="checkbox" name="remove_logo" value="true" checked={remove} onChange={event=>{const checked=event.target.checked;setRemove(checked);if(checked){if(input.current)input.current.value="";if(url.current)URL.revokeObjectURL(url.current);url.current=null;}setPreview(checked?null:initialUrl);}}/>Remover logo atual</label>:null}</>:null}
    </div>
  </div>;
}
