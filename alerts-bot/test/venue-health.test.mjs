import test from 'node:test';
import assert from 'node:assert/strict';
import { transportErrorCode, updateVenueHealth, venueHealthSummary } from '../lib/venue-health.mjs';

test('preserves an aborted primary scan and measures recovery without counting skipped venues', () => {
  const ready = [{ venue: 'Bybit', status: 'HEALTHY', marketCount: 80 }];
  const failed = [{ venue: 'Bybit', status: 'FAILED', error: 'fetch failed', errorCode: 'EAI_AGAIN' },
    { venue: 'Hyperliquid', backoffRemainingMs: 20000 }];
  const scan = { marketCount: 0, skippedSecondaryVenues: ['Binance', 'OKX', 'Bitget'] };
  let { state } = updateVenueHealth({}, ready, 1000, { marketCount: 80 });
  const first = updateVenueHealth(state, failed, 21000, scan);
  const incident = first.events.find(event => event.event === 'NO_PRIMARY_MARKETS');
  assert.equal(incident.attemptedVenues[0].errorCode, 'EAI_AGAIN');
  assert.deepEqual(incident.cooldownVenues, ['Hyperliquid']);
  assert.deepEqual(incident.skippedSecondaryVenues, scan.skippedSecondaryVenues);
  assert.equal(first.state.venues.Binance, undefined);
  const second = updateVenueHealth(first.state, failed, 41000, scan);
  assert.equal(second.events.length, 0);
  const end = updateVenueHealth(second.state, ready, 61000, { marketCount: 80 });
  const recovered = end.events.find(event => event.event === 'SCAN_RECOVERED');
  assert.equal(recovered.unavailableScans, 2);
  assert.equal(recovered.unavailableDurationMs, 40000);
  assert.equal(recovered.gapSinceLastUsableMs, 60000);
  assert.equal(end.state.scan.unavailableSince, null);
  assert.equal(transportErrorCode({ cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }), 'UND_ERR_CONNECT_TIMEOUT');
  assert.equal(transportErrorCode({ code: 'arbitrary text' }), null);
});

test('counts cooldown skips separately and measures the quote gap on recovery', () => {
  const report = { venue: 'Hyperliquid', status: 'HEALTHY', marketCount: 2 };
  let { state } = updateVenueHealth({}, [report], 1000);
  ({ state } = updateVenueHealth(state, [{ ...report, status: 'FAILED', error: 'HTTP 429' }], 21000));
  const skipped = updateVenueHealth(state, [{ ...report, status: 'FAILED', backoffRemainingMs: 20000 }], 41000);
  assert.equal(skipped.state.venues.Hyperliquid.attempts, 2);
  assert.equal(skipped.state.venues.Hyperliquid.backoffSkips, 1);
  assert.equal(skipped.events.length, 0);
  const recovered = updateVenueHealth(skipped.state, [report], 61000);
  assert.equal(recovered.events[0].gapSinceLastSuccessMs, 60000);
});

test('tracks degradation, recovery and cumulative counters', () => {
  const first = updateVenueHealth({}, [{ venue: 'Binance', status: 'PARTIAL', marketCount: 40, failedRequests: 5, totalRequests: 45, retriedRequests: 9, retryAttempts: 11, concurrency: 8, durationMs: 900 }], 1_000);
  assert.equal(first.state.venues.Binance.partials, 1);
  assert.equal(first.state.venues.Binance.retriedRequests, 9);
  assert.equal(first.state.venues.Binance.retryAttempts, 11);
  assert.equal(first.state.venues.Binance.concurrency, 8);
  assert.equal(first.events[0].event, 'DEGRADED');
  const second = updateVenueHealth(first.state, [{ venue: 'Binance', status: 'HEALTHY', marketCount: 45, durationMs: 600 }], 2_000);
  assert.equal(second.state.venues.Binance.successes, 1);
  assert.equal(second.events[0].event, 'RECOVERED');
  assert.match(venueHealthSummary(second.state), /Binance:HEALTHY:45:600ms/);
});
