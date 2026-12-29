const latin = (s) => s.replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x6f0);

export default {
  id: 'whatsapp', label: 'واتساب', carriesText: true,
  address: {
    label: 'رقم الهاتف', hint: 'مع رمز البلد، أو الرقم المحلي كما يُكتب',
    clean(raw, { defaultCountryCode = '' } = {}) {
      const s = latin(String(raw)).trim();
      if (!/^[+\d\s().-]+$/.test(s)) return null;
      let digits = s.replace(/\D/g, '');
      const international = s.startsWith('+') || digits.startsWith('00');
      if (digits.startsWith('00')) digits = digits.slice(2);
      if (!international && digits.startsWith('0')) {
        if (!defaultCountryCode) return null; // a local number means nothing without a country
        digits = defaultCountryCode + digits.slice(1);
      }
      return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
    },
  },
  chatLink: (number, text) => `https://wa.me/${number}${text ? `?text=${encodeURIComponent(text)}` : ''}`,
};
