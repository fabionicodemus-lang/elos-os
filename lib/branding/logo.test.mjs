import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { normalizeLogo,logoDataUrl,MAX_LOGO_BASE64_CHARS } from './logo.mjs';

test('logos decode real PNG, JPG and WEBP and normalize to a bounded raster',async()=>{
  const base=sharp({create:{width:1800,height:900,channels:4,background:{r:10,g:100,b:110,alpha:0.5}}});
  for(const [format,mime] of [['png','image/png'],['jpeg','image/jpeg'],['webp','image/webp']]){
    const encoded=await base.clone()[format]().toBuffer();
    const logo=await normalizeLogo(new File([encoded],`logo.${format}`,{type:mime}));
    assert.ok(logo.length<=MAX_LOGO_BASE64_CHARS);assert.ok(logoDataUrl(logo).startsWith('data:image/png;base64,'));
    const meta=await sharp(Buffer.from(logo,'base64')).metadata();assert.equal(meta.format,'png');assert.ok(meta.width<=1200);assert.ok(meta.height<=900);assert.equal(meta.exif,undefined);
    if(format==='png')assert.equal(meta.hasAlpha,true);
  }
});
test('empty upload keeps current logo, invalid raster, SVG or oversized input is refused',async()=>{
  assert.equal(await normalizeLogo(null),undefined);assert.equal(await normalizeLogo(new File([],'empty.png',{type:'image/png'})),undefined);
  await assert.rejects(normalizeLogo(new File(['<svg>'],'brand.svg',{type:'image/svg+xml'})),/PNG/);
  await assert.rejects(normalizeLogo(new File(['<svg>'],'brand.png',{type:'image/png'})),/Imagem inválida/);
  await assert.rejects(normalizeLogo(new File([Buffer.alloc(5*1024*1024+1)],'big.png',{type:'image/png'})),/5 MB/);
  assert.equal(logoDataUrl('https://example.com/x.png'),null);assert.equal(logoDataUrl('data:image/svg+xml;base64,abc'),null);assert.equal(logoDataUrl('iVBORw0KGgo'+ 'a'.repeat(350000)),null);
});
