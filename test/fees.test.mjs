import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tierForRecord, quoteFee, quoteBounty, FEE_SCHEDULE } from '../src/fees.mjs';

test('tier ladder', () => {
  assert.equal(tierForRecord({ attempts: 0, firstPasses: 0 }), 'new');
  assert.equal(tierForRecord({ attempts: 4, firstPasses: 4 }), 'trusted');
  assert.equal(tierForRecord({ attempts: 5, firstPasses: 4 }), 'trusted');
  assert.equal(tierForRecord({ attempts: 2, firstPasses: 2 }), 'standard'); // too few attempts for trusted
  assert.equal(tierForRecord({ attempts: 4, firstPasses: 2 }), 'standard');
  assert.equal(tierForRecord({ attempts: 4, firstPasses: 1 }), 'watched');
});

test('fee is metered per item, not flat', () => {
  const q3 = quoteFee(3, { attempts: 0, firstPasses: 0 });
  const q8 = quoteFee(8, { attempts: 0, firstPasses: 0 });
  assert.ok(q8.totalTinybar > q3.totalTinybar);
  assert.equal(q8.lines.length, 1 + 8);
  assert.equal(
    q8.totalTinybar,
    FEE_SCHEDULE.baseTinybar + 8 * FEE_SCHEDULE.perItemTinybar,
  );
});

test('trusted filers pay half fees and earn a larger bounty', () => {
  const record = { attempts: 4, firstPasses: 4 };
  const standard = quoteFee(8, { attempts: 0, firstPasses: 0 });
  const trusted = quoteFee(8, record);
  assert.equal(trusted.totalTinybar, standard.totalTinybar / 2);
  assert.ok(quoteBounty(record).amountTinybar > quoteBounty({ attempts: 0, firstPasses: 0 }).amountTinybar);
});

test('watched filers pay more and earn less', () => {
  const record = { attempts: 4, firstPasses: 0 };
  assert.ok(quoteFee(8, record).totalTinybar > quoteFee(8, { attempts: 0, firstPasses: 0 }).totalTinybar);
  assert.ok(quoteBounty(record).amountTinybar < quoteBounty({ attempts: 0, firstPasses: 0 }).amountTinybar);
});
