// Finds phone numbers in what a customer wrote: "رقمي ٠٥٥٥ ١٠٠ ٠٠٠٢ واسمي سارة". Used by the order form in the browser and by the service.
const latin = (s) => s.replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x6f0);
export function findPhones(text) {
  const found = [];
  for (const [whole] of latin(String(text ?? '')).matchAll(/(?<![\d.,])(?:\+|00)?\d(?:[\s().-]{0,2}\d){7,14}(?![\d]|[.,]\d)/g)) {
    const digits = whole.replace(/\D/g, ''); const phone = whole.startsWith('+') ? `+${digits}` : digits;
    if (/^(\+|0)/.test(phone) || digits.length >= 10) if (!found.includes(phone)) found.push(phone); // eight or nine digits with nothing before them may be anything
  }
  return found.slice(0, 5);
}
