const esbuild = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');
process.chdir(__dirname);
const result = esbuild.buildSync({
  absWorkingDir:__dirname,entryPoints:['./node_modules/jszip/lib/index.js'],
  platform:'neutral',mainFields:['main'],format:'iife',globalName:'JSZip',
  bundle:true,write:false,charset:'utf8',legalComments:'inline',
  alias:{
    'readable-stream':'./browser-stream.cjs',
    'lie':'./promise.cjs',
    'setimmediate':'./schedule.mjs'
  },
  inject:['./schedule.mjs'],
  banner:{js:'// JSZip 3.10.2, MIT. Browser build using native Promise and a function-only task queue.'},
  footer:{js:'if (typeof module !== "undefined") module.exports = JSZip;'}
});
const code=result.outputFiles[0].text;
if(/new Function\s*\(|\beval\s*\(|jszip\/dist\//.test(code))throw Error('unexpected dynamic code or prebuilt bundle');
fs.writeFileSync(path.resolve(process.argv[2]||'jszip.js'),code);
