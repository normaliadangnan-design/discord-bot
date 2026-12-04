require('dotenv').config();
const fs = require('fs');
const path = require('path');
const {
  Client, GatewayIntentBits, Events, SlashCommandBuilder, EmbedBuilder,
  PermissionFlagsBits, MessageFlags, ActivityType, InteractionContextType,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, ComponentType, AttachmentBuilder,
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, MediaGalleryBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle
} = require('discord.js');

// Optional ang canvas. Kapag wala, text embed ang gagamitin imbes na larawan
let canvasLib = null;
try {
  canvasLib = require('@napi-rs/canvas');
} catch {
  console.warn('Walang @napi-rs/canvas. Mag-run ng: npm i @napi-rs/canvas (para sa welcome card)');
}

const SHOP = require('./shop-config');

/* ========== Custom emojis (Application Emojis ng bot) ==========
   Kinukuha ang tamang format (static o animated) mula sa Discord pagka-online ng bot.
   Ang mga ID sa ibaba ay pang-backup lang kung hindi makuha ang listahan. */
const EMOJI_IDS = {
  angry: '1577894226195128330', announce: '1577893959580254319', lock: '1577893646785712128',
  heart: '1577893241926455296', gcash: '1576823961868705936', warning: '1576823034252361860',
  world: '1576791994481639504', verify: '1576791687395676220', arrow: '1576790662190202950',
  dollarsign: '1576790349190529094', weed: '1576790166385852597',
  star: '1578283769192775690'
};
const E = {};
for (const [name, id] of Object.entries(EMOJI_IDS)) E[name] = `<:${name}:${id}>`;

// Mga lumang pangalan na ginagamit ng ibang bahagi ng code at ng shop-config
const ALIASES = { arrow: 'arrow', money: 'dollarsign', title: 'heart', gcash: 'gcash', warning: 'warning', verify: 'verify', world: 'world' };
SHOP.emojis = SHOP.emojis ?? {};
for (const [key, name] of Object.entries(ALIASES)) {
  Object.defineProperty(SHOP.emojis, key, { get: () => E[name], enumerable: true, configurable: true });
}
const fill = text => text.replace(/\{(\w+)\}/g, (_, key) => E[key] ?? '');

async function loadEmojis(app) {
  try {
    const list = await app.emojis.fetch();
    const missing = [];
    for (const name of Object.keys(EMOJI_IDS)) {
      const found = list.find(e => e.name === name);
      if (found) E[name] = found.toString();
      else missing.push(name);
    }
    if (missing.length) console.warn('Wala sa Application Emojis ang:', missing.join(', '));
  } catch (err) {
    console.warn('Hindi makuha ang emoji list, gagamitin ang backup na ID:', err.message);
  }
}
const { DISCORD_TOKEN, WELCOME_CHANNEL_ID, VOUCH_CHANNEL_ID, CUSTOMER_ROLE_ID, VERIFIED_ROLE_ID } = process.env;
if (!DISCORD_TOKEN) {
  console.error('Walang DISCORD_TOKEN sa environment variables');
  process.exit(1);
}

// GuildMembers (privileged) ay para lang sa welcome
const intents = [GatewayIntentBits.Guilds];
if (WELCOME_CHANNEL_ID) intents.push(GatewayIntentBits.GuildMembers);
const client = new Client({ intents });

/* ========== Helpers ========== */
const COLOR = SHOP.color;
const GREEN = 0x22c55e;
const RED = 0xef4444;
const YELLOW = 0xf59e0b;
const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const SPEED = 300; // bilis ng animation sa milliseconds (mas mababa = mas mabilis)
const sleep = ms => new Promise(r => setTimeout(r, ms));
const embed = (title, text, color = COLOR) => {
  const e = new EmbedBuilder().setColor(color).setTitle(title);
  if (text) e.setDescription(text);
  return e;
};
const success = (title, text) => embed(title, text, GREEN);
const fail = text => embed(`${E.angry} Hindi Natuloy`, text, RED);
const notice = (title, text) => embed(title, text, YELLOW);
const bar = percent => '█'.repeat(Math.round(percent / 10)) + '░'.repeat(10 - Math.round(percent / 10));
const secret = content => ({ content, flags: MessageFlags.Ephemeral });

// Animation: ine-edit ang isang message nang paisa-isang frame
// Ang "final" ay puwedeng embed, message object, o function na gumagawa ng alinman doon
async function animate(i, frames, final, delay = SPEED, ephemeral = false) {
  const first = { embeds: [frames[0]] };
  if (ephemeral) first.flags = MessageFlags.Ephemeral;
  await i.reply(first);
  for (const frame of frames.slice(1)) {
    await sleep(delay);
    await i.editReply({ embeds: [frame] });
  }
  await sleep(delay);
  const result = typeof final === 'function' ? await final() : final;
  await i.editReply(result instanceof EmbedBuilder ? { embeds: [result] } : { embeds: [], ...result });
}

// Standard na loading animation para sa ibang commands
const loadingFrames = label => [40, 90].map((p, n) =>
  embed(`${[() => E.warning, () => E.verify][n]()} ${label}${'.'.repeat(n + 2)}`, `\`${bar(p)}\` ${p}%`));
const deliver = (i, label, final, ephemeral = false) =>
  animate(i, loadingFrames(label), final, SPEED, ephemeral);

// Animated na private message (error o paalala)
const warn = (i, text) => deliver(i, 'Sinusuri', fail(text), true);
/* ========== Canvas cards (welcome) ========== */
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

