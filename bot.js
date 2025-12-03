import { Telegraf, session, Markup } from 'telegraf';
import fs from 'fs';
import path from 'path';
import config from './config.js'; 
import chalk from 'chalk'; 
import archiver from 'archiver';
import { promisify } from 'util';
import stream from 'stream';
import nodemailer from 'nodemailer'; // <-- IMPORT BARU

const pipe = promisify(stream.pipeline);

// --- FUNCTIONS UNTUK DATABASE (loadDB, saveDB, dsb) TIDAK BERUBAH ---
// ... (loadDB, saveDB, dsb tetap di sini)
const loadDB = (dbPath, initialData = '[]') => {
    try {
        if (!fs.existsSync(dbPath)) {
            const dir = path.dirname(dbPath);
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            
            if (dbPath === config.db.templates) {
                const defaultTemplates = {
                    'id': {
                        subjects: ["Masalah Verifikasi Akun Baru ([NUMBER])", "Permintaan Peninjauan Ulang Akun WhatsApp | Login not available |"],
                        messages: ["Halo Tim WhatsApp, saya adalah pemilik sah nomor +[NUMBER]. Saya mengalami error 'Login not available now' saat mencoba login. Ini adalah nomor pribadi saya dan saya mohon bantuannya untuk segera ditinjau agar saya bisa menggunakannya kembali. Terima kasih.", "Kepada tim support, saya telah membeli nomor +[NUMBER] ini dan tidak bisa login karena ada pesan 'Login not available'. Saya membutuhkan akses ini segera untuk keperluan mendesak. Mohon segera diaktifkan. Salam hormat, [USER_NAME]."]
                    },
                    'en': {
                        subjects: ["Account Login Issue - Review Request for (+[NUMBER])", "Immediate Assistance Needed: 'Login not available' on my personal number (+[NUMBER])"],
                        messages: ["Dear WhatsApp Support Team, I am the rightful owner of the number +[NUMBER]. I am currently facing a 'Login not available now' error. This is my personal number, and I urgently need access. Please review the restriction and reactivate the number. Thank Thank you for your swift action.", "Hello, I am reporting an issue with the number +[NUMBER]. When attempting to register, the app shows 'Login not available'. As the new owner of this SIM card, I confirm this is a mistake. Kindly reactivate my access immediately. Regards, [USER_NAME]."]
                    }
                };
                fs.writeFileSync(dbPath, JSON.stringify(defaultTemplates, null, 2));
                return defaultTemplates;
            }

            fs.writeFileSync(dbPath, initialData);
            return JSON.parse(initialData);
        }
        const data = fs.readFileSync(dbPath, 'utf8');
        return JSON.parse(data);
    } catch (error) {
        console.error(chalk.red(`[DB ERROR] Error loading ${path.basename(dbPath)}: ${error.message}`));
        if (dbPath === config.db.templates) return {};
        return JSON.parse(initialData);
    }
};

const saveDB = (dbPath, data) => {
    try {
        fs.writeFileSync(dbPath, JSON.stringify(data, null, 2));
    } catch (error) {
        console.error(chalk.red(`[DB ERROR] Error saving ${path.basename(dbPath)}: ${error.message}`));
    }
};

let users = loadDB(config.db.users);
let logs = loadDB(config.db.logs);
let accounts = loadDB(config.db.accounts);
let fixMerahTemplates = loadDB(config.db.templates); 

if (!fs.existsSync(path.dirname(config.bot.start_image))) {
    fs.mkdirSync(path.dirname(config.bot.start_image), { recursive: true });
    console.log(chalk.yellow('[SETUP] Assets directory created.'));
}

const formatFooter = (text) => {
  return `${text}\n\n${config.design.footer}`;
};

const isOwner = (ctx) => {
  return ctx.from.id === config.bot.owner_id;
};

const isPremium = (ctx) => {
  const user = users.find((u) => u.id === ctx.from.id);
  return isOwner(ctx) || (user && user.premium_until && user.premium_until > Date.now());
};

const updateUser = (ctx) => {
  let user = users.find((u) => u.id === ctx.from.id);
  
  if (!user) {
    user = {
      id: ctx.from.id,
      username: ctx.from.username || `User_${ctx.from.id}`,
      balance: 0,
      premium_until: 0, 
    };
    users.push(user);
    saveDB(config.db.users, users);
    console.log(chalk.blue(`[USER] New user registered: ${user.id}`));
  }
  return user;
};

const checkPremium = async (ctx) => {
    if (isOwner(ctx)) return true; 
    if (isPremium(ctx)) return true; 

    await ctx.answerCbQuery('❌ Fitur ini hanya untuk pengguna Premium!', { show_alert: true });
    
    await ctx.reply(
        formatFooter('🔒 *Akses Ditolak*\n\nFitur ini khusus untuk pengguna Premium. Silakan beli akses atau hubungi Owner.'),
        { parse_mode: config.design.parse_mode, ...Markup.inlineKeyboard([
            Markup.button.callback('💎 Cek Pricelist', 'pricelist')
        ])}
    );
    return false;
};

const prepareRandomEmail = (langCode, number, userName, availableAccounts) => {
    const templates = fixMerahTemplates[langCode];
    if (!templates || templates.subjects.length === 0 || templates.messages.length === 0) {
        console.error(chalk.red(`[ERROR] Template atau pesan untuk bahasa ${langCode} tidak ditemukan.`));
        return null;
    }

    const activeSenders = availableAccounts.filter(acc => acc.status === 'active' && acc.app_password);
    if (activeSenders.length === 0) {
        console.error(chalk.red('[ERROR] Tidak ada akun pengirim email yang aktif dan valid di accounts.json.'));
        return null;
    }
    const randomSender = activeSenders[Math.floor(Math.random() * activeSenders.length)];

    const randomSubject = templates.subjects[Math.floor(Math.random() * templates.subjects.length)];
    const randomBody = templates.messages[Math.floor(Math.random() * templates.messages.length)];

    const subject = randomSubject.replace(/\[NUMBER\]/g, number);
    const body = randomBody
        .replace(/\[NUMBER\]/g, number)
        .replace(/\[USER_NAME\]/g, userName); 

    return {
        from: randomSender.email,
        appPassword: randomSender.app_password, 
        subject: subject,
        body: body,
        to: 'android@support.whatsapp.com',
        provider: randomSender.provider // Tambahkan provider untuk konfigurasi transporter
    };
};

