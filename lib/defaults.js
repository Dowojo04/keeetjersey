// Starting settings and sample products for a brand-new store.
// Everything here can be changed in the admin dashboard; these are only used the first time.
'use strict';

const crypto = require('crypto');

const STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta',
  'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT (Abuja)', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina',
  'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers',
  'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
];

// Starting delivery fees in naira. Lagos is cheapest, neighbouring south-west states next, everywhere else the same.
function stateFee(s) {
  if (s === 'Lagos') return 3000;
  if (['Ogun', 'Oyo', 'Osun', 'Ondo', 'Ekiti'].includes(s)) return 4500;
  if (s === 'FCT (Abuja)') return 5000;
  return 6000;
}

const SETTINGS = {
  storeName: 'Keeetjersey',
  tagline: 'Football jerseys for every fan: club, country, retro and custom.',
  phone: '',
  whatsapp: '',
  email: '',
  address: '',
  instagram: '',
  categories: ['Standard jersey', 'Exclusive jersey', 'Retro', 'National', 'Kids'],
  preorder: { closes: '' }, // YYYY-MM-DD; delivery is 1½ to 2 weeks (10 to 14 days) after this date
  lowStock: 3,
  printing: { fee: 3000, maxName: 12 },
  payments: { paystack: true, transfer: true, pod: false }, // no pay on delivery
  bank: { bankName: '', accountName: '', accountNumber: '' },
  delivery: {
    pickup: { enabled: true, address: '' },
    states: STATES.map((state) => ({ state, fee: stateFee(state), enabled: true })),
    podStates: [], // pay on delivery is not offered
    days: '', // delivery date depends on the jersey and the order date
  },
  email: { host: '', port: 587, user: '', fromEmail: '', fromName: 'Keeetjersey', notifyTo: '' },
};

function mergeSettings(saved) {
  const s = JSON.parse(JSON.stringify(SETTINGS));
  if (!saved || typeof saved !== 'object') return s;
  for (const [k, v] of Object.entries(saved)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && s[k] && typeof s[k] === 'object' && !Array.isArray(s[k])) {
      s[k] = { ...s[k], ...v };
    } else if (v !== undefined) {
      s[k] = v;
    }
  }
  return s;
}

const ADULT = ['S', 'M', 'L', 'XL', 'XXL'];
const KIDS = ['4-5Y', '6-7Y', '8-9Y', '10-11Y', '12-13Y'];
const sizes = (list, n) => list.map((size, i) => ({ size, stock: Math.max(0, n - Math.abs(i - 2) * 2) }));

function seedProducts() {
  const t = Date.now();
  const p = (o, i) => ({
    id: crypto.randomBytes(6).toString('hex'),
    team: '', season: '', description: '', salePrice: 0, images: [], printing: true,
    featured: false, active: true, createdAt: new Date(t - i * 60000).toISOString(), ...o,
  });
  return [
    { name: 'Home Jersey 25/26', team: 'Lagos Lions FC', images: ['/images/products/lagos-lions-home.jpg'], category: 'Standard jersey', price: 25000, colors: ['#d7263d', '#ffffff'], style: 'plain', featured: true, sizes: sizes(ADULT, 12),
      description: 'Breathable match-fit fabric with a slim cut. Club crest on the chest.' },
    { name: 'Away Jersey 25/26', team: 'Lagos Lions FC', images: ['/images/products/lagos-lions-away.jpg'], category: 'Exclusive jersey', price: 25000, salePrice: 21000, colors: ['#111827', '#d7263d'], style: 'sash', sizes: sizes(ADULT, 8),
      description: 'Dark away kit with a red sash. Lightweight and quick-drying.' },
    { name: 'Home Jersey 25/26', team: 'Green Eagles', images: ['/images/products/green-eagles-home.jpg'], category: 'National', price: 28000, colors: ['#0f8a4b', '#ffffff'], style: 'stripes', featured: true, sizes: sizes(ADULT, 15),
      description: 'Bold green home shirt for match days, watch parties and everything in between.' },
    { name: 'Away Jersey 25/26', team: 'Green Eagles', images: ['/images/products/green-eagles-away.jpg'], category: 'National', price: 28000, colors: ['#ffffff', '#0f8a4b'], style: 'plain', sizes: sizes(ADULT, 10),
      description: 'Clean white away shirt with green trim.' },
    { name: 'Retro 1994 Classic', team: 'Green Eagles', images: ['/images/products/retro-1994.jpg'], category: 'Retro', price: 32000, colors: ['#0f8a4b', '#f4f4f4'], style: 'hoops', featured: true, sizes: sizes(ADULT, 6), printing: false,
      description: 'A throwback to a golden era. Heavier cotton blend, embroidered badge. No custom printing on retro shirts.' },
    { name: 'Retro 1999 Third Kit', team: 'Coastal United', images: ['/images/products/retro-1999.jpg'], category: 'Retro', price: 30000, colors: ['#f2b705', '#1d3557'], style: 'halves', sizes: sizes(ADULT, 4), printing: false,
      description: 'Loud, proud and 100% nineties.' },
    { name: 'Training Top', team: 'Lagos Lions FC', images: ['/images/products/training-top.jpg'], category: 'Standard jersey', price: 15000, colors: ['#1d3557', '#a8dadc'], style: 'sash', sizes: sizes(ADULT, 20), printing: false,
      description: 'Light training top for the pitch or the gym.' },
    { name: 'Kids Home Jersey 25/26', team: 'Green Eagles', images: ['/images/products/kids-home.jpg'], category: 'Kids', price: 18000, colors: ['#0f8a4b', '#ffffff'], style: 'stripes', sizes: sizes(KIDS, 10),
      description: 'The full home kit look, sized for young fans aged 4 to 13.' },
  ].map(p);
}

module.exports = { STATES, SETTINGS, mergeSettings, seedProducts, ADULT, KIDS };
