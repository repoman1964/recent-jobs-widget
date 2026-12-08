import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimate, measuredAi } from './costs.mjs';

test('measuredAi averages only owner-job lines', () => {
  const m = measuredAi([{ stage: 'owner-job', cost: 0.004 }, { stage: 'owner-job', cost: 0.008 }, { slug: 'x', cost: 0.22 }, { stage: 'owner-job' }]);
  assert.equal(m.n, 2);
  assert.ok(Math.abs(m.avg - 0.006) < 1e-9);
  assert.equal(measuredAi([{ cost: 1 }]), null);
});

test('the plan estimate holds: under $0.25 a month at typical use, hostname only past 100 customers', () => {
  const typical = estimate({ jobs: 10, views: 3000, customers: 50, aiPerJob: 0.009 });
  assert.ok(typical.total < 0.25);
  assert.equal(typical.parts['Custom hostname (jobs.theirsite.com)'], 0);
  assert.equal(estimate({ customers: 101, aiPerJob: 0 }).parts['Custom hostname (jobs.theirsite.com)'], 0.1);
});
