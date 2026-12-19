import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt } from 'node:crypto';
import { launch } from './fixture.mjs';
import { defaults } from '../privacy.mjs';

async function startup(dir,pin) {
  const child=spawn(process.execPath,['server.mjs'],{
    cwd:fileURLToPath(new URL('../',import.meta.url)),stdio:['ignore','pipe','pipe'],windowsHide:true,
    env:{...process.env,T02_DATA_DIR:dir,T02_OWNER_PIN:pin,T02_MODEL_MODE:'off',T12_OPEN_BROWSER:'0',PORT:'0',T02_SERVICE_KEY:''}
  });
  try {
    let text='';
    const ready=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('本机服务启动超时')),10000);
      child.stdout.on('data',chunk=>{
        text+=chunk.toString();
        const address=text.match(/http:\/\/127\.0\.0\.1:\d+/);
        if(address && text.includes(pin)){clearTimeout(timer);resolve(address[0]);}
      });
      child.once('error',e=>{clearTimeout(timer); reject(e);});
      child.once('exit',()=>{clearTimeout(timer);reject(new Error('启动进程提前退出'));});
    });
    const close=async()=>{if(child.exitCode===null){const end=once(child,'exit');child.kill();await end;}};
    return {base:ready,close};
  } catch(e) {child.kill();throw e;}
}
test('真实启动命令、中文路径、进程重启后保留开关和脱敏审计', async()=>{
  const dir=mkdtempDisposableSync(join(tmpdir(),'豚豚 授权验证-'));
  const pin=String(randomInt(100000,1000000));
  try {
    for(const run of [1,2]){
      const proc=await startup(dir.path,pin);
      try {
        assert.deepEqual(await (await fetch(proc.base+'/health')).json(),{ok:true,order:12});
        const auth=await fetch(proc.base+'/api/owner/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin})});
        const cookie=auth.headers.get('set-cookie').split(';')[0];
        const proof=(await auth.json()).tabKey;
        const headers={cookie,'X-T12-Tab':proof,'Content-Type':'application/json'};
        const state=await (await fetch(proc.base+'/api/owner/state',{headers})).json();
        assert.equal(state.settings.building,run===2);
        if(run===1) {
          const update=await fetch(proc.base+'/api/owner/settings',{method:'POST',headers,body:JSON.stringify({...defaults,building:true})});
          assert.equal(update.status,200);
        }else assert.equal(state.audit[0].kind,'SETTINGS');
      } finally {await proc.close();}
    }
  } finally {dir.remove();}
});
test('来源与角色校验、无服务密钥、限长、静态文件白名单、错误码与退出',async t=>{
  const app=await launch({serviceKey:''});
  t.after(app.close);
  const {base,owner}=app;
  const root=await fetch(base+'/');
  assert.equal(root.status,200);
  assert.match(root.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  for(const name of ['/model.mjs','/.env','/server.mjs','/.local/privacy-12.sqlite','/../.env','/test/browser.mjs']) {
    assert.equal((await fetch(base+name)).status,404);
  }
  await owner('/v1/contactable',{},403,{Authorization:'Bearer demo'});
  await owner('login',{pin:app.pin},403,{Origin:'https://invalid.example'});
  await owner('login',{pin:app.pin},403,{'Sec-Fetch-Site':'cross-site'});
  await owner('login',{pin:app.pin},415,{'Content-Type':'text/plain'});
  await owner('login',{pin:'x'.repeat(33000)},413);
  await owner('login',{pin:app.pin});
  await owner('settings',{...defaults,role:'visitor'},400);
  await owner('open',{visitor:'guessed'},400);
  await owner('logout',{});
  await owner('audit',null,401);
});

