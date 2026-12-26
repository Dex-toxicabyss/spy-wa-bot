export interface ShopItem {
  id: string;
  name: string;
  buyPrice: number;
  sellPrice: number;
  description: string;
}

export const SHOP_ITEMS: ShopItem[] = [
  { id: 'pickaxe', name: 'Iron Pickaxe', buyPrice: 500, sellPrice: 250, description: 'Meningkatkan hasil {prefix}mine +35%' },
  { id: 'fishing_rod', name: 'Pro Fishing Rod', buyPrice: 450, sellPrice: 225, description: 'Meningkatkan hasil {prefix}fish +35%' },
  { id: 'sword', name: 'Emerald Blade', buyPrice: 900, sellPrice: 450, description: 'Senjata untuk {prefix}hunt & {prefix}dungeon' },
  { id: 'potion', name: 'Healing Potion', buyPrice: 150, sellPrice: 75, description: 'Memulihkan energi untuk {prefix}adventure' },
  { id: 'coffee', name: 'Espresso Boost', buyPrice: 120, sellPrice: 60, description: 'Menambah semangat kerja {prefix}work' },
  { id: 'lucky_charm', name: 'Lucky Charm', buyPrice: 1500, sellPrice: 750, description: 'Meningkatkan peluang menang {prefix}gacha' },
  { id: 'diamond', name: 'Raw Diamond', buyPrice: 2500, sellPrice: 2000, description: 'Aset tambang langka bernilai tinggi' },
  { id: 'iron_ore', name: 'Iron Ore', buyPrice: 100, sellPrice: 80, description: 'Bijih besi hasil tambang' },
];

export const CRYPTO_PRICES: Record<string, { name: string; price: number; change24h: string }> = {
  BTC: { name: 'Bitcoin', price: 96400, change24h: '+2.4%' },
  ETH: { name: 'Ethereum', price: 3420, change24h: '+1.8%' },
  SOL: { name: 'Solana', price: 215, change24h: '+4.1%' },
  DOGE: { name: 'Dogecoin', price: 0.38, change24h: '-0.9%' },
  SPY: { name: 'SPY Token', price: 12.5, change24h: '+11.2%' },
};

export interface GamePrompt {
  gameType: string;
  question: string;
  answer: string;
  hint: string;
  rewardCoins: number;
  rewardXp: number;
}

