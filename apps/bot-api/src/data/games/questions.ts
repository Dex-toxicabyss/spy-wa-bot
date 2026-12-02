export interface GameQuestion {
  gameType: string;
  question: string;
  answer: string;
  answersPool?: string[];
  rewardPoints: number;
  rewardExp: number;
}

export const GAME_QUESTION_BANKS: Record<string, GameQuestion[]> = {
  asahotak: [
    { gameType: 'asahotak', question: 'Apa yang selalu naik tetapi tidak pernah turun?', answer: 'umur', rewardPoints: 180, rewardExp: 45 },
    { gameType: 'asahotak', question: 'Ada di ujung api, ada di tengah air, tapi tak ada di tanah?', answer: 'huruf i', rewardPoints: 180, rewardExp: 45 },
  ],
  caklontong: [
    { gameType: 'caklontong', question: 'Matahari tenggelam di sebelah...', answer: 'barat', rewardPoints: 170, rewardExp: 40 },
    { gameType: 'caklontong', question: 'Kalau lampu merah menyala, mobil harus...', answer: 'berhenti', rewardPoints: 170, rewardExp: 40 },
  ],
  family100: [
    {
      gameType: 'family100',
      question: 'Sebutkan benda yang sering dibawa saat kerja remote dari kafe!',
      answer: 'laptop',
      answersPool: ['laptop', 'charger', 'headset', 'hp', 'botol minum'],
      rewardPoints: 120,
      rewardExp: 35,
    },
    {
      gameType: 'family100',
      question: 'Sebutkan bahasa pemrograman backend populer!',
      answer: 'typescript',
      answersPool: ['typescript', 'javascript', 'python', 'go', 'rust'],
      rewardPoints: 120,
      rewardExp: 35,
    },
  ],
  siapakahaku: [
    { gameType: 'siapakahaku', question: 'Aku punya kota tanpa rumah, punya sungai tanpa air. Siapakah aku?', answer: 'peta', rewardPoints: 200, rewardExp: 50 },
    { gameType: 'siapakahaku', question: 'Aku bekerja di balik layar, melayani request JSON, dan menjaga database tetap aman. Siapakah aku?', answer: 'backend', rewardPoints: 200, rewardExp: 50 },
  ],
  susunkalimat: [
    { gameType: 'susunkalimat', question: 'Susun menjadi kalimat baku: "bot - whatsapp - cloud - ini - resmi"', answer: 'bot whatsapp cloud ini resmi', rewardPoints: 210, rewardExp: 50 },
    { gameType: 'susunkalimat', question: 'Susun menjadi kalimat baku: "saya - suka - ngoding - typescript"', answer: 'saya suka ngoding typescript', rewardPoints: 210, rewardExp: 50 },
  ],
  susunkata: [
    { gameType: 'susunkata', question: 'Susun huruf acak berikut: A - R - T - I - K - E - L', answer: 'artikel', rewardPoints: 180, rewardExp: 45 },
    { gameType: 'susunkata', question: 'Susun huruf acak berikut: P - E - L - A - N - G - I', answer: 'pelangi', rewardPoints: 180, rewardExp: 45 },
  ],
  susunlirik: [
    { gameType: 'susunlirik', question: 'Lengkapi lirik: "Pelangi-pelangi alangkah ...mu"', answer: 'indah', rewardPoints: 160, rewardExp: 40 },
    { gameType: 'susunlirik', question: 'Lengkapi lirik: "Laskar pelangi takkan terikat ..."', answer: 'waktu', rewardPoints: 160, rewardExp: 40 },
  ],
  tebakbendera: [
    { gameType: 'tebakbendera', question: 'Bendera 🇮🇩 adalah milik negara?', answer: 'indonesia', rewardPoints: 150, rewardExp: 35 },
    { gameType: 'tebakbendera', question: 'Bendera 🇯🇵 adalah milik negara?', answer: 'jepang', rewardPoints: 150, rewardExp: 35 },
    { gameType: 'tebakbendera', question: 'Bendera 🇰🇷 adalah milik negara?', answer: 'korea selatan', rewardPoints: 160, rewardExp: 40 },
  ],
  tebakemoji: [
    { gameType: 'tebakemoji', question: 'Tebak aktivitas: 🎧 + ☕ + 💻', answer: 'ngoding santai', rewardPoints: 190, rewardExp: 45 },
    { gameType: 'tebakemoji', question: 'Tebak film/tokoh: 🕷️ + 🧑', answer: 'spiderman', rewardPoints: 180, rewardExp: 45 },
  ],
  tebakgambar: [
    { gameType: 'tebakgambar', question: 'Tebak frasa dari petunjuk visual: 👑 + 🦁 + 🌴', answer: 'raja hutan', rewardPoints: 220, rewardExp: 55 },
    { gameType: 'tebakgambar', question: 'Tebak frasa dari petunjuk visual: 🌙 + ⭐ + 🛌', answer: 'selamat tidur', rewardPoints: 220, rewardExp: 55 },
  ],
  tebakkata: [
    { gameType: 'tebakkata', question: 'Benda yang makin sering diisi udara malah makin ringan?', answer: 'balon', rewardPoints: 180, rewardExp: 45 },
    { gameType: 'tebakkata', question: 'Superset JavaScript bertipe statis yang dibuat oleh Microsoft?', answer: 'typescript', rewardPoints: 200, rewardExp: 50 },
  ],
  tebaklagu: [
    { gameType: 'tebaklagu', question: 'Tebak judul lagu Tulus: "Lembaran foto hitam putih, aku coba ingat lagi warna bajumu..."', answer: 'monokrom', rewardPoints: 190, rewardExp: 45 },
    { gameType: 'tebaklagu', question: 'Tebak judul lagu Sheila on 7: "Dan bila esok datang kembali..."', answer: 'dan', rewardPoints: 190, rewardExp: 45 },
  ],
  tebaklaguanime: [
    { gameType: 'tebaklaguanime', question: 'Opening anime Attack on Titan Season 1 berjudul "Guren no ..."?', answer: 'yumiya', rewardPoints: 200, rewardExp: 50 },
    { gameType: 'tebaklaguanime', question: 'Lagu tema Demon Slayer oleh LiSA berjudul?', answer: 'gurenge', rewardPoints: 200, rewardExp: 50 },
  ],
  tebaklagukpop: [
    { gameType: 'tebaklagukpop', question: 'Lagu hit BTS berbahasa Inggris tahun 2020: "Cause I-I-I\'m in the stars tonight..."', answer: 'dynamite', rewardPoints: 190, rewardExp: 45 },
    { gameType: 'tebaklagukpop', question: 'Lagu debut NewJeans: "A-T-T-E-N-T-I-O-N..."', answer: 'attention', rewardPoints: 190, rewardExp: 45 },
  ],
  tebaklogo: [
    { gameType: 'tebaklogo', question: 'Logo burung atau X? Sebelumnya berlogo burung biru bernama Larry.', answer: 'twitter', rewardPoints: 170, rewardExp: 40 },
    { gameType: 'tebaklogo', question: 'Logo apel tergigit yang merancang iPhone dan Mac.', answer: 'apple', rewardPoints: 170, rewardExp: 40 },
  ],
  tekateki: [
    { gameType: 'tekateki', question: 'Apa yang bisa kamu pegang dengan tangan kiri, tetapi tidak dengan tangan kanan?', answer: 'siku kanan', rewardPoints: 200, rewardExp: 50 },
    { gameType: 'tekateki', question: 'Semakin banyak diambil, semakin besar bentuknya. Apakah itu?', answer: 'lubang', rewardPoints: 200, rewardExp: 50 },
  ],
};
