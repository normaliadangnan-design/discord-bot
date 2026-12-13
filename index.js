require('dotenv').config();
const fs = require('fs');
const path = require('path');
const {
  Client, GatewayIntentBits, Events, SlashCommandBuilder,
  PermissionFlagsBits, MessageFlags, ActivityType, InteractionContextType,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, ComponentType, AttachmentBuilder,
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize, MediaGalleryBuilder,
  SectionBuilder, ThumbnailBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle
} = require('discord.js');

// Canvas is optional. Without it, the welcome message uses the avatar instead of an image card.
let canvasLib = null;
try {
  canvasLib = require('@napi-rs/canvas');
} catch {
  console.warn('No @napi-rs/canvas found. Run: npm i @napi-rs/canvas (for welcome cards)');
}

const SHOP = require('./shop-config');

/* ========== Custom emojis (Application Emojis of the bot) ==========
   On startup (and every 10 minutes) the bot fetches your Application Emojis
   (Developer Portal -> your app -> Emojis) and uses them by NAME.
   If an emoji is missing there, a normal unicode emoji is used instead,
   so you never see broken text like <:heart:123> in messages.

   Emoji names the bot looks for:
   arrow, star, angry, announce, lock, gcash, warning, world, verify, dollarsign, weed */
const EMOJI_IDS = {          // fallback IDs, only used if the emoji list cannot be fetched
  arrow: '1581502155947245779', star: '1578283769192775690', angry: '1577894226195128330',
  announce: '1577893959580254319', lock: '1577893646785712128', gcash: '1576823961868705936',
  warning: '1576823034252361860', world: '1576791994481639504', verify: '1576791687395676220',
  dollarsign: '1576790349190529094', weed: '1576790166385852597'
};
const EMOJI_UNICODE = {      // used when an emoji is not uploaded to the application
  arrow: '➤', star: '⭐', angry: '😡', announce: '📢', lock: '🔒', gcash: '💙',
  warning: '🚨', world: '🌐', verify: '✅', dollarsign: '💵', weed: '🌿'
};
const E = {};
for (const [name, unicode] of Object.entries(EMOJI_UNICODE)) {
  E[name] = EMOJI_IDS[name] ? `<:${name}:${EMOJI_IDS[name]}>` : unicode;
}

// Aliases used by other parts of the code and by shop-config
const ALIASES = { arrow: 'arrow', money: 'dollarsign', title: 'weed', gcash: 'gcash', warning: 'warning', verify: 'verify', world: 'world' };
SHOP.emojis = SHOP.emojis ?? {};
for (const [key, name] of Object.entries(ALIASES)) {
  Object.defineProperty(SHOP.emojis, key, { get: () => E[name], enumerable: true, configurable: true });
}
// :heart: now points to the weed emoji (used for all titles)
Object.defineProperty(E, 'heart', { get: () => E.weed, enumerable: true, configurable: true });
const fill = text => text.replace(/\{(\w+)\}/g, (_, key) => E[key] ?? '');

async function loadEmojis(app) {
  try {
    const list = await app.emojis.fetch();
    const missing = [];
    for (const name of Object.keys(EMOJI_UNICODE)) {
      const found = list.find(e => e.name === name);
      if (found) E[name] = found.toString();
      else {
        E[name] = EMOJI_UNICODE[name]; // never keep a stale ID that Discord cannot render
        missing.push(name);
      }
    }
    if (missing.length) {
      console.warn(`Missing Application Emojis (using unicode instead): ${missing.join(', ')}. Upload them with these exact names.`);
    }
  } catch (err) {
    console.warn('Could not fetch emoji list, using fallback IDs:', err.message);
  }
}

const { DISCORD_TOKEN, WELCOME_CHANNEL_ID, VOUCH_CHANNEL_ID, CUSTOMER_ROLE_ID, VERIFIED_ROLE_ID } = process.env;
if (!DISCORD_TOKEN) {
  console.error('No DISCORD_TOKEN found in environment variables');
  process.exit(1);
}

// GuildMembers (privileged) is only needed for the welcome event
const intents = [GatewayIntentBits.Guilds];
if (WELCOME_CHANNEL_ID) intents.push(GatewayIntentBits.GuildMembers);
const client = new Client({ intents });

/* ========== Helpers ========== */
const SPEED = 300; // animation speed in ms (lower = faster)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Card = simple description of a message. It is turned into a Components V2
// container (no color strip) with a title, dividers, sections and a footer.
class Card {
  constructor(title, text) {
    this.title = title;
    this.text = text;
    this.sections = [];
    this.image = null;
    this.thumb = null;
    this.stamp = false;
  }
  addSection(text) { if (text) this.sections.push(text); return this; }
  setImage(url) { this.image = url; return this; }
  setThumbnail(url) { this.thumb = url; return this; }
  setTimestamp() { this.stamp = true; return this; }
}

const embed = (title, text) => new Card(title, text);
const success = (title, text) => embed(title, text);
const fail = text => embed(`${E.angry} Action Failed`, text);
const notice = (title, text) => embed(title, text);
const bar = percent => {
  const filled = Math.round(percent / 10);
  return '▰'.repeat(filled) + '▱'.repeat(10 - filled);
};

const divider = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const textBlock = content => new TextDisplayBuilder().setContent(content);

// Card -> ContainerBuilder
// dressed = false is used for animation frames (compact, no footer)
const toContainer = (card, dressed = true, row = null) => {
  const box = new ContainerBuilder();
  // Components V2 allows 4000 characters of text per message in total
  let budget = 3800;
  const take = content => {
    const out = content.length > budget ? `${content.slice(0, Math.max(budget - 1, 0))}…` : content;
    budget -= out.length;
    return out;
  };
  const add = content => {
    const clipped = take(content);
    if (clipped.trim()) box.addTextDisplayComponents(textBlock(clipped));
  };

  const title = card.title ? `### ${card.title}` : '';
  const hasBody = Boolean(card.text) || card.sections.length > 0;

  if (card.thumb) {
    const body = [title, card.text].filter(Boolean).join('\n') || '\u200b';
    box.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(textBlock(take(body)))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(card.thumb)));
  } else if (!dressed) {
    add([title, card.text].filter(Boolean).join('\n') || '\u200b');
  } else {
    if (title) add(title);
    if (title && hasBody) box.addSeparatorComponents(divider());
    if (card.text) add(card.text);
  }

  // Many sections would hit the 40-component limit, so group them if needed
  const per = Math.max(1, Math.ceil(card.sections.length / 12));
  const groups = [];
  for (let n = 0; n < card.sections.length; n += per) groups.push(card.sections.slice(n, n + per).join('\n\n'));
  for (const group of groups) {
    box.addSeparatorComponents(divider());
    add(group);
  }

  if (card.image) {
    box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems({ media: { url: card.image } }));
  }
  if (row) box.addActionRowComponents(row);

  if (dressed) {
    const stamp = card.stamp ? ` • <t:${Math.floor(Date.now() / 1000)}:f>` : '';
    box.addSeparatorComponents(divider());
    box.addTextDisplayComponents(textBlock(`-# ${E.verify} ${SHOP.name} • Premium Services${stamp}`));
  }
  return box;
};

