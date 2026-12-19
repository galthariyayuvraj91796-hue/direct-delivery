/**
 * DirectDelivery — DirectUnlock Bot (@DirectUnlockOfficialBot)
 * Creates unlock session + opens Mini App.
 */

const { Telegraf, Markup } = require('telegraf');
const { launchWithRetry } = require('./botLauncher');
const db = require('./database');

const TOKEN = process.env.DIRECTUNLOCK_BOT_TOKEN;
const WEB_URL = (process.env.DIRECTUNLOCK_WEB_URL || '').replace(/\/$/, '');
const FILE_BOT_USERNAME = process.env.FILE_BOT_USERNAME || 'DirectDeliveryFileBot';

let bot = null;
let started = false;

function createSession(userId, productId) {
  const sessionId = 'sess_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
  const session = {
    id: sessionId,
    userId,
    productId,
    adsCompleted: 0,
    adsTotal: 5,
    status: 'pending',
    createdAt: new Date().toISOString()
  };
  db.insert('unlockSessions', session);
  return session;
}

function buildBot() {
  const b = new Telegraf(TOKEN);

  b.start(async (ctx) => {
    const payload = ctx.startPayload;

    if (!payload || !payload.startsWith('prod_')) {
      return ctx.reply(
        '👋 Welcome to DirectUnlock!\n\n' +
        'Please use a product Download button to start.'
      );
    }

    const product = db.findOne('products', p => p.id === payload);
    if (!product) return ctx.reply('❌ Product not found or removed.');

    // Already unlocked earlier?
    const existing = db.findOne('unlockSessions', s =>
      s.userId === ctx.from.id && s.productId === product.id && s.status === 'completed'
    );

    if (existing) {
      const fileUrl = 'https://t.me/' + FILE_BOT_USERNAME + '?start=' + product.id;
      return ctx.reply(
        '✅ You already unlocked this product.\n\nClick below to get your file:',
        Markup.inlineKeyboard([[Markup.button.url('📁 Get Your File', fileUrl)]])
      );
    }

    if (!WEB_URL) return ctx.reply('❌ DIRECTUNLOCK_WEB_URL not configured.');

    const session = createSession(ctx.from.id, product.id);
    const miniAppUrl = WEB_URL + '/miniapp?product=' + encodeURIComponent(product.id)
      + '&session=' + encodeURIComponent(session.id);

    return ctx.reply(
      '🎁 <b>' + product.name + '</b>\n\n' +
      'Complete <b>5 ads</b> to unlock your file.\n\n' +
      'Tap below to open the Unlock Mini App:',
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

function start() {
  if (!TOKEN) { console.warn('[directUnlockBot] TOKEN missing'); return false; }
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
  if (bot && started) { try { bot.stop('shutdown'); } catch (e) {} started = false; }
}

module.exports = { start, stop, isEnabled: () => !!TOKEN };
