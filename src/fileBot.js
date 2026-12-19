/**
 * DirectDelivery — File Delivery Bot (@DirectDeliveryFileBot)
 * Channel check + Secure delivery + Auto-delete
 */

const { Telegraf, Markup } = require('telegraf');
const { launchWithRetry } = require('./botLauncher');
const db = require('./database');

const TOKEN = process.env.FILE_BOT_TOKEN;
const TUTORIAL_URL = process.env.TUTORIAL_CHANNEL_URL || '';

let bot = null;
let started = false;
const sessions = new Map();

function getRequiredChannels() {
  return db.getCollection('channels').filter(c => c.type === 'file' || c.type === 'both');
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
      if (!['member', 'administrator', 'creator'].includes(m.status)) notJoined.push(ch);
    } catch (e) {
      console.error('[fileBot] getChatMember error:', ch.chatId, e.message);
      notJoined.push(ch);
    }
  }
  return notJoined;
}

function buildChannelMessage(notJoined, productName) {
  const buttons = notJoined.map(ch => [
    Markup.button.url('📢 Join ' + (ch.title || 'Channel'), channelJoinUrl(ch))
  ]);
  buttons.push([Markup.button.callback('🔄 Try Again', 'file_check_again')]);
  if (TUTORIAL_URL) buttons.push([Markup.button.url('📺 How to Download?', TUTORIAL_URL)]);

  const text =
    '👋 Welcome to DirectDelivery!\n\n' +
    '📦 Product: ' + productName + '\n\n' +
    'Join these channels to get your file:\n' +
    notJoined.map(ch => '• ' + (ch.title || ch.chatId)).join('\n') +
    '\n\nAfter joining, tap Try Again.';

  return { text, keyboard: Markup.inlineKeyboard(buttons) };
}

async function deliverFile(ctx, product) {
  const minutes = product.autoDeleteMinutes || db.getDB().settings.autoDeleteMinutes || 5;
  const delayMs = minutes * 60 * 1000;

  try {
    const notice = await ctx.reply(
      '✅ Verified!\n\n📦 ' + product.name + '\n\n⏳ Your file is being delivered...\n' +
      '⚠️ It will auto-delete in ' + minutes + ' minutes (copyright).'
    );

    const delivered = await ctx.telegram.copyMessage(
      ctx.chat.id,
      product.storageChatId,
      product.storageMessageId
    );

    setTimeout(async () => {
      try {
        await ctx.telegram.deleteMessage(ctx.chat.id, delivered.message_id);
        await ctx.telegram.deleteMessage(ctx.chat.id, notice.message_id);
        console.log('[fileBot] Auto-deleted for', ctx.from.id, 'after', minutes, 'min');
      } catch (e) { console.warn('[fileBot] Auto-delete failed:', e.message); }
    }, delayMs);
  } catch (err) {
    console.error('[fileBot] deliver error:', err.message);
    return ctx.reply('❌ Failed to deliver file. Try again later.');
  }
}

function buildBot() {
  const b = new Telegraf(TOKEN);

  b.start(async (ctx) => {
    const payload = ctx.startPayload;
    if (!payload || !payload.startsWith('prod_')) {
      return ctx.reply(
        '👋 Welcome to DirectDelivery File Bot!\n\n' +
        'Please complete the Unlock Mini App first, then use the "Get Your File" button.'
      );
    }

    const product = db.findOne('products', p => p.id === payload);
    if (!product) return ctx.reply('❌ Product not found or removed.');

    sessions.set(ctx.from.id, { productId: product.id });

    const required = getRequiredChannels();
    if (required.length === 0) return deliverFile(ctx, product);

    const notJoined = await checkJoined(ctx, required);
    if (notJoined.length === 0) return deliverFile(ctx, product);

    const msg = buildChannelMessage(notJoined, product.name);
    return ctx.reply(msg.text, msg.keyboard);
  });

  b.action('file_check_again', async (ctx) => {
    await ctx.answerCbQuery('Checking...');
    const sess = sessions.get(ctx.from.id);
    if (!sess) return ctx.reply('Session expired. Please use Get Your File again.');

    const product = db.findOne('products', p => p.id === sess.productId);
    if (!product) return ctx.reply('❌ Product not found.');

    const required = getRequiredChannels();
    const notJoined = await checkJoined(ctx, required);

    if (notJoined.length === 0) {
      await ctx.deleteMessage().catch(() => {});
      return deliverFile(ctx, product);
    }

    const msg = buildChannelMessage(notJoined, product.name);
    return ctx.editMessageText(msg.text, msg.keyboard).catch(() => ctx.reply(msg.text, msg.keyboard));
  });

  b.on('text', (ctx) => {
    if (ctx.message.text && ctx.message.text.startsWith('/')) return;
    return ctx.reply('Please use the buttons above.');
  });

  b.catch((err, ctx) => {
    console.error('[fileBot] Error:', err.message);
    if (ctx && ctx.reply) ctx.reply('⚠️ Error. Try again.').catch(() => {});
  });

  return b;
}

function start() {
  if (!TOKEN) { console.warn('[fileBot] FILE_BOT_TOKEN missing'); return false; }
  if (started) return true;
  try {
    bot = buildBot();
    launchWithRetry(bot, 'fileBot');
    started = true;
    console.log('[fileBot] ✅ Started (File Delivery Bot)');
    return true;
  } catch (err) {
    console.error('[fileBot] Launch failed:', err.message);
    return false;
  }
}
function stop() {
  if (bot && started) { try { bot.stop('shutdown'); } catch (e) {} started = false; }
}

module.exports = { start, stop, isEnabled: () => !!TOKEN };