async function drawCard({ avatarUrl, title, subtitle, footer, progress, progressText, accent = '#f5c451' }) {
  const { createCanvas, loadImage } = canvasLib;
  const W = 900;
  const H = 300;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#050308');
  bg.addColorStop(1, '#3a1d6e');
  roundRect(ctx, 0, 0, W, H, 32);
  ctx.fillStyle = bg;
  ctx.fill();

  // Dekorasyon
  ctx.save();
  roundRect(ctx, 0, 0, W, H, 32);
  ctx.clip();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(W - 60, 40, 160, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(W - 260, H + 40, 120, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Avatar
  const size = 190;
  const cx = 50 + size / 2;
  const cy = H / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  try {
    ctx.drawImage(await loadImage(avatarUrl), cx - size / 2, cy - size / 2, size, size);
  } catch {
    ctx.fillStyle = '#6b7280';
    ctx.fillRect(cx - size / 2, cy - size / 2, size, size);
  }
  ctx.restore();
  ctx.lineWidth = 8;
  ctx.strokeStyle = accent;
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2 + 2, 0, Math.PI * 2);
  ctx.stroke();

  // Teksto
  const x = 290;
  const maxW = W - x - 40;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 50px sans-serif';
  ctx.fillText(fitText(ctx, title, maxW), x, 110);
  ctx.fillStyle = '#f5c451';
  ctx.font = '30px sans-serif';
  ctx.fillText(fitText(ctx, subtitle, maxW), x, 160);

  if (progress !== undefined) {
    const y = 205;
    const h = 30;
    roundRect(ctx, x, y, maxW, h, 15);
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.fill();
    roundRect(ctx, x, y, Math.max(h, maxW * Math.min(1, progress)), h, 15);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.fillStyle = '#e5e7eb';
    ctx.font = '22px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(progressText ?? '', x + maxW, y + h + 32);
    ctx.textAlign = 'left';
  }
  if (footer) {
    ctx.fillStyle = '#a5b4fc';
    ctx.font = '26px sans-serif';
    ctx.fillText(fitText(ctx, footer, maxW), x, 225);
  }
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
add('help', 'Listahan ng commands', async i => {
  const list = [...commands.values()].map(c => `\`/${c.data.name}\` - ${c.data.description}`);
  await deliver(i, 'Binubuksan ang menu', embed(`${E.arrow} Mga Command`, list.join('\n')), true);
});


add('ping', 'Tingnan ang bilis ng bot', async i => {
  const ping = client.ws.ping < 0 ? 'sinusukat pa' : `${Math.round(client.ws.ping)}ms`;
  await deliver(i, 'Sinusukat', () => embed(`${E.verify} Pong!`, `Latency: **${ping}**`));
});

add('avatar', 'Ipakita ang avatar', async i => {
  const user = i.options.getUser('user') ?? i.user;
  await deliver(i, 'Kinukuha ang avatar',
    () => embed(`${E.heart} Avatar ni ${user.username}`).setImage(user.displayAvatarURL({ size: 1024 })));
}, c => c.addUserOption(o => o.setName('user').setDescription('Kaninong avatar')));

add('userinfo', 'Info ng isang user', async i => {
  const user = i.options.getUser('user') ?? i.user;
  await deliver(i, 'Hinahanap ang user', async () => {
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    const lines = [
      `**Username:** ${user.username}`,
      `**ID:** ${user.id}`,
      `**Account ginawa:** <t:${Math.floor(user.createdTimestamp / 1000)}:D>`
    ];
    if (member?.joinedTimestamp) lines.push(`**Sumali sa server:** <t:${Math.floor(member.joinedTimestamp / 1000)}:D>`);
    return embed(`${E.world} User Info`, lines.join('\n')).setThumbnail(user.displayAvatarURL());
  });
}, c => c.addUserOption(o => o.setName('user').setDescription('Sinong user')));

add('serverinfo', 'Info ng server', async i => {
  await deliver(i, 'Kinukuha ang server info', async () => {
    const g = await client.guilds.fetch({ guild: i.guildId, force: true });
    const e = embed(`${E.world} ${g.name}`, [
      `**Members:** ${g.approximateMemberCount ?? g.memberCount}`,
      `**Ginawa:** <t:${Math.floor(g.createdTimestamp / 1000)}:D>`,
      `**Boosts:** ${g.premiumSubscriptionCount ?? 0}`
    ].join('\n'));
    if (g.iconURL()) e.setThumbnail(g.iconURL({ size: 256 }));
    return e;
  });
});

/* ========== Shop data (orders at vouch) ========== */
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'shop.json');

function loadData() {
  const empty = { done: {}, credits: {}, vouches: {} };
  try {
    return { ...empty, ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) };
  } catch (err) {
    // Kapag sira ang file, huminto para hindi ito mapatungan ng blangko
    if (err.code !== 'ENOENT') throw err;
    return empty;
  }
}
const data = loadData();

function saveData() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(`${DATA_FILE}.tmp`, JSON.stringify(data, null, 2));
  fs.renameSync(`${DATA_FILE}.tmp`, DATA_FILE);
}

// Basahin ang topic ng ticket channel (null kung hindi ticket)
function ticketInfo(channel) {
  const [tag, ownerId, staffId, type] = (channel?.topic ?? '').split(':');
  return tag === 'ticket' ? { ownerId, staffId, type } : null;
}
const isStaff = (i, ticket) => i.member.roles.cache.has(ticket.staffId) ||
  i.memberPermissions.has(PermissionFlagsBits.ManageChannels);

/* ========== Shop commands ========== */
const productList = () => SHOP.products.map(p =>
  `${SHOP.emojis.arrow} **${p.name}**\n${p.description}\n${SHOP.emojis.money} ${p.price}`).join('\n\n') || 'Wala pang produkto.';

add('products', 'Tingnan ang mga binebenta at presyo', async i => {
  await deliver(i, 'Binubuksan ang shop',
    embed(`${SHOP.name} Products`, productList()));
});

const SERVICES = [
  ['PROFILE WEBSITE', '₱350'],
  ['SERVER SETUP: BASIC', '₱150'],
  ['TICKET BOT SETUP', '₱200'],
  ['BUSINESS / PORTFOLIO WEBSITE', '₱300'],
  ['LOGO / BANNER', '₱50'],
  ['CUSTOM BOT', '₱300']
];

// Iisang listahan para sa /price at /payment. Kinukuha ang emoji sa oras ng pag-command para animated pa rin
const serviceList = () => SERVICES.map(([name, price]) =>
  `${SHOP.emojis.arrow} **${name}**\n${SHOP.emojis.money} Presyo: **${price}**`).join('\n\n');

add('price', 'Tingnan ang presyo ng mga serbisyo', async i => {
  await deliver(i, 'Kinukuha ang presyo', embed(
    `${SHOP.emojis.title} Listahan ng Presyo`,
    [
      serviceList(),
      '',
      `${SHOP.emojis.world} Hindi pa kasama ang bayad sa hosting at domain.`,
      `${SHOP.emojis.gcash} Bayad via **GCash** • ${SHOP.emojis.warning} Magbayad lang sa loob ng ticket!`
    ].join('\n')
  ));
});

add('payment', 'Ipakita ang paraan ng bayad (sa loob ng ticket)', async i => {
  const ticket = ticketInfo(i.channel);
  if (!ticket) return warn(i, 'Sa loob lang ng ticket ito puwede.');
  if (!SHOP.payments?.length) return warn(i, 'Wala pang payment method. Idagdag sa shop-config.js.');
  await deliver(i, 'Kinukuha ang payment details', () => {
    const methods = SHOP.payments.map(p =>
      `${/gcash/i.test(p.name) ? SHOP.emojis.gcash : SHOP.emojis.money} **${p.name}**\n${p.details}`).join('\n\n');
    return embed(`${SHOP.emojis.title} Paraan ng Bayad`, [
      serviceList(),
      '',
      '━━━━━━━━━━━━━━',
      methods,
      '',
      `${SHOP.emojis.verify} Mag-send ng screenshot ng resibo rito pagkabayad. Hintayin ang kumpirmasyon ng staff.`,
    ].join('\n'));
  });
});