const premiumUsersList = (detailed = false) => {
    const premiumUsers = users.filter(u => u.premium_until && u.premium_until > Date.now())
        .sort((a, b) => a.premium_until - b.premium_until);

    if (premiumUsers.length === 0) {
        return '⭐ Tidak ada user premium aktif.';
    }
    
    if (!detailed) return `⭐ *${premiumUsers.length}* user Premium aktif.`;

    let text = '📜 *Daftar User Premium Aktif:*\n';
    premiumUsers.forEach((user, index) => {
        const expiryDate = new Date(user.premium_until).toLocaleDateString('id-ID', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'Asia/Jakarta' });
        text += `${index + 1}. \`${user.username || 'N/A'}\` (ID: ${user.id})\n`
              + `   - Exp: *${expiryDate}*\n`;
    });
    return text;
};

// --- FUNGSI PENGIRIMAN EMAIL NYATA ---
const sendFixMerahEmail = async (data) => {
    // Konfigurasi transporter untuk Gmail (Asumsi provider utama)
    const transporter = nodemailer.createTransport({
        host: "smtp.gmail.com", 
        port: 587,
        secure: false, 
        auth: {
            user: data.from,
            pass: data.appPassword, // Pastikan ini menyertakan spasi!
        },
    });

    const mailOptions = {
        from: data.from,
        to: data.to,
        subject: data.subject,
        text: data.body, 
    };

    const info = await transporter.sendMail(mailOptions);
    return info;
};
// -------------------------------------


// --- KEYBOARDS & CONSTANTS ---
const subscriptionKeyboard = (inviteLink) => Markup.inlineKeyboard([
    [Markup.button.url('📩 Join Channel Resmi', inviteLink)],
    [Markup.button.callback('✅ Verifikasi Keanggotaan', 'verify_subscription')]
]);

const backButton = Markup.inlineKeyboard([
  Markup.button.callback('⬅️ Kembali ke Menu Utama', 'back_to_start'),
]);

const backToOwnerMenu = Markup.inlineKeyboard([
    Markup.button.callback('⬅️ Kembali ke Owner Menu', 'back_to_ownermenu'),
]);

const mainKeyboard = Markup.inlineKeyboard([
  [
    Markup.button.callback('🛠️ Fix Merah', 'fix_merah'),
  ],
  [
    Markup.button.callback('💎 Pricelist & Premium', 'pricelist'),
    Markup.button.callback('ℹ️ Info Bot', 'info_bot'),
    Markup.button.url('👑 Owner', `tg://user?id=${config.bot.owner_id}`)
  ],
]);

const ownerMenuKeyboard = Markup.inlineKeyboard([
    [
        Markup.button.callback('👤 Kelola Premium', 'owner_manage_prem'),
        Markup.button.callback('💰 Kelola Saldo', 'owner_manage_balance'),
    ],
    [
        Markup.button.callback('➕ Tambah Akun Email', 'owner_add_email'),
        Markup.button.callback('➕ Tambah Template', 'owner_add_template'),
    ],
    [
        Markup.button.callback('📢 Broadcast All', 'owner_broadcast_all'),
        Markup.button.callback('📢 Broadcast Premium', 'owner_broadcast_prem'),
    ],
    [
        Markup.button.callback('🏠 Kembali ke Menu User', 'back_to_start'),
    ]
]);

const getFixMerahLangKeyboard = () => {
    const buttons = config.tools.fix_merah_languages.map(lang => 
        Markup.button.callback(lang.name, `select_lang_${lang.code}`)
    );
    const rows = [];
    for (let i = 0; i < buttons.length; i += 2) {
        rows.push(buttons.slice(i, i + 2));
    }
    return Markup.inlineKeyboard([
        ...rows,
        [Markup.button.callback('⬅️ Batal', 'back_to_start')]
    ]);
};

const premiumManageKeyboard = Markup.inlineKeyboard([
    [
        Markup.button.callback('➕ Tambah Premium', 'owner_add_prem_input'),
        Markup.button.callback('➖ Hapus Premium', 'owner_remove_prem_input'),
    ],
    [
        Markup.button.callback('📜 Daftar Premium', 'listprem_action'),
    ],
    backToOwnerMenu.reply_markup.inline_keyboard[0]
]);

const bot = new Telegraf(config.bot.token);
bot.use(session());

bot.use((ctx, next) => {
  if ((ctx.callbackQuery || ctx.message) && typeof ctx.session === 'undefined') {
    ctx.session = {};
    console.warn(chalk.yellow(`[Session Fix] Session was undefined for user ${ctx.from.id}. Re-initializing.`));
  }
  if (ctx.from) {
    updateUser(ctx);
  }
  return next();
});

