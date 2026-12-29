export default {
  id: 'instagram', label: 'إنستغرام', carriesText: false, comesBack: true, // ig.me has no parameter for text
  address: {
    label: 'اسم الحساب', hint: 'مثل my.name أو رابط الحساب',
    clean(raw) {
      const name = String(raw).trim().toLowerCase().replace(/^(?:https?:\/\/)?(?:www\.)?(?:instagram\.com|ig\.me\/m)\/([^/?#]*).*$/, '$1').replace(/^@/, '');
      return /^[a-z0-9_](?:[a-z0-9._]{0,28}[a-z0-9_])?$/.test(name) ? name : null;
    },
  },
  chatLink: (name, text, ref) => `https://ig.me/m/${name}${ref ? `?ref=${ref}` : ''}`,
  profileLink: (name) => `https://www.instagram.com/${name}/`,
};
