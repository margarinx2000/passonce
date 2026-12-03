import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validateApplication } from '../src/validator.mjs';
import { publishedChecklist, feeBandForArea } from '../src/checklist.mjs';
import { carefulApplication, sloppyApplication } from '../src/profiles.mjs';

test('careful application passes every item', () => {
  const v = validateApplication(carefulApplication());
  assert.equal(v.allPassed, true);
  assert.equal(v.passedCount, v.totalCount);
});

test('sloppy application fails deterministically', () => {
  const a = validateApplication(sloppyApplication());
  const b = validateApplication(sloppyApplication());
  assert.equal(a.allPassed, false);
  assert.deepEqual(
    a.items.map((i) => i.pass),
    b.items.map((i) => i.pass),
  );
  assert.ok(a.items.filter((i) => !i.pass).length >= 3, 'sloppy profile should fail several items');
});

test('attachment hash is checked against content', () => {
  const app = carefulApplication();
  app.attachmentSha256 = createHash('sha256').update('different content').digest('hex');
  const v = validateApplication(app);
  assert.equal(v.items.find((i) => i.id === 'attachment-hash').pass, false);
});

test('fee band derivation', () => {
  assert.equal(feeBandForArea(50), 'A');
  assert.equal(feeBandForArea(51), 'B');
  assert.equal(feeBandForArea(200), 'B');
  assert.equal(feeBandForArea(201), 'C');
  assert.equal(feeBandForArea(5000), 'D');
  assert.equal(feeBandForArea(-1), null);
});

test('published checklist has a stable hash and no functions', () => {
  const p = publishedChecklist();
  assert.match(p.hash, /^[0-9a-f]{64}$/);
  assert.equal(p.hash, publishedChecklist().hash);
  assert.equal(JSON.parse(JSON.stringify(p)).items.length, p.items.length);
});

test('null application fails everything without throwing', () => {
  const v = validateApplication(null);
  assert.equal(v.allPassed, false);
  assert.equal(v.passedCount, 0);
});
