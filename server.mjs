import { createServer } from 'node:http';
import { randomInt } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { Store } from './storage.mjs';
import { Approvals } from './approvals.mjs';
import { sharedAdapter } from './classification.mjs';
import { Problem, check, exactKeys, id, hash, same } from './common.mjs';

const files = new Map(Object.entries({
  '/': 'index.html', '/guest': 'guest.html', '/style.css': 'style.css',
  '/shared.js': 'shared.js', '/app.js': 'app.js', '/guest.js': 'guest.js', '/dolphin.svg': 'dolphin.svg'
}));
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml' };
const text = {
  INVALID_INPUT: '请核对输入内容。', INVALID_POINTS: '请输入 0 到 50 之间的整数积分。',
  INVALID_DEADLINE: '时间格式不正确。', INVALID_POINT: '请使用虚拟公共交接点。',
  INVALID_AUDIENCE: '请核对本次授权对象。', SIGN_IN: '请重新验证身份。', FORBIDDEN: '无权执行此操作。',
  STATUS_CONFLICT: '授权状态已变化，请刷新后再试。', EXPIRED: '本次申请已过期。',
  NOT_FOUND: '未找到此项内容。', NOT_APPROVED: '尚无可用的单次授权。', UNAVAILABLE: '暂时无法完成此操作。',
  RATE_LIMITED: '操作频繁，请稍后再试。', INVALID_PIN: '主人验证码不正确，请检查启动窗口。',
  SCOPE_CONFLICT: '约定与授权不一致。', ACTION_CONFLICT: '同一操作编号不可更改参数。',
  INCOMPLETE_GROUP: '授权集合不完整。', INTERNAL: '服务暂时不可用，请稍后再试。'
};
async function bodyOf(req) {
  check(/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''), 'INVALID_INPUT', 415);
  let size = 0;
  const chunks = [];
  for await (const buf of req) {
    size += buf.length;
    check(size <= 32768, 'INVALID_INPUT', 413);
    chunks.push(buf);
  }
  try {
    const obj = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    check(obj && typeof obj === 'object' && !Array.isArray(obj));
    return obj;
  } catch { throw new Problem(400, 'INVALID_INPUT'); }
}

