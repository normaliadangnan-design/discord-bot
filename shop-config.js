// ===== HUNNID SHOP: dito ka lang mag-edit ng laman ng shop =====
module.exports = {
  name: 'HUNNID SHOP',
  color: 0xf5c451,

  // Palitan ng custom emoji mo, hal. '<a:arrow:1234567890123456789>' (GIF: '<a:arrow:ID>')
  // Paalala: sa index.js, pinapalitan ang mga ito ng Application Emojis ng bot
  emojis: {
    title: '<a:weed:1576790166385852597>',       // 🌿 — para sa shop name/title
    arrow: '<a:arrow:1576790662190202950>',       // ➤  — para sa product list
    money: '<a:dollarsign:1576790349190529094>',  // 💵 — para sa presyo at payment
    verify: '<a:verify:1576791687395676220>',     // ✅ — para sa verify button
    world: '<a:world:1576791994481639504>',       // 🌐 — para sa partnership ticket
    warning: '<a:warning:1576823034252361860>',   // ⚠️ — para sa mga babala
    gcash: '<:gcash:1576823961868705936>'         // 💙 — para sa GCash payment
  },

  // Mga binebenta. Kapag nagbago ang presyo, baguhin din ang SERVICES sa index.js
  products: [
    { name: 'Profile Website',              price: '₱350',        description: '🌐 Sariling profile page' },
    { name: 'Discord Server Setup',         price: '₱150',        description: '🛠️ Channels, roles at permissions' },
    { name: 'Ticket Bot Setup',             price: '₱200',        description: '🎫 Ticket system para sa server mo' },
    { name: 'Business / Portfolio Website', price: '₱300 pataas', description: '💼 Isang pahinang website para sa negosyo o mga gawa mo' },
    { name: 'Logo / Banner',                price: '₱50 pataas',  description: '🎨 Simpleng design para sa shop o server mo' },
    { name: 'Custom Bot',                   price: '₱300 pataas', description: '🤖 Giveaway, leveling, verification, logs at iba pa' }
  ],

  // Mga paraan ng bayad. Ilagay ang sarili mong detalye.
  // Makikita ito ng lahat ng nasa ticket, kaya ang ilagay mo lang ay ang kailangan para makapagbayad
  payments: [
    { name: 'GCash', details: '📱 09536398656' }
  ]
};
