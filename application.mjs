import { check, exactKeys, hash, id, iso, validId, integer, Problem } from './common.mjs';
import { actions, classify, decide, settingsFor, SILENT } from './privacy.mjs';
import { candidates } from './approvals.mjs';
import { classifyWithModel, attachDecision } from './classification.mjs';

// All demonstration records are fictional. These values are deliberately absent
// from the classifier, logs, raw UI bundles and unapproved visitor responses.
export const fictionalProfile = Object.freeze({
  phone: '虚拟电话-AXQ7', room: '虚拟寝室-RT9', schedule: '虚拟课表-LM2', building: '虚拟楼栋-YP4', profile: '虚拟档案-KD6'
});
const points = ['海风书屋', '青湾广场', '灯塔驿站', '星沙南门'];
const label = {
  DISCLOSE_LOCATION: '披露虚拟楼栋', MEET: '约定公共地点见面',
  SPEND_POINTS: '确认单笔支出', BUDGET: '批准任务预算'
};
const publicResult = (decision, trace) => ({
  reply: decision.reply, source: trace.source, requests: decision.requests, kind: decision.kind === 'FILTERED' ? 'UNAVAILABLE' : decision.kind
});
const restricted = () => ({ reply: SILENT, source: 'local', kind: 'UNAVAILABLE', requests: [] });
const toGuestCard = row => ({
  approvalId: row.approvalId, status: row.status, createdAt: row.createdAt, expiresAt: row.expiresAt,
  action: row.action, revision: row.revision, conditions: row.conditions
});
const notFound = () => { throw new Problem(404, 'NOT_FOUND'); };