export function createApp(options = {}) {
  const db = new Store(options.dataDir || process.env.T02_DATA_DIR || fileURLToPath(new URL('./.local', import.meta.url)), options.clock);
  const policy = new Approvals(db);
  const serviceKey = options.serviceKey ?? process.env.T02_SERVICE_KEY ?? '';
  const pin = options.pin || process.env.T02_OWNER_PIN || String(randomInt(100000, 1000000));
  const failed = [];
  function issue(kind, subject, seconds) {
    const token = id('s');
    db.run('DELETE FROM sessions WHERE expires<=?', db.clock());
    db.run('INSERT INTO sessions VALUES(?,?,?,?)', hash(token), kind, subject, db.clock() + seconds * 1000);
    return token;
  }
  function identity(kind, token) {
    if (typeof token !== 'string' || token.length > 128) return null;
    return db.one('SELECT subject FROM sessions WHERE digest=? AND kind=? AND expires>?', hash(token), kind, db.clock())?.subject;
  }
  function invalidate(token) { db.run('DELETE FROM sessions WHERE digest=?', hash(token)); }
  function internal(path, body) {
    if (path === '/v1/contactable') return policy.contactable(body);
    if (path === '/v1/approvals') return policy.create(body);
    if (path === '/v1/approvals/consume') return policy.consume(body);
    const decision = path.match(/^\/v1\/approvals\/([a-z0-9_-]+)\/decision$/i);
    if (decision) return policy.decide(decision[1], body, { service: true });
    throw new Problem(404, 'NOT_FOUND');
  }
  let ui;
  async function dispatch(req, res, path, body, signal) {
    const post = req.method === 'POST';
    const cookie = key => req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith(key + '='))?.slice(key.length + 1);
    const setCookie = (name, token, area, age = 28800) => res.setHeader('Set-Cookie', name + '=' + token + '; Path=/api/' + area + '; HttpOnly; SameSite=Strict; Max-Age=' + age);
    if (path.startsWith('/v1/')) {
      check(post && serviceKey && same(req.headers.authorization, 'Bearer ' + serviceKey) && !req.headers.origin, 'FORBIDDEN', 403);
      return internal(path, body);
    }
    if (path === '/api/owner/login' && post) {
      exactKeys(body, ['pin']);
      while (failed.length && failed[0] <= db.clock() - 60000) failed.shift();
      check(failed.length < 8, 'RATE_LIMITED', 429);
      if (typeof body.pin !== 'string' || !same(pin, body.pin)) {
        failed.push(db.clock());
        throw new Problem(401, 'INVALID_PIN');
      }
      failed.length = 0;
      const session = issue('owner', 'A', 28800);
      setCookie('t12owner', session, 'owner');
      return { ok: true, tabKey: hash('owner-tab/' + session) };
    }
    if (!ui) {
      const { application } = await import('./application.mjs');
      const model = options.model || await sharedAdapter();
      ui ??= application({ db, policy, issue, identity, invalidate, linked: Boolean(serviceKey), model });
    }
    if (path.startsWith('/api/owner/')) {
      const session = cookie('t12owner');
      const owner = identity('owner', session);
      check(owner && same(hash('owner-tab/' + session), req.headers['x-t12-tab']), 'SIGN_IN', 401);
      if (path === '/api/owner/logout' && post) {
        invalidate(session);
        setCookie('t12owner', '', 'owner', 0);
        return { ok: true };
      }
      return ui.owner({ owner, path: path.slice(11), post, body });
    }
    if (path.startsWith('/api/guest/')) {
      const guestCookie = cookie('t12guest');
      if (path === '/api/guest/start' && post) {
        exactKeys(body, ['ticket']);
        if (body.ticket) return ui.join(body.ticket);
        let visitor = identity('guest', guestCookie);
        if (!visitor) {
          visitor = db.newGuest();
          setCookie('t12guest', issue('guest', visitor, 28800), 'guest');
        }
        return { ok: true };
      }
      const auth = req.headers.authorization;
      const visitor = identity('guest', auth ? auth.match(/^Guest ([a-z0-9_]+)$/i)?.[1] : guestCookie);
      check(visitor, 'SIGN_IN', 401);
      return ui.guest({ visitor, path: path.slice(11), post, body, signal });
    }
    throw new Problem(404, 'NOT_FOUND');
  }
  const server = createServer(async (req, res) => {
    const ctrl = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ctrl.abort(); });
    const json = (status, data) => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; connect-src 'self'");
    try {
      const port = req.socket.localPort;
      const host = req.headers.host;
      check(host === '127.0.0.1:' + port || host === 'localhost:' + port, 'FORBIDDEN', 403);
      check(!req.headers.origin || req.headers.origin === 'http://' + host, 'FORBIDDEN', 403);
      check(!req.headers['sec-fetch-site'] || ['same-origin', 'none'].includes(req.headers['sec-fetch-site']), 'FORBIDDEN', 403);
      check(['GET', 'POST'].includes(req.method), 'INVALID_INPUT', 405);
      const path = req.url.split('?')[0];
      if (req.method === 'GET') {
        if (path === '/health') return json(200, { ok: true, order: 12 });
        const file = files.get(path);
        if (file) {
          const data = await readFile(new URL('./web/' + file, import.meta.url));
          res.writeHead(200, { 'Content-Type': types[file.split('.').at(-1)] + '; charset=utf-8' });
          return res.end(data);
        }
      }
      const body = req.method === 'POST' ? await bodyOf(req) : {};
      json(200, await dispatch(req, res, path, body, ctrl.signal));
    } catch (error) {
      const code = error instanceof Problem ? error.code : 'INTERNAL';
      if (code === 'INTERNAL') console.error('隐私服务出现异常，已隐藏原始请求。', error.name, error.code || '');
      json(error instanceof Problem ? error.status : 500, {
        error: code, message: text[code] || text.UNAVAILABLE,
        ...(error instanceof Problem && req.url === '/v1/approvals/consume' ? error.details : {})
      });
    }
  });
  server.on('close', () => db.close());
  return { server, pin, db, policy };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  let port = Number(process.env.PORT || 8012);
  const { server, pin } = createApp();
  server.on('error', e => {
    if (!process.env.PORT && ['EADDRINUSE','EACCES'].includes(e.code) && port < 65400) {
      port = port===8012 ? 8312 : port+100;
      server.listen(port, '127.0.0.1');return;
    }
    console.error(e.code === 'EADDRINUSE' ? '指定端口已占用，请修改 PORT。' : '启动失败，请检查端口和数据目录。');
    process.exitCode = 1;
  });
  server.once('listening', () => {
    console.log('豚豚互助 · 授权与隐私    http://127.0.0.1:' + server.address().port);
    console.log('本机主人验证码（请勿发给访客）  ' + pin);
    console.log('访客独立入口    http://127.0.0.1:' + server.address().port + '/guest');
    if (process.platform === 'win32' && process.env.T12_OPEN_BROWSER === '1') {
      const url = 'http://127.0.0.1:' + server.address().port + '/';
      execFile('rundll32.exe', ['url.dll,FileProtocolHandler',url], {windowsHide:true}, error => {
        if (error) console.log('请在浏览器打开上方工作台网址。');
      });
    }
  });
  server.listen(port, '127.0.0.1');
}

