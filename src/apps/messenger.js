export default {
  id: 'messenger', label: 'ماسنجر', carriesText: false, // Meta does not say the text lands in the message box
  address: {
    label: 'اسم الحساب أو الصفحة', hint: 'مثل my.page أو رابط الصفحة',
    clean(raw) {
      const name = String(raw).trim().toLowerCase().replace(/^(?:https?:\/\/)?(?:(?:www|m|web)\.)?(?:facebook\.com|fb\.com|m\.me)\/([^/?#]*).*$/, '$1').replace(/^@/, '');
      return /^[a-z0-9][a-z0-9.]{3,49}$/.test(name) && !name.endsWith('.php') ? name : null;
    },
  },
  chatLink: (name) => `https://m.me/${name}`,
  profileLink: (name) => `https://www.facebook.com/${name}`,
};
