import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateRelease} from './release-agent.mjs';

const R = 'ab'.repeat(20);
const OTHER = 'de'.repeat(20);
const result = (id, status = 'pass', revision = R) =>
  ({id, status, revision, summary: 'Validated independent host result'});
const security = (status = 'pass', checkStatus = status) =>
  ({agent: 'security', revision: R, status, checks: [result('static-review', checkStatus)]});
const input = () => ({revision: R, requiredChecks: ['build', 'functional'], checks: [
  result('build'), result('functional'),
], security: security()});
const check = (verdict, id) => verdict.checks.find(item => item.id === id);

test('declares ready only for exact passing test and defense evidence', () => {
  const verdict = evaluateRelease(input());
  assert.equal(verdict.agent, 'release');
  assert.equal(verdict.status, 'ready');
  assert.equal(verdict.revision, R);
  assert.ok(verdict.summary);
  assert.deepEqual(verdict.checks.map(({id, status}) => [id, status]), [
    ['build', 'pass'], ['functional', 'pass'], ['security', 'pass'], ['security/static-review', 'pass'],
  ]);
});

test('refuses aliases, abbreviated, all-zero, or missing revision', () => {
  for (const revision of ['main', R.slice(0, 12), '0'.repeat(40), undefined]) {
    const verdict = evaluateRelease({...input(), revision});
    assert.equal(verdict.status, 'blocked');
    assert.equal(verdict.revision, null);
    assert.equal(check(verdict, 'evidence').reason, 'invalid_revision');
  }
});

test('missing, incomplete, or stale build evidence blocks readiness', () => {
  const scenarios = [
    {checks: [result('build')], reason: 'missing_check'},
    {checks: [result('build'), result('functional', 'running')], reason: 'invalid_status'},
    {checks: [result('build'), result('functional', 'pass', OTHER)], reason: 'revision_mismatch'},
    {checks: [result('build'), result('functional', 'blocked')], reason: 'check_blocked'},
  ];
  for (const {checks, reason} of scenarios) {
    const verdict = evaluateRelease({...input(), checks});
    assert.equal(verdict.status, 'blocked');
    assert.equal(check(verdict, 'functional').reason, reason);
  }
});

test('duplicate positive results cannot satisfy a required check', () => {
  const source = input();
  source.checks.push(result('functional'));
  const verdict = evaluateRelease(source);
  assert.equal(verdict.status, 'blocked');
  assert.equal(check(verdict, 'functional').reason, 'duplicate_check');
});

test('empty, duplicated and reserved operator profiles are blocked', () => {
  for (const requiredChecks of [[], ['build', 'build'], ['security'], ['<b>build']]) {
    const verdict = evaluateRelease({...input(), requiredChecks});
    assert.equal(verdict.status, 'blocked');
    assert.equal(check(verdict, 'profile').reason, 'invalid_profile');
  }
});

test('observed functional failure prevents readiness, even when security is also missing', () => {
  const verdict = evaluateRelease({...input(), checks: [result('build'), result('functional', 'fail')], security: undefined});
  assert.equal(verdict.status, 'not-ready');
  assert.equal(check(verdict, 'functional').reason, 'check_failed');
  assert.equal(check(verdict, 'security').reason, 'security_missing_or_invalid');
});

test('observed security failure takes precedence over an unrelated blocked check', () => {
  const verdict = evaluateRelease({...input(), checks: [result('build')], security: security('fail')});
  assert.equal(verdict.status, 'not-ready');
  assert.equal(check(verdict, 'security').reason, 'security_failed');
  assert.equal(check(verdict, 'security/static-review').status, 'fail');
});

test('stale, empty, structurally invalid, or contradictory security cannot pass', () => {
  const variants = [
    [{...security(), revision: OTHER}, 'security_revision_mismatch'],
    [{...security(), checks: []}, 'security_no_checks'],
    [{...security(), checks: [result('static-review', 'pass', OTHER)]}, 'security_check_invalid'],
    [{...security(), checks: [result('static-review'), result('static-review')]}, 'security_check_invalid'],
    [security('pass', 'fail'), 'security_contradictory'],
    [security('pass', 'blocked'), 'security_contradictory'],
    [security('fail', 'pass'), 'security_contradictory'],
    [security('unknown'), 'security_missing_or_invalid'],
  ];
  for (const [security, reason] of variants) {
    const verdict = evaluateRelease({...input(), security});
    assert.equal(verdict.status, 'blocked');
    assert.equal(check(verdict, 'security').reason, reason);
  }
});

test('security aggregate can bind nested results to its overall exact revision', () => {
  const report = security();
  delete report.checks[0].revision;
  assert.equal(evaluateRelease({...input(), security: report}).status, 'ready');
  assert.equal(evaluateRelease({...input(), security: security('blocked')}).status, 'blocked');
});

test('extra recorded failure and malformed evidence never silently become ready', () => {
  const source = input();
  source.checks.push(result('optional-smoke', 'fail'));
  assert.equal(evaluateRelease(source).status, 'not-ready');
  const invalid = evaluateRelease({...input(), checks: [result('build'), result('functional'), null]});
  assert.equal(invalid.status, 'blocked');
  assert.equal(check(invalid, 'evidence').reason, 'invalid_evidence');
});
