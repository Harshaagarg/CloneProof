import test from 'node:test';
import assert from 'node:assert/strict';
import { compareReports } from '../src/compare-reports.js';

function report(findings) {
  return { findings };
}

function finding(id, status) {
  return {
    id,
    status,
    title: `Check ${id}`,
    detail: 'Test finding'
  };
}

test('identifies resolved problems', () => {
  const previous = report([
    finding('CP-NODE-001', 'FAIL')
  ]);

  const current = report([
    finding('CP-NODE-001', 'PASS')
  ]);

  const result = compareReports(previous, current);

  assert.equal(result.resolved.length, 1);
  assert.equal(result.newIssues.length, 0);
  assert.equal(result.statusChanged[0].from, 'FAIL');
  assert.equal(result.statusChanged[0].to, 'PASS');
});

test('identifies new problems', () => {
  const previous = report([
    finding('CP-WIN-001', 'PASS')
  ]);

  const current = report([
    finding('CP-WIN-001', 'WARN')
  ]);

  const result = compareReports(previous, current);

  assert.equal(result.newIssues.length, 1);
  assert.equal(result.newIssues[0].id, 'CP-WIN-001');
});

test('identifies persistent problems', () => {
  const previous = report([
    finding('CP-DEPS-001', 'WARN')
  ]);

  const current = report([
    finding('CP-DEPS-001', 'WARN')
  ]);

  const result = compareReports(previous, current);

  assert.equal(result.persistent.length, 1);
  assert.equal(result.resolved.length, 0);
});

test('tracks changes in severity', () => {
  const previous = report([
    finding('CP-NODE-001', 'WARN')
  ]);

  const current = report([
    finding('CP-NODE-001', 'FAIL')
  ]);

  const result = compareReports(previous, current);

  assert.equal(result.statusChanged.length, 1);
  assert.equal(result.statusChanged[0].from, 'WARN');
  assert.equal(result.statusChanged[0].to, 'FAIL');
});

test('does not mark disappeared checks as resolved', () => {
  const previous = report([
    finding('CP-LOCK-001', 'FAIL')
  ]);

  const current = report([]);

  const result = compareReports(previous, current);

  assert.equal(result.resolved.length, 0);
  assert.equal(result.statusChanged[0].to, 'NOT_PRESENT');
});

test('rejects duplicate finding IDs', () => {
  const previous = report([
    finding('CP-WIN-001', 'PASS'),
    finding('CP-WIN-001', 'WARN')
  ]);

  const current = report([]);

  assert.throws(
    () => compareReports(previous, current),
    /Duplicate finding ID/
  );
});

test('rejects reports without findings arrays', () => {
  assert.throws(
    () => compareReports({}, report([])),
    /findings array/
  );
});