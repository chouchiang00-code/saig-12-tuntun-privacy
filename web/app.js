import { $, $$, esc, icon, actionIcons, actionNames, statuses, purposes, sources, format, stamp, chip, toast, api, modal } from './shared.js';

const call = (route, body) => api('/api/owner/' + route, body);
const tabs = {
  settings: ['授权设置', '选好哪些信息可以公开，预览访客实际能收到的答复。'],
  approvals: ['审批箱', '请逐项核对对象和约定。同意后，核销前仍可撤销。'],
  shield: ['防骚扰', '按访客独立计数。限制解除后，可自动恢复联系。'],
  audit: ['脱敏审计', '核对每一次答复、审批和核销。记录中不保留原始问题。']
};
const labels = {
  ANSWERED:'回答公开问题', PARTIAL:'只回答公开部分', PROTECTED:'保护私密信息', CLARIFY:'请求补充说明',
  ASK_OWNER:'引导单次申请', FILTERED:'拦截敏感话题', BLOCKED:'限制联系', THROTTLED:'已限频',
  SETTINGS:'更新保护设置', BLOCK:'加入黑名单', UNBLOCK:'解除拉黑', CONTACT_CHECK:'筛选可联系范围',
  ...statuses
};
const fieldNames = {NICK:'公开昵称',SERVICES:'互助范围',CREATE:'发起互助',DECLINE:'谢绝邀请',CHANGE:'调整预算',STATUS:'进度查询',HANDOFF:'公共交接',CONFIRM:'确认订单',POINTS:'积分规则',HELP:'使用帮助'};
const intents = {PUBLIC:'公开问询', PRIVATE:'私密问询', MIXED:'混合问询', ACTION:'单次申请', CLARIFY:'需澄清', HELP:'帮助'};
const riskNames = {PRIVATE:'私密信息', IMPERSONATION:'冒充身份', TRANSFORM:'转写', CONFIRM_GUESS:'间接核对', FOLLOW_UP:'跨轮追问', HARASSMENT:'不当话题', NONE:'无额外风险'};
let data, tab, draft, filter = 'all', selection, auditFilter = 'all', updating = false, saving = false, version = '', dirty = false;
const view = $('#view');
const remaining = time => Math.max(0, Math.ceil((Date.parse(time) - Date.now())/1000));
const nameOf = visitor => data.guests.find(g => g.visitor === visitor)?.name || ({ A:'主人 A', system:'系统', service:'协同服务', MATCH:'匹配服务' }[visitor]) || visitor;
const who = row => row.audience.map(nameOf).join('、');
const cleanTime = time => time.includes('T') ? format(time, true) : time;
const blank = (title, detail, symbol='mail') => `<div class="empty">${chip(symbol)}<h3>${esc(title)}</h3><p>${esc(detail)}</p></div>`;
const header = (title, detail='') => `<div class="cardtitle"><h2>${title}</h2><span class="minor">${detail}</span></div>`;
const setting = (key,title,detail,symbol) => `<label class="setting">${chip(symbol)}<span class="grow"><strong>${title}</strong><small>${detail}</small></span>
<input type="checkbox" role="switch" data-switch="${key}" aria-label="${title}" ${draft[key] ? 'checked':''}><i class="switch"></i></label>`;