// Animation: edits a message one frame at a time.
// "final" can be a Card, an object { card, row } (row = button row), or a function returning either.
async function animate(i, frames, final, delay = SPEED, ephemeral = false) {
  const flags = MessageFlags.IsComponentsV2 | (ephemeral ? MessageFlags.Ephemeral : 0);
  await i.reply({ components: [toContainer(frames[0], false)], flags });
  for (const frame of frames.slice(1)) {
    await sleep(delay);
    await i.editReply({ components: [toContainer(frame, false)] });
  }
  await sleep(delay);
  const result = typeof final === 'function' ? await final() : final;
  const card = result instanceof Card ? result : result.card;
  const row = result instanceof Card ? null : result.row ?? null;
  await i.editReply({ components: [toContainer(card, true, row)] });
}

// Standard loading animation for most commands
const loadingFrames = label => [35, 80].map((p, n) =>
  embed(`${n === 0 ? E.warning : E.verify} ${label}${'.'.repeat(n + 1)}`, `\`${bar(p)}\` ${p}%`));
const deliver = (i, label, final, ephemeral = false) =>
  animate(i, loadingFrames(label), final, SPEED, ephemeral);

// Animated ephemeral error message
const warn = (i, text) => deliver(i, 'Checking', fail(text), true);

/* ========== Canvas card (welcome) ========== */
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t}…`;
}

async function drawCard({ avatarUrl, title, subtitle, footer, accent = '#c084fc' }) {
  const { createCanvas, loadImage } = canvasLib;
  const W = 1000;
  const H = 340;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#06030d');
  bg.addColorStop(0.55, '#170a33');
  bg.addColorStop(1, '#3b1a78');
  roundRect(ctx, 0, 0, W, H, 36);
  ctx.fillStyle = bg;
  ctx.fill();

  ctx.save();
  roundRect(ctx, 0, 0, W, H, 36);
  ctx.clip();

  // Soft glows
  const glowA = ctx.createRadialGradient(W - 120, 30, 10, W - 120, 30, 320);
  glowA.addColorStop(0, 'rgba(192,132,252,0.35)');
  glowA.addColorStop(1, 'rgba(192,132,252,0)');
  ctx.fillStyle = glowA;
  ctx.fillRect(0, 0, W, H);
  const glowB = ctx.createRadialGradient(120, H, 10, 120, H, 300);
  glowB.addColorStop(0, 'rgba(99,102,241,0.30)');
  glowB.addColorStop(1, 'rgba(99,102,241,0)');
  ctx.fillStyle = glowB;
  ctx.fillRect(0, 0, W, H);

  // Subtle diagonal lines
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  ctx.lineWidth = 2;
  for (let x = -H; x < W; x += 36) {
    ctx.beginPath();
    ctx.moveTo(x, H);
    ctx.lineTo(x + H, 0);
    ctx.stroke();
  }
  ctx.restore();

  // Border
  roundRect(ctx, 2, 2, W - 4, H - 4, 34);
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Avatar with glow ring
  const size = 210;
  const cx = 60 + size / 2;
  const cy = H / 2;
  ctx.save();
  ctx.shadowColor = accent;
  ctx.shadowBlur = 35;
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2 + 6, 0, Math.PI * 2);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  try {
    ctx.drawImage(await loadImage(avatarUrl), cx - size / 2, cy - size / 2, size, size);
  } catch {
    ctx.fillStyle = '#4b5563';
    ctx.fillRect(cx - size / 2, cy - size / 2, size, size);
  }
  ctx.restore();

  const ring = ctx.createLinearGradient(cx - size / 2, cy - size / 2, cx + size / 2, cy + size / 2);
  ring.addColorStop(0, '#f0abfc');
  ring.addColorStop(1, '#818cf8');
  ctx.lineWidth = 7;
  ctx.strokeStyle = ring;
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2 + 3, 0, Math.PI * 2);
  ctx.stroke();

  // Text
  const x = 330;
  const maxW = W - x - 50;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 56px sans-serif';
  ctx.fillText(fitText(ctx, title, maxW), x, 130);

  ctx.fillStyle = accent;
  ctx.font = '600 31px sans-serif';
  ctx.fillText(fitText(ctx, subtitle, maxW), x, 182);

  // Divider line
  const line = ctx.createLinearGradient(x, 0, x + maxW, 0);
  line.addColorStop(0, 'rgba(255,255,255,0.35)');
  line.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = line;
  ctx.fillRect(x, 205, maxW, 2);

  // Footer pill
  ctx.font = '25px sans-serif';
  const label = fitText(ctx, footer, maxW - 50);
  const pillW = ctx.measureText(label).width + 44;
  roundRect(ctx, x, 232, pillW, 50, 25);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fill();
  ctx.fillStyle = '#e9d5ff';
  ctx.fillText(label, x + 22, 266);
  return canvas.toBuffer('image/png');
}

const avatarOf = user => user.displayAvatarURL({ extension: 'png', size: 256 });

/* ========== Commands ========== */
const commands = new Map();

function add(name, description, run, build, permission) {
  const data = new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setContexts(InteractionContextType.Guild);
  if (build) build(data);
  if (permission) data.setDefaultMemberPermissions(permission);
  commands.set(name, { data, run, permission });
}

/* ----- General ----- */
add('help', 'List of available commands', async i => {
  const usable = [...commands.values()].filter(c => !c.permission || i.memberPermissions.has(c.permission));
  const line = c => `\`/${c.data.name}\` — ${c.data.description}`;
  const general = usable.filter(c => !c.permission);
  const staff = usable.filter(c => c.permission);
  await deliver(i, 'Loading menu', () => {
    const card = embed(`${E.arrow} Command Center`, 'Here is everything you can use.');
    card.addSection(`**${E.world} General**\n${general.map(line).join('\n')}`);
    if (staff.length) card.addSection(`**${E.lock} Staff & Moderation**\n${staff.map(line).join('\n')}`);
    return card;
  }, true);
});

add('ping', 'Check the bot\'s latency', async i => {
  const ping = client.ws.ping < 0 ? 'measuring...' : `${Math.round(client.ws.ping)}ms`;
  await deliver(i, 'Measuring', () => embed(`${E.verify} Pong!`, `${E.arrow} Latency: **${ping}**`));
});