add('done', 'Markahang tapos ang order sa ticket na ito (staff)', async i => {
  const ticket = ticketInfo(i.channel);
  if (!ticket || ticket.type !== 'order') return warn(i, 'Sa loob lang ng order ticket ito puwede.');
  if (!isStaff(i, ticket)) return warn(i, 'Staff lang ang puwede nito.');
  if (ticket.ownerId === i.user.id) return warn(i, 'Hindi mo puwedeng markahan ang sarili mong order.');
  if (data.done[i.channelId]) return warn(i, 'Namarkahan na ang order na ito.');
  const item = i.options.getString('item', true);

  // I-save agad bago ang animation para hindi madoble
  const key = `${i.guildId}:${ticket.ownerId}`;
  data.done[i.channelId] = true;
  (data.credits[key] ??= []).push(item);
  saveData();

  let roleNote = '';
  await deliver(i, 'Tinatapos ang order', async () => {
    if (CUSTOMER_ROLE_ID) {
      try {
        const role = await i.guild.roles.fetch(CUSTOMER_ROLE_ID);
        if (!safeRole(i.guild, role)) throw new Error('Hindi ligtas o hindi maibigay ang role');
        const member = await i.guild.members.fetch(ticket.ownerId);
        await member.roles.add(role, 'Tapos na ang order');
        roleNote = `\n${E.verify} Naibigay ang <@&${role.id}> role.`;
      } catch (err) {
        console.error('Customer role error:', err.message);
        roleNote = `\n${E.warning} Hindi naibigay ang customer role.`;
      }
    }
    return success(`${E.verify} Tapos na ang order!`,
      `**Customer:** <@${ticket.ownerId}>\n**Item:** ${item}${roleNote}\n\n${E.heart} Salamat! Puwede ka nang mag-\`/vouch\`.`);
  });
}, c => c.addStringOption(o => o.setName('item').setDescription('Ano ang nabili').setRequired(true).setMaxLength(200)),
PermissionFlagsBits.ManageMessages);

const vouching = new Set();
const hasRole = (member, roleId) => Boolean(roleId) && member.roles.cache.has(roleId);

add('vouch', 'Mag-iwan ng review sa shop', async i => {
  const key = `${i.guildId}:${i.user.id}`;
  if (!VOUCH_CHANNEL_ID) return warn(i, 'Wala pang vouch channel. Sabihan ang admin.');

  const isCustomer = hasRole(i.member, CUSTOMER_ROLE_ID);
  const isVerified = hasRole(i.member, VERIFIED_ROLE_ID);
  if (!data.credits[key]?.length && !isCustomer && !isVerified) {
    return warn(i, 'Kailangan mo ng verify o customer role para makapag-vouch.');
  }
  const proof = i.options.getAttachment('proof', true);
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[proof.contentType?.split(';')[0]];
  if (!ext) return warn(i, 'Larawan lang ang puwedeng proof (PNG, JPG, GIF o WEBP).');
  if (proof.size > 8 * 1024 * 1024) return warn(i, 'Masyadong malaki ang larawan (max 8MB).');
  if (vouching.has(key)) return warn(i, 'Ipinapadala pa ang vouch mo.');
  vouching.add(key);

  try {
    const stars = i.options.getInteger('rating', true);
    const comment = i.options.getString('comment', true);
    await deliver(i, 'Ipinapadala ang vouch', async () => {
      const channel = await i.guild.channels.fetch(VOUCH_CHANNEL_ID);
      const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles];
      if (!channel.permissionsFor(i.guild.members.me)?.has(needed)) {
        return fail('Kailangan ng bot ang View Channel, Send Messages, Embed Links at Attach Files sa vouch channel.');
      }
      // Ina-upload ulit ang larawan para hindi mawala kapag nag-expire ang link
      const photo = new AttachmentBuilder(await downloadImage(proof.url), { name: `proof.${ext}` });
      const credit = data.credits[key]?.[0]; // puwedeng wala
      const item = credit ?? (isCustomer ? 'Customer (walang naka-record na item)' : 'Walang naka-record na order');
      const number = (data.vouches[i.guildId] ?? 0) + 1;
          await channel.send({
        embeds: [embed(`Vouch #${number}`,
          `${E.star.repeat(stars)}\n\n**User:** ${i.user}\n**Item:** ${item}\n**Review:** ${comment}`)
          .setThumbnail(avatarOf(i.user)).setImage(`attachment://proof.${ext}`).setTimestamp()],
        files: [photo],
        allowedMentions: { parse: [] }
      });
      if (credit !== undefined) data.credits[key].shift();
      data.vouches[i.guildId] = number;
      saveData();
      return success(`${E.heart} Salamat sa vouch!`, `Nasa <#${channel.id}> na.`);
    }, true);
  } finally {
    vouching.delete(key);
  }
}, c => c
  .addIntegerOption(o => o.setName('rating').setDescription('1 hanggang 5 stars').setRequired(true).setMinValue(1).setMaxValue(5))
  .addStringOption(o => o.setName('comment').setDescription('Review mo').setRequired(true).setMaxLength(500))
  .addAttachmentOption(o => o.setName('proof').setDescription('I-upload ang larawan bilang proof').setRequired(true)));

/* ----- Moderation ----- */
add('clear', 'Magbura ng messages', async i => {
  if (!i.appPermissions.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageMessages, PermissionFlagsBits.ReadMessageHistory])) {
    return warn(i, 'Kailangan ko ng View Channel, Manage Messages at Read Message History.');
  }
  await deliver(i, `${E.warning} Naglilinis`, async () => {
    const deleted = await i.channel.bulkDelete(i.options.getInteger('dami', true), true);
    return success(`${E.verify} Tapos na!`, `Nabura: **${deleted.size}** (hindi mabubura nang sabay ang lampas 14 na araw)`);
  }, true);
}, c => c.addIntegerOption(o => o.setName('dami').setDescription('1 hanggang 100').setRequired(true).setMinValue(1).setMaxValue(100)),
PermissionFlagsBits.ManageMessages);

