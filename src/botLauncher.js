/**
 * Shared Telegram launch helper with retry/backoff.
 * Prevents Render crash-loops when api.telegram.org times out.
 */
function launchWithRetry(bot, name, attempt = 0) {
  const maxDelay = 60000;

  bot.launch({ dropPendingUpdates: true })
    .then(() => {
      console.log(`[${name}] ✅ Launch resolved`);
    })
    .catch((err) => {
      const code = err && err.code;
      const msg = err && err.message ? err.message : String(err);
      console.error(`[${name}] ❌ launch error:`, msg);

      // 401 = invalid token — retry કરવાનો અર્થ નથી
      if (code === 401) {
        console.error(`[${name}] Token invalid — not retrying`);
        return;
      }

      const delay = Math.min(1000 * Math.pow(2, attempt), maxDelay);
      console.warn(`[${name}] Retrying launch in ${delay}ms (attempt ${attempt + 1})...`);
      setTimeout(() => launchWithRetry(bot, name, attempt + 1), delay);
    });
}

module.exports = { launchWithRetry };