add('avatar', 'Show a user\'s avatar', async i => {
  const user = i.options.getUser('user') ?? i.user;
  await deliver(i, 'Fetching avatar',
    () => embed(`${E.weed} Avatar — ${user.username}`).setImage(user.displayAvatarURL({ size: 1024 })));
}, c => c.addUserOption(o => o.setName('user').setDescription('Whose avatar to show')));

add('userinfo', 'Show info about a user', async i => {
  const user = i.options.getUser('user') ?? i.user;
  await deliver(i, 'Looking up user', async () => {
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    const lines = [
      `${E.arrow} **Username:** ${user.username}`,
      `${E.arrow} **ID:** \`${user.id}\``,
      `${E.arrow} **Account Created:** <t:${Math.floor(user.createdTimestamp / 1000)}:D>`
    ];
    if (member?.joinedTimestamp) lines.push(`${E.arrow} **Joined Server:** <t:${Math.floor(member.joinedTimestamp / 1000)}:D>`);
    return embed(`${E.world} User Info`, lines.join('\n')).setThumbnail(user.displayAvatarURL());
  });
}, c => c.addUserOption(o => o.setName('user').setDescription('Target user')));

add('serverinfo', 'Show server info', async i => {
  await deliver(i, 'Fetching server info', async () => {
    const g = await client.guilds.fetch({ guild: i.guildId, force: true });
    const card = embed(`${E.world} ${g.name}`, [
      `${E.arrow} **Members:** ${g.approximateMemberCount ?? g.memberCount}`,
      `${E.arrow} **Created:** <t:${Math.floor(g.createdTimestamp / 1000)}:D>`,
      `${E.arrow} **Boosts:** ${g.premiumSubscriptionCount ?? 0}`
    ].join('\n'));
    if (g.iconURL()) card.setThumbnail(g.iconURL({ size: 256 }));
    return card;
  });
});

/* ========== Shop data (orders and vouches) ========== */
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'shop.json');

function loadData() {
  const empty = { done: {}, credits: {}, vouches: {} };
  try {
    return { ...empty, ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) };
  } catch (err) {
    if (err.code === 'ENOENT') return empty;
    // Corrupted file: stop instead of overwriting it with blank data
    console.error(`Cannot read ${DATA_FILE}: ${err.message}\nFix or restore the file, then start the bot again.`);
    process.exit(1);
  }
}
const data = loadData();

function saveData() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(`${DATA_FILE}.tmp`, JSON.stringify(data, null, 2));
  fs.renameSync(`${DATA_FILE}.tmp`, DATA_FILE);
}

// Read the topic of a ticket channel (returns null if not a ticket)
function ticketInfo(channel) {
  const [tag, ownerId, staffId, type] = (channel?.topic ?? '').split(':');
  return tag === 'ticket' ? { ownerId, staffId, type } : null;
}
const isStaff = (i, ticket) => i.member.roles.cache.has(ticket.staffId) ||
  i.memberPermissions.has(PermissionFlagsBits.ManageChannels);

/* ========== Shop commands ========== */
// Extra products on top of the ones in shop-config.js
const EXTRA_PRODUCTS = [
  {
    name: 'GIVEAWAY BOT SETUP',
    description: 'Giveaway bot setup for your Discord server.',
    price: '₱150 (Basic Setup) • ₱250 (Custom Setup)'
  },
  {
    name: 'ANTI-NUKE / SECURITY BOT SETUP',
    description: 'Protect your Discord server from nuke attempts, raids, and unauthorized actions.',
    price: '₱99 (Basic) • ₱149 (Standard) • ₱249 (Premium)'
  },
  {
    name: 'BOT HOSTING SETUP',
    description: 'Keep your Discord bot online 24/7. Includes setup, auto-restart, and logs. Optional monthly hosting: ₱100 – ₱200 per bot.',
    price: '₱150 (Basic) • ₱300 (Standard) • ₱500 (Premium)'
  }
];

const allProducts = () => [...(SHOP.products ?? []), ...EXTRA_PRODUCTS];

add('products', 'View available products and prices', async i => {
  await deliver(i, 'Opening shop', () => {
    const card = embed(`${SHOP.emojis.title} ${SHOP.name} Products`,
      `${E.arrow} Browse our services below, then open a ticket to order!`);
    for (const p of allProducts()) {
      card.addSection(`${E.weed} **${p.name}**\n${p.description}\n${SHOP.emojis.money} **${p.price}**`);
    }
    return card;
  });
});

const SERVICES = [
  ['PROFILE WEBSITE', '₱350'],
  ['SERVER SETUP: BASIC', '₱150'],
  ['TICKET BOT SETUP', '₱200'],
  ['BUSINESS / PORTFOLIO WEBSITE', '₱300'],
  ['LOGO / BANNER', '₱50'],
  ['CUSTOM BOT', '₱300'],
  ['GIVEAWAY BOT SETUP', '₱150 (Basic) • ₱250 (Custom)'],
  ['ANTI-NUKE / SECURITY BOT SETUP', '₱99 (Basic) • ₱149 (Standard) • ₱249 (Premium)'],
  ['BOT HOSTING SETUP', '₱150 (Basic) • ₱300 (Standard) • ₱500 (Premium)']
];
const serviceList = () => SERVICES.map(([name, price]) =>
  `${E.weed} **${name}**\n${SHOP.emojis.money} Price: **${price}**`).join('\n\n');

add('price', 'View service prices', async i => {
  await deliver(i, 'Fetching prices', () => embed(`${SHOP.emojis.title} Price List`, serviceList())
    .addSection([
      `${SHOP.emojis.world} Hosting and domain fees are not included.`,
      `${SHOP.emojis.gcash} Payment via **GCash**`,
      `${SHOP.emojis.warning} Bayad lang inside a ticket!`
    ].join('\n')));
});

add('payment', 'Show payment methods (inside a ticket only)', async i => {
  if (!ticketInfo(i.channel)) return warn(i, 'This command can only be used inside a ticket.');
  if (!SHOP.payments?.length) return warn(i, 'No payment methods set up yet. Add them in shop-config.js.');
  await deliver(i, 'Fetching payment details', () => {
    const card = embed(`${SHOP.emojis.title} Payment Methods`, `${E.arrow} Choose a method and pay inside this ticket.`);
    for (const p of SHOP.payments) {
      card.addSection(`${/gcash/i.test(p.name) ? SHOP.emojis.gcash : SHOP.emojis.money} **${p.name}**\n${p.details}`);
    }
    card.addSection(`${SHOP.emojis.verify} Send a screenshot of your receipt here after paying. Wait for staff confirmation.`);
    return card;
  });
});