// --- MIDDLEWARE SUBSCRIPTION CHECK ---
const checkSubscription = async (ctx, next) => {
    if (isOwner(ctx)) return next(); 

    const channelId = config.subscription.channel_id;
    const inviteLink = config.subscription.invite_link;

    if (!channelId || !inviteLink) {
        console.warn(chalk.yellow('[SUBSCRIPTION] Channel ID atau Invite Link missing. Bypassing check.'));
        return next();
    }

    try {
        const member = await ctx.telegram.getChatMember(channelId, ctx.from.id);
        const status = member.status;

        if (['creator', 'administrator', 'member'].includes(status)) {
            return next();
        }

    } catch (error) {
        console.error(chalk.red(`[SUBSCRIPTION ERROR] Gagal cek status user ${ctx.from.id}. Pastikan bot admin di channel: ${error.message}`));
    }
    
    const denialMessage = formatFooter('🚫 *Akses Ditolak*\n\nUntuk menggunakan Edogawa Bot, kamu harus join dulu ke channel/grup resmi kami.');

    if (ctx.callbackQuery) {
        await ctx.answerCbQuery('🚫 Akses Ditolak. Harap Join Channel terlebih dahulu.', { show_alert: true });
        try {
            await ctx.editMessageCaption(denialMessage, { ...subscriptionKeyboard(inviteLink), parse_mode: config.design.parse_mode });
        } catch (e) {
            await ctx.reply(denialMessage, { ...subscriptionKeyboard(inviteLink), parse_mode: config.design.parse_mode });
        }
    } else {
        await ctx.reply(denialMessage, { ...subscriptionKeyboard(inviteLink), parse_mode: config.design.parse_mode });
    }
};

bot.use(checkSubscription);

// --- HANDLER UNTUK VERIFIKASI SUBSCRIPTION ---
bot.action('verify_subscription', async (ctx) => {
    const channelId = config.subscription.channel_id;
    const inviteLink = config.subscription.invite_link;

    if (!channelId || !inviteLink) {
        return ctx.answerCbQuery('❌ Config Channel/Grup tidak ditemukan.', { show_alert: true });
    }
    
    try {
        const member = await ctx.telegram.getChatMember(channelId, ctx.from.id);
        const status = member.status;
        
        if (['creator', 'administrator', 'member'].includes(status)) {
            await ctx.answerCbQuery('✅ Verifikasi Berhasil! Selamat datang.', { show_alert: true });
            await showMainMenu(ctx); 
        } else {
            await ctx.answerCbQuery('❌ Anda belum bergabung atau status keanggotaan belum terdeteksi. Silakan coba lagi.', { show_alert: true });
            await ctx.editMessageCaption(
                formatFooter('🚫 *Akses Ditolak*\n\nUntuk menggunakan Edogawa Bot, kamu harus join dulu ke channel/grup resmi kami.'),
                { ...subscriptionKeyboard(inviteLink), parse_mode: config.design.parse_mode }
            );
        }
    } catch (error) {
         await ctx.answerCbQuery('❌ Terjadi kesalahan saat memverifikasi. Mohon hubungi Owner.', { show_alert: true });
         console.error(chalk.red(`[VERIFY ERROR]: ${error.message}`));
    }
});


const showMainMenu = async (ctx) => {
  const user = users.find(u => u.id === ctx.from.id);
  const premiumStatus = isPremium(ctx) ? '✅ Aktif' : '❌ Nonaktif';
  
  const welcomeText = `🤖 *${config.bot.name}*\nHai — *${
    user.username || ctx.from.first_name
  }*, selamat datang kembali!\n\n` +
  `⭐ Status Premium: ${premiumStatus}\n` +
  `💰 Saldo: ${user.balance.toLocaleString('id-ID') || 0} IDR\n\n` +
  `Pilih menu di bawah:`;

  const photoPayload = { source: config.bot.start_image };

  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageCaption(
        formatFooter(welcomeText),
        { ...mainKeyboard, parse_mode: config.design.parse_mode }
      );
      return ctx.answerCbQuery();
    } catch (error) {
      await ctx.replyWithPhoto(photoPayload, {
        caption: formatFooter(welcomeText),
        parse_mode: config.design.parse_mode,
        ...mainKeyboard,
      });
      return ctx.answerCbQuery();
    }
  }

  try {
    if (fs.existsSync(config.bot.start_image)) {
        await ctx.replyWithPhoto(photoPayload, {
            caption: formatFooter(welcomeText),
            parse_mode: config.design.parse_mode,
            ...mainKeyboard,
        });
    } else {
        await ctx.reply(formatFooter(welcomeText), { parse_mode: config.design.parse_mode, ...mainKeyboard });
    }
  } catch (e) {
      await ctx.reply(formatFooter(welcomeText), { parse_mode: config.design.parse_mode, ...mainKeyboard });
  }
};

bot.start(async (ctx) => {
    console.log(chalk.hex('#FF6347').bold(`[START] User ${ctx.from.id} (@${ctx.from.username || 'N/A'}) started the bot.`));
    await showMainMenu(ctx);
    
    try {
        if (fs.existsSync(config.bot.start_audio)) {
            await ctx.replyWithAudio({ source: config.bot.start_audio });
        }
    } catch (error) {
        console.error(chalk.yellow('[WARN] Error on /start (Audio):'), error.message);
    }
});

bot.action('back_to_start', async (ctx) => {
  ctx.session = {}; 
  await showMainMenu(ctx);
});

bot.command('ownermenu', async (ctx) => {
    if (!isOwner(ctx)) return ctx.reply('❌ Anda bukan Owner.');
    
    const ownerPhotoPath = config.bot.start_image; 
    const photoPayload = { source: ownerPhotoPath };
    
    const menuText = formatFooter(`⚙️ *Owner Menu - ${config.bot.owner.name}*\n\nPilih opsi manajemen:`);
    
    try {
        await ctx.replyWithPhoto(
            photoPayload,
            { 
                caption: menuText, 
                ...ownerMenuKeyboard, 
                parse_mode: config.design.parse_mode 
            }
        );
    } catch (e) {
        console.error(chalk.red('[OWNER MENU] Failed to send photo, falling back to text:'), e.message);
        await ctx.reply(
            menuText,
            { ...ownerMenuKeyboard, parse_mode: config.design.parse_mode }
        );
    }
});

