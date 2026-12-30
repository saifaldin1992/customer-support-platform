// A made-up platform for trying orders: a few products, prices in dinars, and order numbers from 2001. Nothing is sold or stored elsewhere.
const PRODUCTS = [['p1', 'حذاء رياضي أبيض، قياس 38', 45000, true], ['p2', 'حذاء رياضي أسود، قياس 42', 45000, true], ['p3', 'حقيبة ظهر', 30000, true], ['p4', 'جوارب قطن، 3 أزواج', 6000, true], ['p5', 'قبعة صيفية', 12000, false]];
const CITIES = ['بغداد', 'البصرة', 'أربيل', 'السليمانية', 'الموصل', 'النجف']; const DELIVERY = 5000;
const money = (n) => `${n.toLocaleString('en-US')} دينار`;
export default () => {
  const made = new Map(); let next = 2001;
  return {
    id: 'pretend', made,
    options: async () => ({ cities: CITIES }),
    products: async (_, q) => ({ products: PRODUCTS.filter(([ref, name]) => !q || name.includes(q) || ref === q).map(([ref, name, amount, available]) => ({ ref, name, amount, price: money(amount), currency: 'دينار', available })) }),
    async create(who, order) {
      if (made.has(order.id)) return made.get(order.id);
      const items = order.items.map((i) => { const p = PRODUCTS.find(([ref]) => ref === i.ref); return p && { name: p[1], quantity: i.quantity, amount: p[2] * i.quantity, available: p[3] }; });
      if (items.some((i) => !i)) return { refused: 'هذا المنتج لم يعد موجوداً.' }; const gone = items.find((i) => !i.available); if (gone) return { refused: `نفد «${gone.name}».` };
      const sum = items.reduce((n, i) => n + i.amount, 0); const number = String(next++);
      const answer = { orderRef: number, facts: { order_number: number, subtotal: money(sum), delivery_price: money(DELIVERY), total: money(sum + DELIVERY), payment: 'عند الاستلام', address: [order.city, order.address].filter(Boolean).join('، ') },
        order: { state: 'new', amount: sum + DELIVERY, currency: 'دينار', items: items.map((i) => ({ name: i.name, quantity: i.quantity, price: money(i.amount) })) } };
      made.set(order.id, answer); if ((order.note || '').includes('#lost')) throw new Error('connection lost'); return answer; // made, and the answer never arrived
    },
  };
};
