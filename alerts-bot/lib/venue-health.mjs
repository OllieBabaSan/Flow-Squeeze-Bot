export const VENUE_HEALTH_VERSION = 1;

// Transport codes distinguish DNS, connection, and timeout errors without logging request URLs.
export function transportErrorCode(error) {
  const code = error?.cause?.code ?? error?.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : null;
}

export function updateVenueHealth(existing = {}, reports = [], now = Date.now(), scan = null) {
  const state = {
    schemaVersion: VENUE_HEALTH_VERSION,
    startedAt: existing.startedAt || new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    venues: { ...(existing.venues || {}) },
    ...(existing.scan ? { scan: existing.scan } : {}),
  };
  const events = [];
  for (const report of reports) {
    const venue = String(report.venue || 'UNKNOWN');
    const previous = state.venues[venue] || {};
    if (report.backoffRemainingMs > 0) {
      state.venues[venue] = { ...previous, backoffSkips: Number(previous.backoffSkips || 0) + 1,
        backoffRemainingMs: report.backoffRemainingMs };
      continue;
    }
    const status = report.status || (report.ok ? 'HEALTHY' : 'FAILED');
    const healthy = status === 'HEALTHY';
    const failed = status === 'FAILED';
    const next = {
      attempts: Number(previous.attempts || 0) + 1,
      backoffSkips: Number(previous.backoffSkips || 0),
      backoffRemainingMs: 0,
      successes: Number(previous.successes || 0) + (healthy ? 1 : 0),
      partials: Number(previous.partials || 0) + (status === 'PARTIAL' ? 1 : 0),
      failures: Number(previous.failures || 0) + (failed ? 1 : 0),
      consecutiveFailures: failed ? Number(previous.consecutiveFailures || 0) + 1 : 0,
      status,
      marketCount: Number(report.marketCount || 0),
      durationMs: Number.isFinite(Number(report.durationMs)) ? Math.round(Number(report.durationMs)) : null,
      failedRequests: Number(report.failedRequests || 0),
      totalRequests: Number(report.totalRequests || 0),
      retriedRequests: Number(report.retriedRequests || 0),
      retryAttempts: Number(report.retryAttempts || 0),
      concurrency: Number(report.concurrency || 0),
      lastError: report.error ? String(report.error) : null,
      lastErrorCode: report.errorCode || null,
      lastAttemptAt: new Date(now).toISOString(),
      lastSuccessAt: failed ? previous.lastSuccessAt || null : new Date(now).toISOString(),
      lastFailureAt: failed || status === 'PARTIAL' ? new Date(now).toISOString() : previous.lastFailureAt || null,
    };
    if (previous.status && previous.status !== status) {
      events.push({ at: new Date(now).toISOString(), venue, from: previous.status, to: status,
        event: healthy ? 'RECOVERED' : status === 'PARTIAL' ? 'DEGRADED' : 'FAILED',
        ...(healthy && previous.lastSuccessAt ? { gapSinceLastSuccessMs: now - Date.parse(previous.lastSuccessAt) } : {}), report });
    } else if (!previous.status && !healthy) {
      events.push({ at: new Date(now).toISOString(), venue, from: null, to: status,
        event: status === 'PARTIAL' ? 'DEGRADED' : 'FAILED', report });
    }
    state.venues[venue] = next;
  }
  if (scan) {
    const previous = existing.scan || {};
    const at = new Date(now).toISOString();
    const unavailable = scan.marketCount === 0;
    state.scan = {
      lastUsableAt: unavailable ? previous.lastUsableAt || null : at,
      unavailableSince: unavailable ? previous.unavailableSince || at : null,
      consecutiveUnavailable: unavailable ? (previous.consecutiveUnavailable || 0) + 1 : 0,
    };
    if (unavailable && !previous.unavailableSince) {
      events.push({ at, venue: 'SCAN', event: 'NO_PRIMARY_MARKETS',
        attemptedVenues: reports.filter(r => !r.backoffRemainingMs).map(r => ({ venue: r.venue, error: r.error, errorCode: r.errorCode })),
        cooldownVenues: reports.filter(r => r.backoffRemainingMs).map(r => r.venue),
        skippedSecondaryVenues: scan.skippedSecondaryVenues });
    } else if (!unavailable && previous.unavailableSince) {
      events.push({ at, venue: 'SCAN', event: 'SCAN_RECOVERED',
        unavailableSince: previous.unavailableSince,
        unavailableDurationMs: now - Date.parse(previous.unavailableSince),
        gapSinceLastUsableMs: previous.lastUsableAt ? now - Date.parse(previous.lastUsableAt) : null,
        unavailableScans: previous.consecutiveUnavailable });
    }
  }
  return { state, events };
}

export function venueHealthSummary(state = {}) {
  return Object.entries(state.venues || {}).map(([venue, item]) =>
    `${venue}:${item.status || 'UNKNOWN'}:${item.marketCount || 0}:${item.durationMs ?? 'n/a'}ms`).join(',');
}