bot.action('back_to_ownermenu', async (ctx) => {
    if (!isOwner(ctx)) return ctx.answerCbQuery('❌ Unauthorized');

    const menuText = formatFooter(`⚙️ *Owner Menu - ${config.bot.owner.name}*\n\nPilih opsi manajemen:`);

    try {
         await ctx.editMessageCaption(
            menuText,
            { ...ownerMenuKeyboard, parse_mode: config.design.parse_mode }
        );
    } catch (e) {
        const ownerPhotoPath = config.bot.start_image; 
        const photoPayload = { source: ownerPhotoPath };
        
        await ctx.replyWithPhoto(
             photoPayload,
             { 
                 caption: menuText,
                 ...ownerMenuKeyboard, 
                 parse_mode: config.design.parse_mode 
             }
        );
    }
    
    ctx.session = {}; 
    await ctx.answerCbQuery();
});

bot.action('owner_add_email', async (ctx) => {
    if (!isOwner(ctx)) return ctx.answerCbQuery('❌ Unauthorized');
    ctx.session.awaitingAddEmail = true;
    await ctx.editMessageCaption(
        formatFooter('➕ *Tambah Akun Email Pengirim*\n\nMasukkan data dengan format:\n`email|app_password|provider`\nContoh: `aku@gmail.com|abcd efgh ijkl mnop|gmail`'),
        { ...backToOwnerMenu, parse_mode: config.design.parse_mode }
    );
    await ctx.answerCbQuery();
});

bot.action('owner_manage_prem', async (ctx) => {
    if (!isOwner(ctx)) return ctx.answerCbQuery('❌ Unauthorized');

    const listPremText = premiumUsersList();
    
    await ctx.editMessageCaption(
        formatFooter(`👤 *Manajemen Premium*\n\nPilih aksi yang ingin dilakukan:\n\n${listPremText}`),
        { ...premiumManageKeyboard, parse_mode: config.design.parse_mode }
    );
    await ctx.answerCbQuery();
});

bot.action('owner_add_prem_input', async (ctx) => {
    if (!isOwner(ctx)) return ctx.answerCbQuery('❌ Unauthorized');
    
    ctx.session.awaitingAddPremInput = true;
    await ctx.editMessageCaption(
        formatFooter('➕ *Tambah Akses Premium*\n\nMasukkan data dengan format:\n`ID_Telegram|Jumlah_Hari`\nContoh: `12345678|30`'),
        { ...backToOwnerMenu, parse_mode: config.design.parse_mode }
    );
    await ctx.answerCbQuery();
});

bot.action('owner_remove_prem_input', async (ctx) => {
    if (!isOwner(ctx)) return ctx.answerCbQuery('❌ Unauthorized');
    
    ctx.session.awaitingRemovePremInput = true;
    await ctx.editMessageCaption(
        formatFooter('➖ *Hapus Akses Premium*\n\nMasukkan *ID Telegram* pengguna yang ingin dihapus akses Premiumnya.\nContoh: `12345678`'),
        { ...backToOwnerMenu, parse_mode: config.design.parse_mode }
    );
    await ctx.answerCbQuery();
});

bot.action('listprem_action', async (ctx) => {
    if (!isOwner(ctx)) return ctx.answerCbQuery('❌ Unauthorized');
    
    const text = premiumUsersList(true);
    
    await ctx.answerCbQuery('Memuat daftar premium...', { show_alert: true });
    
    await ctx.editMessageCaption(
        formatFooter(`👤 *Manajemen Premium*\n\n${text}`),
        { ...premiumManageKeyboard, parse_mode: config.design.parse_mode }
    );
});

bot.action('owner_add_template', async (ctx) => {
    if (!isOwner(ctx)) return ctx.answerCbQuery('❌ Unauthorized');
    const langList = config.tools.fix_merah_languages.map(l => `\`${l.code}\` (${l.name})`).join(', ');
    ctx.session.awaitingAddTemplate = true;
    await ctx.editMessageCaption(
        formatFooter('➕ *Tambah Template Fix Merah*\n\nMasukkan data dengan format:\n`lang_code|subject|message`\n\n*Kode Bahasa yang tersedia:* ' + langList +
                     '\n\n*Catatan:* Gunakan `[NUMBER]` untuk nomor telepon dan `[USER_NAME]` untuk nama pengguna.'),
        { ...backToOwnerMenu, parse_mode: config.design.parse_mode }
    );
    await ctx.answerCbQuery();
});

bot.action('owner_manage_balance', async (ctx) => {
    if (!isOwner(ctx)) return ctx.answerCbQuery('❌ Unauthorized');
    await ctx.editMessageCaption(
        formatFooter('Gunakan Command:\n- `/addsaldo <id> <jumlah>`'),
        { ...backToOwnerMenu, parse_mode: config.design.parse_mode }
    );
    await ctx.answerCbQuery();
});

bot.action('owner_broadcast_all', async (ctx) => {
    if (!isOwner(ctx)) return ctx.answerCbQuery('❌ Unauthorized');
    await ctx.editMessageCaption(
        formatFooter('Gunakan Command:\n- Reply pesan lalu ketik `/broadcastall`'),
        { ...backToOwnerMenu, parse_mode: config.design.parse_mode }
    );
    await ctx.answerCbQuery();
});

bot.action('owner_broadcast_prem', async (ctx) => {
    if (!isOwner(ctx)) return ctx.answerCbQuery('❌ Unauthorized');
    await ctx.editMessageCaption(
        formatFooter('Gunakan Command:\n- Reply pesan lalu ketik `/broadcastpremium`'),
        { ...backToOwnerMenu, parse_mode: config.design.parse_mode }
    );
    await ctx.answerCbQuery();
});

bot.action('fix_merah', async (ctx) => {
    if (!await checkPremium(ctx)) return;
    
    if (accounts.filter(acc => acc.status === 'active' && acc.app_password).length === 0) {
        await ctx.answerCbQuery('❌ Tidak ada akun email pengirim yang aktif.', { show_alert: true });
        return ctx.reply(formatFooter('❌ *Kesalahan Sistem*\n\nTidak ada akun email pengirim yang terdaftar atau aktif. Mohon hubungi Owner.'), { ...backButton, parse_mode: config.design.parse_mode });
    }

    await ctx.editMessageCaption(
      formatFooter('🛠️ *Fix Merah*\n\nSilakan pilih bahasa yang ingin digunakan untuk proses Fix Merah:'),
      getFixMerahLangKeyboard()
    );
    await ctx.answerCbQuery();
});

