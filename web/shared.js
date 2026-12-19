export const $ = selector => document.querySelector(selector);
export const $$ = selector => [...document.querySelectorAll(selector)];
export const esc = value => String(value ?? '').replace(/[&<>"']/g, s => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[s]));
const paths = {
  open:'M14 3h7v7m0-7L10 14m0-9H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',
  person:'M16.5 7.5a4.5 4.5 0 1 1-9 0a4.5 4.5 0 1 1 9 0M4 21a8 7 0 0 1 16 0',
  lock:'M7 10V7a5 5 0 1 1 10 0v3M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2M12 14v3',
  pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
  meet:'M8 12a4 4 0 1 1 0-8a4 4 0 1 1 0 8M1 20a7 6 0 0 1 14 0M15 4a4 4 0 0 1 0 8m3 2q5 1 5 6',
  points:'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0M8 8l4 4 4-4M9 13h6m-6 3h6m-3-4v6',
  budget:'M4 5h15v14H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2m13 5h5v5h-5a2.5 2.5 0 1 1 0-5M4 5l12-3',
  task:'M5 5h14a2 2 0 0 1 2 2v13H3V7a2 2 0 0 1 2-2M8 5V3h8v2M7 12l3 3 6-6',
  mail:'M4 4h16v13H7l-4 4V5a1 1 0 0 1 1-1M7 9h10m-10 4h7',
  guard:'M12 2l8 3v6c0 6-5 10-8 11-3-1-8-5-8-11V5zM8.5 11l2.5 2.5 5-5',
  check:'M4 12l5 5L20 6', clock:'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0M12 7v5l3 2',
  right:'M9 5l7 7-7 7', close:'M6 6l12 12M18 6L6 18', exit:'M10 3H4v18h6M9 12h12m-5-5 5 5-5 5',
  download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5', send:'M3 3l18 9-18 9 4-9-4-9M7 12h14',
  watch:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  plus:'M5 12h14M12 5v14', stop:'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0M6 6l12 12'
};
export const icon = name => '<svg aria-hidden="true" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[name] + '"/></svg>';
export const actionIcons = { DISCLOSE_LOCATION: 'pin', MEET: 'meet', SPEND_POINTS: 'points', BUDGET: 'budget' };
export const actionNames = { DISCLOSE_LOCATION: '披露位置', MEET: '确认见面', SPEND_POINTS: '支出积分', BUDGET: '批准预算' };
export const statuses = { PENDING: '待确认', APPROVED: '已同意', REJECTED: '已拒绝', REVOKED: '已撤销', EXPIRED: '已过期', CONSUMED: '已核销' };
export const purposes = { MATCH:'匹配候选人', INVITE:'定向邀请', COMMIT:'确认同一约定', RECEIVE:'收货与支出', VISIT:'访客单次申请' };
export const sources = { live: '实时模型', fallback: '规则降级', test: '测试替身', cache: '缓存命中', replay: '历史回放', local: '本地规则' };
export const format = (time, day = false) => {
  const d = new Date(time);
  return (day ? d.toLocaleDateString('zh-CN', {month:'2-digit',day:'2-digit'}) + ' ' : '') + d.toLocaleTimeString('zh-CN',{hour12:false});
};
export const stamp = status => '<span class="badge ' + esc(status) + '">' + esc(statuses[status] || status) + '</span>';
export const chip = (key, color='') => '<span class="symbol ' + color + '">' + icon(key) + '</span>';
export function toast(message, slow = false) {
  const node = $('#toast');
  clearTimeout(node.timer);
  node.textContent = message;
  node.hidden = false;
  node.timer = setTimeout(() => node.hidden = true, slow ? 5500 : 2600);
}
export async function api(path, body, credential) {
  const headers = {};
  if (path.startsWith('/api/owner/') && sessionStorage.getItem('t12ownerTab')) headers['X-T12-Tab'] = sessionStorage.getItem('t12ownerTab');
  if (credential) headers.Authorization = 'Guest ' + credential;
  if (body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(path, {method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(65000)});
  } catch {
    $('#offline').hidden = false;
    throw new Error('连接暂时中断，请重试。');
  }
  $('#offline').hidden = true;
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.message || '操作失败，请重试。'), {code: data.error, status:response.status});
  return data;
}
export function modal(title, content, action, submit) {
  const node = $('#dialog');
  node.innerHTML = '<form><div class="cardtitle"><h2>' + esc(title) + '</h2><button type="button" class="iconbtn" aria-label="关闭">' + icon('close') + '</button></div>' +
    content + '<p class="error" role="alert"></p><div class="buttons"><button type="button" class="secondary">取消</button><button type="submit" class="primary">' + esc(action) + '</button></div></form>';
  for (const b of node.querySelectorAll('[type=button]')) b.onclick = () => node.close();
  node.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const ok = node.querySelector('[type=submit]');
    ok.disabled = true;
    try {
      await submit(new FormData(e.target));
      node.close();
    } catch (err) { node.querySelector('.error').textContent = err.message; }
    finally { ok.disabled = false; }
  };
  node.showModal();
}