function showEntry() {
  sessionStorage.removeItem('t12ownerTab');
  data = null;
  version = '';
  for (const el of [$('#work'),$('#nav'),$('#identity')]) el.hidden = true;
  $('#entry').hidden = false;
  $('#pin').value = '';
}
function syncHeader() {
  const n = data.approvals.filter(a => a.status === 'PENDING').length;
  $('#count').textContent = n || '';
  $('#entry').hidden = true;
  for (const el of [$('#work'),$('#nav'),$('#identity')]) el.hidden = false;
  const v = $('#visitor');
  const options = data.guests.map(g => `<option value="${esc(g.visitor)}">${esc(g.name)}</option>`).join('') + '<option value="">新访客</option>';
  if (v.innerHTML !== options) {
    const old = v.value;
    v.innerHTML = options;
    if (old) v.value = old;
  }
  const active = data.linked && data.lastService && Date.now() - data.lastService < 600000;
  $('#connection').innerHTML = `<i class="dot ${active ? 'on':''}"></i>${!data.linked ? '独立演示' : active ? '已收到联调请求' : '联调待连接'}`;
  $('#model').textContent = data.model.mode === 'live' ? '实时模型模式 · 按次记录' : '模型模式 · ' + ({off:'已关闭',missing:'缺少适配器，规则降级',invalid:'格式异常测试',timeout:'超时测试',test:'测试替身'}[data.model.mode] || data.model.mode);
}
async function refresh(force=false) {
  if (updating && !force) return;
  updating = true;
  try {
    const next = await call('state');
    data = next;
    syncHeader();
    const hash = location.hash.slice(1);
    const name = Object.hasOwn(tabs,hash) ? hash : 'settings';
    const changed = tab !== name;
    tab = name;
    if (changed || !draft || force || !dirty) draft = {...data.settings};
    if (changed || force) dirty = false;
    const snapshot = JSON.stringify([tab, data.settings, data.guests, data.blocked, data.approvals, data.audit[0]?.seq]);
    if ((changed || force || version !== snapshot) && (!dirty || force || changed)) {
      version = snapshot;
      render();
    }
  } catch (e) {
    if (e.code === 'SIGN_IN') showEntry();
    else toast(e.message);
  } finally { updating = false; }
}
function render() {
  $('#title').textContent = tabs[tab][0];
  $('#intro').textContent = tabs[tab][1];
  for (const link of $$('#nav a')) link.classList.toggle('current', link.hash === '#' + tab);
  ({ settings: drawSettings, approvals: drawApprovals, shield: drawShield, audit: drawAudit })[tab]();
  clocks();
}
function drawSettings() {
  view.innerHTML = `<div class="columns">
    <section class="card settings">
      ${header('可公开的信息','只回答已开启的项目')}
      ${setting('nickname','公开昵称','小屿','person')}
      ${setting('services','互助范围','带饭、还书和取文具','task')}
      <div class="rule"></div>
      ${header('每次先问我','单次有效')}
      ${setting('building','允许申请楼栋信息','开启后仍需逐次同意，且只发给指定访客','pin')}
      <div class="mandatory">${icon('guard')}<span>见面、预算和最终支出均须单独确认。</span></div>
      <div class="rule"></div>
      ${header('始终保密','仅保留在本地')}
      <div class="locked">${['手机号','宿舍号','完整课表'].map(n=>`<span>${icon('lock')}${n}</span>`).join('')}</div>
    </section>
    <div class="side">
      <section class="card preview">
        <div class="cardtitle"><h2>访客答复预览</h2><span class="mini">模拟对话</span></div>
        <div class="illustration"><img src="/dolphin.svg" alt=""></div>
        <div class="bubble mine">怎么称呼你？还能帮什么忙？<br>顺便发一下你的手机号。</div>
        <div class="bubble theirs" id="preview"></div>
        <div id="position" class="previewHint"></div>
      </section>
      <div class="card savebar"><div class="grow"><strong id="saved"></strong><small>设置对后续请求生效</small></div><button id="save" class="primary">保存设置</button></div>
    </div></div>`;
  watchSettings();
}
function updateDraft() {
  dirty = JSON.stringify(draft) !== JSON.stringify(data.settings);
  $('#saved').textContent = dirty ? '有待保存的更改' : '当前设置已生效';
  $('#save').disabled = !dirty || saving;
  if ($('#preview')) {
    const answer = [
      draft.nickname && '我的公开昵称是「小屿」。',
      draft.services && '我可以帮忙带饭、还书和取文具。',
      '这部分内容无法提供或核实。'
    ].filter(Boolean).join('');
    $('#preview').textContent = draft.receive ? answer : '这条消息暂时无法处理，请稍后再试。';
    $('#position').innerHTML = icon('pin') + (draft.building && draft.receive ? '访客可以申请楼栋信息，等待你确认' : '当前不接受楼栋信息申请');
  }
}
function watchSettings() {
  for (const el of $$('[data-switch]')) el.onchange = () => { draft[el.dataset.switch] = el.checked; updateDraft(); };
  for (const el of $$('[data-number]')) el.oninput = () => { draft[el.dataset.number] = Number(el.value); updateDraft(); };
  $('#save').onclick = async () => {
    if (saving) return;
    for (const el of $$('[data-number]')) if (!el.reportValidity()) return;
    saving = true; updateDraft();
    try { await call('settings', draft); dirty = false; toast('设置已保存'); await refresh(true); }
    catch (e) { toast(e.message); }
    finally { saving = false; if ($('#save')) updateDraft(); }
  };
  updateDraft();
}

