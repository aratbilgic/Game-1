(function (Game) {
  'use strict';

  var cache = new Map();
  var ink = '#100914';

  function paint(c, fill, width) {
    c.fillStyle = fill;
    c.fill();
    if (width) {
      c.lineWidth = width;
      c.strokeStyle = ink;
      c.stroke();
    }
  }

  function bake(w, h, phase) {
    // Extra pixels below the contact plane let the roots sink into the stone.
    var image = document.createElement('canvas');
    image.width = w * 2;
    image.height = (h + 16) * 2;
    var c = image.getContext('2d');
    c.scale(2, 2);
    c.lineJoin = 'round';
    c.lineCap = 'round';
    var count = Math.max(3, Math.round(w / 17));
    var step = (w - 3) / count;
    var bone = c.createLinearGradient(0, 2, 0, h - 4);
    bone.addColorStop(0, '#ffffed');
    bone.addColorStop(0.55, '#f8e7dc');
    bone.addColorStop(0.8, '#bd687b');
    bone.addColorStop(1, '#582036');

    // One continuous crown behind the teeth, with hooked roots below it.
    c.beginPath();
    c.moveTo(1, h);
    for (var i = 0; i < count; i++) {
      var x = 1.5 + i * step;
      c.quadraticCurveTo(x + step * 0.45, h - 17, x + step, h - (i === count - 1 ? 0 : 8));
    }
    for (i = count - 1; i >= 0; i--) {
      x = 1.5 + i * step;
      var tail = h + 6 + 7 * Math.sin(i * 1.8 + phase) ** 2;
      c.quadraticCurveTo(x + step * 0.52, h + 2, x + step * 0.22, tail);
      c.quadraticCurveTo(x + step * 0.45, h + 2, x, h);
    }
    paint(c, '#49132b', 2);

    for (i = 0; i < count; i++) {
      var mid = 1.5 + (i + 0.5) * step;
      var turn = Math.sin(phase + i * 2.22);
      var tip = 1.1 + 4 * Math.sin(i * 1.19 + phase) ** 2;
      var half = step * 0.44;
      c.save();
      c.translate(mid, 0);
      c.scale((i === 0 || (i !== count - 1 && turn < 0)) ? -1 : 1, 1);
      var hook = half * (0.46 + 0.39 * Math.abs(turn));
      c.beginPath();
      c.moveTo(-half, h - 5);
      c.quadraticCurveTo(-half * 0.89, h * 0.39, hook, tip);
      c.quadraticCurveTo(-half * 0.1, h * 0.55, half, h - 7);
      c.quadraticCurveTo(1, h, -half, h - 5);
      paint(c, bone, 2.1);
      c.beginPath();
      c.moveTo(hook - 1, tip + 4);
      c.quadraticCurveTo(-2, h * 0.54, half - 2, h - 7);
      c.lineTo(-1, h - 5);
      c.quadraticCurveTo(-3, h * 0.63, hook - 1, tip + 4);
      paint(c, '#76395180');
      c.restore();
    }

    // A braided burgundy stem unites the ivory tips and marks both endpoints.
    c.beginPath();
    c.moveTo(2, h - 1);
    for (i = 0; i < count; i++) {
      x = 1.5 + i * step;
      c.quadraticCurveTo(x + step * 0.32, h - 12, x + step, h - 1);
    }
    c.lineWidth = 5;
    c.strokeStyle = ink;
    c.stroke();
    c.lineWidth = 2.6;
    c.strokeStyle = '#a43758';
    c.stroke();
    return image;
  }

  function draw(ctx, bed, time, lowEffects) {
    var phase = Math.abs(Math.floor(bed.x * 0.13 + bed.y)) % 4;
    var key = (bed.w * 256 + bed.h) * 4 + phase;
    var image = cache.get(key);
    if (!image) {
      image = bake(bed.w, bed.h, phase);
      cache.set(key, image);
    }
    ctx.drawImage(image, bed.x, bed.y, bed.w, bed.h + 16);
  }

  Game.BriarArt = { draw: draw };
})(window.Game);
