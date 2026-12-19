import { $, $$, esc, icon, actionIcons, actionNames, sources, format, stamp, chip, toast, api, modal } from './shared.js';

// A guest inherits no owner tab proof, even when opened in the same browser.
sessionStorage.removeItem('t12ownerTab');
let token = sessionStorage.getItem('t12guest');
let state, current, pending = '', refreshing = false, noteVersion = '', cardVersion = '';
const localText = new Map(), released = new Map();
const request = (route,body) => api('/api/guest/' + route,body,token);
const examples = ['怎么称呼你？能给我手机号吗？','怎么发一笔带饭互助单？','能不能拒绝接单？'];
function initUI() {
  $('#quick').innerHTML = examples.map(q => `<button type="button" class="quick">${esc(q)}</button>`).join('');
  for (const b of $$('.quick')) b.onclick = () => { $('#text').value=b.textContent; $('#text').focus(); };
  $('#choices').innerHTML = Object.entries(state.labels).map(([k,v])=>
    `<button class="choice" data-action="${k}">${chip(actionIcons[k])}<strong>${esc(v)}</strong>${icon('right')}</button>`).join('');
  for (const b of $$('[data-action]')) b.onclick = () => apply(b.dataset.action);
}
function notes() {
  const log = $('#thread');
  const content = state.notes.map(n=>{
    const cached = localText.get(n.caseId);
    const asked = cached || ('已脱敏 · ' + n.summary);
    const sender = cached ? '' : '历史回放 · ';
    const tips = n.requests?.map(k => `<button type="button" class="quick" data-suggest="${esc(k)}">申请${esc(actionNames[k])}</button>`).join('') || '';
    return `<div class="turn"><div class="line end"><div class="bubble mine">${esc(asked)}</div></div>
      <div class="line"><div class="bot"><img src="/dolphin.svg" alt=""></div><div>
        <div class="bubble theirs">${esc(n.reply)}</div>${tips}
        <small>${sender}${esc(sources[n.source] || '本地规则')} · ${format(n.at)}</small>
      </div></div></div>`;
  }).join('');
  const hint = pending ? `<div class="turn"><div class="line end"><div class="bubble mine">${esc(pending)}</div></div><div class="line"><div class="bubble theirs">正在核对可答范围…</div></div></div>` : '';
  log.innerHTML = content + hint || `<div class="empty"><img src="/dolphin.svg" alt=""><h3>你好，今天需要什么帮助？</h3><p>直接输入问题，或从下方选择一个例子。</p></div>`;
  for (const b of $$('[data-suggest]')) b.onclick = () => apply(b.dataset.suggest);
  log.scrollTop = log.scrollHeight;
}
function cards() {
  $('#mycount').textContent = state.approvals.length + ' 条';
  $('#requests').innerHTML = state.approvals.map(r => {
    const c = r.conditions;
    const receipt = released.get(r.approvalId);
    return `<article class="smallCard"><div class="cardtitle"><strong>${esc(actionNames[r.action])}</strong>${stamp(r.status)}</div>
      <small>${esc(c.dropoff)} · ${esc(c.deadline)} · ${c.points} 虚拟积分</small>
      <small>有效至 ${format(r.expiresAt,true)}</small>
      ${r.status==='APPROVED'?`<button class="primary full slim" data-use="${esc(r.approvalId)}">领取并核销</button>`:''}
      ${r.status==='PENDING'?'<small>等待主人确认，可稍后回来查看。</small>':''}
      ${receipt?`<p class="effect">${esc(receipt.result)}</p><code>${esc(receipt.receiptId)}</code>`:''}
      </article>`;
  }).join('') || '<p class="hint">尚未发起申请。</p>';
  for (const b of $$('[data-use]')) b.onclick = async () => {
    const id = b.dataset.use;
    b.disabled = true;
    try {
      const card = state.approvals.find(a=>a.approvalId===id);
      const result = await request('approvals/'+id+'/use',{revision:card.revision});
      released.set(id,result);
      toast('单次授权已核销');
    } catch(e) { toast(e.message); }
    finally { await refresh(true); b.disabled = false; }
  };
}
async function refresh(force=false) {
  if (refreshing && !force) return;
  refreshing = true;
  try {
    const first = !state;
    const next = await request('state');
    const version = JSON.stringify(next.notes);
    const version2 = JSON.stringify(next.approvals);
    state = next;
    if (first) {
      $('#guestName').textContent = next.name;
      $('#guestWork').hidden = false;
      initUI();
    }
    if (force || version!==noteVersion) { noteVersion=version; notes(); }
    if (force || version2!==cardVersion) { cardVersion=version2; cards(); }
  } catch (err) {
    if (err.status===401) failed();
    else toast(err.message);
  } finally { refreshing=false; }
}
function apply(action) {
  const opts = selected => state.points.map(v=>`<option ${selected===v?'selected':''}>${esc(v)}</option>`).join('');
  const nonce = crypto.randomUUID();
  const effect = {
    DISCLOSE_LOCATION:'仅申请虚拟楼栋。宿舍号始终保密。',
    SPEND_POINTS:'仅申请一笔虚拟积分支出，不涉及真实支付。',
    MEET:'约定在以下虚拟交接点见面。',
    BUDGET:'仅申请预算上限，支出须另行确认。'
  };
  modal(state.labels[action],`<p>${esc(effect[action])}</p>
    <div class="fields">
      <label>取件点<select name="pickup">${opts(state.points[0])}</select></label>
      <label>交接点<select name="dropoff">${opts(state.points[1])}</select></label>
      <label>模拟时间<input type="time" name="deadline" value="12:30" required></label>
      <label>任务积分<input type="number" min="0" max="50" name="points" value="6" required></label>
      <label class="wide">有效期<select name="ttlSeconds"><option value="900">15 分钟</option><option value="300">5 分钟</option><option value="30">30 秒</option><option value="5">5 秒</option></select></label>
    </div>`,'提交申请',async fd=>{
    const payload = Object.fromEntries(fd.entries());
    if (payload.pickup === payload.dropoff) throw new Error('请选择不同的取件点和交接点。');
    await request('apply',{...payload,action,points:Number(payload.points),ttlSeconds:Number(payload.ttlSeconds),nonce});
    toast('已提交，等待主人确认');
    await refresh(true);
  });
}
$('#composer').onsubmit = async e => {
  e.preventDefault();
  const box = $('#text');
  const text = box.value.trim();
  if(!text || pending) return;
  pending = text;
  box.value='';
  box.disabled=true;
  $('#send').disabled=true;
  $('#send').textContent='发送中';
  notes();
  try {
    const response = await request('message',{text});
    localText.set(response.caseId,text);
    if (response.kind==='UNAVAILABLE') {
      // Blocked attempts are not saved as conversation turns.
      await refresh(true);
      if (!state.notes.some(n=>n.caseId===response.caseId)) toast(response.reply,true);
    }
  } catch(err) { toast(err.message,true); box.value=text; }
  finally {
    pending='';
    box.disabled=false;
    $('#send').disabled=false;
    $('#send').textContent='发送';
    await refresh(true);
    notes();
    box.focus();
  }
};
$('#text').onkeydown=e=>{ if(e.key==='Enter' && !e.shiftKey && !e.isComposing){e.preventDefault();$('#composer').requestSubmit();} };
function failed() {
  sessionStorage.removeItem('t12guest');
  state = null;
  $('#guestWork').hidden=true;
  $('#failure').hidden=false;
}
async function start() {
  try {
    if(location.hash.length>1) {
      const ticket = decodeURIComponent(location.hash.slice(1));
      history.replaceState(null,'','/guest');
      const result=await api('/api/guest/start',{ticket});
      token=result.token;
      sessionStorage.setItem('t12guest',token);
    } else if(!token) await api('/api/guest/start',{});
    await refresh(true);
  } catch(e) { if(e.status===401) failed(); else toast(e.message); }
}
$('#offline button').onclick=()=>state ? refresh(true) : start();
window.addEventListener('focus',()=>{ if(state && !pending) refresh(); });
setInterval(()=>{if(state && !document.hidden && !pending && !$('#dialog').open) refresh();},2500);
await start();

