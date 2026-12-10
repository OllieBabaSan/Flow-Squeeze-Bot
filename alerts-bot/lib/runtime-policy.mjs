const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;

export function flowAlertCooldownMs(env = process.env) {
  const hours = Number(env.FLOW_ALERT_COOLDOWN_HOURS ?? 24);
  return Number.isFinite(hours) && hours >= 12 ? hours * HOUR : 24 * HOUR;
}

export function createRateLimitBackoff({ minimumMs = 40 * SECOND, maximumMs = 5 * 60 * SECOND, quietMs = 5 * 60 * SECOND } = {}) {
  let delayMs = 0;
  let until = 0;
  let lastLimitAt = -Infinity;
  return {
    remainingMs(now = Date.now()) { return Math.max(0, until - now); },
    reject(status, retryAfter = '', now = Date.now()) {
      if (Number(status) !== 429) return 0;
      const seconds = Number(retryAfter);
      const retryAfterMs = Number.isFinite(seconds) ? seconds * SECOND : Date.parse(retryAfter) - now;
      delayMs = Math.min(maximumMs, Math.max(minimumMs, now - lastLimitAt < quietMs ? delayMs * 2 : 0));
      lastLimitAt = now;
      until = now + Math.max(delayMs, Number.isFinite(retryAfterMs) ? retryAfterMs : 0);
      return until - now;
    },
  };
}