// Safety check: bawal sa sarili, sa bot, at sa mas mataas o kapantay na role
// getMember: kasama na sa command ang member, kaya walang hintay bago makasagot
async function getTarget(i) {
  const user = i.options.getUser('user', true);
  let member = null;
  let problem = null;
  try {
    member = await i.guild.members.fetch(user.id);
  } catch {
    problem = 'Wala sa server ang user.';
    return { user, member, problem };
  }
  if (user.id === i.user.id || user.id === client.user.id) problem = 'Hindi puwede sa sarili mo o sa bot.';
  else if (i.guild.ownerId !== i.user.id && member.roles.highest.comparePositionTo(i.member.roles.highest) >= 0) {
    problem = 'Mas mataas o kapantay mo ang role niya.';
  }
  return { user, member, problem };
}

function addModeration(name, description, permission, check, style, action, extra) {
    add(name, description, async i => {
    const { user, member, problem } = await getTarget(i);
    if (problem) return warn(i, problem);
       const botMember = i.guild.members.me;
    const hasPermission = botMember.permissions.has(permission);
    const canAct = check === 'moderatable' ? member.moderatable
      : check === 'kickable' ? member.kickable
      : check === 'bannable' ? member.bannable
      : false;
    if (!hasPermission || !canAct) {
      return warn(i, 'Kulang ang permission ng bot, o mas mataas ang role ng user.');
    }
    const reason = i.options.getString('dahilan') ?? 'Walang dahilan';
    const avatar = user.displayAvatarURL({ size: 256 });
    const frames = style.frames.map((title, n) =>
      embed(title, `**${user.username}**\n\`${bar([30, 65, 95][n])}\``, style.color).setThumbnail(avatar));
    await animate(i, frames, async () => {
      const done = await action(i, member, `${i.user.username}: ${reason}`.slice(0, 512));
      return embed(`${style.icon} ${done}`,
        `**User:** ${user.username}\n**Moderator:** ${i.user.username}\n**Dahilan:** ${reason}`, style.color)
        .setThumbnail(avatar).setTimestamp();
    });
  }, c => {
    c.addUserOption(o => o.setName('user').setDescription('Target').setRequired(true));
    if (extra) extra(c);
    c.addStringOption(o => o.setName('dahilan').setDescription('Dahilan').setMaxLength(400));
  }, permission);
}

addModeration('timeout', 'I-timeout ang user', PermissionFlagsBits.ModerateMembers, 'moderatable',
  { get icon() { return E.lock; }, color: YELLOW, get frames() { return [`${E.warning} Inihahanda.`, `${E.warning} Pinapatahimik..`, `${E.lock} Tina-timeout...`]; } },
  async (i, member, reason) => {
    const minutes = i.options.getInteger('minuto', true);
    await member.timeout(minutes * 60_000, reason);
    return `Na-timeout nang ${minutes} minuto`;
  },
  c => c.addIntegerOption(o => o.setName('minuto').setDescription('Ilang minuto').setRequired(true).setMinValue(1).setMaxValue(40320)));

addModeration('untimeout', 'Alisin ang timeout', PermissionFlagsBits.ModerateMembers, 'moderatable',
  { get icon() { return E.verify; }, color: GREEN, get frames() { return [`${E.warning} Inihahanda.`, `${E.warning} Inaayos..`, `${E.verify} Inaalis ang timeout...`]; } },
  async (i, member, reason) => { await member.timeout(null, reason); return 'Inalis ang timeout'; });

addModeration('kick', 'I-kick ang user', PermissionFlagsBits.KickMembers, 'kickable',
  { get icon() { return E.angry; }, color: YELLOW, get frames() { return [`${E.warning} Tina-target.`, `${E.angry} Bumubuwelo..`, `${E.angry} Kini-kick...`]; } },
  async (i, member, reason) => { await member.kick(reason); return 'Na-kick'; });

addModeration('ban', 'I-ban ang user', PermissionFlagsBits.BanMembers, 'bannable',
  { get icon() { return E.angry; }, color: RED, get frames() { return [`${E.warning} Tina-target.`, `${E.warning} Inaangat ang ban hammer..`, `${E.angry} Bina-ban...`]; } },
  async (i, member, reason) => { await member.ban({ reason }); return 'Na-ban'; });

/* ----- /say ----- */
// Ginagawang totoong emoji ang :pangalan: (emoji ng bot muna, tapos emoji ng server)
async function withEmojis(guild, text) {
  const app = await client.application.emojis.fetch().catch(err => {
    console.warn('Hindi makuha ang emoji ng bot:', err.message);
    return null;
  });
  const find = name => {
    for (const list of [app, guild.emojis.cache]) {
      const found = list?.find(e => e.name === name) ?? list?.find(e => e.name.toLowerCase() === name.toLowerCase());
      if (found && found.available !== false) return found.toString();
    }
    return Object.hasOwn(E, name) ? E[name] : null;
  };
  // Hindi ginagalaw ang buo nang emoji o timestamp na <...>
  return text.replace(/(<(?:a?:\w+:\d+|t:-?\d+(?::\w)?)>)|:(\w{2,32}):/g,
    (match, whole, name) => whole ?? find(name) ?? match);
}

// Sinusuri ang channel na pagpapadalhan (nagbabalik ng error text o null)
function sayProblem(i, channel) {
  if (!channel?.isTextBased()) return 'Hindi puwedeng padalhan ang channel na iyan.';
  const send = channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
  const needed = [PermissionFlagsBits.ViewChannel, send];
  if (!channel.permissionsFor(i.guild.members.me)?.has(needed)) return 'Kailangan ko ng View Channel at Send Messages sa channel na iyan.';
  if (!channel.permissionsFor(i.member)?.has(needed)) return 'Wala kang permission na mag-send sa channel na iyan.';
  return null;
}

async function sendSay(i, channel, raw) {
  const problem = sayProblem(i, channel);
  if (problem) return warn(i, problem);
  if (!raw.trim()) return warn(i, 'Walang laman ang mensahe.');
  await deliver(i, 'Ipinapadala ang mensahe', async () => {
    const content = await withEmojis(i.guild, raw);
    if (content.length > 2000) {
      return fail(`Masyadong mahaba (${content.length}/2000) pagkapalit ng emoji. Paikliin o hatiin sa dalawa.`);
    }
    const sent = await channel.send({ content, allowedMentions: { parse: [] } });
    return success(`${E.verify} Naipadala na!`, `${E.arrow} [Tingnan ang mensahe](${sent.url}) sa <#${channel.id}>`);
  }, true);
}

