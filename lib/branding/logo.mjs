import sharp from 'sharp';

export const MAX_LOGO_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_LOGO_BASE64_CHARS = 350_000;
const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);

function rasterType(bytes) {
  if(bytes.subarray(0,8).equals(pngSignature)) return 'png';
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255) return 'jpeg';
  if(bytes.subarray(0,4).toString('ascii')==='RIFF'&&bytes.subarray(8,12).toString('ascii')==='WEBP') return 'webp';
  return null;
}

/** Flatten to a bounded, metadata-free raster. No external image fetch or SVG. */
export async function normalizeLogo(file) {
  if(!file || typeof file.arrayBuffer!=='function'||file.size===0) return undefined;
  if(file.size>MAX_LOGO_FILE_BYTES) throw Error('A logo deve ter até 5 MB.');
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)) throw Error('Use uma imagem PNG, JPG ou WebP.');
  try {
    const bytes=Buffer.from(await file.arrayBuffer());
    if(bytes.length>MAX_LOGO_FILE_BYTES||!rasterType(bytes)) throw Error('Formato de imagem inválido.');
    const image=sharp(bytes,{limitInputPixels:20_000_000,failOn:'error',pages:1});
    const metadata=await image.metadata();
    if(!['png','jpeg','webp'].includes(metadata.format??'')) throw Error('Formato de imagem inválido.');
    for(const width of [1200,900,650,450]){
      const encoded=await image.clone().rotate().resize({width,height:Math.round(width*0.75),fit:'inside',withoutEnlargement:true}).png({palette:true,quality:95,compressionLevel:9}).toBuffer();
      const result=encoded.toString('base64');
      if(result.length<=MAX_LOGO_BASE64_CHARS)return result;
    }
  } catch { throw Error('Imagem inválida ou grande demais. Envie uma logo PNG, JPG ou WebP legível.'); }
  throw Error('Não foi possível otimizar a logo. Envie uma imagem menor.');
}

export function logoDataUrl(value) {
  return typeof value==='string'&&value.length<=MAX_LOGO_BASE64_CHARS&&/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value)?`data:image/png;base64,${value}`:null;
}
