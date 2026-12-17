/**
 * DirectDelivery — DirectUnlock Bot (@DirectUnlockOfficialBot)
 * Phase 5: /start + Mini App button
 */

const { Telegraf, Markup } = require('telegraf');
const { launchWithRetry } = require('./botLauncher');
const db = require('./database');

const TOKEN = process.env.DIRECTUNLOCK_BOT_TOKEN;
const WEB_URL = process.env.DIRECTUNLOCK_WEB_URL || 'http://localhost:3000';

let bot = null;
let started = false;

function buildBot() {
  const b = new Telegraf(TOKEN);

  // ---- /start ----
  b.start(async (ctx) => {
    const payload = ctx.startPayload; // prod_xxx from Link Bot deep link

    if (!payload || !payload.startsWith('prod_')) {
      return ctx.reply(
        '👋 Welcome to DirectUnlock!\n\n' +
        'Please use a product Download button to start the unlock flow.'
      );
    }

    const product = db.findOne('products', p => p.id === payload);
    if (!product) {
      return ctx.reply('❌ Product not found. It may have been removed.');
    }

    // Save product to session
    unlockSessions.set(ctx.from.id, {
      productId: product.id,
      productName: product.name,
      startedAt: Date.now()
    });

    // Send Mini App button
    const miniAppUrl = WEB_URL + '/miniapp?product=' + product.id + '&uid=' + ctx.from.id;

    return ctx.reply(
      '🎁 <b>' + product.name + '</b>\n\n' +
      'Complete 5 ads to unlock your file.\n\n' +
      'Click below to open the Unlock Mini App:',
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [Markup.button.webApp('🎁 Open Unlock Mini App', miniAppUrl)]
        ])
      }
    );
  });

  b.catch((err, ctx) => {
    console.error('[directUnlockBot] Error:', err.message);
    if (ctx && ctx.reply) ctx.reply('⚠️ Error. Try again.').catch(() => {});
  });

  return b;
}

const unlockSessions = new Map();

function start() {
  if (!TOKEN) {
    console.warn('[directUnlockBot] TOKEN missing — disabled');
    return false;
  }
  if (started) return true;
  try {
    bot = buildBot();
    launchWithRetry(bot, 'directUnlockBot');
    started = true;
    console.log('[directUnlockBot] ✅ Started. WEB_URL=' + WEB_URL);
    return true;
  } catch (err) {
    console.error('[directUnlockBot] Launch failed:', err.message);
    return false;
  }
}

function stop() {
  if (bot && started) {
    try { bot.stop('shutdown'); } catch (e) {}
    started = false;
  }
}

module.exports = { start, stop, isEnabled: () => !!TOKEN };