add('say', 'Magpadala ng mensahe bilang bot', async i => {
  const channel = i.options.getChannel('channel') ?? i.channel;
  const message = i.options.getString('message');
  const problem = sayProblem(i, channel);
  if (problem) return warn(i, problem);
  // Sa message option, ang \n ay bagong linya
  if (message !== null) return sendSay(i, channel, message.replace(/\\n/g, '\n'));
  // Walang message: magbukas ng kahon para sa mahaba at maraming linya
  await i.showModal(new ModalBuilder()
    .setCustomId(`say:${channel.id}`)
    .setTitle('Mensahe ng bot')
    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
      .setCustomId('message')
      .setLabel('Mensahe (puwede ang :pangalan: na emoji)')
      .setStyle(TextInputStyle.Paragraph)
      .setMaxLength(2000)
      .setRequired(true))));
}, c => c
  .addStringOption(o => o.setName('message').setDescription('Maikling mensahe (iwan na blangko para sa malaking kahon)').setMaxLength(2000))
  .addChannelOption(o => o.setName('channel').setDescription('Channel (default: dito mismo)')
    .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
PermissionFlagsBits.ManageMessages);

async function handleModal(i) {
  const [action, channelId] = i.customId.split(':');
  if (action !== 'say') return;
  if (!i.memberPermissions.has(PermissionFlagsBits.ManageMessages)) return warn(i, 'Wala kang permission para dito.');
  const channel = await i.guild.channels.fetch(channelId).catch(() => null);
  return sendSay(i, channel, i.fields.getTextInputValue('message'));
}


add('announce', 'Magpadala ng announcement dito', async i => {
  const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
  if (!i.appPermissions.has(needed)) return warn(i, 'Kailangan ko ng View Channel, Send Messages at Embed Links.');
  await deliver(i, 'Ipinapadala', async () => {
    await i.channel.send({ embeds: [embed(`${E.announce} Announcement`, i.options.getString('message', true))] });
    return success(`${E.verify} Naipadala na!`, 'Nasa channel na ang announcement.');
  }, true);
}, c => c.addStringOption(o => o.setName('message').setDescription('Announcement').setRequired(true).setMaxLength(2000)),
PermissionFlagsBits.ManageMessages);

add('slowmode', 'Itakda ang slowmode ng channel', async i => {
  if (!i.appPermissions.has(PermissionFlagsBits.ManageChannels)) return warn(i, 'Kailangan ko ng Manage Channels.');
  const seconds = i.options.getInteger('segundo', true);
  await deliver(i, 'Inaayos', async () => {
    await i.channel.setRateLimitPerUser(seconds);
    return success(`${E.verify} Slowmode`, seconds ? `Naka-set sa **${seconds}s**` : 'Naka-off na');
  });
}, c => c.addIntegerOption(o => o.setName('segundo').setDescription('0 para i-off').setRequired(true).setMinValue(0).setMaxValue(21600)),
PermissionFlagsBits.ManageChannels);

function addLock(name, description, value, message) {
  add(name, description, async i => {
    if (!i.appPermissions.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])) {
      return warn(i, 'Kailangan ko ng Manage Channels at Manage Roles.');
    }
    if (i.channel.type !== ChannelType.GuildText) return warn(i, 'Sa text channel lang ito puwede.');
    await deliver(i, 'Inaayos', async () => {
      // Kapag nag-lock, payagan muna ang bot para makapag-send pa rin ito
      if (value === false) await i.channel.permissionOverwrites.edit(client.user, { SendMessages: true });
      await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: value });
      return success(message(), `Binago ni ${i.user.username}`);
    });
  }, null, PermissionFlagsBits.ManageChannels);
}
addLock('lock', 'I-lock ang channel', false, () => `${E.lock} Naka-lock na ang channel`);
addLock('unlock', 'I-unlock ang channel', null, () => `${E.lock} Naka-unlock na ang channel`);

/* ========== Verify at Ticket ========== */
const button = (id, label, style, emoji) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setEmoji(emoji));

// Mga permission na hindi puwedeng ipamigay ng verify button
const DANGEROUS = [
  'Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageMessages',
  'ManageWebhooks', 'ManageNicknames', 'ManageThreads', 'ManageEvents',
  'ManageGuildExpressions', 'KickMembers', 'BanMembers', 'ModerateMembers', 'MentionEveryone'
].map(name => PermissionFlagsBits[name]);

const safeRole = (guild, role) => Boolean(role) && role.id !== guild.id && !role.managed && role.editable &&
  !DANGEROUS.some(flag => role.permissions.has(flag, false));

// Animated na panel na may button at (optional) na larawan
async function sendPanel(channel, title, text, row, image = {}) {
  const message = await channel.send({ embeds: [embed(`${E.warning} Inihahanda.`, `\`${bar(30)}\``)] });
  await sleep(SPEED);
  await message.edit({ embeds: [embed(`${E.verify} Inihahanda..`, `\`${bar(80)}\``)] });
  await sleep(SPEED);
  await message.edit({
    embeds: [applyImage(embed(title, text), image)],
    components: [row],
    files: image.file ? [image.file] : []
  });
}

const panelPermissions = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];

add('setup-verify', 'Maglagay ng verify button sa channel na ito', async i => {
  const role = i.options.getRole('role', true);
  const needed = [...panelPermissions, PermissionFlagsBits.ManageRoles];
  if (i.options.getAttachment('image')) needed.push(PermissionFlagsBits.AttachFiles);
  if (!i.appPermissions.has(needed)) {
    return warn(i, 'Kailangan ko ng View Channel, Send Messages, Embed Links, Manage Roles at Attach Files (kung mag-a-upload ng larawan).');
  }
  if (!safeRole(i.guild, role)) {
    return warn(i, 'Hindi puwede ang role na ito. Dapat mas mababa sa role ng bot at walang admin o moderation permission.');
  }
  if (i.guild.ownerId !== i.user.id && role.comparePositionTo(i.member.roles.highest) >= 0) {
    return warn(i, 'Dapat mas mababa ang role kaysa sa pinakamataas mong role.');
  }
  const problem = imageProblem(i);
  if (problem) return warn(i, problem);
  await deliver(i, 'Sine-setup', async () => {
    const image = await resolveImage(i);
    await sendPanel(i.channel, `${SHOP.emojis.verify} Verification`, `${SHOP.emojis.arrow} Pindutin ang button para makuha ang <@&${role.id}> role.`,
      button(`verify:${role.id}`, 'Verify', ButtonStyle.Success, SHOP.emojis.verify), image);
    return success(`${E.verify} Tapos na!`, 'Naka-setup na ang verification.');
  }, true);
}, c => addImageOptions(c.addRoleOption(o => o.setName('role').setDescription('Role na ibibigay').setRequired(true))),
PermissionFlagsBits.Administrator);


