import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {today} from './ledger.js';

test('first launch, allowance, lunch, correction and persisted restart', {timeout:15000}, async()=>{
  const dir=mkdtempSync(join(tmpdir(),'monee-test-'));
  let child, url;
  async function start(){child=spawn(process.execPath,['cli.js','--no-browser'],{env:{...process.env,MONEE_DATA_DIR:dir}});const [data]=await once(child.stdout,'data');url=data.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];}
  async function stop(){const exit=once(child,'exit');child.kill();await exit;child=null;}
  const get=async()=> (await fetch(url)).text();
  const post=(fields,origin=url)=>fetch(url,{method:'POST',headers:{Origin:origin},body:new URLSearchParams(fields),redirect:'manual'});
  try {
    await start();assert.match(await get(),/Open your ledger/);
    const logo=await fetch(`${url}/assets/logo.png`);
    assert.equal(logo.status,200);
    assert.equal(logo.headers.get('content-type'),'image/png');
    assert.equal(Buffer.from(await logo.arrayBuffer()).subarray(1,4).toString(),'PNG');
    const setup={action:'setup',currency:'USD',amount:'10.00'};
    assert.equal((await post(setup,'http://example.com')).status,403);
    assert.equal((await post(setup)).status,303);
    const entry={action:'entry',kind:'income',day:today(),category:'Allowance',amount:'100.00'};
    assert.equal((await post(entry)).status,303);
    const lunch={...entry,kind:'expense',category:'Lunch',amount:'7.35'};
    assert.equal((await post({...lunch,amount:'7.355'})).status,400);
    assert.equal((await post(lunch)).status,303);assert.match(await get(),/<h1>USD 102.65/);
    assert.equal((await post({...lunch,id:'2',amount:'8.35'})).status,303);
    await stop();await start();const page=await get();
    for(const text of ['<h1>USD 101.65','Income USD 100.00','Expenses USD 8.35','Allowance','Lunch']) assert.ok(page.includes(text),text);
  } finally {if(child)await stop();rmSync(dir,{recursive:true,force:true});}
});