export const GAME_BANK: Record<string, GamePrompt[]> = {
  tebakkata: [
    {
      gameType: 'tebakkata',
      question: 'Benda yang semakin sering diisi malah semakin ringan?',
      answer: 'balon',
      hint: 'B _ L _ N',
      rewardCoins: 180,
      rewardXp: 45,
    },
    {
      gameType: 'tebakkata',
      question: 'Bahasa pemrograman bertipe statis milik Microsoft yang dikompilasi ke JavaScript?',
      answer: 'typescript',
      hint: 'T _ P _ S _ R _ P T',
      rewardCoins: 200,
      rewardXp: 50,
    },
    {
      gameType: 'tebakkata',
      question: 'Ibu kota negara Jepang sebelum Tokyo?',
      answer: 'kyoto',
      hint: 'K _ O _ O',
      rewardCoins: 180,
      rewardXp: 45,
    },
  ],
  tebakgambar: [
    {
      gameType: 'tebakgambar',
      question: 'Tebak frasa dari petunjuk visual: 👑 + 🦁 + 🌴',
      answer: 'raja hutan',
      hint: 'R _ J _  H _ T _ N',
      rewardCoins: 220,
      rewardXp: 55,
    },
    {
      gameType: 'tebakgambar',
      question: 'Tebak frasa dari petunjuk visual: ☕ + 🌙 + 💻',
      answer: 'lembur ngoding',
      hint: 'L _ M _ U _  N _ O _ I _ G',
      rewardCoins: 220,
      rewardXp: 55,
    },
  ],
  caklontong: [
    {
      gameType: 'caklontong',
      question: 'Matahari tenggelam di sebelah...',
      answer: 'barat',
      hint: 'B _ R _ T',
      rewardCoins: 170,
      rewardXp: 40,
    },
    {
      gameType: 'caklontong',
      question: 'Kalau lampu merah menyala, mobil harus...',
      answer: 'berhenti',
      hint: 'B _ R _ E _ T _',
      rewardCoins: 170,
      rewardXp: 40,
    },
  ],
  susunkata: [
    {
      gameType: 'susunkata',
      question: 'Susun huruf acak berikut menjadi kata bermakna: A - R - T - I - K - A - L',
      answer: 'artikel',
      hint: 'A R _ _ K _ L',
      rewardCoins: 190,
      rewardXp: 45,
    },
    {
      gameType: 'susunkata',
      question: 'Susun huruf acak berikut menjadi kata bermakna: P - E - L - A - N - G - I',
      answer: 'pelangi',
      hint: 'P E _ _ N _ I',
      rewardCoins: 190,
      rewardXp: 45,
    },
  ],
  siapakahaku: [
    {
      gameType: 'siapakahaku',
      question: 'Aku punya kota tapi tak punya rumah, punya sungai tapi tak punya air. Siapakah aku?',
      answer: 'peta',
      hint: 'P _ T _',
      rewardCoins: 200,
      rewardXp: 50,
    },
  ],
  tekateki: [
    {
      gameType: 'tekateki',
      question: 'Apa yang bisa kamu pegang dengan tangan kiri, tetapi tidak dengan tangan kanan?',
      answer: 'siku kanan',
      hint: 'S _ K _  K _ N _ N',
      rewardCoins: 200,
      rewardXp: 50,
    },
  ],
  tebakbendera: [
    {
      gameType: 'tebakbendera',
      question: 'Bendera 🇮🇩 adalah milik negara?',
      answer: 'indonesia',
      hint: 'I _ D _ N _ S _ A',
      rewardCoins: 150,
      rewardXp: 35,
    },
    {
      gameType: 'tebakbendera',
      question: 'Bendera 🇯🇵 adalah milik negara?',
      answer: 'jepang',
      hint: 'J _ P _ N G',
      rewardCoins: 150,
      rewardXp: 35,
    },
  ],
  tebakkimia: [
    {
      gameType: 'tebakkimia',
      question: 'Apa nama unsur kimia dengan lambang "Au"?',
      answer: 'emas',
      hint: 'E _ A _',
      rewardCoins: 210,
      rewardXp: 50,
    },
    {
      gameType: 'tebakkimia',
      question: 'Apa nama unsur kimia dengan lambang "Fe"?',
      answer: 'besi',
      hint: 'B _ S _',
      rewardCoins: 210,
      rewardXp: 50,
    },
  ],
  trivia: [
    {
      gameType: 'trivia',
      question: 'Protokol HTTP port default untuk HTTPS adalah?',
      answer: '443',
      hint: '4 _ 3',
      rewardCoins: 180,
      rewardXp: 45,
    },
  ],
};