add('done', 'Mark an order as complete in this ticket (staff only)', async i => {
  const ticket = ticketInfo(i.channel);
  if (!ticket || ticket.type !== 'order') return warn(i, 'This command can only be used inside an order ticket.');
  if (!isStaff(i, ticket)) return warn(i, 'Only staff can use this command.');
  if (ticket.ownerId === i.user.id) return warn(i, 'You cannot mark your own order as done.');
  if (data.done[i.channelId]) return warn(i, 'This order is already marked as done.');
  const item = i.options.getString('item', true);

  // Save immediately before the animation to prevent duplicates
  const key = `${i.guildId}:${ticket.ownerId}`;
  data.done[i.channelId] = true;
  (data.credits[key] ??= []).push(item);
  saveData();

  await deliver(i, 'Completing order', async () => {
    let roleNote = '';
    if (CUSTOMER_ROLE_ID) {
      try {
        const role = await i.guild.roles.fetch(CUSTOMER_ROLE_ID);
        if (!safeRole(i.guild, role)) throw new Error('Role is unsafe or cannot be assigned');
        const member = await i.guild.members.fetch(ticket.ownerId);
        await member.roles.add(role, 'Order completed');
        roleNote = `\n${E.verify} <@&${role.id}> role has been given.`;
      } catch (err) {
        console.error('Customer role error:', err.message);
        roleNote = `\n${E.warning} Could not assign the customer role.`;
      }
    }
    return success(`${E.verify} Order Complete!`,
      `${E.arrow} **Customer:** <@${ticket.ownerId}>\n${E.arrow} **Item:** ${item}${roleNote}\n\n${E.weed} Salamat! You can now use \`/vouch\`.`);
  });
}, c => c.addStringOption(o => o.setName('item').setDescription('What was purchased').setRequired(true).setMaxLength(200)),
PermissionFlagsBits.ManageMessages);

const vouching = new Set();
const hasRole = (member, roleId) => Boolean(roleId) && member.roles.cache.has(roleId);
const RATING_LABELS = ['Poor', 'Fair', 'Good', 'Great', 'Excellent'];

add('vouch', 'Leave a review for the shop', async i => {
  const key = `${i.guildId}:${i.user.id}`;
  if (!VOUCH_CHANNEL_ID) return warn(i, 'No vouch channel set up yet. Contact an admin.');

  const isCustomer = hasRole(i.member, CUSTOMER_ROLE_ID);
  const isVerified = hasRole(i.member, VERIFIED_ROLE_ID);
  if (!data.credits[key]?.length && !isCustomer && !isVerified) {
    return warn(i, 'You need a verified or customer role to leave a vouch.');
  }
  const proof = i.options.getAttachment('proof', true);
  const ext = IMAGE_TYPES[proof.contentType?.split(';')[0]];
  if (!ext) return warn(i, 'Only images are accepted as proof (PNG, JPG, GIF or WEBP).');
  if (proof.size > MAX_IMAGE) return warn(i, 'Image is too large (max 8MB).');
  if (vouching.has(key)) return warn(i, 'Your vouch is still being submitted, sandali lang.');
  vouching.add(key);

  try {
    const stars = i.options.getInteger('rating', true);
    const comment = i.options.getString('comment', true);
    await deliver(i, 'Submitting vouch', async () => {
      const channel = await i.guild.channels.fetch(VOUCH_CHANNEL_ID).catch(() => null);
      if (!channel?.isTextBased()) return fail('The vouch channel could not be found. Contact an admin.');
      const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles];
      if (!channel.permissionsFor(i.guild.members.me)?.has(needed)) {
        return fail('Bot needs View Channel, Send Messages, Embed Links and Attach Files in the vouch channel.');
      }
      // Re-upload the image so it doesn't expire when the Discord CDN link does
      const photo = new AttachmentBuilder(await downloadImage(proof.url), { name: `proof.${ext}` });
      const credit = data.credits[key]?.[0]; // may be undefined
      const item = credit ?? (isCustomer ? 'Customer (no item on record)' : 'No order on record');

      // Reserve the number right away so two vouches never get the same one,
      // and give it back if sending fails so no number is skipped
      const number = data.vouches[i.guildId] = (data.vouches[i.guildId] ?? 0) + 1;
      const card = embed(`${E.weed} Vouch #${number}`,
        `${E.star.repeat(stars)}  **${RATING_LABELS[stars - 1]}** (${stars}/5)`)
        .addSection(`${E.arrow} **User:** ${i.user}\n${E.arrow} **Item:** ${item}`)
        .addSection(`**Review**\n${comment}`)
        .setThumbnail(avatarOf(i.user))
        .setImage(`attachment://proof.${ext}`)
        .setTimestamp();
      try {
        await channel.send({
          components: [toContainer(card)],
          files: [photo],
          flags: MessageFlags.IsComponentsV2,
          allowedMentions: { parse: [] }
        });
      } catch (err) {
        if (data.vouches[i.guildId] === number) data.vouches[i.guildId] = number - 1;
        throw err;
      }
      if (credit !== undefined) data.credits[key].shift();
      saveData();
      return success(`${E.weed} Salamat sa vouch!`, `${E.arrow} Posted in <#${channel.id}>.`);
    }, true);
  } finally {
    vouching.delete(key);
  }
}, c => c
  .addIntegerOption(o => o.setName('rating').setDescription('1 to 5 stars').setRequired(true).setMinValue(1).setMaxValue(5))
  .addStringOption(o => o.setName('comment').setDescription('Your review').setRequired(true).setMaxLength(500))
  .addAttachmentOption(o => o.setName('proof').setDescription('Upload an image as proof').setRequired(true)));

/* ----- Moderation ----- */
add('clear', 'Delete messages in bulk', async i => {
  if (!i.appPermissions.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageMessages, PermissionFlagsBits.ReadMessageHistory])) {
    return warn(i, 'Bot needs View Channel, Manage Messages and Read Message History.');
  }
  await deliver(i, 'Cleaning up', async () => {
    const deleted = await i.channel.bulkDelete(i.options.getInteger('amount', true), true);
    return success(`${E.verify} Done!`, `${E.arrow} Deleted: **${deleted.size}**\n-# Messages older than 14 days cannot be bulk deleted.`);
  }, true);
}, c => c.addIntegerOption(o => o.setName('amount').setDescription('1 to 100').setRequired(true).setMinValue(1).setMaxValue(100)),
PermissionFlagsBits.ManageMessages);