bot.action(/^select_lang_(.+)$/, async (ctx) => {
    if (!await checkPremium(ctx)) return;
    
    const langCode = ctx.match[1];
    const lang = config.tools.fix_merah_languages.find(l => l.code === langCode);

    if (!lang) return ctx.answerCbQuery('❌ Kode bahasa tidak valid.', { show_alert: true });

    ctx.session.selectedLang = langCode;
    ctx.session.awaitingFixMerahNumber = true; 
    
    await ctx.editMessageCaption(
        formatFooter(`✅ Bahasa dipilih: *${lang.name}*\n\nSekarang, silakan masukkan nomor WhatsApp yang bermasalah (cth: +62812xxx):`),
        { ...backButton, parse_mode: config.design.parse_mode }
    );
    await ctx.answerCbQuery(`Bahasa diatur ke ${lang.name}`);
});

bot.action('pairing_wa', async (ctx) => {
    if (!await checkPremium(ctx)) return;
    ctx.session.awaitingPairingNumber = true;
    await ctx.editMessageCaption(
      formatFooter('🔗 *Pairing WA*\n\n(Fitur ini belum diimplementasikan)\n\nMasukkan nomor WhatsApp *termasuk* kode negara (cth: 62812xxx) untuk pairing:'),
      { ...backButton, parse_mode: config.design.parse_mode }
    );
    await ctx.answerCbQuery();
});

bot.action('cek_bio', async (ctx) => {
    if (!await checkPremium(ctx)) return;
    await ctx.editMessageCaption(
      formatFooter('🔍 *Cek Bio*\n\nPilih mode Cek Bio:'),
      Markup.inlineKeyboard([
        [
          Markup.button.callback('🔍 Cek Bio (Nomor Tunggal)', 'cek_bio_number'),
          Markup.button.callback('📄 Cek Bio (Massal TXT)', 'cek_bio_txt')
        ],
        backButton.reply_markup.inline_keyboard[0]
      ])
    );
    await ctx.answerCbQuery();
});

bot.action('cek_bio_number', async (ctx) => {
    if (!await checkPremium(ctx)) return;
    ctx.session.awaitingCekBioNumber = true;
    await ctx.editMessageCaption(
        formatFooter('Masukkan nomor WhatsApp yang ingin dicek Bio-nya (cth: 62812xxx):'),
        { ...backButton, parse_mode: config.design.parse_mode }
    );
    await ctx.answerCbQuery();
});

bot.action('cek_bio_txt', async (ctx) => {
    if (!await checkPremium(ctx)) return;
    ctx.session.awaitingCekBioTxt = true;
    await ctx.editMessageCaption(
        formatFooter('Silakan reply file `.txt` yang berisi daftar nomor.'),
        { ...backButton, parse_mode: config.design.parse_mode }
    );
    await ctx.answerCbQuery();
});

bot.action('email_tools', async (ctx) => {
    if (!await checkPremium(ctx)) return;
    await ctx.editMessageCaption(
      formatFooter('📧 *Email Tools*\n\nPilih alat manajemen email:'),
      Markup.inlineKeyboard([
        [
          Markup.button.callback('⚙️ Email Tool 1', 'email_tool_1'),
          Markup.button.callback('⚙️ Email Tool 2', 'email_tool_2')
        ],
        backButton.reply_markup.inline_keyboard[0]
      ])
    );
    await ctx.answerCbQuery();
});

bot.action('info_bot', async (ctx) => {
  const text = `🤖 *Tentang ${config.bot.name}*\n\n` +
               `Bot ini dikembangkan untuk memudahkan manajemen akun WhatsApp dan utilitas lainnya.\n\n` +
               `Dibuat oleh: ${config.bot.owner.name}`;
  await ctx.editMessageCaption(formatFooter(text), { ...backButton, parse_mode: config.design.parse_mode, });
  await ctx.answerCbQuery();
});

bot.action('pricelist', async (ctx) => {
  const text = `💰 *Pricelist & Premium*\n\n` +
               `*Fix Merah:*\n- Premium: GRATIS\n- Non-Premium: ${config.tools.fix_merah_cost.toLocaleString('id-ID')} IDR/sekali coba\n\n` +
               `*Akses Premium:*\n- 10 Hari: Rp 15.000\n- 20 Hari: Rp 30.000\n\n` +
               `Silakan hubungi Owner untuk pembelian akses premium atau top-up saldo.`;
  
  await ctx.editMessageCaption(formatFooter(text), { ...backButton, parse_mode: config.design.parse_mode, });
  await ctx.answerCbQuery();
});