/* ----- Ticket system: buttons (Order / Support / Partnership) ----- */
const TICKET_TYPES = {
  order: {
    label: 'Order', get emoji() { return SHOP.emojis.money; }, color: SHOP.color, short: 'order',
    description: 'Bumili ng produkto o serbisyo',
    intro: [
      '**Ibigay ang detalye ng order mo:**',
      '{arrow} Ano ang gusto mong bilhin? (tingnan ang `/products`)',
      '{arrow} May gusto ka bang disenyo o dagdag na detalye?',
      '{arrow} Anong paraan ng bayad ang gusto mo?',
      '',
      '{warning} Magbayad lang kapag nakumpirma na ng staff ang order, dito mismo sa ticket.'
    ]
  },
  support: {
    label: 'Support', get emoji() { return SHOP.emojis.arrow; }, color: GREEN, short: 'support',
    description: 'Tanong o problema sa order',
    intro: [
      '**Ilarawan ang tanong o problema mo:**',
      '{arrow} Ano ang nangyari?',
      '{arrow} Anong order ito, kung mayroon?',
      '{arrow} Magpadala ng screenshot kung mayroon.'
    ]
  },
  partner: {
    label: 'Partnership', get emoji() { return SHOP.emojis.world; }, color: 0xec4899, short: 'partner',
    description: 'Makipag-partner sa shop',
    intro: [
      '**Ibigay ang detalye ng partnership:**',
      '{arrow} Pangalan ng server o community',
      '{arrow} Bilang ng members',
      '{arrow} Permanent na invite link',
      '{arrow} Ano ang ino-offer ninyo at ano ang hinihiling ninyo?'
    ]
  }
};

// Larawan (PNG, JPG, GIF, WEBP): dina-download at ina-upload ulit para hindi mag-expire ang link ng Discord CDN
const imageCache = new Map();
async function downloadImage(url) {
  if (imageCache.has(url)) return imageCache.get(url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > 8 * 1024 * 1024) throw new Error('Masyadong malaki ang larawan (max 8MB)');
  if (imageCache.size >= 5) imageCache.delete(imageCache.keys().next().value);
  imageCache.set(url, buffer);
  return buffer;
}
const extOf = text => (String(text).match(/\.(png|jpe?g|gif|webp)(\?|$)/i)?.[1] ?? 'png').toLowerCase();
const applyImage = (e, image = {}) => {
  if (image.file) e.setImage(`attachment://${image.file.name}`);
  else if (image.url) e.setImage(image.url);
  return e;
};

// Sinusuri ang image options bago magsimula (nagbabalik ng error text o null)
function imageProblem(i) {
  const att = i.options.getAttachment('image');
  const link = i.options.getString('image_url');
  if (att && !att.contentType?.startsWith('image/')) return 'Larawan lang ang puwede sa "image" option (PNG, JPG, GIF o WEBP).';
  if (link && !/^https:\/\/\S+$/i.test(link)) return 'Dapat nagsisimula sa https:// ang image_url.';
  return null;
}

// Kunin ang larawan mula sa options (o sa PANEL_IMAGE_URL sa .env)
async function resolveImage(i) {
  const att = i.options.getAttachment('image');
  if (att) {
    return { file: new AttachmentBuilder(await downloadImage(att.url), { name: `panel.${extOf(att.name)}` }) };
  }
  const link = i.options.getString('image_url') ?? process.env.PANEL_IMAGE_URL ?? process.env.TICKET_GIF_URL ?? null;
  return link ? { url: link } : {};
}

// function declaration (hoisted) dahil ginagamit ito ng setup-verify na nasa itaas
function addImageOptions(c) {
  return c
    .addAttachmentOption(o => o.setName('image').setDescription('Larawan o GIF para sa panel (i-upload)'))
    .addStringOption(o => o.setName('image_url').setDescription('Link ng larawan o GIF (https://...)').setMaxLength(500));
}

// Kunin ang larawan ng panel para magamit din sa loob ng ticket channel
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
  } catch { /* hindi valid na URL */ }
  if (cdn && i.guild.members.me.permissions.has(PermissionFlagsBits.AttachFiles)) {
    try {
      return { file: new AttachmentBuilder(await downloadImage(url), { name: `panel.${ext}` }) };
    } catch (err) {
      console.error('Image error:', err.message);
    }
  }
  return { url };
}


// Ticket panel (Components V2): may mga linya, larawan, at buttons sa loob ng isang box
async function sendTicketPanel(channel, { staffId, categoryId, image }) {
  const text = content => new TextDisplayBuilder().setContent(content);
  const box = new ContainerBuilder()
    .setAccentColor(SHOP.color)
    .addTextDisplayComponents(text(`### ${SHOP.emojis.title} ${SHOP.name} TICKET`))
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(text('Pumili ng uri ng ticket na gusto mong buksan.'))
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(text(Object.values(TICKET_TYPES)
      .map(t => `${t.emoji} **${t.label}** - ${t.description}`).join('\n')));
  const url = image.file ? `attachment://${image.file.name}` : image.url;
  if (url) {
    box.addSeparatorComponents(new SeparatorBuilder())
      .addMediaGalleryComponents(new MediaGalleryBuilder().addItems({ media: { url } }));
  }
  box.addSeparatorComponents(new SeparatorBuilder())
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      Object.entries(TICKET_TYPES).map(([key, t]) => new ButtonBuilder()
        .setCustomId(`ticket_open:${key}:${staffId}:${categoryId}`)
        .setLabel(t.label)
        .setEmoji(t.emoji)
        .setStyle(ButtonStyle.Secondary))));
  await channel.send({
    components: [box],
    files: image.file ? [image.file] : [],
    flags: MessageFlags.IsComponentsV2
  });
}

add('setup-ticket', 'Maglagay ng ticket panel (Order, Support, Partnership)', async i => {
  const staff = i.options.getRole('staff', true);
  const category = i.options.getChannel('category');
  const needed = [...panelPermissions, PermissionFlagsBits.ManageChannels];
  if (i.options.getAttachment('image')) needed.push(PermissionFlagsBits.AttachFiles);
  if (!i.appPermissions.has(needed)) {
    return warn(i, 'Kailangan ko ng View Channel, Send Messages, Embed Links, Manage Channels at Attach Files (kung mag-a-upload ng larawan).');
  }
  if (staff.id === i.guild.id) return warn(i, 'Hindi puwedeng @everyone ang staff role.');
  const problem = imageProblem(i);
  if (problem) return warn(i, problem);
  await deliver(i, 'Sine-setup ang ticket panel', async () => {
    const image = await resolveImage(i);
    await sendTicketPanel(i.channel, {
      staffId: staff.id,
      categoryId: category?.id ?? i.channel.parentId ?? '0',
      image
    });
    return success(`${E.verify} Tapos na!`, image.file || image.url
      ? 'Naka-setup na ang ticket panel.'
      : 'Naka-setup na ang ticket panel, pero walang larawan. Gamitin ang `image` o `image_url` option sa susunod.');
  }, true);
}, c => addImageOptions(c
  .addRoleOption(o => o.setName('staff').setDescription('Role na sasagot sa tickets').setRequired(true))
  .addChannelOption(o => o.setName('category').setDescription('Category ng mga ticket').addChannelTypes(ChannelType.GuildCategory))),
PermissionFlagsBits.Administrator);