// Safety check: cannot target yourself, the bot, or someone with an equal/higher role
async function getTarget(i) {
  const user = i.options.getUser('user', true);
  const member = await i.guild.members.fetch(user.id).catch(() => null);
  let problem = null;
  if (!member) problem = 'That user is not in this server.';
  else if (user.id === i.user.id || user.id === client.user.id) problem = 'You cannot target yourself or the bot.';
  else if (i.guild.ownerId !== i.user.id && member.roles.highest.comparePositionTo(i.member.roles.highest) >= 0) {
    problem = 'That user has an equal or higher role than you.';
  }
  return { user, member, problem };
}

// "check" is the GuildMember property: moderatable, kickable or bannable
function addModeration(name, description, permission, check, style, action, extra) {
  add(name, description, async i => {
    const { user, member, problem } = await getTarget(i);
    if (problem) return warn(i, problem);
    if (!i.guild.members.me.permissions.has(permission) || !member[check]) {
      return warn(i, 'Bot lacks permission, or the target user has a higher role.');
    }
    const reason = i.options.getString('reason') ?? 'No reason provided';
    const avatar = user.displayAvatarURL({ size: 256 });
    const frames = style.frames.map((title, n) =>
      embed(title, `**${user.username}**\n\`${bar([30, 65, 95][n])}\``).setThumbnail(avatar));
    await animate(i, frames, async () => {
      const done = await action(i, member, `${i.user.username}: ${reason}`.slice(0, 512));
      return embed(`${style.icon} ${done}`,
        `${E.arrow} **User:** ${user.username}\n${E.arrow} **Moderator:** ${i.user.username}\n${E.arrow} **Reason:** ${reason}`)
        .setThumbnail(avatar).setTimestamp();
    });
  }, c => {
    c.addUserOption(o => o.setName('user').setDescription('Target user').setRequired(true));
    if (extra) extra(c);
    c.addStringOption(o => o.setName('reason').setDescription('Reason').setMaxLength(400));
  }, permission);
}

addModeration('timeout', 'Timeout a user', PermissionFlagsBits.ModerateMembers, 'moderatable',
  { get icon() { return E.lock; }, get frames() { return [`${E.warning} Preparing.`, `${E.warning} Silencing..`, `${E.lock} Applying timeout...`]; } },
  async (i, member, reason) => {
    const minutes = i.options.getInteger('minutes', true);
    await member.timeout(minutes * 60_000, reason);
    return `Timed out for ${minutes} minute(s)`;
  },
  c => c.addIntegerOption(o => o.setName('minutes').setDescription('How many minutes').setRequired(true).setMinValue(1).setMaxValue(40320)));

addModeration('untimeout', 'Remove a timeout', PermissionFlagsBits.ModerateMembers, 'moderatable',
  { get icon() { return E.verify; }, get frames() { return [`${E.warning} Preparing.`, `${E.warning} Processing..`, `${E.verify} Removing timeout...`]; } },
  async (i, member, reason) => { await member.timeout(null, reason); return 'Timeout removed'; });

addModeration('kick', 'Kick a user', PermissionFlagsBits.KickMembers, 'kickable',
  { get icon() { return E.angry; }, get frames() { return [`${E.warning} Targeting.`, `${E.angry} Winding up..`, `${E.angry} Kicking...`]; } },
  async (i, member, reason) => { await member.kick(reason); return 'User kicked'; });

addModeration('ban', 'Ban a user', PermissionFlagsBits.BanMembers, 'bannable',
  { get icon() { return E.angry; }, get frames() { return [`${E.warning} Targeting.`, `${E.warning} Raising the ban hammer..`, `${E.angry} Banning...`]; } },
  async (i, member, reason) => { await member.ban({ reason }); return 'User banned'; });

/* ----- /say ----- */
// Converts :name: to actual emojis (bot emojis first, then server emojis)
function withEmojis(guild, text) {
  const app = client.application?.emojis?.cache; // kept fresh by loadEmojis
  const find = name => {
    for (const list of [app, guild.emojis.cache]) {
      const found = list?.find(e => e.name === name) ?? list?.find(e => e.name.toLowerCase() === name.toLowerCase());
      if (found && found.available !== false) return found.toString();
    }
    return Object.hasOwn(E, name) ? E[name] : null;
  };
  // Leave already-formatted emojis and timestamps untouched
  return text.replace(/(<(?:a?:\w+:\d+|t:-?\d+(?::\w)?)>)|:(\w{2,32}):/g,
    (match, whole, name) => whole ?? find(name) ?? match);
}

// Validates the target channel (returns an error string or null)
function sayProblem(i, channel) {
  if (!channel?.isTextBased()) return 'That channel cannot receive messages.';
  const send = channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
  const needed = [PermissionFlagsBits.ViewChannel, send];
  if (!channel.permissionsFor(i.guild.members.me)?.has(needed)) return 'Bot needs View Channel and Send Messages in that channel.';
  if (!channel.permissionsFor(i.member)?.has(needed)) return 'You do not have permission to send messages in that channel.';
  return null;
}

async function sendSay(i, channel, raw) {
  const problem = sayProblem(i, channel);
  if (problem) return warn(i, problem);
  if (!raw.trim()) return warn(i, 'Message cannot be empty.');
  await deliver(i, 'Sending message', async () => {
    const content = withEmojis(i.guild, raw);
    if (content.length > 2000) {
      return fail(`Too long after emoji replacement (${content.length}/2000). Please shorten it or split into two.`);
    }
    const sent = await channel.send({ content, allowedMentions: { parse: [] } });
    return success(`${E.verify} Sent!`, `${E.arrow} [View message](${sent.url}) in <#${channel.id}>`);
  }, true);
}

add('say', 'Send a message as the bot', async i => {
  const channel = i.options.getChannel('channel') ?? i.channel;
  const message = i.options.getString('message');
  const problem = sayProblem(i, channel);
  if (problem) return warn(i, problem);
  // If a message is provided, \n becomes a real newline
  if (message !== null) return sendSay(i, channel, message.replace(/\\n/g, '\n'));
  // No message: open a large text box for multi-line input
  await i.showModal(new ModalBuilder()
    .setCustomId(`say:${channel.id}`)
    .setTitle('Bot Message')
    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
      .setCustomId('message')
      .setLabel('Message (supports :emoji_name: format)')
      .setStyle(TextInputStyle.Paragraph)
      .setMaxLength(2000)
      .setRequired(true))));
}, c => c
  .addStringOption(o => o.setName('message').setDescription('Short message (leave blank for a larger input box)').setMaxLength(2000))
  .addChannelOption(o => o.setName('channel').setDescription('Channel (default: current channel)')
    .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
PermissionFlagsBits.ManageMessages);

async function handleModal(i) {
  const [action, channelId] = i.customId.split(':');
  if (action !== 'say') return;
  if (!i.memberPermissions.has(PermissionFlagsBits.ManageMessages)) return warn(i, 'You do not have permission to use this.');
  const channel = await i.guild.channels.fetch(channelId).catch(() => null);
  return sendSay(i, channel, i.fields.getTextInputValue('message'));
}