bot.on('text', async (ctx, next) => {
  const text = ctx.message.text.trim();

  if (text.startsWith('/')) {
    return next();
  }
  
  if (isOwner(ctx)) {
    if (ctx.session.awaitingAddPremInput) {
        ctx.session.awaitingAddPremInput = false;
        const parts = text.split('|').map(p => p.trim());
        
        if (parts.length !== 2) {
            return ctx.reply(formatFooter('❌ Format salah. Harap gunakan: `ID_Telegram|Jumlah_Hari`'), { parse_mode: config.design.parse_mode });
        }
        
        const userId = parseInt(parts[0]);
        const days = parseInt(parts[1]);

        if (isNaN(userId) || isNaN(days) || days <= 0) {
            return ctx.reply(formatFooter('❌ ID User dan Jumlah Hari harus berupa angka valid (> 0 hari).'), { parse_mode: config.design.parse_mode });
        }
        
        let user = users.find(u => u.id === userId);
        if (!user) { user = { id: userId, username: `User_${userId}`, balance: 0, premium_until: 0 }; users.push(user); }

        const MS_PER_DAY = 24 * 60 * 60 * 1000;
        const baseTime = user.premium_until > Date.now() ? user.premium_until : Date.now();
        const expirationTime = baseTime + (days * MS_PER_DAY);
        user.premium_until = expirationTime;
        saveDB(config.db.users, users);

        const expiryDate = new Date(expirationTime).toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Jakarta' });
        
        await ctx.reply(formatFooter(`✅ Akses Premium untuk ID *${userId}* berhasil diatur.\nDitambahkan: *${days} hari*\nBerlaku hingga: *${expiryDate}*`), { parse_mode: config.design.parse_mode });
        console.log(chalk.cyan(`[PREM] Added ${days} days to ${userId} via button.`));
        return;
    }

    if (ctx.session.awaitingRemovePremInput) {
        ctx.session.awaitingRemovePremInput = false;
        
        const userId = parseInt(text.trim());
        
        if (isNaN(userId)) {
            return ctx.reply(formatFooter('❌ ID User harus berupa angka valid.'), { parse_mode: config.design.parse_mode });
        }

        let user = users.find(u => u.id === userId);
        
        if (user) {
            user.premium_until = 0;
            saveDB(config.db.users, users);
            await ctx.reply(formatFooter(`✅ Akses premium dihapus untuk ID *${userId}*.`), { parse_mode: config.design.parse_mode });
            console.log(chalk.cyan(`[PREM] Removed access from ${userId} via button.`));
        } else {
            await ctx.reply(formatFooter(`❌ User ID *${userId}* tidak ditemukan.`), { parse_mode: config.design.parse_mode });
        }
        return;
    }
  
    if (ctx.session.awaitingAddEmail) {
        ctx.session.awaitingAddEmail = false;
        const parts = text.split('|').map(p => p.trim());
        
        if (parts.length !== 3) {
            return ctx.reply(formatFooter('❌ Format salah. Harap gunakan: `email|app_password|provider`'), { parse_mode: config.design.parse_mode });
        }
        
        const [email, appPassword, provider] = parts;
        
        if (accounts.some(acc => acc.email === email)) {
            return ctx.reply(formatFooter(`❌ Email *${email}* sudah terdaftar.`), { parse_mode: config.design.parse_mode });
        }

        const newAccount = {
            id: accounts.length > 0 ? Math.max(...accounts.map(a => a.id)) + 1 : 1,
            email: email,
            provider: provider,
            app_password: appPassword,
            status: 'active',
            owner_note: `Ditambahkan oleh Owner pada ${new Date().toLocaleString('id-ID')}`
        };

        accounts.push(newAccount);
        saveDB(config.db.accounts, accounts);

        await ctx.reply(formatFooter(`✅ Akun Email baru berhasil ditambahkan:\n*Email:* \`${email}\`\n*ID Akun:* ${newAccount.id}`), { parse_mode: config.design.parse_mode });
        console.log(chalk.cyan(`[OWNER] Added new email: ${email}`));
        return;
    }

    if (ctx.session.awaitingAddTemplate) {
        ctx.session.awaitingAddTemplate = false;
        const parts = text.split('|').map(p => p.trim());

        if (parts.length !== 3) {
            return ctx.reply(formatFooter('❌ Format salah. Harap gunakan: `lang_code|subject|message`'), { parse_mode: config.design.parse_mode });
        }

        const [langCode, subject, message] = parts;
        const supportedLangs = config.tools.fix_merah_languages.map(l => l.code);
        
        if (!supportedLangs.includes(langCode)) {
            return ctx.reply(formatFooter('❌ Kode bahasa tidak didukung. Harap cek daftar kode bahasa.'), { parse_mode: config.design.parse_mode });
        }

        if (!fixMerahTemplates[langCode]) {
            fixMerahTemplates[langCode] = { subjects: [], messages: [] };
        }

        fixMerahTemplates[langCode].subjects.push(subject);
        fixMerahTemplates[langCode].messages.push(message);
        saveDB(config.db.templates, fixMerahTemplates);

        await ctx.reply(formatFooter(`✅ Template baru untuk bahasa \`${langCode}\` berhasil ditambahkan:\n*Subjek:* \`${subject}\`\n*Pesan:* \`${message.substring(0, 50)}...\``), { parse_mode: config.design.parse_mode });
        console.log(chalk.cyan(`[OWNER] Added new template for lang: ${langCode}`));
        return;
    }
  }

  if (ctx.session.awaitingFixMerahNumber) {
    if (!isPremium(ctx)) return ctx.reply('❌ Akses premium diperlukan untuk fitur ini.');

    ctx.session.awaitingFixMerahNumber = false;
    
    const number = text.replace(/[^0-9+]/g, ''); 
    const langCode = ctx.session.selectedLang;
    const userName = ctx.from.first_name || ctx.from.username || 'Pengguna Telegram';

    const emailData = prepareRandomEmail(langCode, number, userName, accounts);

    if (!emailData) {
        await ctx.reply('❌ Gagal menyiapkan email. Tidak ada template atau akun pengirim aktif.');
        ctx.session.selectedLang = null;
        return;
    }

    // --- MULAI PENGIRIMAN EMAIL NYATA ---
    try {
        const loadingMsg = await ctx.reply('⏳ Mengirim email ke WhatsApp Support...');
        await sendFixMerahEmail(emailData); 

        await ctx.telegram.editMessageText(
            loadingMsg.chat.id, 
            loadingMsg.message_id, 
            null, 
            formatFooter(`✅ *Permintaan Fix Merah Terkirim*\n\n` +
            `Nomor: *${number}*\n` +
            `Bahasa: ${config.tools.fix_merah_languages.find(l => l.code === langCode)?.name || 'Default'}\n` +
            `Dikirim oleh: \`${emailData.from}\`\n\n` +
            `Pesan telah dikirim ke Tim Dukungan WhatsApp. Harap tunggu balasan selama 1-24 jam.`),
            { parse_mode: config.design.parse_mode }
        );
        console.log(chalk.green(`[EMAIL] Fix Merah email sent successfully from ${emailData.from}.`));
    } catch (error) {
        // Log error di console
        console.error(chalk.red(`[EMAIL ERROR] Failed to send Fix Merah email: ${error.message}`));
        
        // Coba kirim pesan error kembali ke user
        await ctx.reply(
            formatFooter(`❌ *Gagal Mengirim Email*\n\nTerjadi kesalahan saat mencoba mengirim email.\n\nDetail Error: \`${error.message}\`\n\n*(Penting: Pastikan App Password diinput dengan spasi lengkap!)*`),
            { parse_mode: config.design.parse_mode }
        );
    }
    // --- AKHIR PENGIRIMAN EMAIL NYATA ---
    
    ctx.session.selectedLang = null; 
    return;
  }
  
  if (ctx.session.awaitingPairingNumber) {
    ctx.session.awaitingPairingNumber = false;
    await ctx.reply(`[PROCESS] Pairing WA untuk nomor: *${text}* sedang dimulai... (Fitur Belum Aktif)`, { parse_mode: config.design.parse_mode });
    console.log(chalk.green(`[PAIRING] User ${ctx.from.id} initiating pairing for ${text}`));
    return;
  }

  if (ctx.session.awaitingCekBioNumber) {
    ctx.session.awaitingCekBioNumber = false;
    await ctx.reply(`[PROCESS] Cek Bio untuk nomor: *${text}* sedang diproses... (Fitur Belum Aktif)`, { parse_mode: config.design.parse_mode });
    console.log(chalk.green(`[CEKBIO] User ${ctx.from.id} checking single number ${text}`));
    return;
  }

  next();
});

