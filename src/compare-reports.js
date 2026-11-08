export function compareReports(previousReport, currentReport) {
  if (
    !previousReport ||
    !currentReport ||
    !Array.isArray(previousReport.findings) ||
    !Array.isArray(currentReport.findings)
  ) {
    throw new Error('Both reports must contain a findings array.');
  }

  const validStatuses = new Set(['PASS', 'WARN', 'FAIL']);

  function buildFindingMap(report) {
    const map = new Map();

    for (const finding of report.findings) {
      if (
        !finding ||
        typeof finding.id !== 'string' ||
        !finding.id ||
        !validStatuses.has(finding.status)
      ) {
        continue;
      }

      if (map.has(finding.id)) {
        throw new Error(`Duplicate finding ID in report: ${finding.id}`);
      }

      map.set(finding.id, finding);
    }

    return map;
  }

  const previous = buildFindingMap(previousReport);
  const current = buildFindingMap(currentReport);

  const resolved = [];
  const newIssues = [];
  const persistent = [];
  const statusChanged = [];

  const isIssue = (finding) =>
    finding && ['WARN', 'FAIL'].includes(finding.status);

  for (const [id, currentFinding] of current) {
    const previousFinding = previous.get(id);

    if (!previousFinding) {
      if (isIssue(currentFinding)) {
        newIssues.push(currentFinding);
      }
      continue;
    }

    if (previousFinding.status !== currentFinding.status) {
      statusChanged.push({
        id,
        title: currentFinding.title,
        from: previousFinding.status,
        to: currentFinding.status
      });
    }

    if (isIssue(previousFinding) && currentFinding.status === 'PASS') {
      resolved.push(currentFinding);
    } else if (!isIssue(previousFinding) && isIssue(currentFinding)) {
      newIssues.push(currentFinding);
    } else if (isIssue(previousFinding) && isIssue(currentFinding)) {
      persistent.push(currentFinding);
    }
  }

  for (const [id, previousFinding] of previous) {
    if (!current.has(id) && isIssue(previousFinding)) {
      statusChanged.push({
        id,
        title: previousFinding.title,
        from: previousFinding.status,
        to: 'NOT_PRESENT'
      });
    }
  }

  return {
    resolved,
    newIssues,
    persistent,
    statusChanged
  };
}