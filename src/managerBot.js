/**
 * DirectDelivery — Manager Bot (@missvibebot_bot)
 * Owner-only platform control
 */

const { Telegraf, Markup } = require('telegraf');
const { launchWithRetry } = require('./botLauncher');
const db = require('./database');

const TOKEN = process.env.MANAGER_BOT_TOKEN;
const OWNER_ID = parseInt(process.env.OWNER_TELEGRAM_ID || '0', 10);
const LINK_BOT_USERNAME = process.env.LINK_BOT_USERNAME || 'DirectDeliveryLinkBot';
const STORAGE_CHANNEL_ID = process.env.STORAGE_CHANNEL_ID;

let bot = null;
let started = false;
const wizardState = new Map();

function isOwner(ctx) {
  return OWNER_ID > 0 && ctx.from && ctx.from.id === OWNER_ID;
}
function ownerOnly(ctx, next) {
  if (!isOwner(ctx)) return ctx.reply('⛔ This bot is for the platform owner only.');
  return next();
}
function esc(t) {
  return String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function handleFileUpload(ctx, state, fileType) {
  try {
    if (!STORAGE_CHANNEL_ID) return ctx.reply('❌ STORAGE_CHANNEL_ID missing in .env');

    const copied = await ctx.telegram.copyMessage(
      STORAGE_CHANNEL_ID,
      ctx.chat.id,
      ctx.message.message_id
    );

    const fileObj = fileType === 'document' ? ctx.message.document : ctx.message.video;
    state.data.fileType = fileType;
    state.data.fileName = fileObj.file_name || (fileType + '_' + Date.now());
    state.data.fileId = fileObj.file_id;
    state.data.fileSize = fileObj.file_size || 0;
    state.data.storageChatId = STORAGE_CHANNEL_ID;
    state.data.storageMessageId = copied.message_id;
    state.step = 'delete_time';

    const timeButtons = [
      [{ text: '⏱ 2 min', callback_data: 'dtime_2' }, { text: '⏱ 5 min', callback_data: 'dtime_5' }],
      [{ text: '⏱ 1 hour', callback_data: 'dtime_60' }, { text: '⏱ 5 hours', callback_data: 'dtime_300' }],
      [{ text: '⚙️ Default (global)', callback_data: 'dtime_0' }]
    ];

    return ctx.reply(
      '✅ File saved to storage.\n\n' +
      'File: ' + state.data.fileName + '\n' +
      'Size: ' + (state.data.fileSize / 1024).toFixed(1) + ' KB\n\n' +
      'Step 4/5: Select auto-delete time for this product:',
      { reply_markup: { inline_keyboard: timeButtons } }
    );
  } catch (err) {
    console.error('[managerBot] upload error:', err.message);
    return ctx.reply('❌ File save failed: ' + err.message + '\n\nCheck bot admin in Storage Channel.');
  }
}

async function finalizePost(ctx, state, channel) {
  const productId = 'prod_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  const caption = '<b>' + esc(state.data.name) + '</b>\n\n' + esc(state.data.description);
  const downloadUrl = 'https://t.me/' + LINK_BOT_USERNAME + '?start=' + productId;

  try {
    const posted = await ctx.telegram.copyMessage(
      channel.chatId,
      state.data.storageChatId,
      state.data.storageMessageId,
      {
        caption,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '📥 Download', url: downloadUrl }]]
        }
      }
    );

    db.insert('products', {
      id: productId,
      name: state.data.name,
      description: state.data.description,
      fileType: state.data.fileType,
      fileName: state.data.fileName,
      fileId: state.data.fileId,
      fileSize: state.data.fileSize,
      storageChatId: state.data.storageChatId,
      storageMessageId: state.data.storageMessageId,
      showcaseChannelId: channel.chatId,
      showcaseMessageId: posted.message_id,
      autoDeleteMinutes: state.data.autoDeleteMinutes || null,
      requiredChannels: [],
      status: 'active',
      createdBy: ctx.from.id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    wizardState.delete(ctx.from.id);

    return ctx.editMessageText(
      '✅ Product Created & Posted!\n\n' +
      'Name: ' + state.data.name + '\n' +
      'ID: ' + productId + '\n' +
      'Channel: ' + (channel.title || channel.chatId) + '\n' +
      'Auto-delete: ' + (state.data.autoDeleteMinutes || 'Default') + ' min\n\n' +
      'Use /products to view.'
    );
  } catch (err) {
    console.error('[managerBot] post error:', err.message);
    return ctx.reply('❌ Post failed: ' + err.message);
  }
}

