import { defineConfig } from 'vite';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
export default defineConfig({ base:'./', plugins:[{ name:'offline-build', closeBundle() {
  const root=resolve('dist');
  const files=readdirSync(root,{recursive:true,withFileTypes:true}).filter(d=>d.isFile()).map(d=>resolve(d.parentPath || d.path,d.name)).filter(p=>!p.endsWith('/sw.js')).sort();
  const hash=createHash('sha256'); for(const p of files) {hash.update(p.slice(root.length));hash.update(readFileSync(p));}
  const template=readFileSync('sw-template.js','utf8');
  writeFileSync(resolve(root,'sw.js'),template.replace('__CACHE_ID__',hash.digest('hex').slice(0,16)).replace('__PRECACHE__',JSON.stringify(['./',...files.map(p=>'./'+p.slice(root.length+1).replaceAll('\\','/'))])));
}}] });