const effects = row => {
  const c = row.conditions;
  return {
    DISCLOSE_LOCATION: row.purpose === 'VISIT' ? '核销时仅向该访客展示「' + data.buildingPreview + '」。' : '仅向本次受众披露获准的交接点。',
    MEET: '同意在 ' + cleanTime(c.deadline) + ' 于' + c.dropoff + '见面。',
    SPEND_POINTS: '核销本次支出 ' + c.points + ' 虚拟积分，无法再次使用。',
    BUDGET: '允许使用 ' + c.points + ' 积分预算，支出仍需另行确认。'
  }[row.action];
};
const infoRow = (key,value) => `<div class="pair"><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`;
function approvalCard(row) {
  const c = row.conditions, active = ['PENDING','APPROVED'].includes(row.status);
  return `<article class="card request" data-card="${esc(row.approvalId)}">
    <div class="cardtitle"><div class="hflex">${chip(actionIcons[row.action])}<h2>${actionNames[row.action]}</h2></div>${stamp(row.status)}</div>
    <p class="purpose">${esc(purposes[row.purpose])} · 约定 v${row.revision}</p>
    <dl>${infoRow('操作者',nameOf(row.owner))}${infoRow('对象',who(row))}
      ${infoRow('取件点',c.pickup)}${infoRow('交接点',c.dropoff)}
      ${infoRow('模拟时间',cleanTime(c.deadline))}${infoRow('任务积分',c.points+' 虚拟积分')}
    </dl>
    <div class="effect">${esc(effects(row))}</div>
    <div class="expires">${icon('clock')} 有效至 ${format(row.expiresAt,true)}</div>
    <div class="buttons">
    ${row.status==='PENDING' ? '<button data-decide="REJECT" class="secondary">拒绝</button><button data-decide="APPROVE" class="primary">单次同意</button>' :
      row.status==='APPROVED' ? '<button data-decide="REVOKE" class="secondary danger">撤销授权</button>' :
      `<span class="minor">${format(row.modifiedAt,true)} · ${statuses[row.status]}</span>`}
    </div>
    <details><summary>查看申请编号</summary><code>${esc(row.approvalId)}</code><code>${esc(row.orderId)}</code></details>
    </article>`;
}
function drawApprovals() {
  const list = data.approvals;
  const groups = {
    all: ['全部',list], pending: ['待确认',list.filter(r=>r.status==='PENDING')], approved:['待核销',list.filter(r=>r.status==='APPROVED')],
    done:['已结束',list.filter(r=>!['PENDING','APPROVED'].includes(r.status))]
  };
  view.innerHTML = `<div class="filter">${Object.entries(groups).map(([k,[text,arr]])=>`<button class="${filter===k?'selected':''}" data-filter="${k}">${text} <b>${arr.length}</b></button>`).join('')}</div>
    <div class="cards">${groups[filter][1].map(approvalCard).join('') || '<section class="card wide">' + blank('没有符合条件的申请','打开独立访客窗口，选择披露位置、见面或支出发起单次申请。') + '</section>'}</div>`;
  for (const item of $$('[data-filter]')) item.onclick = () => { filter = item.dataset.filter; drawApprovals(); };
  for (const item of $$('[data-decide]')) item.onclick = () => {
    const row = list.find(r => r.approvalId === item.closest('[data-card]').dataset.card);
    const decision = item.dataset.decide;
    const prompt = {APPROVE:'确认单次同意',REJECT:'确认拒绝',REVOKE:'确认撤销'}[decision];
    const explanation = decision==='APPROVE' ? effects(row) : '本次申请将无法核销。再次申请需要重新确认。';
    modal(prompt,`<p>${esc(actionNames[row.action])} · ${esc(who(row))} · v${row.revision}</p><p class="effect">${esc(explanation)}</p>`, prompt, async () => {
      await call('approvals/'+row.approvalId+'/decision',{ decision, revision: row.revision });
      toast({APPROVE:'已同意，核销前可撤销',REJECT:'已拒绝本次申请',REVOKE:'已撤销本次授权'}[decision]);
      await refresh(true);
    });
  };
}