bot.on('document', async (ctx, next) => {
    if (ctx.session.awaitingCekBioTxt) {
        const doc = ctx.message.document;
        if (doc.file_name && doc.file_name.endsWith('.txt')) {
            ctx.session.awaitingCekBioTxt = false;
            await ctx.reply(`[PROCESS] Menerima file *${doc.file_name}*. Proses Cek Bio Massal sedang dimulai... (Fitur Belum Aktif)`, { parse_mode: config.design.parse_mode });
            console.log(chalk.green(`[CEKBIO] User ${ctx.from.id} received mass file ${doc.file_name}`));
            return;
        } else {
            await ctx.reply('❌ File harus berupa `.txt`. Silakan coba lagi.');
            return;
        }
    }
    next();
});

async function handleBroadcast(ctx, targetUsers) {
  if (!isOwner(ctx)) return;

  if (!ctx.message.reply_to_message) {
    return ctx.reply(formatFooter('❌ *Gagal Broadcast*\nSilakan reply ke pesan yang ingin Anda broadcast.'), { parse_mode: config.design.parse_mode });
  }

  const msgToBroadcast = ctx.message.reply_to_message;
  const fromChatId = msgToBroadcast.chat.id;
  const messageId = msgToBroadcast.message_id;

  if (targetUsers.length === 0) return ctx.reply(formatFooter('Tidak ada target user.'), { parse_mode: config.design.parse_mode });

  const initialMsg = await ctx.reply(formatFooter(`Memulai broadcast ke *${targetUsers.length}* user...`), { parse_mode: config.design.parse_mode });

  let success = 0;
  let failed = 0;

  for (const user of targetUsers) {
    try {
      await bot.telegram.copyMessage(user.id, fromChatId, messageId);
      success++;
    } catch (error) {
      if (error.response && error.response.error_code === 403) {
        console.log(chalk.yellow(`[BROADCAST] User ${user.id} blocked the bot.`));
      } else {
        console.error(chalk.red(`[BROADCAST ERROR] Gagal kirim ke ${user.id}: ${error.message}`));
      }
      failed++;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }

  let summary = `✅ *Broadcast Selesai*\n🎯 Total Target: ${targetUsers.length}\n👍 Sukses: ${success}\n❌ Gagal: ${failed}`;
  await bot.telegram.editMessageText(initialMsg.chat.id, initialMsg.message_id, null, formatFooter(summary), { parse_mode: config.design.parse_mode });
  console.log(chalk.blue(`[BROADCAST] Completed. Success: ${success}, Failed: ${failed}`));
}

// --- BACKUP FUNCTIONS ---

const createBackupZip = async () => {
    const backupDir = path.join(process.cwd(), 'backups');
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir);

    const output = path.join(backupDir, `backup_${Date.now()}.zip`);
    const archive = archiver('zip', { zlib: { level: 9 } });
    const fileStream = fs.createWriteStream(output);

    archive.pipe(fileStream);
    
    archive.file('bot.js', { name: 'bot.js' });
    archive.file('config.js', { name: 'config.js' });
    archive.file('package.json', { name: 'package.json' });

    archive.directory('database/', 'database');
    archive.directory('assets/', 'assets'); 
    
    archive.finalize();

    await new Promise((resolve, reject) => {
        fileStream.on('close', resolve);
        archive.on('error', reject);
    });

    return output;
};


// --- COMMAND BACKUP (OWNER ONLY) ---
bot.command('backup', async (ctx) => {
    if (!isOwner(ctx)) return;

    const msg = await ctx.reply('⏳ Memproses backup data...');
    try {
        const zipPath = await createBackupZip();
        
        await ctx.telegram.sendDocument(
            config.bot.owner_id, 
            { source: zipPath, filename: path.basename(zipPath) },
            { caption: '✅ Backup data bot berhasil dibuat.' }
        );

        fs.unlinkSync(zipPath);
        
        await ctx.telegram.editMessageText(msg.chat.id, msg.message_id, null, '✅ Backup berhasil dikirim ke chat Owner.');
        console.log(chalk.green(`[BACKUP] Backup sent to owner ${config.bot.owner_id}`));

    } catch (error) {
        await ctx.telegram.editMessageText(msg.chat.id, msg.message_id, null, `❌ Gagal membuat backup: ${error.message}`);
        console.error(chalk.red('[BACKUP ERROR]:'), error);
    }
});


