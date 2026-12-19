import { check, validId, integer, zoned, exactKeys, id, stable, hash, iso, unique, Problem } from './common.mjs';
import { actions } from './privacy.mjs';

// The same fictional roster drives the owner controls and service audience checks.
export const candidates = Object.freeze([...Array.from('BCDEFGHIJKLMNOPQRSTUVWXYZ'), 'AA', 'AB', 'AC', 'AD']);
const participant = value => value === 'A' || candidates.includes(value);

const targets = {
  MATCH: ['BUDGET', 'DISCLOSE_LOCATION'], INVITE: ['DISCLOSE_LOCATION'],
  COMMIT: ['MEET'], RECEIVE: ['SPEND_POINTS'], VISIT: actions
};
const equals = (a, b) => stable(a) === stable(b);
const validPoint = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 80 &&
  !/[\x00-\x1f\x7f<>]|手机|课表|门牌|宿舍号|房号|私人电话|真实住址|[0-9]{7,}/.test(value);

function core(input) {
  check(validId(input.traceId) && validId(input.orderId) && integer(input.revision, 1, 1000000));
  check(Object.hasOwn(targets, input.purpose));
  const c = input.conditions;
  exactKeys(c, ['pickup', 'dropoff', 'deadline', 'points']);
  check(validPoint(c.pickup) && validPoint(c.dropoff), 'INVALID_POINT');
  check(integer(c.points, 0, 50), 'INVALID_POINTS');
  check(typeof c.deadline === 'string' && (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(c.deadline) || zoned(c.deadline)), 'INVALID_DEADLINE');
}
function validateEntry(purpose, a) {
  check(validId(a.owner) && targets[purpose].includes(a.action), 'INVALID_ACTION');
  check(Array.isArray(a.audience) && a.audience.length > 0 && a.audience.length <= 3 &&
    a.audience.every(v => validId(v) && v !== a.owner) && unique(a.audience).length === a.audience.length, 'INVALID_AUDIENCE');
  if (purpose !== 'COMMIT') check(a.owner === 'A', 'OWNER_MISMATCH', 403);
  if (purpose === 'MATCH') check(equals(a.audience, ['MATCH']), 'INVALID_AUDIENCE');
  else check(!a.audience.includes('MATCH'), 'INVALID_AUDIENCE');
  if (purpose !== 'INVITE') check(a.audience.length === 1, 'INVALID_AUDIENCE');
  if (purpose === 'INVITE' || purpose === 'RECEIVE') check(a.audience.every(v => candidates.includes(v)), 'INVALID_AUDIENCE');
  if (purpose === 'COMMIT') {
    check(participant(a.owner) && participant(a.audience[0]) && (a.owner === 'A' || a.audience[0] === 'A'), 'INVALID_AUDIENCE');
  }
}
function validateSet(purpose, group) {
  const n = group.length;
  if (purpose === 'MATCH') check(n === 2 && unique(group.map(a => a.action)).length === 2, 'INCOMPLETE_GROUP', 409);
  else if (purpose === 'COMMIT') {
    const [first, second] = group;
    check(n === 2 && group.some(a => a.owner === 'A') &&
      first.audience[0] === second.owner && second.audience[0] === first.owner, 'INCOMPLETE_GROUP', 409);
  } else check(n === 1, 'INCOMPLETE_GROUP', 409);
}
function fromRow(row) {
  check(row, 'NOT_FOUND', 404);
  const { eventId, ttlSeconds, ...body } = JSON.parse(row.body);
  return { ...body, approvalId: row.approvalId, status: row.status, createdAt: iso(row.created), expiresAt: iso(row.expires), modifiedAt: iso(row.modified) };
}
const auditRef = r => ({ traceId: r.traceId, orderId: r.orderId, approvalId: r.approvalId, action: r.action, purpose: r.purpose, revision: r.revision });