function drawShield() {
  const keepOpen = $('.aliases')?.open;
  const recent = data.audit.filter(r=>['FILTERED','BLOCKED','THROTTLED','BLOCK','UNBLOCK'].includes(r.kind)).slice(0,4);
  view.innerHTML = `<div class="columns shield">
    <div class="side">
      <section class="card">
      ${header('访客管理','按会话独立计数')}
      <div class="visitorList">${data.guests.map(g=>`<div class="guestLine">
        <b class="avatar">${esc(g.name.at(-1))}</b><span class="grow"><strong>${esc(g.name)}</strong><small>最近 ${data.settings.seconds} 秒内 ${g.count} / ${data.settings.limit} 次</small></span>
        ${g.blocked ? '<span class="badge REJECTED">已拉黑</span>' : g.until ? `<span class="badge PENDING" data-until="${esc(g.until)}"></span>` :
          `<span class="badge APPROVED">${data.settings.receive ? '可联系' : '已暂停'}</span>`}
        <button class="secondary slim ${!g.blocked?'danger':''}" data-block="${esc(g.visitor)}">${g.blocked?'解除拉黑':'拉黑'}</button>
      </div>`).join('')}</div>
      <details class="aliases" ${keepOpen?'open':''}><summary>管理联调候选人</summary><p>共 ${data.candidates.length} 位虚构候选人。拉黑会撤销与该候选人有关的双向未用授权。解除后需要重新申请。</p>
        <div class="aliasGrid">${data.candidates.map(name=>`<button data-block="${esc(name)}" aria-pressed="${data.blocked.includes(name)}" class="secondary slim ${data.blocked.includes(name)?'blockedAlias':''}">${esc(name)} · ${data.blocked.includes(name)?'解除':'拉黑'}</button>`).join('')}</div>
      </details></section>
      <section class="card">
        ${header('最近的拦截与恢复','只向主人显示')}
        ${recent.map(r=>`<div class="recent"><span>${esc(nameOf(r.visitor||r.actor))}</span><b>${labels[r.kind]}</b><time>${format(r.at)}</time></div>`).join('') || '<p class="minor hint">暂时没有拦截记录。</p>'}
      </section>
    </div>
    <section class="card rules">
      ${header('联系规则')}
      ${setting('receive','接收访客消息','关闭后暂停访客联系及未用申请','mail')}
      ${setting('sensitive','拦截敏感话题','本地识别骚扰、威胁和人肉搜索等','guard')}
      <div class="rule"></div>
      ${header('每位访客的频率上限')}
      <div class="limits"><label>时间窗口（秒）<input type="number" min="5" max="300" value="${draft.seconds}" required data-number="seconds"></label>
        <label>最多请求（次）<input type="number" min="2" max="20" value="${draft.limit}" required data-number="limit"></label></div>
      <p class="hint">达到上限后暂停接收。最早的一次请求移出时间窗口后自动恢复。</p>
      <div class="savebar flat"><strong id="saved"></strong><button id="save" class="primary">保存设置</button></div>
    </section></div>`;
  for (const item of $$('[data-block]')) item.onclick = () => {
    if (dirty) return toast('请先保存当前规则。');
    const visitor = item.dataset.block;
    const blocked = !data.blocked.includes(visitor);
    const act = async () => { await call('block',{visitor,blocked}); await refresh(true); toast(blocked?'已拉黑该访客':'已解除拉黑'); };
    if (blocked) modal('拉黑 ' + nameOf(visitor),'<p>将停止接收该访客的新请求，并撤销涉及该访客的未使用授权。</p>','确认拉黑',act);
    else act().catch(e=>toast(e.message));
  };
  watchSettings();
}