add('announce', 'Post an announcement in this channel', async i => {
  const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
  if (!i.appPermissions.has(needed)) return warn(i, 'Bot needs View Channel, Send Messages and Embed Links.');
  await deliver(i, 'Posting announcement', async () => {
    await i.channel.send({
      components: [toContainer(embed(`${E.announce} Announcement`, i.options.getString('message', true).replace(/\\n/g, '\n')).setTimestamp())],
      flags: MessageFlags.IsComponentsV2
    });
    return success(`${E.verify} Posted!`, 'Announcement has been sent to the channel.');
  }, true);
}, c => c.addStringOption(o => o.setName('message').setDescription('Announcement content').setRequired(true).setMaxLength(2000)),
PermissionFlagsBits.ManageMessages);

add('slowmode', 'Set the slowmode for this channel', async i => {
  if (!i.appPermissions.has(PermissionFlagsBits.ManageChannels)) return warn(i, 'Bot needs Manage Channels.');
  const seconds = i.options.getInteger('seconds', true);
  await deliver(i, 'Applying', async () => {
    await i.channel.setRateLimitPerUser(seconds);
    return success(`${E.verify} Slowmode`, seconds ? `${E.arrow} Set to **${seconds}s**` : `${E.arrow} Slowmode disabled`);
  });
}, c => c.addIntegerOption(o => o.setName('seconds').setDescription('0 to disable').setRequired(true).setMinValue(0).setMaxValue(21600)),
PermissionFlagsBits.ManageChannels);

function addLock(name, description, value, message) {
  add(name, description, async i => {
    if (!i.appPermissions.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])) {
      return warn(i, 'Bot needs Manage Channels and Manage Roles.');
    }
    if (i.channel.type !== ChannelType.GuildText) return warn(i, 'This command only works in text channels.');
    await deliver(i, 'Applying', async () => {
      // When locking, allow the bot itself to still send messages
      if (value === false) await i.channel.permissionOverwrites.edit(client.user, { SendMessages: true });
      await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: value });
      return success(message(), `${E.arrow} Changed by ${i.user.username}`).setTimestamp();
    });
  }, null, PermissionFlagsBits.ManageChannels);
}
addLock('lock', 'Lock this channel', false, () => `${E.lock} Channel locked`);
addLock('unlock', 'Unlock this channel', null, () => `${E.verify} Channel unlocked`);

/* ========== Ticket system ========== */
const button = (id, label, style, emoji) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setEmoji(emoji));

// The customer role is never auto-assigned if it has any of these permissions
const DANGEROUS = [
  'Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageMessages',
  'ManageWebhooks', 'ManageNicknames', 'ManageThreads', 'ManageEvents',
  'ManageGuildExpressions', 'KickMembers', 'BanMembers', 'ModerateMembers', 'MentionEveryone'
].map(name => PermissionFlagsBits[name]);

const safeRole = (guild, role) => Boolean(role) && role.id !== guild.id && !role.managed && role.editable &&
  !DANGEROUS.some(flag => role.permissions.has(flag, false));

/* ----- Ticket types (Order / Support / Partnership) ----- */
const TICKET_TYPES = {
  order: {
    label: 'Order',
    get emoji() { return SHOP.emojis.money; },
    short: 'order',
    description: 'Purchase a product or service',
    intro: [
      '**Please provide your order details:**',
      '{arrow} What would you like to buy? (check `/products`)',
      '{arrow} Any specific design or additional details?',
      '{arrow} Preferred payment method?',
      '',
      '{warning} Do not pay until a staff member confirms your order inside this ticket.'
    ]
  },
  support: {
    label: 'Support',
    get emoji() { return SHOP.emojis.arrow; },
    short: 'support',
    description: 'Questions or issues with an order',
    intro: [
      '**Please describe your concern:**',
      '{arrow} What happened?',
      '{arrow} Which order is this about, if any?',
      '{arrow} Attach a screenshot if available.'
    ]
  },
  partner: {
    label: 'Partnership',
    get emoji() { return SHOP.emojis.world; },
    short: 'partner',
    description: 'Partner with our shop',
    intro: [
      '**Please provide partnership details:**',
      '{arrow} Server or community name',
      '{arrow} Member count',
      '{arrow} Permanent invite link',
      '{arrow} What are you offering and what are you looking for?'
    ]
  }
};

// Images are downloaded and re-uploaded so Discord CDN links don't expire
const MAX_IMAGE = 8 * 1024 * 1024;
const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const imageCache = new Map();
async function downloadImage(url) {
  if (imageCache.has(url)) return imageCache.get(url);
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_IMAGE) throw new Error('Image is too large (max 8MB)');
  if (imageCache.size >= 5) imageCache.delete(imageCache.keys().next().value);
  imageCache.set(url, buffer);
  return buffer;
}
const extOf = text => (String(text).match(/\.(png|jpe?g|gif|webp)(\?|$)/i)?.[1] ?? 'png').toLowerCase();
const applyImage = (card, image = {}) => {
  if (image.file) card.setImage(`attachment://${image.file.name}`);
  else if (image.url) card.setImage(image.url);
  return card;
};

// Validates image options before starting (returns an error string or null)
function imageProblem(i) {
  const att = i.options.getAttachment('image');
  const link = i.options.getString('image_url');
  if (att && !IMAGE_TYPES[att.contentType?.split(';')[0]]) return 'Only images are accepted in the "image" option (PNG, JPG, GIF or WEBP).';
  if (att && att.size > MAX_IMAGE) return 'Image is too large (max 8MB).';
  if (link && !/^https:\/\/\S+$/i.test(link)) return 'image_url must start with https://';
  return null;
}

// Resolve the image from options or from PANEL_IMAGE_URL in .env
async function resolveImage(i) {
  const att = i.options.getAttachment('image');
  if (att) {
    return { file: new AttachmentBuilder(await downloadImage(att.url), { name: `panel.${extOf(att.name)}` }) };
  }
  const link = i.options.getString('image_url') || process.env.PANEL_IMAGE_URL || process.env.TICKET_GIF_URL;
  return link ? { url: link } : {};
}

// Grab the panel image to reuse inside the ticket channel
async function ticketImage(i) {
  const url = i.message?.components?.[0]?.components
    ?.find(c => c.type === ComponentType.MediaGallery)?.items?.[0]?.media?.url;
  if (!url) return {};
  let cdn = false;
  let ext = 'png';
  try {
    const parsed = new URL(url);
    cdn = /(^|\.)discord(app)?\.(com|net)$/.test(parsed.hostname);
    ext = extOf(parsed.pathname);
  } catch { /* invalid URL */ }
  if (cdn && i.guild.members.me.permissions.has(PermissionFlagsBits.AttachFiles)) {
    try {
      return { file: new AttachmentBuilder(await downloadImage(url), { name: `panel.${ext}` }) };
    } catch (err) {
      console.error('Image error:', err.message);
    }
  }
  return { url };
}

