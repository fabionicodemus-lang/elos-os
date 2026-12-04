// Loads a .tsx/.ts module for node:test: transpiles to CommonJS, resolves "@/" to the
// repository root, requires .mjs modules natively and applies explicit mocks first.
import {readFileSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {dirname,join,resolve} from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const require=createRequire(join(root,'package.json'));
const cache=new Map();
function resolvePath(name,from){
  const base=name.startsWith('@/')?join(root,name.slice(2)):name.startsWith('.')?resolve(dirname(from),name):null;
  if(!base)return null;
  for(const candidate of [base,`${base}.tsx`,`${base}.ts`,join(base,'index.tsx'),join(base,'index.ts')])if(existsSync(candidate)&&/\.(m?js|tsx?)$/.test(candidate))return candidate;
  return null;
}
export function loadTsx(file,mocks={}){
  const path=file.startsWith('/')?file:join(root,file);
  const key=`${path}|${Object.keys(mocks).sort().join(',')}`;
  if(cache.has(key))return cache.get(key);
  const mod={exports:{}};cache.set(key,mod.exports);
  const output=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  const localRequire=name=>{
    if(Object.hasOwn(mocks,name))return mocks[name];
    const found=resolvePath(name,path);
    if(found)return /\.tsx?$/.test(found)?loadTsx(found,mocks):require(found);
    return require(name);
  };
  vm.runInThisContext(`(function(exports,module,require){${output}\n})`,{filename:path})(mod.exports,mod,localRequire);
  cache.set(key,mod.exports);
  return mod.exports;
}