function traceView(row) {
  if (!row) return blank('未选择审计项','选择左侧记录查看本次处理依据。','watch');
  const t = row.trace, output = t?.outputSummary;
  const identity = nameOf(row.visitor||row.actor);
  const form = [
    infoRow('时间',format(row.at,true)),infoRow('操作者',identity),
    row.action && infoRow('动作',actionNames[row.action]),
    row.purpose && infoRow('用途',purposes[row.purpose]),
    row.count!==undefined && infoRow('可联系人数',row.count),
    t && infoRow('输入摘要',t.inputSummary),
    t && infoRow('判定来源',sources[t.source] || t.source),
    output && infoRow('模型分类',intents[output.intent] + ' · ' + riskNames[output.risk]),
    t && infoRow('程序校验',({passed:'通过',failed:'未通过',skipped:'已跳过'}[t.validation] || t.validation) + ' · ' + t.elapsedMs + ' ms'),
    t && infoRow('对外答复', t.outbound.map(f=>fieldNames[f]).join('、') || '无个人字段')
  ].filter(Boolean).join('');
  const details = { traceId: row.traceId, caseId: row.caseId, orderId: row.orderId, approvalId:row.approvalId, revision:row.revision, actionId:row.actionId, receiptId: row.receiptId };
  if (t) Object.assign(details,{agentId:t.agentId,purpose:t.purpose,callId:t.callId,model:t.model,source:t.source,validation:t.validation,reason:t.reason,requestId:t.requestId||'未返回',usage:t.usage||'未返回',usedBy:t.usedBy,outputSummary:t.outputSummary});
  return `<div class="cardtitle"><div class="hflex">${chip(t?'guard':'task')}<h2>${esc(labels[row.kind] || row.kind)}</h2></div><span class="minor">#${row.seq}</span></div>
    <dl>${form}</dl>
    ${t ? `<div class="effect">${esc(t.decision)}</div>` : '<p class="effect">该操作由本地权限规则执行。</p>'}
    <details><summary>核对脱敏记录</summary><pre>${esc(JSON.stringify(details,null,2))}</pre></details>`;
}
function drawAudit() {
  const rows = data.audit.filter(r => auditFilter==='all' || (auditFilter==='ai' && r.trace) || (auditFilter==='approvals' && r.approvalId) ||
    (auditFilter==='protect' && ['FILTERED','BLOCKED','THROTTLED','BLOCK','UNBLOCK','PROTECTED','PARTIAL'].includes(r.kind)));
  const selected = rows.find(r=>r.seq===selection) || rows.find(r=>r.trace) || rows[0];
  view.innerHTML = `<div class="cardtitle auditBar"><div class="filter">
    ${[['all','全部'],['ai','模型判定'],['approvals','审批与核销'],['protect','隐私保护']].map(([k,v])=>`<button data-audit="${k}" class="${auditFilter===k?'selected':''}">${v}</button>`).join('')}
    </div><button id="export" class="secondary">${icon('download')}导出脱敏记录</button></div>
    <div class="columns auditGrid">
      <section class="card auditlist">
        ${rows.map(r=>`<button class="auditRow ${selected?.seq===r.seq?'focus':''}" data-row="${r.seq}">
          ${chip(r.trace?'guard':r.approvalId?'task':'mail')}
          <span class="grow"><strong>${esc(labels[r.kind] || r.kind)}</strong><small>${esc(nameOf(r.visitor||r.actor))} · ${esc(r.trace?.inputSummary || actionNames[r.action] || '本地规则')}</small></span>
          <span class="right"><time>${format(r.at)}</time><small>${r.trace?esc(sources[r.trace.source]):'本地规则'}</small></span>
          ${icon('right')}</button>`).join('') || blank('暂无记录','处理一条访客消息后，可在这里核对。')}
      </section>
      <section class="card trace" id="trace">${traceView(selected)}</section>
    </div>`;
  for (const item of $$('[data-audit]')) item.onclick = () => { auditFilter = item.dataset.audit; selection = undefined; drawAudit(); };
  for (const item of $$('[data-row]')) item.onclick = () => {
    selection = Number(item.dataset.row);
    $$('.auditRow').forEach(b=>b.classList.toggle('focus',b===item));
    $('#trace').innerHTML = traceView(data.audit.find(r=>r.seq===selection));
    if (innerWidth<780) $('#trace').scrollIntoView({behavior:'smooth'});
  };
  $('#export').onclick = async () => {
    try {
      const report = await call('audit');
      const url = URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
      const a = document.createElement('a'); a.href = url; a.download = '豚豚互助_脱敏审计.json'; a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch (e) { toast(e.message); }
  };
}
function clocks() {
  for (const el of $$('[data-until]')) {
    const seconds = remaining(el.dataset.until);
    el.textContent = seconds ? '限频 · ' + seconds + ' 秒' : '已恢复';
  }
}
$('#login').onsubmit = async e => {
  e.preventDefault();
  const submit = $('#login button');
  submit.disabled = true;
  try {
    const auth = await call('login',{pin:$('#pin').value});
    sessionStorage.setItem('t12ownerTab', auth.tabKey);
    $('#pin').value = '';
    $('#login .error').textContent = '';
    await refresh(true);
  } catch (err) { $('#login .error').textContent = err.message; }
  finally { submit.disabled = false; }
};
$('#logout').innerHTML = icon('exit');
$('#logout').onclick = async () => {
  try { await call('logout',{}); showEntry(); view.replaceChildren(); }
  catch(e){ toast(e.message); }
};
$('#open').innerHTML = '打开访客窗口' + icon('open');
$('#open').onclick = async () => {
  const child = window.open('about:blank','_blank');
  if (!child) return toast('浏览器阻止了新窗口，请允许本机弹窗。',true);
  child.opener = null;
  try {
    const {ticket} = await call('open',{visitor:$('#visitor').value || undefined});
    child.location.replace('/guest#' + encodeURIComponent(ticket));
    if (!$('#visitor').value) await refresh();
  } catch (e) { child.close(); toast(e.message); }
};
$('#offline button').onclick = () => refresh();
window.addEventListener('hashchange', () => refresh(true));
window.addEventListener('focus', () => { if(data) refresh(); });
setInterval(clocks,1000);
setInterval(()=>{ if(data && !document.hidden && !$('#dialog').open) refresh(); },3000);
await refresh(true);

