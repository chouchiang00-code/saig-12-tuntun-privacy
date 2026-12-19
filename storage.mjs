import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { defaults } from './privacy.mjs';
import { id, iso } from './common.mjs';

export class Store {
  constructor(path, clock = Date.now) {
    if (path !== ':memory:') mkdirSync(path, { recursive: true });
    this.db = new DatabaseSync(path === ':memory:' ? path : join(path, 'privacy-12.sqlite'));
    this.clock = clock;
    this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS config(owner TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS blocked(owner TEXT, visitor TEXT, at INTEGER NOT NULL, PRIMARY KEY(owner,visitor));
      CREATE TABLE IF NOT EXISTS requests(
        approvalId TEXT PRIMARY KEY, eventId TEXT UNIQUE NOT NULL, signature TEXT NOT NULL,
        owner TEXT NOT NULL, visitor TEXT, body TEXT NOT NULL, status TEXT NOT NULL,
        created INTEGER NOT NULL, expires INTEGER NOT NULL, modified INTEGER NOT NULL, actionId TEXT);
      CREATE INDEX IF NOT EXISTS by_owner ON requests(owner,created);
      CREATE INDEX IF NOT EXISTS by_visitor ON requests(visitor,created);
      CREATE TABLE IF NOT EXISTS receipts(actionId TEXT PRIMARY KEY, signature TEXT NOT NULL, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS audit(
        seq INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, at INTEGER NOT NULL,
        kind TEXT NOT NULL, actor TEXT NOT NULL, detail TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS guests(visitor TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS messages(
        seq INTEGER PRIMARY KEY AUTOINCREMENT, visitor TEXT NOT NULL, caseId TEXT UNIQUE NOT NULL, at INTEGER NOT NULL,
        summary TEXT NOT NULL, categories TEXT NOT NULL, result TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS messages_by_visitor ON messages(visitor,seq);
      CREATE TABLE IF NOT EXISTS visits(visitor TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS visit_time ON visits(visitor,at);
      CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY, kind TEXT, subject TEXT, expires INTEGER);
    `);
  }
  one(sql, ...bind) { return this.db.prepare(sql).get(...bind); }
  many(sql, ...bind) { return this.db.prepare(sql).all(...bind); }
  run(sql, ...bind) { return this.db.prepare(sql).run(...bind); }
  close() { this.db.close(); }
  atomic(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  config(owner = 'A') {
    const value = this.one('SELECT value FROM config WHERE owner=?', owner)?.value;
    return { ...defaults, ...(value ? JSON.parse(value) : {}) };
  }
  configure(owner, next) {
    this.run('INSERT OR REPLACE INTO config(owner,value) VALUES(?,?)', owner, JSON.stringify(next));
  }
  blocked(owner, visitor) {
    return Boolean(this.one('SELECT 1 FROM blocked WHERE owner=? AND visitor=?', owner, visitor));
  }
  contactable(sender, receiver) {
    return sender !== receiver && this.config(receiver).receive &&
      !this.blocked(receiver, sender) && !this.blocked(sender, receiver);
  }
  audit(kind, actor, detail = {}, owner = 'A') {
    this.run('INSERT INTO audit(owner,at,kind,actor,detail) VALUES(?,?,?,?,?)', owner, this.clock(), kind, actor, JSON.stringify(detail));
  }
  history(owner, limit = 100) {
    return this.many('SELECT * FROM audit WHERE owner=? ORDER BY seq DESC LIMIT ?', owner, limit).map(row =>
      ({ seq: row.seq, at: iso(row.at), kind: row.kind, actor: row.actor, ...JSON.parse(row.detail) }));
  }
  newGuest(name) {
    const visitor = id('guest');
    this.run('INSERT INTO guests VALUES(?,?,?)', visitor, name || ('访客 ' + visitor.slice(-5).toUpperCase()), this.clock());
    return visitor;
  }
  throttle(visitor, record = false) {
    const now = this.clock();
    const { seconds, limit } = this.config();
    this.run('DELETE FROM visits WHERE at<=?', now - 300000);
    const active = this.many('SELECT at FROM visits WHERE visitor=? AND at>? ORDER BY at', visitor, now - seconds * 1000);
    if (active.length >= limit) return active[active.length - limit].at + seconds * 1000;
    if (record) this.run('INSERT INTO visits VALUES(?,?)', visitor, now);
    return 0;
  }
}

