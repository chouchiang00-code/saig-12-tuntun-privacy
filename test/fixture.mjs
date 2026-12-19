import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';
import { id } from '../common.mjs';

// Explicitly injected by tests. Production startup never imports this file.
export function substitute(calls = [], transform) {
  return {
    modelInfo: () => ({mode:'test', model:'test'}),
    async infer(args) {
      const {safeInput:s, traceId, caseId, agentId, purpose, usedBy} = args;
      calls.push(structuredClone(s));
      const sample = {
        intent:s.privateCategories.length ? (s.publicCandidates.length ? 'MIXED':'PRIVATE') : 'PUBLIC',
        fields:s.privateCategories, risk:s.riskSignals[0] || 'NONE', actions:s.requestedActions, answerable:s.publicCandidates
      };
      const data = transform ? await transform(sample,args) : sample;
      const valid = args.validate(data);
      return {
        data: valid ? data : null,
        trace: {traceId,caseId,agentId,purpose,usedBy,callId:id('test'),model:'test',source:'test',elapsedMs:0,validation:valid?'passed':'failed'}
      };
    }
  };
}
export async function launch(opts = {}) {
  const calls = [];
  const app = createApp({dataDir:':memory:',model:substitute(calls),serviceKey:id('test'),...opts});
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const close = () => new Promise(done=>app.server.close(done));
  const client = area => {
    let cookie = '', proof = '', token = '';
    const request = async (path,body,expected=200,extra={})=>{
      const headers = {cookie, 'X-T12-Tab':proof,'Content-Type':'application/json',...(token?{Authorization:'Guest '+token}:{}),...extra};
      const res=await fetch(base + (path.startsWith('/') ? path : '/api/'+area+'/'+path),{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined});
      if(res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0];
      const json=await res.json();
      assert.equal(res.status,expected,path+' '+JSON.stringify(json));
      if(json.tabKey) proof=json.tabKey;
      if(json.token) token=json.token;
      return json;
    };
    return request;
  };
  const owner=client('owner');
  const guest=async ticket=>{const g=client('guest');await g('start',ticket?{ticket}:{});return g;};
  return {...app,base,close,owner,client,guest,calls};
}
export function form(action, extras={}) {
  return {action,pickup:'海风书屋',dropoff:'青湾广场',deadline:'12:30',points:6,ttlSeconds:900,nonce:id('n'),...extras};
}

