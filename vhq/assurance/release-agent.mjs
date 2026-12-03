const revisionPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/;
const statuses = new Set(['pass', 'fail', 'blocked']);
const maxChecks = 128;
const reserved = new Set(['profile', 'evidence', 'security']);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

const validRevision = value =>
  typeof value === 'string' && revisionPattern.test(value) && !/^0+$/.test(value);
const validCheckId = value => typeof value === 'string' && idPattern.test(value);
const validList = value => Array.isArray(value) && value.length <= maxChecks;
const validRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

const cleanSummary = value => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
      .slice(0, 220).trim()
  : '';
const row = (id, status, summary, reason) => ({id, status, summary, reason});
const fixedSummary = {
  pass: 'اجتاز الفحص المحدد.',
  fail: 'لم يجتز الفحص المحدد.',
  blocked: 'تعذر إكمال الفحص المحدد.',
};
const requiredRow = (id, evidence) => row(
  id, evidence.status, cleanSummary(evidence.summary) || fixedSummary[evidence.status],
  evidence.status === 'pass' ? 'verified' : evidence.status === 'fail' ? 'check_failed' : 'check_blocked'
);

function evaluateSecurity(security, revision) {
  const blocked = (reason, summary) => [row('security', 'blocked', summary, reason)];
  if (!validRecord(security) || security.agent !== 'security' ||
      !statuses.has(security.status) || !validList(security.checks)) {
    return blocked('security_missing_or_invalid', 'تقرير وكيل الأمن غير متاح أو غير صالح.');
  }
  if (security.revision !== revision) {
    return blocked('security_revision_mismatch', 'تقرير الأمن لا يطابق معرّف النسخة المطلوبة.');
  }
  const seen = new Set();
  const details = [];
  for (const check of security.checks) {
    if (!validRecord(check) || !validCheckId(check.id) || !statuses.has(check.status) ||
        seen.has(check.id) || (own(check, 'revision') && check.revision !== revision)) {
      return blocked('security_check_invalid', 'تفاصيل تقرير الأمن مكررة أو غير صالحة أو تخص نسخة أخرى.');
    }
    seen.add(check.id);
    details.push(requiredRow('security/' + check.id, check));
  }
  if (!details.length) {
    return blocked('security_no_checks', 'تقرير الأمن لا يثبت تشغيل أي فحص دفاعي.');
  }
  const hasFail = details.some(check => check.status === 'fail');
  const hasBlocked = details.some(check => check.status === 'blocked');
  if (security.status === 'pass' && (hasFail || hasBlocked) ||
      security.status === 'fail' && !hasFail ||
      security.status === 'blocked' && !hasBlocked) {
    return blocked('security_contradictory', 'حالة تقرير الأمن لا تتفق مع نتائج فحوصاته.');
  }
  const status = hasFail ? 'fail' : security.status;
  return [row(
    'security', status,
    {pass: 'اجتازت النسخة الفحوص الأمنية المطلوبة في النطاق المحدد.',
      fail: 'كشف الفحص الدفاعي مشكلة تمنع اعتماد النسخة.',
      blocked: 'تعذر إكمال الفحص الأمني المطلوب.'}[status],
    status === 'pass' ? 'verified' : status === 'fail' ? 'security_failed' : 'security_blocked'
  ), ...details];
}

/**
 * Evaluate an exact Git object revision with a trusted operator profile and evidence
 * assembled by independent host workers. Do not accept claims from HTTP clients,
 * candidate code, or a candidate-controlled log as evidence. This only issues a
 * readiness verdict for the supplied scope and does not publish, merge, or deploy.
 */
export function evaluateRelease(input) {
  const {revision, requiredChecks, checks, security} = validRecord(input) ? input : {};
  const finish = (result, rev = revision) => {
    const status = result.some(check => check.status === 'fail') ? 'not-ready'
      : result.some(check => check.status === 'blocked') ? 'blocked' : 'ready';
    return {agent: 'release', status, checks: result, revision: rev,
      summary: {
        ready: 'النسخة جاهزة وفق فحوص الإصدار المحددة. لم يتم النشر.',
        'not-ready': 'النسخة غير جاهزة: فشل فحص مطلوب واحد على الأقل.',
        blocked: 'الجاهزية غير مؤكدة: أدلة الفحص المطلوبة ناقصة أو غير صالحة.',
      }[status]};
  };
  if (!validRevision(revision)) {
    return finish([row('evidence', 'blocked', 'يجب تحديد معرّف Git كامل وثابت للنسخة.', 'invalid_revision')], null);
  }
  if (!validList(requiredChecks) || !requiredChecks.length ||
      [...requiredChecks].some(id => !validCheckId(id) || reserved.has(id)) ||
      new Set(requiredChecks).size !== requiredChecks.length) {
    return finish([row('profile', 'blocked', 'قائمة الفحوص الإلزامية غير صالحة أو مكررة.', 'invalid_profile')]);
  }
  if (!validList(checks)) {
    return finish([row('evidence', 'blocked', 'أدلة الاختبار المستقلة غير متاحة أو تتجاوز الحد.', 'invalid_evidence'),
      ...evaluateSecurity(security, revision)]);
  }

  const byId = new Map();
  const problems = new Set();
  let malformed = false;
  for (const check of checks) {
    if (!validRecord(check) || !validCheckId(check.id) || reserved.has(check.id)) {
      malformed = true;
      continue;
    }
    if (byId.has(check.id)) {
      problems.add(check.id);
    } else {
      byId.set(check.id, check);
    }
  }
  const seenIds = new Set(requiredChecks);
  for (const id of byId.keys()) seenIds.add(id);

  const result = [];
  for (const id of seenIds) {
    const check = byId.get(id);
    if (problems.has(id)) {
      result.push(row(id, 'blocked', 'ورد أكثر من دليل للفحص نفسه.', 'duplicate_check'));
    } else if (!check) {
      result.push(row(id, 'blocked', 'لم يصل دليل مستقل لهذا الفحص المطلوب.', 'missing_check'));
    } else if (check.revision !== revision) {
      result.push(row(id, 'blocked', 'دليل الفحص لا يطابق معرّف النسخة المطلوبة.', 'revision_mismatch'));
    } else if (!statuses.has(check.status)) {
      result.push(row(id, 'blocked', 'لم يسجل الفحص نتيجة نهائية معروفة.', 'invalid_status'));
    } else {
      result.push(requiredRow(id, check));
    }
  }
  if (malformed) {
    result.push(row('evidence', 'blocked', 'تتضمن أدلة الاختبارات سجلًا غير صالح.', 'invalid_evidence'));
  }
  return finish([...result, ...evaluateSecurity(security, revision)]);
}
