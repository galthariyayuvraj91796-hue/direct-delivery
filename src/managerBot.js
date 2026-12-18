/**
 * DirectDelivery — Main Admin Bot (@missvibebot_bot)
 * Phase 3.5: Showcase channels + auto-post
 * All prompts use HTML mode (underscore-safe)
 */

const { Telegraf } = require('telegraf');
const { launchWithRetry } = require('./botLauncher');
const db = require('./database');

const TOKEN = process.env.MANAGER_BOT_TOKEN;
const OWNER_ID = parseInt(process.env.OWNER_TELEGRAM_ID || '0', 10);
const LINK_BOT_USERNAME = process.env.LINK_BOT_USERNAME || process.env.DIRECTUNLOCK_BOT_USERNAME || 'your_link_bot_here';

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
function escapeHtml(t) {
  return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function handleFileUpload(ctx, state, fileType) {
  try {
    const storageChatId = process.env.STORAGE_CHANNEL_ID;
    if (!storageChatId) return ctx.reply('❌ STORAGE_CHANNEL_ID not configured');
    const copied = await ctx.telegram.copyMessage(
      storageChatId, ctx.chat.id, ctx.message.message_id
    );
    const fileObj = fileType === 'document' ? ctx.message.document : ctx.message.video;
    state.data.fileType = fileType;
    state.data.fileName = fileObj.file_name || (fileType + '_' + Date.now());
    state.data.fileId = fileObj.file_id;
    state.data.fileSize = fileObj.file_size || 0;
    state.data.storageChatId = storageChatId;
    state.data.storageMessageId = copied.message_id;

    const showcaseChannels = db.getCollection('showcaseChannels');
    if (showcaseChannels.length === 0) {
      wizardState.delete(ctx.from.id);
      return ctx.reply('⚠️ No showcase channels configured.\n\nUse /addshowcase first.');
    }

    state.step = 'showcase_channel';
    const buttons = showcaseChannels.map(c => [{
      text: '📢 ' + (c.title || c.chatId),
      callback_data: 'shc_' + c.chatId
    }]);
    return ctx.reply(
      '✅ File saved.\n\n' +
      'File: ' + state.data.fileName + '\n' +
      'Size: ' + (state.data.fileSize / 1024).toFixed(1) + ' KB\n\n' +
      'Step 4/4: Select showcase channel:',
      { reply_markup: { inline_keyboard: buttons } }
    );
  } catch (err) {
    console.error('[addproduct] upload error:', err.message);
    return ctx.reply('❌ Failed to save file.\n\n' + err.message + '\n\nMake sure bot is admin in storage channel.');
  }
}

function buildBot() {
  const b = new Telegraf(TOKEN);

  b.start((ctx) => {
    if (isOwner(ctx)) {
      return ctx.reply(
        '👋 <b>Welcome, Owner!</b>\n\n' +
        '<b>Core commands:</b>\n' +
        '/help — All commands\n' +
        '/ping — Owner check\n' +
        '/stats — Statistics\n' +
        '/addshowcase — Add showcase channel\n' +
        '/listshowcase — List showcase channels\n' +
        '/addproduct — Add new product\n' +
        '/products — List products\n' +
        '/listchannels — Required-join channels',
        { parse_mode: 'HTML' }
      );
    }
    return ctx.reply('This bot is for the DirectDelivery platform owner only.');
  });

  b.help(ownerOnly, (ctx) => ctx.reply(
    '<b>Main Admin Bot</b>\n\n' +
    '<b>Showcase</b>\n/addshowcase — Add\n/listshowcase — List\n/removeshowcase &lt;id&gt; — Remove\n\n' +
    '<b>Products</b>\n/addproduct — Add\n/products — List\n\n' +
    '<b>Platform</b>\n/stats\n/ping',
    { parse_mode: 'HTML' }
  ));

  b.command('ping', ownerOnly, (ctx) => ctx.reply('🏓 Pong! Owner verified.'));

  b.command('stats', ownerOnly, (ctx) => {
    const d = db.getDB();
    return ctx.reply(
      '<b>📊 Statistics</b>\n\n' +
      'Products: ' + d.products.length + '\n' +
      'Showcase Channels: ' + d.showcaseChannels.length + '\n' +
      'Required-Join Channels: ' + d.channels.length + '\n' +
      'Publishers: ' + d.publishers.length + '\n' +
      'Users: ' + d.users.length + '\n' +
      'Short Links: ' + d.shortLinks.length,
      { parse_mode: 'HTML' }
    );
  });

  b.command('products', ownerOnly, (ctx) => {
    const d = db.getDB();
    if (!d.products.length) return ctx.reply('📦 No products. Use /addproduct.');
    const list = d.products.map((p, i) =>
      (i + 1) + '. <b>' + escapeHtml(p.name || 'Untitled') + '</b>\n' +
      '   ID: <code>' + p.id + '</code>\n' +
      '   Type: ' + (p.fileType || '?') + '\n' +
      '   Showcase: <code>' + (p.showcaseChannelId || 'none') + '</code>'
    ).join('\n\n');
    return ctx.reply('<b>📦 Products (' + d.products.length + ')</b>\n\n' + list, { parse_mode: 'HTML' });
  });

  // ---- Showcase Channel Commands ----
  b.command('addshowcase', ownerOnly, (ctx) => {
    wizardState.set(ctx.from.id, { step: 'addshowcase', data: {} });
    return ctx.reply(
      '📢 <b>Add Showcase Channel</b>\n\n' +
      'Send channel ID (e.g. -1001234567890) or @username.\n\n' +
      '⚠️ Make <b>@missvibebot_bot</b> ADMIN in that channel\n' +
      '   with Post Messages permission.\n\n' +
      '/cancel to abort.',
      { parse_mode: 'HTML' }
    );
  });

  b.command('listshowcase', ownerOnly, (ctx) => {
    const channels = db.getCollection('showcaseChannels');
    if (!channels.length) return ctx.reply('📢 No showcase channels. Use /addshowcase.');
    const list = channels.map((c, i) =>
      (i + 1) + '. ' + escapeHtml(c.title || 'Untitled') + ' — <code>' + c.chatId + '</code>'
    ).join('\n');
    return ctx.reply('📢 <b>Showcase Channels</b>\n\n' + list, { parse_mode: 'HTML' });
  });

  b.command('removeshowcase', ownerOnly, (ctx) => {
    const args = ctx.message.text.split(' ').slice(1);
    if (!args.length) return ctx.reply('Usage: /removeshowcase <chatId>');
    const removed = db.remove('showcaseChannels', c => String(c.chatId) === args[0]);
    return ctx.reply(removed ? '✅ Removed: ' + args[0] : '❌ Not found');
  });

  b.command('addchannel', ownerOnly, (ctx) => {
    wizardState.set(ctx.from.id, { step: 'addchannel', data: {} });
    return ctx.reply(
      '📡 <b>Add Required-Join Channel</b>\n\n' +
      'Send channel ID (e.g. -1001234567890) or @username.\n\n' +
      '⚠️ Make sure Link Bot / File Bot is ADMIN in that channel\n' +
      '   (needed to verify membership).\n\n' +
      '/cancel to abort.',
      { parse_mode: 'HTML' }
    );
  });

  // Channel type selection callback
  b.action(/^chtype_(.+)$/, ownerOnly, async (ctx) => {
    const type = ctx.match[1]; // link | file | both
    const state = wizardState.get(ctx.from.id);
    if (!state || state.step !== 'addchannel_type') {
      return ctx.answerCbQuery('Not in wizard');
    }
    try {
      const { chat, chatId, title, username } = state.data;
      const exists = db.getCollection('channels').find(x => String(x.chatId) === String(chatId) && x.type === type);
      if (exists) {
        await ctx.answerCbQuery();
        wizardState.delete(ctx.from.id);
        return ctx.editMessageText('⚠️ This channel already added for that type.');
      }
      db.insert('channels', {
        id: 'ch_' + Date.now(),
        chatId,
        title,
        username: username || null,
        type,
        addedBy: ctx.from.id,
        addedAt: new Date().toISOString()
      });
      await ctx.answerCbQuery();
      wizardState.delete(ctx.from.id);
      const typeLabel = type === 'link' ? 'Link Bot' : type === 'file' ? 'File Bot' : 'Both (Link + File)';
      return ctx.editMessageText(
        '✅ Channel added!\n\n' +
        'Title: ' + title + '\n' +
        'ID: ' + chatId + '\n' +
        'Used in: ' + typeLabel
      );
    } catch (err) {
      return ctx.answerCbQuery('Error: ' + err.message);
    }
  });

  b.command('listchannels', ownerOnly, (ctx) => {
    const d = db.getDB();
    if (!d.channels.length) return ctx.reply('📡 No required-join channels yet.');
    const list = d.channels.map((c, i) =>
      (i + 1) + '. ' + escapeHtml(c.title || 'Untitled') + ' — <code>' + c.chatId + '</code> [' + (c.type || 'link') + ']'
    ).join('\n');
    return ctx.reply('📡 <b>Required-Join Channels</b>\n\n' + list, { parse_mode: 'HTML' });
  });

  // ---- Add Product Wizard ----
  b.command('addproduct', ownerOnly, (ctx) => {
    const showcaseChannels = db.getCollection('showcaseChannels');
    if (showcaseChannels.length === 0) {
      return ctx.reply('⚠️ No showcase channels.\n\nFirst add:\n/addshowcase');
    }
    wizardState.set(ctx.from.id, { step: 'name', data: {} });
    return ctx.reply(
      '📦 <b>Add Product Wizard</b>\n\n' +
      'Step 1/4: Send <b>NAME</b>\n\n' +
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

  // ---- Showcase Channel Select Callback ----
  b.action(/^shc_(.+)$/, ownerOnly, async (ctx) => {
    const chatId = ctx.match[1];
    const state = wizardState.get(ctx.from.id);
    if (!state || state.step !== 'showcase_channel') {
      return ctx.answerCbQuery('Not in wizard');
    }
    const channel = db.getCollection('showcaseChannels').find(c => String(c.chatId) === chatId);
    if (!channel) return ctx.answerCbQuery('Channel not found');

    await ctx.answerCbQuery('Posting...');

    const productId = 'prod_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const caption = '<b>' + escapeHtml(state.data.name) + '</b>\n\n' + escapeHtml(state.data.description);
    const downloadUrl = 'https://t.me/' + LINK_BOT_USERNAME + '?start=' + productId;
    const replyMarkup = {
      inline_keyboard: [[{ text: '📥 Download', url: downloadUrl }]]
    };

    try {
      const posted = await ctx.telegram.copyMessage(
        channel.chatId,
        state.data.storageChatId,
        state.data.storageMessageId,
        { caption, parse_mode: 'HTML', reply_markup: replyMarkup }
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
        'Posted to: ' + (channel.title || channel.chatId) + '\n\n' +
        'Use /products to view.'
      );
    } catch (err) {
      console.error('[showcase post] error:', err.message);
      return ctx.reply('❌ Failed to post: ' + err.message);
    }
  });

  // ---- File Handlers ----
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

  // ---- Text Handler ----
  b.on('text', ownerOnly, async (ctx) => {
    const state = wizardState.get(ctx.from.id);
    if (!state) return ctx.reply('Unknown command. Try /help.');
    const text = ctx.message.text;

    if (state.step === 'name') {
      if (text.length < 2 || text.length > 200) return ctx.reply('❌ 2-200 chars.');
      state.data.name = text;
      state.step = 'description';
      return ctx.reply('✅ Name saved.\n\nStep 2/4: Send <b>DESCRIPTION</b>.', { parse_mode: 'HTML' });
    }

    if (state.step === 'description') {
      if (text.length < 2 || text.length > 2000) return ctx.reply('❌ 2-2000 chars.');
      state.data.description = text;
      state.step = 'file';
      return ctx.reply('✅ Description saved.\n\nStep 3/4: Send <b>FILE</b> (document or video).', { parse_mode: 'HTML' });
    }

    if (state.step === 'addchannel') {
      const chatId = text.trim();
      try {
        const chat = await ctx.telegram.getChat(chatId);
        state.data.chat = chat;
        state.data.chatId = chat.id;
        state.data.title = chat.title || chat.username || String(chat.id);
        state.data.username = chat.username || null;
        state.step = 'addchannel_type';
        return ctx.reply(
          'Channel found: <b>' + state.data.title + '</b>\n' +
          'ID: <code>' + state.data.chatId + '</code>\n\n' +
          'Where should this channel be required?',
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '🔗 Link Bot', callback_data: 'chtype_link' }],
                [{ text: '📁 File Bot', callback_data: 'chtype_file' }],
                [{ text: '🔗📁 Both (Link + File)', callback_data: 'chtype_both' }]
              ]
            }
          }
        );
      } catch (err) {
        return ctx.reply('❌ Failed: ' + err.message + '\n\nCheck ID and bot admin access.');
      }
    }

    if (state.step === 'addshowcase') {
      const chatId = text.trim();
      try {
        const chat = await ctx.telegram.getChat(chatId);
        const me = await ctx.telegram.getMe();
        const member = await ctx.telegram.getChatMember(chat.id, me.id);

        if (member.status !== 'administrator' && member.status !== 'creator') {
          return ctx.reply(
            '❌ Bot is NOT admin in that channel.\n\n' +
            'Steps:\n' +
            '1. Open channel → Manage → Administrators\n' +
            '2. Add @missvibebot_bot\n' +
            '3. Enable "Post Messages"\n' +
            '4. Send channel ID again.'
          );
        }

        const exists = db.getCollection('showcaseChannels').find(c => String(c.chatId) === String(chat.id));
        if (exists) {
          wizardState.delete(ctx.from.id);
          return ctx.reply('⚠️ Already added.');
        }

        db.insert('showcaseChannels', {
          id: 'sc_' + Date.now(),
          chatId: chat.id,
          title: chat.title || 'Untitled',
          username: chat.username || null,
          type: chat.type,
          addedBy: ctx.from.id,
          addedAt: new Date().toISOString()
        });
        wizardState.delete(ctx.from.id);
        return ctx.reply(
          '✅ Showcase channel added!\n\n' +
          'Title: ' + (chat.title || 'Untitled') + '\n' +
          'ID: ' + chat.id
        );
      } catch (err) {
        return ctx.reply('❌ Failed: ' + err.message + '\n\nCheck ID is correct and bot has access.');
      }
    }

    if (state.step === 'showcase_channel') {
      return ctx.reply('Please select a channel using the buttons above.');
    }

    return ctx.reply('Unknown input.');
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
module.exports = { start, stop, isEnabled: () => !!TOKEN, isOwner };
