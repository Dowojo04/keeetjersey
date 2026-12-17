// Home page: type a name and number, pick a colour, and see it on the back of a shirt.
(function () {
  var form = document.getElementById('tryForm');
  if (!form || !window.jerseySVG) return;
  var nameIn = document.getElementById('tryName');
  var numIn = document.getElementById('tryNum');
  var out = document.getElementById('tryArt');
  var sw = document.getElementById('trySwatches');
  var kits = [
    { label: 'Red and white', colors: ['#c8102e', '#ffffff'] },
    { label: 'Black and gold', colors: ['#141414', '#d4a72c'] },
    { label: 'White and navy', colors: ['#f5f5f2', '#14213d'] },
    { label: 'Royal blue and white', colors: ['#1d3fbb', '#ffffff'] },
    { label: 'Green and white', colors: ['#0b7a45', '#ffffff'] },
  ];
  var pick = 0;
  if (sw) {
    sw.innerHTML = kits.map(function (k, i) {
      return '<button type="button" class="swatch" data-i="' + i + '" aria-pressed="' + (i === pick) + '" aria-label="' + k.label + '" style="--a:' + k.colors[0] + ';--b:' + k.colors[1] + '"></button>';
    }).join('');
    sw.addEventListener('click', function (e) {
      var b = e.target.closest('[data-i]');
      if (!b) return;
      pick = +b.dataset.i;
      sw.querySelectorAll('[data-i]').forEach(function (x) { x.setAttribute('aria-pressed', String(+x.dataset.i === pick)); });
      draw();
    });
  }
  function draw() {
    var name = nameIn.value.trim().toUpperCase().slice(0, 12) || 'YOUR NAME';
    var num = numIn.value.replace(/\D/g, '').slice(0, 2) || '10';
    out.innerHTML = window.jerseySVG({ colors: kits[pick].colors, style: 'plain', back: true, name: name, number: num });
  }
  nameIn.addEventListener('input', draw);
  numIn.addEventListener('input', draw);
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    document.getElementById('shop').scrollIntoView({ behavior: 'smooth' });
  });
  draw();
})();
