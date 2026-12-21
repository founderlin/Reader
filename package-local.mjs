import { build } from 'esbuild';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

const directory = resolve(process.argv[2] || 'release/local');
const runtime = process.platform === 'win32' ? 'node.exe' : 'node';
await mkdir(resolve(directory,'runtime'), { recursive:true });
await cp(process.env.PACKAGED_NODE_BINARY || process.execPath, resolve(directory,'runtime',runtime));
if (process.env.PACKAGED_NODE_LICENSE) await cp(process.env.PACKAGED_NODE_LICENSE, resolve(directory,'runtime','LICENSE'));
for (const entry of ['dist/client','drizzle','package.json','README.md','.env.example']) {
  if (entry === 'dist/client') await cp(entry,resolve(directory,entry),{recursive:true});
  else if (entry === 'drizzle') await cp(entry,resolve(directory,entry),{recursive:true});
  else await cp(entry,resolve(directory,basename(entry)));
}
await build({
  entryPoints:['local.mjs'],outfile:resolve(directory,'local.mjs'),platform:'node',format:'esm',target:'node24',
  bundle:true,external:['node:*','canvas'],banner:{js:"import { createRequire as createRuntimeRequire } from 'node:module'; const require = createRuntimeRequire(import.meta.url);"}
});
if (process.platform === 'win32') {
  await writeFile(resolve(directory,'Start.cmd'),'@echo off\r\ncd /d "%~dp0"\r\nruntime\\node.exe --env-file-if-exists=.env.local local.mjs\r\npause\r\n');
} else {
  await writeFile(resolve(directory,'Start.command'),'#!/bin/sh\ncd -- "$(dirname -- "$0")" || exit 1\nexec ./runtime/node --env-file-if-exists=.env.local local.mjs\n',{mode:0o755});
}
console.log('Prepared local package for',process.platform,process.arch);
