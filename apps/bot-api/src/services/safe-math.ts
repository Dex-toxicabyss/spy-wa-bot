/**
 * Safe recursive-descent mathematical expression evaluator (no eval / Function).
 */
export function evaluateMathExpression(raw: string): number {
  const expr = raw
    .trim()
    .replaceAll('×', '*')
    .replaceAll('÷', '/')
    .replaceAll(',', '.');

  if (!expr) {
    throw new Error('Ekspresi matematika kosong.');
  }

  let pos = 0;

  function peek(): string {
    return expr[pos] ?? '';
  }

  function skipSpaces(): void {
    while (pos < expr.length && /\s/.test(expr[pos] ?? '')) pos++;
  }

  function parseExpression(): number {
    let value = parseTerm();
    while (true) {
      skipSpaces();
      const ch = peek();
      if (ch === '+') {
        pos++;
        value += parseTerm();
      } else if (ch === '-') {
        pos++;
        value -= parseTerm();
      } else {
        break;
      }
    }
    return value;
  }

  function parseTerm(): number {
    let value = parsePower();
    while (true) {
      skipSpaces();
      const ch = peek();
      if (ch === '*') {
        pos++;
        value *= parsePower();
      } else if (ch === '/') {
        pos++;
        const divisor = parsePower();
        if (divisor === 0) throw new Error('Pembagian dengan nol tidak diizinkan.');
        value /= divisor;
      } else if (ch === '%') {
        pos++;
        const mod = parsePower();
        if (mod === 0) throw new Error('Modulo dengan nol tidak diizinkan.');
        value %= mod;
      } else {
        break;
      }
    }
    return value;
  }

  function parsePower(): number {
    const base = parseUnary();
    skipSpaces();
    if (peek() === '^') {
      pos++;
      return base ** parsePower();
    }
    return base;
  }

  function parseUnary(): number {
    skipSpaces();
    if (peek() === '+') {
      pos++;
      return parseUnary();
    }
    if (peek() === '-') {
      pos++;
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    skipSpaces();
    const ch = peek();
    if (ch === '(') {
      pos++;
      const inner = parseExpression();
      skipSpaces();
      if (peek() !== ')') throw new Error('Kurung tutup ")" tidak ditemukan.');
      pos++;
      return inner;
    }

    const rest = expr.slice(pos);
    const numMatch = rest.match(/^\d+(?:\.\d+)?/);
    if (numMatch) {
      pos += numMatch[0].length;
      return Number.parseFloat(numMatch[0]);
    }

    const identMatch = rest.match(/^[a-zA-Z]+/);
    if (identMatch) {
      const fn = identMatch[0].toLowerCase();
      pos += fn.length;
      if (fn === 'pi') return Math.PI;
      if (fn === 'e') return Math.E;

      skipSpaces();
      if (peek() !== '(') throw new Error(`Fungsi "${fn}" harus diikuti tanda kurung.`);
      pos++;
      const arg = parseExpression();
      skipSpaces();
      if (peek() !== ')') throw new Error('Kurung tutup ")" fungsi tidak ditemukan.');
      pos++;

      switch (fn) {
        case 'sqrt':
          if (arg < 0) throw new Error('Akar kuadrat bilangan negatif tidak valid.');
          return Math.sqrt(arg);
        case 'abs':
          return Math.abs(arg);
        case 'round':
          return Math.round(arg);
        case 'floor':
          return Math.floor(arg);
        case 'ceil':
          return Math.ceil(arg);
        case 'sin':
          return Math.sin(arg);
        case 'cos':
          return Math.cos(arg);
        case 'tan':
          return Math.tan(arg);
        case 'log':
          return Math.log10(arg);
        case 'ln':
          return Math.log(arg);
        default:
          throw new Error(`Fungsi "${fn}" tidak dikenali.`);
      }
    }

    throw new Error(`Karakter tidak valid pada posisi ${pos + 1}.`);
  }

  const result = parseExpression();
  skipSpaces();
  if (pos < expr.length) {
    throw new Error(`Token tidak terduga di "${expr.slice(pos)}".`);
  }
  if (!Number.isFinite(result)) {
    throw new Error('Hasil perhitungan tidak valid.');
  }
  return result;
}