function buildBot() {
  const b = new Telegraf(TOKEN);

  b.start(ownerOnly, (ctx) => ctx.reply(
    '👋 <b>Welcome, Owner!</b>\n\n' +
    '<b>Manager Commands:</b>\n' +
    '/addshowcase — Add showcase channel\n' +
    '/listshowcase — List showcase channels\n' +
    '/removeshowcase &lt;id&gt; — Remove showcase\n\n' +
    '/addchannel — Add required-join channel\n' +
    '/listchannels — List required channels\n' +
    '/removechannel &lt;id&gt; — Remove required\n\n' +
    '/addproduct — Upload &amp; post product\n' +
    '/products — List products\n' +
    '/settime &lt;min&gt; — Global auto-delete time\n' +
    '/stats — Platform stats\n' +
    '/ping — Health check',
    { parse_mode: 'HTML' }
  ));

  b.help(ownerOnly, (ctx) => ctx.reply('Use /start to see all commands.'));

  b.command('ping', ownerOnly, (ctx) => ctx.reply('🏓 Pong! Owner verified. Bot alive.'));

  b.command('stats', ownerOnly, (ctx) => {
    const d = db.getDB();
    return ctx.reply(
      '<b>📊 Stats</b>\n' +
      'Products: ' + d.products.length + '\n' +
      'Showcase Channels: ' + d.showcaseChannels.length + '\n' +
      'Required Channels: ' + d.channels.length + '\n' +
      'Global auto-delete: ' + (d.settings.autoDeleteMinutes || 5) + ' min',
      { parse_mode: 'HTML' }
    );
  });

  // ---------- SHOWCASE ----------
  b.command('addshowcase', ownerOnly, (ctx) => {
    wizardState.set(ctx.from.id, { step: 'addshowcase', data: {} });
    return ctx.reply(
      '📢 <b>Add Showcase Channel</b>\n\n' +
      'Send channel ID (e.g. -1001234567890) or @username.\n\n' +
      '⚠️ Make <b>@missvibebot_bot</b> ADMIN there with Post Messages.\n\n' +
      '/cancel to abort.',
      { parse_mode: 'HTML' }
    );
  });

  b.command('listshowcase', ownerOnly, (ctx) => {
    const list = db.getCollection('showcaseChannels');
    if (!list.length) return ctx.reply('No showcase channels. Use /addshowcase.');
    return ctx.reply(
      '<b>📢 Showcase Channels</b>\n\n' +
      list.map((c, i) => (i + 1) + '. ' + esc(c.title) + ' — <code>' + c.chatId + '</code>').join('\n'),
      { parse_mode: 'HTML' }
    );
  });

  b.command('removeshowcase', ownerOnly, (ctx) => {
    const arg = ctx.message.text.split(' ')[1];
    if (!arg) return ctx.reply('Usage: /removeshowcase <chatId>');
    const n = db.remove('showcaseChannels', c => String(c.chatId) === String(arg));
    return ctx.reply(n ? '✅ Removed.' : '❌ Not found.');
  });

  // ---------- REQUIRED CHANNELS ----------
  b.command('addchannel', ownerOnly, (ctx) => {
    wizardState.set(ctx.from.id, { step: 'addchannel', data: {} });
    return ctx.reply(
      '📡 <b>Add Required-Join Channel</b>\n\n' +
      'Send channel ID (e.g. -1001234567890) or @username.\n\n' +
      '⚠️ Add <b>@DirectDeliveryLinkBot</b> and/or <b>@DirectDeliveryFileBot</b>\n' +
      'as ADMIN in that channel (needed for membership check).\n\n' +
      '/cancel to abort.',
      { parse_mode: 'HTML' }
    );
  });

  b.command('listchannels', ownerOnly, (ctx) => {
    const list = db.getCollection('channels');
    if (!list.length) return ctx.reply('No required channels. Use /addchannel.');
    return ctx.reply(
      '<b>📡 Required Channels</b>\n\n' +
      list.map((c, i) => (i + 1) + '. ' + esc(c.title) + ' — <code>' + c.chatId + '</code> [' + (c.type || 'link') + ']').join('\n'),
      { parse_mode: 'HTML' }
    );
  });

  b.command('removechannel', ownerOnly, (ctx) => {
    const arg = ctx.message.text.split(' ')[1];
    if (!arg) return ctx.reply('Usage: /removechannel <chatId>');
    const n = db.remove('channels', c => String(c.chatId) === String(arg));
    return ctx.reply(n ? '✅ Removed.' : '❌ Not found.');
  });

  // ---------- SET TIME ----------
  b.command('settime', ownerOnly, (ctx) => {
    const arg = ctx.message.text.split(' ')[1];
    const d = db.getDB();
    if (!arg) {
      return ctx.reply(
        '⏱ Global auto-delete: ' + (d.settings.autoDeleteMinutes || 5) + ' min\n\n' +
        'Usage: /settime <minutes>\n' +
        'Example: /settime 5  |  /settime 60  |  /settime 300'
      );
    }
    const min = parseInt(arg, 10);
    if (isNaN(min) || min < 1 || min > 1440) return ctx.reply('❌ Enter 1–1440 minutes.');
    d.settings.autoDeleteMinutes = min;
    db.save();
    return ctx.reply('✅ Global auto-delete set to ' + min + ' minutes.');
  });

  // ---------- PRODUCTS ----------
  b.command('products', ownerOnly, (ctx) => {
    const list = db.getCollection('products');
    if (!list.length) return ctx.reply('No products. Use /addproduct.');
    return ctx.reply(
      '<b>📦 Products (' + list.length + ')</b>\n\n' +
      list.map((p, i) =>
        (i + 1) + '. <b>' + esc(p.name) + '</b>\n' +
        '   ID: <code>' + p.id + '</code>\n' +
        '   Type: ' + p.fileType + '\n' +
        '   Delete: ' + (p.autoDeleteMinutes || 'default') + ' min'
      ).join('\n\n'),
      { parse_mode: 'HTML' }
    );
  });

  b.command('addproduct', ownerOnly, (ctx) => {
    if (!db.getCollection('showcaseChannels').length) {
      return ctx.reply('⚠️ Add a showcase channel first: /addshowcase');
    }
    wizardState.set(ctx.from.id, { step: 'name', data: {} });
    return ctx.reply(
      '📦 <b>Add Product</b>\n\n' +
      'Step 1/5: Send product <b>NAME</b>.\n\n' +
      '/cancel to abort.',
      { parse_mode: 'HTML' }
    );
  });

  b.command('cancel', ownerOnly, (ctx) => {
    if (wizardState.has(ctx.from.id)) {
      wizardState.delete(ctx.from.id);
      return ctx.reply('❌ Cancelled.');
    }
    return ctx.reply('Nothing to cancel.');
  });

  // ---------- CALLBACKS ----------
  b.action(/^dtime_(\d+)$/, ownerOnly, async (ctx) => {
    const min = parseInt(ctx.match[1], 10);
    const state = wizardState.get(ctx.from.id);
    if (!state || state.step !== 'delete_time') return ctx.answerCbQuery('Not in wizard');

    state.data.autoDeleteMinutes = min > 0 ? min : null;
    state.step = 'showcase_channel';

    const channels = db.getCollection('showcaseChannels');
    const buttons = channels.map(c => [{ text: '📢 ' + (c.title || c.chatId), callback_data: 'shc_' + c.chatId }]);

    await ctx.answerCbQuery();
    return ctx.editMessageText(
      '✅ Auto-delete: ' + (min > 0 ? min + ' min' : 'Default') + '\n\n' +
      'Step 5/5: Select showcase channel:',
      { reply_markup: { inline_keyboard: buttons } }
    );
  });

  b.action(/^chtype_(link|file|both)$/, ownerOnly, async (ctx) => {
    const type = ctx.match[1];
    const state = wizardState.get(ctx.from.id);
    if (!state || state.step !== 'addchannel_type') return ctx.answerCbQuery('Not in wizard');

    db.insert('channels', {
      id: 'ch_' + Date.now(),
      chatId: state.data.chatId,
      title: state.data.title,
      username: state.data.username || null,
      type,
      addedBy: ctx.from.id,
      addedAt: new Date().toISOString()
    });

    wizardState.delete(ctx.from.id);
    await ctx.answerCbQuery();
    return ctx.editMessageText(
      '✅ Channel added!\n\n' +
      'Title: ' + state.data.title + '\n' +
      'ID: ' + state.data.chatId + '\n' +
      'Type: ' + type
    );
  });

  b.action(/^shc_(.+)$/, ownerOnly, async (ctx) => {
    const chatId = ctx.match[1];
    const state = wizardState.get(ctx.from.id);
    if (!state || state.step !== 'showcase_channel') return ctx.answerCbQuery('Not in wizard');

    const channel = db.getCollection('showcaseChannels').find(c => String(c.chatId) === chatId);
    if (!channel) return ctx.answerCbQuery('Channel not found');

    await ctx.answerCbQuery('Posting...');
    return finalizePost(ctx, state, channel);
  });

  // ---------- FILE HANDLERS ----------
  b.on('document', ownerOnly, async (ctx) => {
    const state = wizardState.get(ctx.from.id);
    if (!state || state.step !== 'file') return ctx.reply('Not expecting a file.');
    await handleFileUpload(ctx, state, 'document');
  });

  b.on('video', ownerOnly, async (ctx) => {
    const state = wizardState.get(ctx.from.id);
    if (!state || state.step !== 'file') return ctx.reply('Not expecting a file.');
    await handleFileUpload(ctx, state, 'video');
  });

  // ---------- TEXT HANDLER ----------
  b.on('text', ownerOnly, async (ctx) => {
    const state = wizardState.get(ctx.from.id);
    if (!state) return ctx.reply('Unknown command. Try /start');

    const text = ctx.message.text;

    if (state.step === 'name') {
      if (text.length < 2 || text.length > 200) return ctx.reply('❌ Name 2–200 chars.');
      state.data.name = text;
      state.step = 'description';
      return ctx.reply('✅ Name saved.\n\nStep 2/5: Send <b>DESCRIPTION</b>.', { parse_mode: 'HTML' });
    }

    if (state.step === 'description') {
      if (text.length < 2 || text.length > 2000) return ctx.reply('❌ Description 2–2000 chars.');
      state.data.description = text;
      state.step = 'file';
      return ctx.reply('✅ Description saved.\n\nStep 3/5: Send the <b>FILE</b> (document or video).', { parse_mode: 'HTML' });
    }

    if (state.step === 'addshowcase') {
      try {
        const chat = await ctx.telegram.getChat(text.trim());
        const me = await ctx.telegram.getMe();
        const member = await ctx.telegram.getChatMember(chat.id, me.id);
        if (!['administrator', 'creator'].includes(member.status)) {
          return ctx.reply('❌ Bot is not admin in that channel. Add @missvibebot_bot as admin with Post Messages.');
        }
        const exists = db.getCollection('showcaseChannels').find(c => String(c.chatId) === String(chat.id));
        if (exists) { wizardState.delete(ctx.from.id); return ctx.reply('⚠️ Already added.'); }

        db.insert('showcaseChannels', {
          id: 'sc_' + Date.now(),
          chatId: chat.id,
          title: chat.title || 'Untitled',
          username: chat.username || null,
          addedBy: ctx.from.id,
          addedAt: new Date().toISOString()
        });
        wizardState.delete(ctx.from.id);
        return ctx.reply('✅ Showcase added!\n\n' + (chat.title || '') + '\nID: ' + chat.id);
      } catch (err) {
        return ctx.reply('❌ Failed: ' + err.message);
      }
    }

    if (state.step === 'addchannel') {
      try {
        const chat = await ctx.telegram.getChat(text.trim());
        state.data.chatId = chat.id;
        state.data.title = chat.title || chat.username || String(chat.id);
        state.data.username = chat.username || null;
        state.step = 'addchannel_type';
        return ctx.reply(
          'Channel: <b>' + esc(state.data.title) + '</b>\nID: <code>' + chat.id + '</code>\n\n' +
          'Where should users join this channel?',
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '🔗 Link Bot', callback_data: 'chtype_link' }],
                [{ text: '📁 File Bot', callback_data: 'chtype_file' }],
                [{ text: '🔗📁 Both', callback_data: 'chtype_both' }]
              ]
            }
          }
        );
      } catch (err) {
        return ctx.reply('❌ Channel not found: ' + err.message);
      }
    }

    if (state.step === 'delete_time' || state.step === 'showcase_channel' || state.step === 'addchannel_type') {
      return ctx.reply('Please use the buttons above.');
    }

    return ctx.reply('Unknown input. /cancel to abort.');
  });

  b.catch((err, ctx) => {
    console.error('[managerBot] Error:', err.message);
    if (ctx && ctx.reply) ctx.reply('⚠️ Error. Try again.').catch(() => {});
  });

  return b;
}

function start() {
  if (!TOKEN) { console.warn('[managerBot] TOKEN missing'); return false; }
  if (started) return true;
  try {
    bot = buildBot();
    launchWithRetry(bot, 'managerBot');
    started = true;
    console.log('[managerBot] ✅ Started. LINK_BOT_USERNAME=' + LINK_BOT_USERNAME);
    return true;
  } catch (err) {
    console.error('[managerBot] Launch failed:', err.message);
    return false;
  }
}
function stop() {
  if (bot && started) { try { bot.stop('shutdown'); } catch (e) {} started = false; }
}

module.exports = { start, stop, isEnabled: () => !!TOKEN };
