import path from 'path';

// --- WAJIB DIGANTI ---
const BOT_TOKEN = '8249314746:AAEeOQqVNbk-PemEaECCV_h-MgBuZYxkeLo'; 
const OWNER_ID = 7562165596; // GANTI: ID Telegram Lu
const OWNER_NAME = 'Audrinxz'; // GANTI Nama Owner

const TELEGRAM_CHANNEL_ID = -1003220936540;
const TELEGRAM_CHANNEL_LINK = 'https://t.me/FixMerahNews'; // GANTI Link Channel/Grup
// ----------------------------------------------------

const config = {
  // --- Bot Setup ---
  bot: {
    token: BOT_TOKEN,
    owner_id: OWNER_ID, 
    name: 'Edogawa BotZ',
    
    owner: {
        name: OWNER_NAME,
        id: OWNER_ID
    }, 
    
    start_image: path.join(process.cwd(), 'assets', 'start.jpg'),
    start_audio: path.join(process.cwd(), 'assets', 'welcome.mp3'),
  },

  // --- Design & Formatting ---
  design: {
    parse_mode: 'Markdown',
    footer: `🧠 Edogawa Automation • by ${OWNER_NAME}`, 
    colors: {
        success: 'green',
        error: 'red',
        warning: 'yellow',
        info: 'blue'
    }
  }, 

  db: {
    users: path.join(process.cwd(), 'database', 'users.json'),
    logs: path.join(process.cwd(), 'database', 'logs.json'),
    accounts: path.join(process.cwd(), 'database', 'accounts.json'), // Akun Email & App PW
    templates: path.join(process.cwd(), 'database', 'templates.json'), // Template Fix Merah
  }, 

  tools: {
    fix_merah_cost: 1000,
    // Daftar bahasa untuk Fix Merah
    fix_merah_languages: [
        { code: 'id', name: '🇮🇩 Bahasa Indonesia' },
        { code: 'en', name: '🇬🇧 English' },
        { code: 'es', name: '🇪🇸 Español' },
        { code: 'ar', name: '🇸🇦 العربية (Arab)' },
        { code: 'jp', name: '🇯🇵 日本語 (Jepang)' },
        { code: 'kz', name: '🇰🇿 Қазақ (Kazakh)' },
	{ code: 'fr', name: '🇫🇷 Français (Francr)' },
    ],
  },

  subscription: {
    channel_id: TELEGRAM_CHANNEL_ID,
    invite_link: TELEGRAM_CHANNEL_LINK,
  }
};

export default config;