const openingTicket = new Set(); // iwas dobleng ticket kapag sunod-sunod ang pindot
const closingTicket = new Set();

async function handleVerify(i, roleId) {
  const frames = [
    () => embed(`${E.warning} Sinusuri ang account.`, `\`${bar(30)}\``),
    () => embed(`${E.verify} Vine-verify..`, `\`${bar(65)}\``),
    () => embed(`${E.verify} Ibinibigay ang role...`, `\`${bar(95)}\``)
  ].map(fn => fn());
  await animate(i, frames, async () => {
    const role = await i.guild.roles.fetch(roleId);
    if (!safeRole(i.guild, role)) return fail('Hindi maibigay ang role. Sabihan ang admin.');
    if (i.member.roles.cache.has(role.id)) return notice(`${E.verify} Verified ka na!`, 'Nasa iyo na ang role.');
    await i.member.roles.add(role, 'Verify button');
    return success(`${E.verify} Verified!`, `Nakuha mo na ang <@&${role.id}> role.`);
  }, SPEED, true);
}

async function createTicket(i, staffId, categoryId, typeKey) {
  const type = TICKET_TYPES[typeKey];
  const topic = `ticket:${i.user.id}:${staffId}:${typeKey}`;
  const channels = await i.guild.channels.fetch();
  const existing = channels.find(c => c?.topic === topic);
  if (existing) return notice(`${E.warning} May bukas ka pang ${type.label} ticket`, `Pumunta sa <#${existing.id}>`);

  const staff = await i.guild.roles.fetch(staffId);
  if (!staff) return fail('Wala na ang staff role. Ipa-setup ulit sa admin.');

  // Dapat nasa bot ang lahat ng permission na ibibigay nito sa ticket channel
  const needed = ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'EmbedLinks', 'ManageChannels', 'UseApplicationCommands'];
  if (!i.guild.members.me.permissions.has(needed.map(name => PermissionFlagsBits[name]))) {
    return fail('Kulang ang permission ng bot. Kailangan: View Channels, Send Messages, Read Message History, Embed Links, Manage Channels at Use Application Commands.');
  }

  const member = [
    PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.UseApplicationCommands
  ];
  const channel = await i.guild.channels.create({
    name: `${type.short}-${i.user.username}`.slice(0, 90),
    type: ChannelType.GuildText,
    parent: channels.has(categoryId) ? categoryId : null,
    topic,
    permissionOverwrites: [
      { id: i.guild.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: i.user.id, allow: member },
      { id: staffId, allow: member },
      { id: client.user.id, allow: [...member, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ManageChannels] }
    ]
  });
  try {
    const image = await ticketImage(i);
    // Nasa content ang mention dahil hindi nagpi-ping ang mention sa loob ng embed
    const message = await channel.send({
      content: `<@${i.user.id}> <@&${staffId}>`,
      embeds: [embed(`${SPINNER[0]} Binubuksan ang ${type.label} ticket.`, `\`${bar(30)}\``, type.color)],
      allowedMentions: { users: [i.user.id], roles: [staffId] }
    });
    await sleep(SPEED);
    await message.edit({ embeds: [embed(`${SPINNER[4]} Binubuksan ang ${type.label} ticket..`, `\`${bar(65)}\``, type.color)] });
    await sleep(SPEED);
    await message.edit({ embeds: [embed(`${SPINNER[8]} Binubuksan ang ${type.label} ticket...`, `\`${bar(95)}\``, type.color)] });
    await sleep(SPEED);
    const welcome = embed(`${SHOP.emojis.title} ${type.label} Ticket`, [
      `${type.emoji} Hello <@${i.user.id}>! Salamat sa pagbubukas ng ticket.`,
      '',
      ...type.intro.map(fill),
      '',
      `${E.warning} Hintayin ang <@&${staffId}>, sasagot sila sa lalong madaling panahon.`,
      `${E.lock} Pindutin ang **Close Ticket** kapag tapos na.`
    ].join('\n'), type.color).setTimestamp();
    applyImage(welcome, image);
    await message.edit({
      embeds: [welcome],
      components: [button('ticket_close', 'Close Ticket', ButtonStyle.Danger, E.lock)],
      files: image.file ? [image.file] : []
    });
  } catch (err) {
    // Burahin ang kalahating ticket para makapagbukas ulit ang user
    await channel.delete('Pumalya ang pag-setup ng ticket').catch(console.error);
    throw err;
  }
  return success(`Nagawa ang ${type.label} ticket!`, `Pumunta sa <#${channel.id}>`);
}

async function handleTicketOpen(i, typeKey, staffId, categoryId) {
  const type = TICKET_TYPES[typeKey];
  if (!type) return warn(i, 'Hindi kilalang uri ng ticket.');
  if (openingTicket.has(i.user.id)) return warn(i, 'Ginagawa pa ang ticket mo.');
  openingTicket.add(i.user.id);
  try {
    await animate(i, loadingFrames(`Binubuksan ang ${type.label}`),
      () => createTicket(i, staffId, categoryId, typeKey), SPEED, true);
  } finally {
    openingTicket.delete(i.user.id);
  }
}

// Puwedeng mag-close: may-ari ng ticket, staff, o may Manage Channels
function ticketAccess(i) {
  const [tag, ownerId, staffId] = (i.channel.topic ?? '').split(':');
  if (tag !== 'ticket') return false;
  return i.memberPermissions.has(PermissionFlagsBits.Administrator) ||
    i.member.roles.cache.has(staffId);
}

async function handleTicketClose(i) {
  if (!ticketAccess(i)) return warn(i, 'Hindi mo puwedeng isara ang ticket na ito.');
  await deliver(i, 'Sandali', {
    embeds: [notice(`${E.warning} Sigurado ka?`, 'Mabubura ang channel at lahat ng messages dito.')],
    components: [button('ticket_confirm', 'Oo, isara', ButtonStyle.Danger, E.warning)]
  }, true);
}