export class Approvals {
  constructor(db) { this.db = db; }
  contactable(input) {
    exactKeys(input, ['traceId', 'orderId', 'requester', 'purpose', 'candidates']);
    check(validId(input.traceId) && validId(input.orderId) && validId(input.requester) && input.purpose === 'HELP');
    check(Array.isArray(input.candidates) && input.candidates.length <= 100 && input.candidates.every(validId));
    const allowed = unique(input.candidates).filter(v => participant(v) && this.db.contactable(input.requester, v));
    this.db.audit('CONTACT_CHECK', input.requester, { traceId: input.traceId, orderId: input.orderId, count: allowed.length }, input.requester);
    return { allowed };
  }
  expire() {
    const db = this.db;
    const now = db.clock();
    db.atomic(() => {
      const rows = db.many("SELECT * FROM requests WHERE expires<=? AND status IN ('PENDING','APPROVED')", now);
      for (const row of rows) {
        db.run("UPDATE requests SET status='EXPIRED',modified=? WHERE approvalId=?", now, row.approvalId);
        db.audit('EXPIRED', 'system', auditRef(fromRow(row)), row.owner);
      }
    });
  }
  list(owner, visitor) {
    this.expire();
    const rows = visitor
      ? this.db.many('SELECT * FROM requests WHERE visitor=? ORDER BY created DESC LIMIT 40', visitor)
      : this.db.many("SELECT * FROM requests WHERE owner=? ORDER BY (status IN ('PENDING','APPROVED')) DESC, created DESC LIMIT 120", owner);
    return rows.map(fromRow);
  }
  get(approvalId) {
    return fromRow(this.db.one('SELECT * FROM requests WHERE approvalId=?', approvalId));
  }
  create(input, visitor = null) {
    exactKeys(input, ['eventId', 'traceId', 'orderId', 'revision', 'owner', 'action', 'purpose', 'audience', 'conditions', 'ttlSeconds']);
    core(input);
    check(validId(input.eventId) && integer(input.ttlSeconds, 1, 86400));
    validateEntry(input.purpose, input);
    check(visitor ? (input.purpose === 'VISIT' && input.audience[0] === visitor) : input.purpose !== 'VISIT', 'INVALID_PURPOSE', 403);
    const db = this.db;
    const signature = hash(stable(input));
    this.expire();
    return db.atomic(() => {
      const old = db.one('SELECT * FROM requests WHERE eventId=?', input.eventId);
      if (old) {
        check(old.signature === signature, 'EVENT_CONFLICT', 409);
        return { approvalId: old.approvalId, status: 'PENDING', expiresAt: iso(old.expires) };
      }
      const now = db.clock();
      const approvalId = id('apr');
      const expires = now + input.ttlSeconds * 1000;
      this.checkCurrent(input);
      db.run('INSERT INTO requests VALUES(?,?,?,?,?,?,?,?,?,?,NULL)', approvalId, input.eventId, signature, input.owner,
        visitor, JSON.stringify(input), 'PENDING', now, expires, now);
      db.audit('PENDING', visitor || 'service', auditRef({ ...input, approvalId }), input.owner);
      return { approvalId, status: 'PENDING', expiresAt: iso(expires) };
    });
  }
  checkCurrent(entry) {
    const db = this.db;
    if (entry.purpose === 'VISIT') {
      check(db.contactable(entry.audience[0], entry.owner), 'UNAVAILABLE', 409);
      if (entry.action === 'DISCLOSE_LOCATION') check(db.config(entry.owner).building, 'UNAVAILABLE', 409);
    } else if (entry.purpose === 'INVITE') {
      check(entry.audience.every(v => db.contactable(entry.owner, v)), 'UNAVAILABLE', 409);
    } else if (entry.purpose !== 'MATCH') {
      check(entry.audience.every(v => !db.blocked(entry.owner, v) && !db.blocked(v, entry.owner)), 'UNAVAILABLE', 409);
    }
  }
  decide(approvalId, input, { service = false } = {}) {
    exactKeys(input, ['actor', 'decision', 'revision']);
    check(validId(input.actor) && validId(approvalId) && ['APPROVE', 'REJECT', 'REVOKE'].includes(input.decision));
    const db = this.db;
    this.expire();
    return db.atomic(() => {
      const found = this.get(approvalId);
      check(found.owner === input.actor, 'OWNER_MISMATCH', 403);
      check(!service || found.purpose !== 'VISIT', 'OWNER_SESSION_REQUIRED', 403);
      check(input.revision === found.revision, 'REVISION_CONFLICT', 409);
      const status = { APPROVE: 'APPROVED', REJECT: 'REJECTED', REVOKE: 'REVOKED' }[input.decision];
      if (status !== found.status) {
        check(found.status === 'PENDING' || (found.status === 'APPROVED' && status === 'REVOKED'), 'STATUS_CONFLICT', 409);
        if (status === 'APPROVED') this.checkCurrent(found);
        const now = db.clock();
        check(now < Date.parse(found.expiresAt), 'EXPIRED', 409);
        db.run('UPDATE requests SET status=?,modified=? WHERE approvalId=?', status, now, approvalId);
        db.audit(status, input.actor, auditRef(found), input.actor);
      }
      return { approvalId, status };
    });
  }
  consume(input, visitor = null) {
    exactKeys(input, ['actionId', 'traceId', 'orderId', 'revision', 'purpose', 'conditions', 'approvals']);
    check(validId(input.actionId) && Array.isArray(input.approvals) && input.approvals.length > 0 && input.approvals.length <= 3);
    const db = this.db;
    const signature = hash(stable(input));
    this.expire();
    return db.atomic(() => {
      const old = db.one('SELECT * FROM receipts WHERE actionId=?', input.actionId);
      if (old) {
        check(old.signature === signature, 'ACTION_CONFLICT', 409);
        check((input.purpose === 'VISIT') === Boolean(visitor) && (!visitor || input.approvals[0].audience[0] === visitor), 'UNAVAILABLE', 403);
        return JSON.parse(old.value);
      }
      core(input);
      check((input.purpose === 'VISIT') === Boolean(visitor), 'INVALID_PURPOSE', 403);
      const group = input.approvals;
      check(unique(group.map(a => a?.approvalId)).length === group.length, 'DUPLICATE_APPROVAL', 409);
      const rows = group.map(a => {
        exactKeys(a, ['approvalId', 'owner', 'action', 'audience']);
        check(validId(a.approvalId));
        const found = this.get(a.approvalId);
        if (found.status !== 'APPROVED') {
          const error = new Problem(409, 'NOT_APPROVED');
          if (!visitor && found.purpose !== 'VISIT') error.details = { status: found.status, approvalId: found.approvalId };
          throw error;
        }
        for (const key of ['owner', 'action', 'audience']) check(equals(found[key], a[key]), 'SCOPE_CONFLICT', 409);
        for (const key of ['traceId', 'orderId', 'revision', 'purpose', 'conditions']) check(equals(found[key], input[key]), 'SCOPE_CONFLICT', 409);
        validateEntry(input.purpose, a);
        if (visitor) check(a.audience[0] === visitor, 'UNAVAILABLE', 403);
        this.checkCurrent(found);
        return found;
      });
      validateSet(input.purpose, group);
      const receipt = { allowed: true, actionId: input.actionId, receiptId: id('rcp') };
      const now = db.clock();
      for (const row of rows) {
        const r = db.run("UPDATE requests SET status='CONSUMED',modified=?,actionId=? WHERE approvalId=? AND status='APPROVED' AND expires>?",
          now, input.actionId, row.approvalId, now);
        check(r.changes === 1, 'EXPIRED', 409);
        db.audit('CONSUMED', visitor || 'service', { ...auditRef(row), actionId: input.actionId, receiptId: receipt.receiptId }, row.owner);
      }
      db.run('INSERT INTO receipts VALUES(?,?,?)', input.actionId, signature, JSON.stringify(receipt));
      return receipt;
    });
  }
  // Settings changes permanently retract unspent grants to affected visitors,
  // even if the owner later turns a setting back on.
  revokeAffected(owner, predicate, actor = owner) {
    const db = this.db;
    const rows = db.many("SELECT * FROM requests WHERE owner=? AND status IN ('PENDING','APPROVED')", owner);
    for (const entry of rows.map(fromRow).filter(predicate)) {
      db.run("UPDATE requests SET status='REVOKED',modified=? WHERE approvalId=?", db.clock(), entry.approvalId);
      db.audit('REVOKED', actor, auditRef(entry), owner);
    }
  }
  // Must run inside the same transaction as the change to the block list.
  // Invalidate both directions so an old counterparty's approval can never be
  // paired with a fresh one after unblocking. Finished receipts stay immutable.
  revokePair(owner, peer) {
    this.revokeAffected(owner, r => r.audience.includes(peer));
    this.revokeAffected(peer, r => r.audience.includes(owner), 'system');
  }
}

