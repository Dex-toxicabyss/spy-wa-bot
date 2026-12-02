export interface WetonResult {
  dateIso: string;
  dina: string;
  pasaran: string;
  weton: string;
  dinaNeptu: number;
  pasaranNeptu: number;
  neptu: number;
  watak: string;
}

const DINA_LIST = [
  { name: 'Minggu', neptu: 5 },
  { name: 'Senin', neptu: 4 },
  { name: 'Selasa', neptu: 3 },
  { name: 'Rabu', neptu: 7 },
  { name: 'Kamis', neptu: 8 },
  { name: 'Jumat', neptu: 6 },
  { name: 'Sabtu', neptu: 9 },
] as const;

// 1970-01-01 (UTC day 0) = Kamis Wage (Pasaran index 3), calibrated against 1945-08-17 = Jumat Legi
const PASARAN_LIST = [
  { name: 'Legi', neptu: 5, watak: 'Jujur, dermawan, dan mudah beradaptasi dalam pergaulan.' },
  { name: 'Pahing', neptu: 9, watak: 'Berkemauan keras, mandiri, dan berbakat memimpin.' },
  { name: 'Pon', neptu: 7, watak: 'Tenang, bijaksana, dan kuat dalam mengambil keputusan.' },
  { name: 'Wage', neptu: 4, watak: 'Disiplin, tekun bekerja, dan teguh pada prinsip.' },
  { name: 'Kliwon', neptu: 8, watak: 'Komunikatif, kreatif, dan memiliki intuisi tajam.' },
] as const;

const MS_PER_DAY = 86_400_000;

export function calculateWeton(dateInput: string): WetonResult {
  const match = dateInput.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new Error('Format tanggal harus YYYY-MM-DD (contoh: 1945-08-17).');
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const utcMs = Date.UTC(year, month - 1, day);
  const parsed = new Date(utcMs);
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new Error('Tanggal kalender tidak valid.');
  }

  const daysSinceEpoch = Math.floor(utcMs / MS_PER_DAY);
  const dinaIndex = parsed.getUTCDay();
  const pasaranIndex = (((daysSinceEpoch + 3) % 5) + 5) % 5;

  const dina = DINA_LIST[dinaIndex]!;
  const pasaran = PASARAN_LIST[pasaranIndex]!;

  return {
    dateIso: `${match[1]}-${match[2]}-${match[3]}`,
    dina: dina.name,
    pasaran: pasaran.name,
    weton: `${dina.name} ${pasaran.name}`,
    dinaNeptu: dina.neptu,
    pasaranNeptu: pasaran.neptu,
    neptu: dina.neptu + pasaran.neptu,
    watak: pasaran.watak,
  };
}