// Ticket panel (Components V2): rows, image, and buttons inside a single container
async function sendTicketPanel(channel, { staffId, categoryId, image }) {
  const box = new ContainerBuilder()
    .addTextDisplayComponents(textBlock(`### ${SHOP.emojis.title} ${SHOP.name} TICKET`))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(textBlock('Select the type of ticket you want to open.'))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(textBlock(Object.values(TICKET_TYPES)
      .map(t => `${t.emoji} **${t.label}** — ${t.description}`).join('\n')));
  const url = image.file ? `attachment://${image.file.name}` : image.url;
  if (url) {
    box.addSeparatorComponents(divider())
      .addMediaGalleryComponents(new MediaGalleryBuilder().addItems({ media: { url } }));
  }
  box.addSeparatorComponents(divider())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      Object.entries(TICKET_TYPES).map(([key, t]) => new ButtonBuilder()
        .setCustomId(`ticket_open:${key}:${staffId}:${categoryId}`)
        .setLabel(t.label)
        .setEmoji(t.emoji)
        .setStyle(ButtonStyle.Secondary))))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(textBlock(`-# ${E.verify} ${SHOP.name} • Premium Services`));
  await channel.send({
    components: [box],
    files: image.file ? [image.file] : [],
    flags: MessageFlags.IsComponentsV2
  });
}

add('setup-ticket', 'Set up the ticket panel (Order, Support, Partnership)', async i => {
  const staff = i.options.getRole('staff', true);
  const category = i.options.getChannel('category');
  const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ManageChannels];
  if (i.options.getAttachment('image')) needed.push(PermissionFlagsBits.AttachFiles);
  if (!i.appPermissions.has(needed)) {
    return warn(i, 'Bot needs View Channel, Send Messages, Embed Links, Manage Channels and Attach Files (if uploading an image).');
  }
  if (staff.id === i.guild.id) return warn(i, '@everyone cannot be used as the staff role.');
  const problem = imageProblem(i);
  if (problem) return warn(i, problem);
  await deliver(i, 'Setting up ticket panel', async () => {
    const image = await resolveImage(i);
    await sendTicketPanel(i.channel, {
      staffId: staff.id,
      categoryId: category?.id ?? i.channel.parentId ?? '0',
      image
    });
    return success(`${E.verify} Done!`, image.file || image.url
      ? 'Ticket panel is ready.'
      : 'Ticket panel is ready, but there is no image. Use the `image` or `image_url` option next time.');
  }, true);
}, c => c
  .addRoleOption(o => o.setName('staff').setDescription('Role that handles tickets').setRequired(true))
  .addChannelOption(o => o.setName('category').setDescription('Category for ticket channels').addChannelTypes(ChannelType.GuildCategory))
  .addAttachmentOption(o => o.setName('image').setDescription('Image or GIF for the panel (upload)'))
  .addStringOption(o => o.setName('image_url').setDescription('Image or GIF link (https://...)').setMaxLength(500)),
PermissionFlagsBits.Administrator);

const openingTicket = new Set(); // prevent double tickets from rapid button clicks
const closingTicket = new Set();

async function createTicket(i, staffId, categoryId, typeKey) {
  const type = TICKET_TYPES[typeKey];
  const topic = `ticket:${i.user.id}:${staffId}:${typeKey}`;
  const channels = await i.guild.channels.fetch();
  const existing = channels.find(c => c?.topic === topic);
  if (existing) return notice(`${E.warning} You already have an open ${type.label} ticket`, `${E.arrow} Go to <#${existing.id}>`);

  const staff = await i.guild.roles.fetch(staffId).catch(() => null);
  if (!staff) return fail('The staff role no longer exists. Please ask an admin to set up the ticket panel again.');

  // Bot must have all permissions it will grant to the ticket channel
  const needed = ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'EmbedLinks', 'ManageChannels', 'UseApplicationCommands'];
  if (!i.guild.members.me.permissions.has(needed.map(name => PermissionFlagsBits[name]))) {
    return fail('Bot is missing permissions. Required: View Channels, Send Messages, Read Message History, Embed Links, Manage Channels and Use Application Commands.');
  }

  const member = [
    PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.UseApplicationCommands
  ];
  const channel = await i.guild.channels.create({
    name: `${type.short}-${i.user.username}`.slice(0, 90),
    type: ChannelType.GuildText,
    parent: channels.get(categoryId)?.type === ChannelType.GuildCategory ? categoryId : null,
    topic,
    permissionOverwrites: [
      { id: i.guild.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: i.user.id, allow: member },
      { id: staffId, allow: member },
      { id: client.user.id, allow: [...member, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.AttachFiles] }
    ]
  });
  try {
    const image = await ticketImage(i);
    const mentions = `<@${i.user.id}> <@&${staffId}>`;
    // Components V2 messages cannot have "content", so the ping lives inside the first card
    const opening = (emoji, dots, percent, withPing = false) =>
      embed(`${emoji} Opening ${type.label} ticket${dots}`,
        `${withPing ? `${mentions}\n` : ''}\`${bar(percent)}\``);

    const message = await channel.send({
      components: [toContainer(opening(E.warning, '.', 30, true), false)],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { users: [i.user.id], roles: [staffId] }
    });
    await sleep(SPEED);
    await message.edit({ components: [toContainer(opening(E.warning, '..', 65), false)] });
    await sleep(SPEED);
    await message.edit({ components: [toContainer(opening(E.verify, '...', 95), false)] });
    await sleep(SPEED);

    const welcome = embed(`${SHOP.emojis.title} ${type.label} Ticket`, [
      `${type.emoji} Hello <@${i.user.id}>! Thank you for opening a ticket.`,
      '',
      ...type.intro.map(fill),
      '',
      `${E.warning} Please wait for <@&${staffId}>. They will reply as soon as possible.`,
      `${E.lock} Click **Close Ticket** when you're done.`
    ].join('\n')).setTimestamp();
    applyImage(welcome, image);
    await message.edit({
      components: [toContainer(welcome, true, button('ticket_close', 'Close Ticket', ButtonStyle.Danger, E.lock))],
      files: image.file ? [image.file] : []
    });
  } catch (err) {
    // Delete the half-created ticket so the user can try again
    await channel.delete('Ticket setup failed').catch(console.error);
    throw err;
  }
  return success(`${E.verify} ${type.label} ticket created!`, `${E.arrow} Go to <#${channel.id}>`);
}