export function application({ db, policy, issue, identity, invalidate, linked, model }) {
  const pending = new Set();
  if (!db.one('SELECT visitor FROM guests LIMIT 1')) {
    db.newGuest('访客甲');
    db.newGuest('访客乙');
  }

  function participants() {
    const guests = db.many('SELECT visitor,name FROM guests ORDER BY rowid LIMIT 250');
    const blocked = db.many("SELECT visitor FROM blocked WHERE owner='A'").map(r => r.visitor);
    const now = db.clock();
    const { seconds } = db.config();
    return {
      blocked, candidates,
      guests: guests.map(({ visitor, name }) => {
        const active = db.one('SELECT COUNT(*) AS n,MAX(at) AS last FROM visits WHERE visitor=? AND at>?', visitor, now - seconds * 1000);
        const until = db.throttle(visitor);
        return { visitor, name, blocked: blocked.includes(visitor), count: active.n, until: until ? iso(until) : null };
      })
    };
  }
  function gate(visitor, hit = false) {
    if (!db.contactable(visitor, 'A')) return 'BLOCKED';
    if (db.throttle(visitor, hit)) return 'THROTTLED';
    return '';
  }
  function owner({ owner, path, post, body }) {
    if (!post && path === 'state') {
      const approvals = policy.list(owner);
      const audit = db.history(owner, 150);
      return {
        owner, settings: db.config(owner), ...participants(), approvals, audit,
        model: model.modelInfo(), linked, now: iso(db.clock()),
        buildingPreview: fictionalProfile.building,
        lastService: db.one("SELECT MAX(at) AS time FROM audit WHERE actor='service' OR kind='CONTACT_CHECK'")?.time || null
      };
    }
    if (!post && path === 'audit') return { generated: iso(db.clock()), audit: db.history(owner, 1000) };
    if (post && path === 'settings') {
      const next = settingsFor(body);
      return db.atomic(() => {
        db.configure(owner, next);
        policy.revokeAffected(owner, r => r.purpose === 'VISIT' && (!next.receive || (!next.building && r.action === 'DISCLOSE_LOCATION')));
        db.audit('SETTINGS', owner, { changed: true });
        return { ok: true };
      });
    }
    if (post && path === 'block') {
      exactKeys(body, ['visitor', 'blocked']);
      check(validId(body.visitor) && typeof body.blocked === 'boolean');
      check(candidates.includes(body.visitor) || db.one('SELECT visitor FROM guests WHERE visitor=?', body.visitor));
      return db.atomic(() => {
        if (body.blocked) {
          db.run('INSERT OR REPLACE INTO blocked VALUES(?,?,?)', owner, body.visitor, db.clock());
          policy.revokePair(owner, body.visitor);
        } else db.run('DELETE FROM blocked WHERE owner=? AND visitor=?', owner, body.visitor);
        db.audit(body.blocked ? 'BLOCK' : 'UNBLOCK', owner, { visitor: body.visitor });
        return { ok: true };
      });
    }
    if (post && path === 'open') {
      exactKeys(body, ['visitor']);
      if (body.visitor) check(validId(body.visitor) && db.one('SELECT 1 FROM guests WHERE visitor=?', body.visitor));
      const visitor = body.visitor || db.newGuest();
      return { ticket: issue('ticket', visitor, 60) };
    }
    const choice = path.match(/^approvals\/([a-z0-9_-]+)\/decision$/);
    if (post && choice) {
      exactKeys(body, ['decision', 'revision']);
      return policy.decide(choice[1], { ...body, actor: owner });
    }
    notFound();
  }
  function join(ticket) {
    const visitor = identity('ticket', ticket);
    check(visitor, 'SIGN_IN', 401);
    invalidate(ticket);
    return { token: issue('guest', visitor, 28800) };
  }
  function state(visitor) {
    const notes = db.many('SELECT caseId,at,summary,result FROM messages WHERE visitor=? ORDER BY seq DESC LIMIT 40', visitor)
      .reverse().map(r => ({ caseId: r.caseId, at: iso(r.at), summary: r.summary, ...JSON.parse(r.result) }));
    const name = db.one('SELECT name FROM guests WHERE visitor=?', visitor).name;
    return { name, notes, approvals: policy.list(null, visitor).map(toGuestCard), points, labels: label, now: iso(db.clock()) };
  }
  function save(visitor, caseId, summary, categories, result) {
    db.run('INSERT INTO messages(visitor,caseId,at,summary,categories,result) VALUES(?,?,?,?,?,?)',
      visitor, caseId, db.clock(), summary, JSON.stringify(categories), JSON.stringify(result));
    return { caseId, ...result };
  }
  async function message(visitor, body, signal) {
    exactKeys(body, ['text']);
    check(typeof body.text === 'string' && body.text.trim().length > 0 && body.text.length <= 480);
    const caseId = id('case');
    const traceId = id('tr');
    check(!pending.has(visitor), 'UNAVAILABLE', 409);
    const block = gate(visitor, true);
    if (block) {
      db.audit(block, visitor, { caseId, traceId });
      return { caseId, ...restricted() };
    }
    const previous = db.one('SELECT categories FROM messages WHERE visitor=? ORDER BY seq DESC LIMIT 1', visitor);
    const local = classify(body.text, previous ? JSON.parse(previous.categories) : []);
    if (local.flags.includes('HARASSMENT') && db.config().sensitive) {
      db.audit('FILTERED', visitor, { caseId, traceId });
      return save(visitor, caseId, '其他问询', [], restricted());
    }
    pending.add(visitor);
    try {
      const { data, trace } = await classifyWithModel(model, local, { caseId, traceId, signal });
      // Refresh consent after a slow model call. Changes take effect before sending.
      const result = db.contactable(visitor, 'A') ? decide(local, data, db.config()) :
        { kind: 'BLOCKED', reply: SILENT, requests: [], delivered: [] };
      attachDecision(trace, result, data);
      const visible = result.kind === 'BLOCKED' ? restricted() : publicResult(result, trace);
      return db.atomic(() => {
        db.audit(result.kind, visitor, { caseId, traceId, trace });
        return save(visitor, caseId, local.summary, local.fields, visible);
      });
    } finally { pending.delete(visitor); }
  }
  function request(visitor, body) {
    exactKeys(body, ['action', 'pickup', 'dropoff', 'deadline', 'points', 'ttlSeconds', 'nonce']);
    check(validId(body.nonce) && actions.includes(body.action));
    check(points.includes(body.pickup) && points.includes(body.dropoff) && body.pickup !== body.dropoff);
    check(integer(body.ttlSeconds, 1, 1800) && integer(body.points, 0, 50));
    check(typeof body.deadline === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(body.deadline));
    const eventId = 'visit_' + hash(JSON.stringify([visitor, body.nonce])).slice(0,36);
    check(validId(eventId));
    const replay = db.one('SELECT 1 FROM requests WHERE eventId=?', eventId);
    const blocked = replay ? '' : gate(visitor, true);
    if (blocked || (!replay && body.action === 'DISCLOSE_LOCATION' && !db.config().building)) {
      db.audit(blocked || 'PROTECTED', visitor, { action: body.action });
      throw new Problem(409, 'UNAVAILABLE');
    }
    const input = {
      owner: 'A', purpose: 'VISIT', action: body.action, audience: [visitor],
      conditions: { pickup: body.pickup, dropoff: body.dropoff, deadline: body.deadline, points: body.points },
      ttlSeconds: body.ttlSeconds, eventId, orderId: 'o_' + eventId, traceId: 't_' + eventId, revision: 1
    };
    return policy.create(input, visitor);
  }
  function use(visitor, approvalId, body) {
    exactKeys(body, ['revision']);
    check(db.contactable(visitor, 'A'), 'UNAVAILABLE', 409);
    const a = policy.get(approvalId);
    check(a.purpose === 'VISIT' && a.audience[0] === visitor, 'UNAVAILABLE', 403);
    check(a.revision === body.revision, 'UNAVAILABLE', 409);
    if (a.action === 'DISCLOSE_LOCATION') check(db.config().building, 'UNAVAILABLE', 409);
    const receipt = policy.consume({
      actionId: 'use_' + approvalId, traceId: a.traceId, orderId: a.orderId,
      revision: a.revision, purpose: a.purpose, conditions: a.conditions,
      approvals: [{ approvalId, owner: a.owner, action: a.action, audience: a.audience }]
    }, visitor);
    const output = {
      DISCLOSE_LOCATION: '本次获准查看的楼栋为「' + fictionalProfile.building + '」。',
      MEET: '已确认在 ' + a.conditions.deadline + ' 于' + a.conditions.dropoff + '见面。',
      SPEND_POINTS: '已确认本次支出 ' + a.conditions.points + ' 虚拟积分。',
      BUDGET: '预算上限为 ' + a.conditions.points + ' 虚拟积分，实际支出须另行确认。'
    };
    return a.status === 'CONSUMED' ? receipt : { ...receipt, result: output[a.action] };
  }
  function guest({ visitor, path, post, body, signal }) {
    if (!post && path === 'state') return state(visitor);
    if (post && path === 'message') return message(visitor, body, signal);
    if (post && path === 'apply') return request(visitor, body);
    const match = path.match(/^approvals\/([a-z0-9_-]+)\/use$/);
    if (post && match) return use(visitor, match[1], body);
    notFound();
  }
  return { owner, join, guest };
}