export const SURAH_DATA: Array<{ number: number; name: string; arabic: string; verses: number; meaning: string; sample: string }> = [
  { number: 1, name: 'Al-Fatihah', arabic: 'الفاتحة', verses: 7, meaning: 'Pembukaan', sample: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ — Dengan nama Allah Yang Maha Pengasih, Maha Penyayang.' },
  { number: 18, name: 'Al-Kahf', arabic: 'الكهف', verses: 110, meaning: 'Penghuni Gua', sample: 'Pembacaan surat ini disunnahkan pada hari Jumat sebagai cahaya penerang.' },
  { number: 36, name: 'Yasin', arabic: 'يس', verses: 83, meaning: 'Yasin', sample: 'يس ۝ وَالْقُرْآنِ الْحَكِيمِ — Demi Al-Qur’an yang penuh hikmah.' },
  { number: 55, name: 'Ar-Rahman', arabic: 'الرحمن', verses: 78, meaning: 'Yang Maha Pemurah', sample: 'فَبِأَيِّ آلَاءِ رَبِّكُمَا تُكَذِّبَانِ — Maka nikmat Tuhanmu yang manakah yang kamu dustakan?' },
  { number: 67, name: 'Al-Mulk', arabic: 'الملك', verses: 30, meaning: 'Kerajaan', sample: 'تَبَارَكَ الَّذِي بِيَدِهِ الْمُلْكُ — Maha Suci Allah yang di tangan-Nya-lah segala kerajaan.' },
  { number: 112, name: 'Al-Ikhlas', arabic: 'الإخلاص', verses: 4, meaning: 'Memurnikan Keesaan Allah', sample: 'قُلْ هُوَ اللَّهُ أَحَدٌ — Katakanlah: Dialah Allah, Yang Maha Esa.' },
  { number: 113, name: 'Al-Falaq', arabic: 'الفلق', verses: 5, meaning: 'Waktu Subuh', sample: 'قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ — Katakanlah: Aku berlindung kepada Tuhan yang menguasai subuh.' },
  { number: 114, name: 'An-Nas', arabic: 'الناس', verses: 6, meaning: 'Manusia', sample: 'قُلْ أَعُوذُ بِرَبِّ النَّاسِ — Katakanlah: Aku berlindung kepada Tuhan manusia.' },
];

export const PERIODIC_ELEMENTS: Record<string, { symbol: string; name: string; atomicNumber: number; mass: string; group: string }> = {
  H: { symbol: 'H', name: 'Hidrogen', atomicNumber: 1, mass: '1.008', group: 'Non-logam' },
  HE: { symbol: 'He', name: 'Helium', atomicNumber: 2, mass: '4.0026', group: 'Gas Mulia' },
  C: { symbol: 'C', name: 'Karbon', atomicNumber: 6, mass: '12.011', group: 'Non-logam' },
  N: { symbol: 'N', name: 'Nitrogen', atomicNumber: 7, mass: '14.007', group: 'Non-logam' },
  O: { symbol: 'O', name: 'Oksigen', atomicNumber: 8, mass: '15.999', group: 'Non-logam' },
  NA: { symbol: 'Na', name: 'Natrium', atomicNumber: 11, mass: '22.990', group: 'Logam Alkali' },
  FE: { symbol: 'Fe', name: 'Besi', atomicNumber: 26, mass: '55.845', group: 'Logam Transisi' },
  AU: { symbol: 'Au', name: 'Emas', atomicNumber: 79, mass: '196.967', group: 'Logam Transisi' },
};

export const KHODAM_LIST = [
  'Harimau Putih Nusantara',
  'Naga Emerald Cloud API',
  'Kucing Oren Pemilik Warung',
  'Garuda Emas Penjaga Server',
  'Burung Hantu Penjaga Deadline',
  'Raja Kodok Malam Jumat',
  'Kura-Kura Ninja TypeScript',
  'Phoenix Penguasa Redis',
];

export const ZODIAC_DATA: Record<string, string> = {
  aries: 'Energi tinggi dan siap mengeksekusi rencana besar hari ini.',
  taurus: 'Stabil dan fokus pada keuangan; saat yang tepat menabung di {prefix}atm.',
  gemini: 'Komunikasi lancar, ide kreatif mengalir deras.',
  cancer: 'Intuisi tajam; perhatikan orang terdekat.',
  leo: 'Karisma meningkat, cocok memimpin proyek tim.',
  virgo: 'Detail-oriented; rapikan bug kecil sebelum rilis.',
  libra: 'Keseimbangan kerja dan istirahat membawa ketenangan.',
  scorpio: 'Fokus tinggi memecahkan teka-teki sulit.',
  sagittarius: 'Jiwa petualang memanggil; coba fitur baru!',
  capricorn: 'Disiplin dan konsistensi membuahkan hasil.',
  aquarius: 'Inovatif dan penuh gagasan out-of-the-box.',
  pisces: 'Kreativitas artistik sedang berada di puncaknya.',
};

export const PRAYER_SCHEDULES: Record<string, { subuh: string; dzuhur: string; ashar: string; maghrib: string; isya: string }> = {
  jakarta: { subuh: '04:38', dzuhur: '11:56', ashar: '15:18', maghrib: '17:58', isya: '19:10' },
  bandung: { subuh: '04:35', dzuhur: '11:53', ashar: '15:15', maghrib: '17:56', isya: '19:08' },
  surabaya: { subuh: '04:14', dzuhur: '11:32', ashar: '14:54', maghrib: '17:35', isya: '18:47' },
  yogyakarta: { subuh: '04:22', dzuhur: '11:41', ashar: '15:03', maghrib: '17:44', isya: '18:56' },
  makassar: { subuh: '04:41', dzuhur: '11:59', ashar: '15:21', maghrib: '18:01', isya: '19:13' },
  medan: { subuh: '05:06', dzuhur: '12:24', ashar: '15:46', maghrib: '18:26', isya: '19:37' },
};
