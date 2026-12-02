function decimal(value) {
  let text=String(value).trim();
  if(text.includes(',')) text=text.replace(/\./g,'').replace(',','.');
  if(!/^-?\d{1,9}(?:\.\d{1,6})?$/.test(text)) throw new Error('Valor mensal inválido; use até seis casas decimais.');
  const negative=text.startsWith('-');
  const [whole,fraction='']=text.replace(/^-/,'').split('.');
  const units=BigInt(whole)*1000000n+BigInt(fraction.padEnd(6,'0'));
  return {key:String(negative?-units:units),value:`${negative&&units?'–':''}${BigInt(whole)}.${fraction.padEnd(6,'0')}`.replace('–','-')};
}

export function parseIndexHistory(input, valueType='index_number') {
  if(typeof input!=='string'||input.length>50000) throw new Error('Use até 600 meses em um histórico de até 50 mil caracteres.');
  const lines=input.trim().split(/\r?\n/).filter(line=>line.trim());
  if(!lines.length||lines.length>600) throw new Error('Informe de 1 a 600 competências.');
  const seen=new Set();
  const rows=lines.map((line,index)=>{
    const cells=line.split(';').map(x=>x.trim());
    if(cells.length!==2||! /^(19|20)\d{2}-(0[1-9]|1[0-2])$/.test(cells[0])) throw new Error(`Linha ${index+1}: use AAAA-MM;valor.`);
    if(seen.has(cells[0])) throw new Error(`Competência repetida: ${cells[0]}.`);
    seen.add(cells[0]);
    const amount=decimal(cells[1]);
    if(valueType==='index_number'&&BigInt(amount.key)<=0n) throw new Error(`O valor de ${cells[0]} deve ser positivo.`);
    return {reference_month:cells[0]+'-01',value:amount.value};
  }).sort((a,b)=>a.reference_month.localeCompare(b.reference_month));
  for(let i=1;i<rows.length;i++) {
    const month=x=>Number(x.slice(0,4))*12+Number(x.slice(5,7));
    if(month(rows[i].reference_month)!==month(rows[i-1].reference_month)+1) throw new Error(`Há uma competência ausente entre ${rows[i-1].reference_month.slice(0,7)} e ${rows[i].reference_month.slice(0,7)}.`);
  }
  return rows;
}

export function newIndexHistoryRows(rows,existing) {
  const prior=new Map(existing.map(row=>[row.reference_month,decimal(row.value).key]));
  for(const row of rows) if(prior.has(row.reference_month)&&prior.get(row.reference_month)!==decimal(row.value).key) throw new Error(`O valor de ${row.reference_month.slice(0,7)} diverge do cadastro. Nenhum mês foi alterado.`);
  return rows.filter(row=>!prior.has(row.reference_month));
}
