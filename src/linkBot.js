/**
 * DirectDelivery — Link Bot (@DirectDeliveryLinkBot)
 * Entry point from Showcase Download button.
 * Checks required-join channels, then sends user to Mini App.
 */

const { Telegraf, Markup } = require('telegraf');
const { launchWithRetry } = require('./botLauncher');
const db = require('./database');

const TOKEN = process.env.LINK_BOT_TOKEN;
const UNLOCK_BOT_USERNAME = process.env.DIRECTUNLOCK_BOT_USERNAME || 'DirectUnlockOfficialBot';
const UNLOCK_WEB_URL = (process.env.DIRECTUNLOCK_WEB_URL || '').replace(/\/$/, '');
const TUTORIAL_URL = process.env.TUTORIAL_CHANNEL_URL || '';

let bot = null;
let started = false;
const sessions = new Map(); // userId -> { productId }

function getRequiredChannels() {
  return db.getCollection('channels').filter(c => c.type === 'link' || c.type === 'both');
}

function channelJoinUrl(ch) {
  if (ch.username) return 'https://t.me/' + ch.username;
  const num = String(ch.chatId).replace(/^-100/, '');
  return 'https://t.me/c/' + num;
}

async function checkJoined(ctx, channels) {
  const notJoined = [];
  for (const ch of channels) {
    try {
      const m = await ctx.telegram.getChatMember(ch.chatId, ctx.from.id);
      if (!['member', 'administrator', 'creator'].includes(m.status)) {
        notJoined.push(ch);
      }
    } catch (e) {
      console.error('[linkBot] getChatMember error:', ch.chatId, e.message);
      notJoined.push(ch); // treat as not joined on error
    }
  }
  return notJoined;
}

function buildChannelMessage(notJoined, productName) {
  const buttons = notJoined.map(ch => [
    Markup.button.url('📢 Join ' + (ch.title || 'Channel'), channelJoinUrl(ch))
  ]);
  buttons.push([Markup.button.callback('🔄 Try Again', 'link_check_again')]);
  if (TUTORIAL_URL) {
    buttons.push([Markup.button.url('📺 How to Download?', TUTORIAL_URL)]);
  }

  const text =
    '👋 Welcome to DirectDelivery!\n\n' +
    '📦 Product: ' + productName + '\n\n' +
    'To continue, join these channels first:\n' +
    notJoined.map(ch => '• ' + (ch.title || ch.chatId)).join('\n') +
    '\n\nAfter joining, tap Try Again.';

  return { text, keyboard: Markup.inlineKeyboard(buttons) };
}

function buildUnlockButton(productId, userId) {
  const url = UNLOCK_WEB_URL + '/miniapp?product=' + encodeURIComponent(productId) + '&uid=' + userId;
  return {
    text:
      '✅ All channels joined!\n\n' +
      '📦 ' + productId + '\n\n' +
      'Click below to open the Unlock Mini App.\n' +
      'You need to complete 5 ads to unlock your file.',
    keyboard: Markup.inlineKeyboard([
      [Markup.button.webApp('🎁 Open Unlock Mini App', url)]
    ])
  };
}

async function sendUnlockButton(ctx, product) {
  const url = UNLOCK_WEB_URL + '/miniapp?product=' + encodeURIComponent(product.id) + '&uid=' + ctx.from.id;
  return ctx.reply(
    '✅ All channels joined!\n\n' +
    '📦 Product: ' + product.name + '\n\n' +
    'Click below to open the Unlock Mini App.\n' +
    'You need to complete 5 ads to unlock your file.',
    Markup.inlineKeyboard([[Markup.button.webApp('🎁 Open Unlock Mini App', url)]])
  );
}

function buildBot() {
  const b = new Telegraf(TOKEN);

  // ---- /start ----
  b.start(async (ctx) => {
    const payload = ctx.startPayload;

    if (!payload || !payload.startsWith('prod_')) {
      return ctx.reply(
        '👋 Welcome to DirectDelivery!\n\n' +
        'Please use a product Download button from our channel to start.'
      );
    }

    const product = db.findOne('products', p => p.id === payload);
    if (!product) {
      return ctx.reply('❌ Product not found or removed.');
    }

    sessions.set(ctx.from.id, { productId: product.id });

    const required = getRequiredChannels();
    if (required.length === 0) {
      return sendUnlockButton(ctx, product);
    }

    const notJoined = await checkJoined(ctx, required);
    if (notJoined.length === 0) {
      return sendUnlockButton(ctx, product);
    }

    const msg = buildChannelMessage(notJoined, product.name);
    return ctx.reply(msg.text, msg.keyboard);
  });

  // ---- Try Again ----
  b.action('link_check_again', async (ctx) => {
    await ctx.answerCbQuery('Checking...');
    const sess = sessions.get(ctx.from.id);
    if (!sess) return ctx.reply('Session expired. Please tap Download again.');

    const product = db.findOne('products', p => p.id === sess.productId);
    if (!product) return ctx.reply('❌ Product not found.');

    const required = getRequiredChannels();
    const notJoined = await checkJoined(ctx, required);

    if (notJoined.length === 0) {
      await ctx.deleteMessage().catch(() => {});
      return sendUnlockButton(ctx, product);
    }

    const msg = buildChannelMessage(notJoined, product.name);
    return ctx.editMessageText(msg.text, msg.keyboard).catch(() => ctx.reply(msg.text, msg.keyboard));
  });

  // ---- Tutorial ----
  b.action('link_tutorial', async (ctx) => {
    await ctx.answerCbQuery();
    if (!TUTORIAL_URL) return ctx.reply('Tutorial link not configured.');
    return ctx.reply('📺 How to Download:\n' + TUTORIAL_URL);
  });

  // ---- Fallback ----
  b.on('text', (ctx) => {
    if (ctx.message.text && ctx.message.text.startsWith('/')) return;
    return ctx.reply('Please use the buttons above, or tap Download from a product post.');
  });

  b.catch((err, ctx) => {
    console.error('[linkBot] Error:', err.message);
    if (ctx && ctx.reply) ctx.reply('⚠️ Error. Try again.').catch(() => {});
  });

  return b;
}

function start() {
  if (!TOKEN) { console.warn('[linkBot] LINK_BOT_TOKEN missing — disabled'); return false; }
  if (started) return true;
  try {
    bot = buildBot();
    launchWithRetry(bot, 'linkBot');
    started = true;
    console.log('[linkBot] ✅ Started. UNLOCK_BOT=' + UNLOCK_BOT_USERNAME + ' | WEB=' + UNLOCK_WEB_URL);
    return true;
  } catch (err) {
    console.error('[linkBot] Launch failed:', err.message);
    return false;
  }
}
function stop() {
  if (bot && started) { try { bot.stop('shutdown'); } catch (e) {} started = false; }
}

module.exports = { start, stop, isEnabled: () => !!TOKEN };
