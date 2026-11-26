#!/usr/bin/env node
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {readFileSync} from 'node:fs';
import {openLedger,InputError} from './ledger.js';
import {render} from './view.js';

const base=process.platform==='win32'?(process.env.LOCALAPPDATA??homedir()):process.platform==='darwin'?join(homedir(),'Library','Application Support'):(process.env.XDG_DATA_HOME??join(homedir(),'.local','share'));
const dir=process.env.MONEE_DATA_DIR||join(base,'Monee');
const ledger=openLedger(dir);
const logo=readFileSync(new URL('./assets/logo.png',import.meta.url));
const server=createServer(async(req,res)=>{
  const host=`127.0.0.1:${server.address().port}`;
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Security-Policy',"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  function end(code,text){res.writeHead(code,{'Content-Type':'text/plain; charset=utf-8'});res.end(text);}
  if(req.headers.host!==host)return end(403,'Local requests only.');
  if(req.url==='/assets/logo.png'&&req.method==='GET'){
    res.writeHead(200,{'Content-Type':'image/png','Content-Length':logo.length});
    return res.end(logo);
  }
  if(req.url!=='/')return end(404,'Not found');
  try {
    let error='';
    if(req.method==='POST'){
      if(req.headers.origin!==`http://${host}`)return end(403,'Invalid origin');
      if(req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded')return end(415,'Expected a form');
      const chunks=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>8192)return end(413,'Form too large');chunks.push(chunk);}
      try {ledger.save(new URLSearchParams(Buffer.concat(chunks).toString()));}
      catch(e){if(!(e instanceof InputError))throw e;error=e.message;}
      if(!error){res.writeHead(303,{Location:'/'});return res.end();}
    }else if(req.method!=='GET')return end(405,'Method not allowed');
    const html=render(ledger.state(),error);
    res.writeHead(error?400:200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);
  } catch(e){console.error(e.message);end(500,'Could not access ledger.');}
});
server.listen(0,'127.0.0.1',()=>{
  const url=`http://127.0.0.1:${server.address().port}`;
  console.log(`Monee: ${url}\nLedger: ${join(dir,'ledger.db')}\nPress Ctrl+C to stop.`);
  if(!process.argv.includes('--no-browser')){
    const [cmd,...args]=process.platform==='win32'?['rundll32','url.dll,FileProtocolHandler',url]:[process.platform==='darwin'?'open':'xdg-open',url];
    const child=spawn(cmd,args,{detached:true,stdio:'ignore',windowsHide:true});child.on('error',()=>console.warn('Open the printed URL in your browser.'));child.unref();
  }
});