async function handleTicketConfirm(i) {
  if (!ticketAccess(i)) return warn(i, 'Hindi mo puwedeng isara ang ticket na ito.');
  if (closingTicket.has(i.channelId)) return warn(i, 'Isinasara na.');
  closingTicket.add(i.channelId);
  try {
    const frames = [3, 2, 1].map(n => embed(`${E.lock} Isinasara ang ticket`, `# ${n}`, RED));
    await animate(i, frames, () => embed(`${E.lock} Paalam!`, 'Binubura na ang channel.', RED), 1000);
    await i.channel.delete(`Isinara ni ${i.user.username}`);
  } finally {
    closingTicket.delete(i.channelId);
  }
}

function handleButton(i) {
  const [action, a, b, c] = i.customId.split(':');
  if (action === 'ticket_open') return handleTicketOpen(i, a, b, c);
  if (action === 'verify') return handleVerify(i, a);
  if (action === 'ticket_close') return handleTicketClose(i);
  if (action === 'ticket_confirm') return handleTicketConfirm(i);
  return warn(i, 'Luma na ang button na ito. Ipa-setup ulit sa admin.');
}

/* ========== Animated status ========== */
function startStatus() {
  const statuses = [
    () => ({ name: `${SHOP.name} 🛒`, type: ActivityType.Watching }),
    () => ({ name: '/products para sa presyo', type: ActivityType.Listening }),
    () => ({ name: 'custom', type: ActivityType.Custom, state: '✨ Open for orders ✨' })
  ];
  let index = 0;
  const update = () => {
    const activity = statuses[index++ % statuses.length]();
    client.user.setPresence({ status: 'online', activities: [activity] });
  };
  update();
  setInterval(update, 20_000); // huwag masyadong mabilis dahil may rate limit
}

/* ========== Events ========== */
client.once(Events.ClientReady, async c => {
  console.log(`Online na si ${c.user.tag}`);
  await loadEmojis(c.application);
  startStatus();
  try {
    await c.application.commands.set([...commands.values()].map(cmd => cmd.data.toJSON()));
    console.log(`Na-register na ang commands (${commands.size})`);
  } catch (err) {
    console.error('Hindi na-register ang commands:', err);
  }
  // Linisin ang lumang cooldown entries
});

client.on(Events.InteractionCreate, async i => {
  if (!i.inCachedGuild() || !(i.isChatInputCommand() || i.isButton() || i.isModalSubmit())) return;
  const label = i.isChatInputCommand() ? `/${i.commandName}` : `${i.isButton() ? 'button' : 'modal'} ${i.customId}`;
  try {
    if (i.isButton()) return await handleButton(i);
    if (i.isModalSubmit()) return await handleModal(i);
    const command = commands.get(i.commandName);
    if (!command) return;
    // Dobleng check ng permission ng gumagamit
    if (command.permission && !i.memberPermissions.has(command.permission)) {
      return await warn(i, 'Wala kang permission para dito.');
    }
    await command.run(i);
  } catch (err) {
    console.error(`Error sa ${label}:`, err);
    // Animated din ang error, at pinapalitan ang loading message
    try {
      const error = fail('May error. Tingnan ang permissions ng bot.');
      if (i.replied || i.deferred) {
        await i.editReply({ content: '', embeds: [notice(`${E.warning} May problema...`, 'Sandali lang.')], components: [] });
        await sleep(SPEED);
        await i.editReply({ embeds: [error] });
      } else {
        await deliver(i, 'Sinusuri', error, true);
      }
    } catch (replyError) {
      console.error('Hindi maipakita ang error:', replyError.message);
    }
  }
});

// Welcome: isang send lang, may card na larawan at detalye ng account
client.on(Events.GuildMemberAdd, async member => {
  if (!WELCOME_CHANNEL_ID) return;
  try {
    const channel = await member.guild.channels.fetch(WELCOME_CHANNEL_ID);
    if (!channel?.isTextBased()) return;

    // Petsa at oras ng pagsali, at detalye ng account
    const joined = Math.floor((member.joinedTimestamp ?? Date.now()) / 1000);
    const created = Math.floor(member.user.createdTimestamp / 1000);
    const ageDays = Math.floor((Date.now() - member.user.createdTimestamp) / 86_400_000);
    const accountType = member.user.bot ? `${E.weed} Bot`
      : ageDays < 7 ? `${E.warning} New Account (wala pang 7 araw)`
      : `${E.world} User account`;

    const text = [
      `${SHOP.emojis.verify} **Welcome sa ${member.guild.name}!**`,
      '',
      `${SHOP.emojis.arrow} Ikaw ang member na **#${member.guild.memberCount}**, ${member}!`,
      `${SHOP.emojis.money} Tingnan ang aming mga serbisyo sa \`/products\``,
      `${SHOP.emojis.world} Mag-open ng ticket para mag-order!`,
      '',
      `${E.verify} **Detalye ng Account**`,
      `**Username:** ${member.user.username}`,
      `**ID:** \`${member.id}\``,
      `**Account Created:** <t:${created}:F> (<t:${created}:R>)`,
      `**Join:** <t:${joined}:F>`,
      '',
      `${SHOP.emojis.warning} Basahin ang rules bago mag-order.`
    ].join('\n');

    const welcome = embed(`${SHOP.emojis.title} Bagong Member!`, text, 0x3a1d6e);
    const files = [];

    if (canvasLib) {
      try {
        const card = await drawCard({
          avatarUrl: avatarOf(member.user),
          title: member.displayName,
          subtitle: `Welcome sa ${SHOP.name}! 🛒`,
          footer: `Member #${member.guild.memberCount} • ${member.guild.name}`,
          accent: '#f5c451'
        });
        files.push(new AttachmentBuilder(card, { name: 'welcome.png' }));
        welcome.setImage('attachment://welcome.png');
      } catch (err) {
        console.error('Welcome card error:', err.message);
      }
    }

    // Kapag walang card, avatar na lang bilang thumbnail
    if (!files.length) welcome.setThumbnail(member.user.displayAvatarURL({ size: 256 }));

    await channel.send({ content: `${member}`, embeds: [welcome], files });
  } catch (err) {
    console.error('Welcome error:', err.message);
  }
});
client.on(Events.Error, err => console.error('Client error:', err));
process.on('unhandledRejection', err => console.error('Unhandled error:', err));

client.login(DISCORD_TOKEN).catch(err => {
  console.error('Hindi maka-login:', err.message);
  process.exit(1);
});
