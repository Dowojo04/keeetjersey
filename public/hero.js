// Home page: type a name and number and see it on the back of a shirt.
(function () {
  var form = document.getElementById('tryForm');
  if (!form || !window.jerseySVG) return;
  var nameIn = document.getElementById('tryName');
  var numIn = document.getElementById('tryNum');
  var out = document.getElementById('tryArt');
  function draw() {
    var name = nameIn.value.trim().toUpperCase().slice(0, 12) || 'YOUR NAME';
    var num = numIn.value.replace(/\D/g, '').slice(0, 2) || '10';
    out.innerHTML = window.jerseySVG({ colors: ['#2b3cff', '#ffffff'], style: 'plain', back: true, name: name, number: num });
  }
  nameIn.addEventListener('input', draw);
  numIn.addEventListener('input', draw);
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    document.getElementById('shop').scrollIntoView({ behavior: 'smooth' });
  });
  draw();
})();
