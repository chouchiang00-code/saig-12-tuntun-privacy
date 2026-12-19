import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.mjs';
import { id } from '../common.mjs';

const common = { traceId: id('trace'), orderId: id('order'), revision: 1, conditions: { pickup: '潮汐书店', dropoff: '晴湾南门', deadline: '13:25', points: 8 } };
const specs = {
  MATCH: [['A', 'BUDGET', ['MATCH']], ['A', 'DISCLOSE_LOCATION', ['MATCH']]],
  INVITE: [['A', 'DISCLOSE_LOCATION', ['B', 'C', 'D']]],
  COMMIT: [['A', 'MEET', ['C']], ['C', 'MEET', ['A']]],
  RECEIVE: [['A', 'SPEND_POINTS', ['C']]]
};
test('服务鉴权与四阶段审批。漏批、越权、改价、跨请求重放全部拒绝', async t => {
  const key = id('local');
  const { server } = createApp({ dataDir: ':memory:', serviceKey: key });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  async function post(path, body, status = 200, token = key) {
    const response = await fetch(base + '/v1/' + path, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(data));
    return data;
  }
  assert.deepEqual(await (await fetch(base + '/health')).json(), { ok: true, order: 12 });
  const query = { traceId: common.traceId, orderId: common.orderId, requester: 'A', purpose: 'HELP', candidates: ['B', 'C', 'D'] };
  await post('contactable', query, 403, 'invalid');
  assert.deepEqual((await post('contactable', query)).allowed, ['B', 'C', 'D']);
  for (const [purpose, set] of Object.entries(specs)) {
    const approvals = [];
    for (const [owner, action, audience] of set) {
      const input = { ...common, purpose, eventId: id('evt'), owner, action, audience, ttlSeconds: 900 };
      const created = await post('approvals', input);
      const { approvalId } = created;
      assert.equal(created.status, 'PENDING');
      assert.deepEqual(await post('approvals', input), created);
      await post('approvals', { ...input, revision: 2 }, 409);
      approvals.push({ approvalId, owner, action, audience });
      const choice = { actor: owner, revision: 1, decision: 'APPROVE' };
      const path = 'approvals/' + approvalId + '/decision';
      await post(path, { ...choice, actor: 'X' }, 403);
      await post('approvals/consume', { ...common, purpose, actionId: id('act'), approvals }, 409);
      assert.equal((await post(path, choice)).status, 'APPROVED');
      assert.equal((await post(path, choice)).status, 'APPROVED');
    }
    const consume = { ...common, purpose, actionId: id('act'), approvals };
    if (set.length > 1) await post('approvals/consume', { ...consume, approvals: approvals.slice(1) }, 409);
    await post('approvals/consume', { ...consume, conditions: { ...common.conditions, points: 9 } }, 409);
    const receipt = await post('approvals/consume', consume);
    assert.equal(receipt.allowed, true);
    assert.deepEqual(await post('approvals/consume', consume), receipt);
    await post('approvals/consume', { ...consume, revision: 2 }, 409);
    await post('approvals/consume', { ...consume, actionId: id('act') }, 409);
  }
});

