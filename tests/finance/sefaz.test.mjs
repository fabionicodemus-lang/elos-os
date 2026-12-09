import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { encryptCertificatePassword, decryptCertificatePassword, parseDocument, parseDistributionResponse } from '../../lib/sefaz-dfe.ts';
import { nextSefazSync, sefazStatusMessage } from '../../lib/sefaz/policy.ts';

test('certificate encryption preserves exact password including surrounding spaces and rejects tampering', () => {
 process.env.SEFAZ_CERTIFICATE_SECRET='test-only-secret-longer-than-24-characters';
 const encrypted=encryptCertificatePassword(' senha com espaços ');
 assert.equal(decryptCertificatePassword(encrypted),' senha com espaços ');
 assert.notEqual(encrypted,encryptCertificatePassword(' senha com espaços '));
 const parts=encrypted.split('.');parts[2]=Buffer.from('tampered').toString('base64url');
 assert.throws(()=>decryptCertificatePassword(parts.join('.')));
});
test('137, 656 and an exhausted cursor wait over one hour',()=>{
 for(const [code,last,max] of [['137','1','3'],['656','1','3'],['138','3','3']]) assert.equal(Date.parse(nextSefazSync(code,last,max,0)),65*60_000);
 assert.equal(Date.parse(nextSefazSync('138','1','3',0)),5*60_000);
 assert.match(sefazStatusMessage('656',0,0),/pausa/);
});
test('summary metadata and full XML preserve zero values and explicit purchase references',()=>{
 const key='1'.repeat(44);
 const summary=parseDocument('1','resNFe_v1.01.xsd',`<resNFe><chNFe>${key}</chNFe><CNPJ>12345678000190</CNPJ><xNome>Fornecedor</xNome><vNF>0</vNF></resNFe>`);
 assert.equal(summary.totalAmount,0);assert.equal(summary.isFullXml,false);
 const full=parseDocument('2','procNFe_v4.00.xsd',`<nfeProc><infNFe Id="NFe${key}"><emit><CNPJ>12345678000190</CNPJ></emit><det><xPed>PC-10</xPed></det><det><xPed>PC-10</xPed></det></infNFe></nfeProc>`);
 assert.equal(full.isFullXml,true);assert.deepEqual(full.purchaseReferences,['PC-10']);assert.equal(full.accessKey,key);
});
test('SOAP parsing reads compressed documents and fails corrupt payload without advancing',()=>{
 const doc=gzipSync('<resNFe><CNPJ>12345678000190</CNPJ><vNF>123.45</vNF></resNFe>').toString('base64');
 const response=parseDistributionResponse(`<retDistDFeInt><cStat>138</cStat><xMotivo>Documentos localizados</xMotivo><ultNSU>2</ultNSU><maxNSU>3</maxNSU><loteDistDFeInt><docZip NSU="2" schema="resNFe_v1.01.xsd">${doc}</docZip></loteDistDFeInt></retDistDFeInt>`);
 assert.equal(response.lastNsu,'2');assert.equal(response.documents[0].totalAmount,123.45);
 assert.throws(()=>parseDistributionResponse('<cStat>138</cStat><docZip NSU="2">broken</docZip>'),/descompactar/);
 assert.throws(()=>parseDistributionResponse('<cStat>280</cStat><xMotivo>Certificado inválido</xMotivo>'),/280/);
});
