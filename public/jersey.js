// Draws a jersey picture from two colours and a pattern. Used when a product has no photo,
// and for the live preview of a custom name and number on the back.
(function () {
  let n = 0;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#222222');
  function lum(c) {
    const v = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  }

  window.jerseySVG = function ({ colors = [], style = 'plain', back = false, name = '', number = '' } = {}) {
    const id = 'j' + ++n;
    const a = hex(colors[0]);
    const b = hex(colors[1] || '#ffffff');
    const body = `M60 20 L38 28 L6 62 L28 96 L46 84 L46 206 Q100 214 154 206 L154 84 L172 96 L194 62 L162 28 L140 20 Q100 ${back ? 32 : 52} 60 20 Z`;
    let pattern = '';
    if (style === 'stripes') pattern = [62, 92, 122].map((x) => `<rect x="${x}" y="0" width="16" height="230" fill="${b}"/>`).join('');
    if (style === 'hoops') pattern = [70, 110, 150, 190].map((y) => `<rect x="0" y="${y}" width="200" height="18" fill="${b}"/>`).join('');
    if (style === 'sash') pattern = `<path d="M30 40 L70 20 L180 200 L140 220 Z" fill="${b}"/>`;
    if (style === 'halves') pattern = `<rect x="100" y="0" width="100" height="230" fill="${b}"/>`;
    const ink = back && (style === 'plain' || style === 'sash') ? b : (lum(a) > 0.5 ? '#111111' : '#ffffff');
    const outline = lum(ink) > 0.5 ? '#111111' : '#ffffff';
    const text = back ? `
      ${name ? `<text x="100" y="${number ? 78 : 110}" text-anchor="middle" font-family="'Big Shoulders Display', 'Barlow Condensed', 'Arial Narrow', Arial, sans-serif" font-weight="700" font-size="${name.length > 9 ? 17 : 21}" letter-spacing="1.5" fill="${ink}" stroke="${outline}" stroke-width="2.5" paint-order="stroke">${esc(name)}</text>` : ''}
      ${number ? `<text x="100" y="${name ? 160 : 150}" text-anchor="middle" font-family="'Big Shoulders Display', 'Barlow Condensed', 'Arial Narrow', Arial, sans-serif" font-weight="700" font-size="74" fill="${ink}" stroke="${outline}" stroke-width="3.5" paint-order="stroke">${esc(number)}</text>` : ''}` : `
      <circle cx="128" cy="66" r="9" fill="${b}" stroke="${a}" stroke-width="2"/>
      <rect x="62" y="62" width="18" height="6" rx="2" fill="${b}" opacity=".85"/>`;
    return `<svg viewBox="0 0 200 225" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${back ? 'Back' : 'Front'} of the jersey">
      <defs><clipPath id="${id}"><path d="${body}"/></clipPath></defs>
      <g clip-path="url(#${id})">
        <rect width="200" height="230" fill="${a}"/>
        ${pattern}
        <path d="M6 62 L28 96 L36 90 L14 55 Z M194 62 L172 96 L164 90 L186 55 Z" fill="${b}"/>
        <path d="M60 20 Q100 ${back ? 32 : 52} 140 20 L134 18 Q100 ${back ? 26 : 44} 66 18 Z" fill="${b}"/>
        <path d="M46 84 L46 206" stroke="rgba(0,0,0,.12)" stroke-width="3"/>
        <path d="M154 84 L154 206" stroke="rgba(0,0,0,.12)" stroke-width="3"/>
      </g>
      <path d="${body}" fill="none" stroke="rgba(0,0,0,.25)" stroke-width="2"/>
      ${text}
    </svg>`;
  };
})();