// --- AUTO BACKUP SCHEDULER (1 JAM) ---
setInterval(async () => {
    console.log(chalk.magenta('[SCHEDULER] Running hourly auto-backup...'));
    try {
        const zipPath = await createBackupZip();
        
        await bot.telegram.sendDocument(
            config.bot.owner_id, 
            { source: zipPath, filename: path.basename(zipPath) },
            { caption: `Hourly Auto Backup [${new Date().toLocaleString('id-ID')}]` }
        );
        
        fs.unlinkSync(zipPath);
        console.log(chalk.green('[SCHEDULER] Auto-backup success.'));
    } catch (error) {
        console.error(chalk.red('[SCHEDULER ERROR] Auto-backup failed:'), error.message);
    }
}, 60 * 60 * 1000); 


bot.command(['broadcastall', 'bcall'], async (ctx) => await handleBroadcast(ctx, users)); 
bot.command(['broadcastpremium', 'bcprem'], async (ctx) => {
  const premiumUsers = users.filter(u => u.premium_until && u.premium_until > Date.now());
  await handleBroadcast(ctx, premiumUsers);
});

bot.command('addprem', async (ctx) => {
    if (!isOwner(ctx)) return;
    const args = ctx.message.text.split(' ');
    if (args.length < 3) return ctx.reply(formatFooter('Format: `/addprem <id_user> <jumlah_hari>`'), { parse_mode: config.design.parse_mode });
    const userId = parseInt(args[1]);
    const days = parseInt(args[2]);
    if (isNaN(userId) || isNaN(days) || days <= 0) return ctx.reply(formatFooter('❌ ID User dan Jumlah Hari harus berupa angka valid (> 0 hari).'), { parse_mode: config.design.parse_mode });

    let user = users.find(u => u.id === userId);
    if (!user) { user = { id: userId, username: `User_${userId}`, balance: 0, premium_until: 0 }; users.push(user); }

    const MS_PER_DAY = 24 * 60 * 60 * 1000;
    const baseTime = user.premium_until > Date.now() ? user.premium_until : Date.now();
    const expirationTime = baseTime + (days * MS_PER_DAY);
    user.premium_until = expirationTime;
    saveDB(config.db.users, users);

    const expiryDate = new Date(expirationTime).toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Jakarta' });
    
    await ctx.reply(formatFooter(`✅ Akses Premium untuk ID *${userId}* berhasil diatur.\nBerlaku hingga: *${expiryDate}*`), { parse_mode: config.design.parse_mode });
    console.log(chalk.cyan(`[PREM] Added ${days} days to ${userId}`));
});

bot.command('delprem', async (ctx) => {
    if (!isOwner(ctx)) return;
    const args = ctx.message.text.split(' ');
    if (args.length < 2) return ctx.reply(formatFooter('Format: `/delprem <id_user>`'), { parse_mode: config.design.parse_mode });

    const userId = parseInt(args[1]);
    let user = users.find(u => u.id === userId);

    if (user) {
        user.premium_until = 0;
        saveDB(config.db.users, users);
        await ctx.reply(formatFooter(`✅ Akses premium dihapus untuk ID *${userId}*.`), { parse_mode: config.design.parse_mode });
        console.log(chalk.cyan(`[PREM] Removed access from ${userId}`));
    } else {
        await ctx.reply(formatFooter(`❌ User ID *${userId}* tidak ditemukan.`), { parse_mode: config.design.parse_mode });
    }
});

bot.command('listprem', async (ctx) => {
    if (!isOwner(ctx)) return;
    const text = premiumUsersList(true);
    await ctx.reply(formatFooter(text), { parse_mode: config.design.parse_mode });
});

bot.command('addsaldo', async (ctx) => {
    if (!isOwner(ctx)) return;
    const args = ctx.message.text.split(' ');
    if (args.length < 3) return ctx.reply(formatFooter('Format: `/addsaldo <id_user> <jumlah_saldo>`'), { parse_mode: config.design.parse_mode });

    const userId = parseInt(args[1]);
    const amount = parseInt(args[2]);

    if (isNaN(userId) || isNaN(amount) || amount <= 0) return ctx.reply(formatFooter('❌ ID User dan Jumlah Saldo harus berupa angka valid (> 0).'), { parse_mode: config.design.parse_mode });

    let user = users.find(u => u.id === userId);
    if (!user) { user = { id: userId, username: `User_${userId}`, balance: 0, premium_until: 0 }; users.push(user); }

    user.balance = (user.balance || 0) + amount;
    saveDB(config.db.users, users);
    
    await ctx.reply(formatFooter(`✅ Saldo *${amount.toLocaleString('id-ID')} IDR* ditambahkan ke ID *${userId}*.\nSaldo baru: *${user.balance.toLocaleString('id-ID')} IDR*`), { parse_mode: config.design.parse_mode });
    console.log(chalk.cyan(`[BALANCE] Added ${amount} to ${userId}. New balance: ${user.balance}`));
});

console.log(chalk.yellow(`[INFO] Attempting to connect to Telegram API...`)); // Log Awal

bot.launch()
  .then(() => {
    console.log('==========================================');
    console.log(chalk.bold.magenta(`🚀 ${config.bot.name} is running!`));
    console.log(chalk.bold.magenta(`Owner ID: ${config.bot.owner_id}`));
    console.log(chalk.bold.magenta(`Total Users: ${users.length}`));
    console.log(chalk.bold.magenta(`Active Email Accounts: ${accounts.filter(acc => acc.status === 'active').length}`));
    console.log('==========================================');
  })
  .catch((err) => {
    console.error(chalk.bgRed.white.bold('CRITICAL ERROR: Failed to start the bot!'), err);
  });

process.once('SIGINT', () => {
    console.log(chalk.red.bold('\n[SHUTDOWN] Bot stopped via SIGINT.'));
    bot.stop('SIGINT');
});
process.once('SIGTERM', () => {
    console.log(chalk.red.bold('\n[SHUTDOWN] Bot stopped via SIGTERM.'));
    bot.stop('SIGTERM');
});