async function handleTicketOpen(i, typeKey, staffId, categoryId) {
  const type = TICKET_TYPES[typeKey];
  if (!type) return warn(i, 'Unknown ticket type.');
  if (openingTicket.has(i.user.id)) return warn(i, 'Your ticket is still being created, sandali lang.');
  openingTicket.add(i.user.id);
  try {
    await animate(i, loadingFrames(`Opening ${type.label} ticket`),
      () => createTicket(i, staffId, categoryId, typeKey), SPEED, true);
  } finally {
    openingTicket.delete(i.user.id);
  }
}

// Can close: ticket owner, staff, or anyone with Manage Channels
function ticketAccess(i) {
  const ticket = ticketInfo(i.channel);
  return Boolean(ticket) && (ticket.ownerId === i.user.id || isStaff(i, ticket));
}

async function handleTicketClose(i) {
  if (!ticketAccess(i)) return warn(i, 'You do not have permission to close this ticket.');
  await deliver(i, 'Hold on', {
    card: notice(`${E.warning} Are you sure?`, 'This channel and all its messages will be deleted.'),
    row: button('ticket_confirm', 'Yes, close it', ButtonStyle.Danger, E.warning)
  }, true);
}

async function handleTicketConfirm(i) {
  if (!ticketAccess(i)) return warn(i, 'You do not have permission to close this ticket.');
  if (closingTicket.has(i.channelId)) return warn(i, 'Already closing, sandali lang.');
  closingTicket.add(i.channelId);
  try {
    const frames = [3, 2, 1].map(n => embed(`${E.lock} Closing ticket`, `# ${n}`));
    await animate(i, frames, () => embed(`${E.lock} Goodbye!`, 'Deleting channel...'), 1000);
    // Clean up the saved order state so shop.json does not grow forever
    if (data.done[i.channelId]) {
      delete data.done[i.channelId];
      saveData();
    }
    await i.channel.delete(`Closed by ${i.user.username}`);
  } finally {
    closingTicket.delete(i.channelId);
  }
}

function handleButton(i) {
  const [action, a, b, c] = i.customId.split(':');
  if (action === 'ticket_open') return handleTicketOpen(i, a, b, c);
  if (action === 'ticket_close') return handleTicketClose(i);
  if (action === 'ticket_confirm') return handleTicketConfirm(i);
  return warn(i, 'This button is outdated. Please ask an admin to set it up again.');
}

/* ========== Animated status ========== */
function startStatus() {
  const statuses = [
    { name: `${SHOP.name} 🛒`, type: ActivityType.Watching },
    { name: '/products for prices', type: ActivityType.Listening },
    { name: 'custom', type: ActivityType.Custom, state: '✨ Open for orders ✨' }
  ];
  let index = 0;
  const update = () => client.user.setPresence({ status: 'online', activities: [statuses[index++ % statuses.length]] });
  update();
  setInterval(update, 20_000); // don't go too fast — there's a rate limit
}

/* ========== Events ========== */
client.once(Events.ClientReady, async c => {
  console.log(`Online: ${c.user.tag}`);
  await loadEmojis(c.application);
  // Pick up newly uploaded emojis without restarting the bot
  setInterval(() => loadEmojis(c.application), 10 * 60_000);
  startStatus();
  try {
    await c.application.commands.set([...commands.values()].map(cmd => cmd.data.toJSON()));
    console.log(`Commands registered (${commands.size})`);
  } catch (err) {
    console.error('Failed to register commands:', err);
  }
});

client.on(Events.InteractionCreate, async i => {
  if (!i.inCachedGuild() || !(i.isChatInputCommand() || i.isButton() || i.isModalSubmit())) return;
  const label = i.isChatInputCommand() ? `/${i.commandName}` : `${i.isButton() ? 'button' : 'modal'} ${i.customId}`;
  try {
    if (i.isButton()) return await handleButton(i);
    if (i.isModalSubmit()) return await handleModal(i);
    const command = commands.get(i.commandName);
    if (!command) return;
    // Double-check the user's permissions
    if (command.permission && !i.memberPermissions.has(command.permission)) {
      return await warn(i, 'You do not have permission to use this command.');
    }
    await command.run(i);
  } catch (err) {
    console.error(`Error in ${label}:`, err);
    // Show an animated error, replacing any loading message already shown
    try {
      const error = fail('Something went wrong. Please check the bot\'s permissions.');
      if (i.replied || i.deferred) {
        await i.editReply({ components: [toContainer(notice(`${E.warning} May problema...`, 'Sandali lang.'), false)] });
        await sleep(SPEED);
        await i.editReply({ components: [toContainer(error)] });
      } else {
        await deliver(i, 'Checking', error, true);
      }
    } catch (replyError) {
      console.error('Could not display error:', replyError.message);
    }
  }
});

// Welcome: single send, with an image card and account details
client.on(Events.GuildMemberAdd, async member => {
  if (!WELCOME_CHANNEL_ID) return;
  try {
    const channel = await member.guild.channels.fetch(WELCOME_CHANNEL_ID);
    if (!channel?.isTextBased()) return;

    const joined = Math.floor((member.joinedTimestamp ?? Date.now()) / 1000);

    const welcome = embed(`${E.weed} Welcome!`, [
      `${E.verify} ${member} just joined **${member.guild.name}**!`,
      `${E.arrow} **Name:** ${member.user.username}`,
      `${E.arrow} **User ID:** \`${member.id}\``,
      `${E.star} Member **#${member.guild.memberCount}** • <t:${joined}:R>`
    ].join('\n'));
    const files = [];

    if (canvasLib) {
      try {
        const card = await drawCard({
          avatarUrl: avatarOf(member.user),
          title: member.displayName,
          subtitle: `Welcome to ${SHOP.name}!`,
          footer: `Member #${member.guild.memberCount} • ${member.guild.name}`
        });
        files.push(new AttachmentBuilder(card, { name: 'welcome.png' }));
        welcome.setImage('attachment://welcome.png');
      } catch (err) {
        console.error('Welcome card error:', err.message);
      }
    }

    if (!files.length) welcome.setThumbnail(member.user.displayAvatarURL({ size: 256 }));

    await channel.send({
      components: [toContainer(welcome)],
      files,
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { users: [member.id] }
    });
  } catch (err) {
    console.error('Welcome error:', err.message);
  }
});

client.on(Events.Error, err => console.error('Client error:', err));
process.on('unhandledRejection', err => console.error('Unhandled error:', err));

client.login(DISCORD_TOKEN).catch(err => {
  console.error('Login failed:', err.message);
  process.exit(1);
});
