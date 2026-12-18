/**
 * DirectDelivery — Link Bot (@DirectDeliveryLinkBot)
 * Phase 4: Welcome + channel check + Mini App redirect
 */

const { Telegraf, Markup } = require('telegraf');
const { launchWithRetry } = require('./botLauncher');
const db = require('./database');

const TOKEN = process.env.LINK_BOT_TOKEN;
const UNLOCK_BOT_USERNAME = process.env.DIRECTUNLOCK_BOT_USERNAME || 'DirectUnlockOfficialBot';
const TUTORIAL_URL = process.env.TUTORIAL_CHANNEL_URL || 'https://t.me/your_tutorial_channel';

let bot = null;
let started = false;

function buildBot() {
  const b = new Telegraf(TOKEN);

  // ---- /start ----
  b.start(async (ctx) => {
    const payload = ctx.startPayload; // prod_xxx from deep link

    if (!payload || !payload.startsWith('prod_')) {
      return ctx.reply(
        '👋 Welcome to DirectDelivery!\n\n' +
        'Please use a product Download button from our channel to start.'
      );
    }

    const product = db.findOne('products', p => p.id === payload);
    if (!product) {
      return ctx.reply('❌ Product not found. It may have been removed.');
    }

    // Store productId in session (simple in-memory Map)
    userSessions.set(ctx.from.id, { productId: product.id, productName: product.name });

    // Check channel membership
    const requiredChannels = db.getCollection('channels').filter(c => c.type === 'link' || c.type === 'both');
    if (requiredChannels.length === 0) {
      // No channels required — go straight to Mini App
      return sendMiniAppButton(ctx, product);
    }

    await sendChannelCheck(ctx, product, requiredChannels);
  });

  // ---- Try Again callback ----
  b.action('link_check_again', async (ctx) => {
    await ctx.answerCbQuery();
    const session = userSessions.get(ctx.from.id);
    if (!session) return ctx.reply('Session expired. Please click Download again.');

    const product = db.findOne('products', p => p.id === session.productId);
    if (!product) return ctx.reply('Product not found.');

    const requiredChannels = db.getCollection('channels').filter(c => c.type === 'link');
    const notJoined = [];

    for (const ch of requiredChannels) {
      try {
        const member = await ctx.telegram.getChatMember(ch.chatId, ctx.from.id);
        if (!['member', 'administrator', 'creator'].includes(member.status)) {
          notJoined.push(ch);
        }
      } catch (err) {
        console.error('[linkBot] check error:', err.message);
        notJoined.push(ch);
      }
    }

    if (notJoined.length === 0) {
      await ctx.deleteMessage().catch(() => {});
      return sendMiniAppButton(ctx, product);
    }

    const channelButtons = notJoined.map(ch => [
      Markup.button.url('📢 Join ' + (ch.title || 'Channel'), 'https://t.me/' + (ch.username || 'c/' + String(ch.chatId).replace('-100', '')))
    ]);
    channelButtons.push([Markup.button.callback('🔄 Try Again', 'link_check_again')]);
    channelButtons.push([Markup.button.url('📺 How to Download?', TUTORIAL_URL)]);

    await ctx.editMessageText(
      '⚠️ You still need to join these channels:\n\n' +
      notJoined.map(ch => '• ' + (ch.title || ch.chatId)).join('\n') +
      '\n\nJoin them, then click Try Again.',
      Markup.inlineKeyboard(channelButtons)
    );
  });

  // ---- Tutorial ----
  b.action('link_tutorial', async (ctx) => {
    await ctx.answerCbQuery();
    return ctx.reply('📺 How to Download video:\n' + TUTORIAL_URL);
  });

  // ---- Catch-all ----
  b.on('text', (ctx) => {
    if (ctx.message.text.startsWith('/')) return;
    return ctx.reply('Please use the buttons above, or click Download from a product post.');
  });

  b.catch((err, ctx) => {
    console.error('[linkBot] Error:', err.message);
    if (ctx && ctx.reply) ctx.reply('⚠️ Error. Try again.').catch(() => {});
  });

  return b;
}

// ---- In-memory session store ----
const userSessions = new Map();

// ---- Send channel check message ----
async function sendChannelCheck(ctx, product, requiredChannels) {
  const notJoined = [];

  for (const ch of requiredChannels) {
    try {
      const member = await ctx.telegram.getChatMember(ch.chatId, ctx.from.id);
      if (!['member', 'administrator', 'creator'].includes(member.status)) {
        notJoined.push(ch);
      }
    } catch (err) {
      console.error('[linkBot] getChatMember error:', err.message);
      notJoined.push(ch);
    }
  }

  if (notJoined.length === 0) {
    return sendMiniAppButton(ctx, product);
  }

  const channelButtons = notJoined.map(ch => [
    Markup.button.url('📢 Join ' + (ch.title || 'Channel'), 'https://t.me/' + (ch.username || 'c/' + String(ch.chatId).replace('-100', '')))
  ]);
  channelButtons.push([Markup.button.callback('🔄 Try Again', 'link_check_again')]);
  channelButtons.push([Markup.button.url('📺 How to Download?', TUTORIAL_URL)]);

  return ctx.reply(
    '👋 Welcome!\n\n' +
    '📦 Product: ' + product.name + '\n\n' +
    'To continue, join these channels first:\n' +
    notJoined.map(ch => '• ' + (ch.title || ch.chatId)).join('\n') +
    '\n\nAfter joining, click Try Again.',
    Markup.inlineKeyboard(channelButtons)
  );
}

// ---- Send Mini App button ----
function sendMiniAppButton(ctx, product) {
  const miniAppUrl = 'https://t.me/' + UNLOCK_BOT_USERNAME + '?start=' + product.id;
  return ctx.reply(
    '✅ All channels joined!\n\n' +
    '📦 ' + product.name + '\n\n' +
    'Click below to open the Unlock Mini App (5 ads to complete):',
    Markup.inlineKeyboard([
      [Markup.button.url('🎁 Open Unlock Mini App', miniAppUrl)]
    ])
  );
}

// ---- Public API ----
function start() {
  if (!TOKEN) {
    console.warn('[linkBot] LINK_BOT_TOKEN missing — disabled');
    return false;
  }
  if (started) return true;
  try {
    bot = buildBot();
    launchWithRetry(bot, 'linkBot');
    started = true;
    console.log('[linkBot] ✅ Started. UNLOCK_BOT=' + UNLOCK_BOT_USERNAME);
    return true;
  } catch (err) {
    console.error('[linkBot] Launch failed:', err.message);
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
