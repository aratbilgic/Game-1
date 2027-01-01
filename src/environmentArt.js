(function (Game) {
  'use strict';
  var tau = Math.PI * 2;

  function canvas(w, h) {
    var tile = document.createElement('canvas');
    tile.width = w;
    tile.height = h;
    return tile.getContext('2d');
  }

  function oval(c, x, y, a, b, angle, color) {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, a, b, angle, 0, tau);
    c.fill();
  }

  function bloom(c, x, y, w, h, color) {
    c.save();
    c.translate(x, y);
    c.scale(w, h);
    var g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, color);
    g.addColorStop(1, 'transparent');
    c.fillStyle = g;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }

  // Only bake-time filters. Extend the margins before softening to avoid tile seams.
  function soften(c, radius) {
    var w = c.canvas.width, h = c.canvas.height;
    var out = canvas(w, h);
    out.filter = 'blur(' + radius + 'px)';
    out.fillStyle = out.createPattern(c.canvas, 'repeat');
    out.fillRect(-32, -32, w + 64, h + 64);
    return out.canvas;
  }

  function cavern(rand) {
    var c = canvas(1024, 640);
    c.fillStyle = '#0c192e';
    c.fillRect(0, 0, 1024, 640);
    bloom(c, 465, 365, 520, 346, '#237886');
    bloom(c, 850, 295, 185, 345, '#224963');
    for (var i = 0; i < 92; i++) {
      var x = rand() * 1024, y = rand() * 640;
      oval(c, x, y, 3 + rand() * 48, 40 + rand() * 305, 0.12 * rand(),
        rand() > 0.48 ? '#030b1d38' : '#4799981a');
    }
    for (i = 0; i < 420; i++) {
      x = rand() * 1024;
      var bottom = i % 2;
      y = bottom ? 640 : 0;
      var len = (0.35 + rand()) * (55 + 58 * (1 + Math.cos(x / 81)));
      oval(c, x, y, 2 + rand() * 25, len, 0.06, '#060c1b80');
    }
    for (i = 0; i < 25; i++) {
      c.save();
      c.translate(200 + rand() * 710, 300);
      c.rotate(0.19);
      bloom(c, 0, 0, 9 + rand() * 54, 400, '#9be6d51a');
      c.restore();
    }
    for (i = 0; i < 1100; i++) {
      x = rand() * 1024;
      y = rand() * 640;
      oval(c, x, y, 2 + rand() * 22, 3 + rand() * 49, 0.21,
        rand() < 0.48 ? '#08102625' : '#6ec4aa10');
    }
    return soften(c, 5);
  }

  function foliage(c, rand, x, y, size) {
    var colors = ['#0a2735', '#10414a', '#155356', '#26746b', '#449582'];
    for (var i = 0; i < 115; i++) {
      var a = rand() * tau, d = Math.sqrt(rand()) * size;
      var u = x + Math.cos(a) * d, v = y + Math.sin(a) * d * 0.67;
      var r = 2 + rand() * 5;
      oval(c, u, v, r * 0.83, r + 2, a, '#061d2b');
      oval(c, u, v - 1, r * 0.64, r, a, colors[Math.floor(rand() * (v < y ? 5 : 3))]);
    }
  }

  function ruins(rand) {
    var c = canvas(1600, 960);
    // Broken colonnades cut into the mist, with fluted shafts and scalloped capitals.
    for (var i = 0; i < 9; i++) {
      var x = [96, 270, 444, 618, 860, 929, 1192, 1366, 1540][i];
      var y = [359, 359, 359, 359, 494, 465, 302, 302, 302][i];
      if (i < 3 || i === 6 || i === 7) {
        for (var j = 0; j < 5; j++) {
          c.strokeStyle = ['#091b2a', '#164051', '#102c42', '#245260', '#0a2334'][j];
          c.lineWidth = [38, 31, 24, 16, 11][j];
          c.beginPath();
          c.ellipse(x + 87, y, 87, 155, 0, Math.PI, tau);
          c.stroke();
        }
      }
      var g = c.createLinearGradient(x - 20, 0, x + 20, 0);
      ['#0b2032', '#164353', '#285968', '#113243', '#091b2c'].forEach(function (color, k) {
        g.addColorStop(k / 4, color);
      });
      c.fillStyle = g;
      c.fillRect(x - 20, y, 40, 960 - y);
      for (j = -2; j < 3; j++) {
        oval(c, x + 7 * j, y + 75, 2, 59, 0, '#09203396');
      }
      for (j = 0; j < 5; j++) {
        oval(c, x, y - j * 5, 22 + 3 * j, 9, 0, j % 2 ? '#0a2030' : g);
      }
      if (rand() > 0.4) foliage(c, rand, x, y - 21, 32);
    }
    // Uneven banks of fern and moss break the bases of the columns.
    for (i = 0; i < 112; i++) {
      x = 55 + rand() * 1490;
      y = 508 + 51 * Math.sin(x / 123) + 22 * Math.cos(x / 52) + 78 * rand();
      if (x > 925 && x < 1150) continue;
      if (i % 3 === 0) {
        var dx = rand() * 50 - 25;
        c.strokeStyle = '#0d3141';
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo(x, y - 58, x + dx, y - 103);
        c.stroke();
        for (j = 1; j < 8; j++) {
          var side = j % 2 ? 1 : -1;
          oval(c, x + dx * j * j / 64 + side * 7, y - 13 * j, 5, 13, side * 0.74, '#195558');
        }
      }
      foliage(c, rand, x, y, 25 + rand() * 27);
    }
    for (i = 0; i < 78; i++) {
      x = 48 + rand() * 1504;
      y = 625 + 88 * Math.sin(x / 123) + 130 * rand();
      foliage(c, rand, x, y, 42);
    }
    bloom(c, 732, 508, 305, 191, '#48ceab86');
    bloom(c, 1070, 410, 95, 366, '#84bfc358');
    var fade = c.createLinearGradient(0, 0, 0, 960);
    fade.addColorStop(0, 'transparent');
    fade.addColorStop(0.2, '#000');
    fade.addColorStop(0.58, '#000');
    fade.addColorStop(1, 'transparent');
    c.globalCompositeOperation = 'destination-in';
    c.fillStyle = fade;
    c.fillRect(0, 0, 1600, 960);
    return soften(c, 1.35);
  }

  function roof(rand) {
    var c = canvas(1600, 420);
    for (var i = 0; i < 12; i++) {
      var x = 86 + rand() * 1190, y = 86 + rand() * 192;
      var span = 52 + rand() * 166, sag = rand() * 92 - 40;
      for (var j = 0; j < 4; j++) {
        c.strokeStyle = ['#030916', '#112635', '#060e1b', '#183342'][j];
        c.lineWidth = [16, 9, 6, 1.5][j];
        c.beginPath();
        c.moveTo(x - 70, 0);
        c.bezierCurveTo(x - 24, y + sag, x + span, y - 28, x + span, 0);
        c.stroke();
      }
    }
    for (i = 0; i < 590; i++) {
      x = rand() * 1600;
      y = 92 + 41 * Math.cos(x / 127) + 20 * Math.sin(x / 49);
      var w = 2 + Math.pow(rand(), 3) * 44;
      var length = y + Math.pow(rand(), 4) * 192;
      c.fillStyle = i < 220 ? '#0a1c29' : '#020611';
      c.beginPath();
      c.moveTo(x - w, 0);
      c.quadraticCurveTo(x - 6, y * 0.74, x + 2, length);
      c.quadraticCurveTo(x + 7, y, x + w, 0);
      c.fill();
      if (length > y + 65 && w > 8) {
        oval(c, x + 5, length * 0.62, 1.1, length * 0.31, 0.018, '#21505b85');
      }
      if (i % 16 === 0) foliage(c, rand, x, y - 12, 28);
    }
    for (i = 0; i < 28; i++) {
      x = 44 + rand() * 1512;
      y = 82 + rand() * 170;
      var sway = rand() * 24 - 12;
      c.strokeStyle = '#060e17';
      c.lineWidth = 2 + rand() * 4;
      c.beginPath();
      c.moveTo(x, 0);
      c.quadraticCurveTo(x + sway, y * 0.6, x, y);
      c.stroke();
      for (j = y; j > 42; j -= 7 + rand() * 8) {
        var dir = rand() > 0.5 ? 1 : -1;
        var px = x + sway * 2 * (j / y) * (1 - j / y) + dir * 4;
        oval(c, px, j, 5, 10, -dir * 0.54, '#020a14');
        oval(c, px, j, 3, 8, -dir * 0.54, rand() < 0.6 ? '#102637' : '#1d4946');
      }
    }
    var shade = c.createLinearGradient(0, 0, 0, 220);
    shade.addColorStop(0, '#01030a');
    shade.addColorStop(1, 'transparent');
    c.fillStyle = shade;
    c.fillRect(0, 0, 1600, 220);
    return c.canvas;
  }

  function EnvironmentArt() {
    var seed = 4847;
    function rand() {
      seed = (1664525 * seed + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    this.far = cavern(rand);
    this.mid = ruins(rand);
    this.roof = roof(rand);
    var mist = canvas(640, 420);
    bloom(mist, 320, 225, 320, 190, '#288d9966');
    bloom(mist, 322, 237, 190, 130, '#4dc7a52e');
    this.mist = mist.canvas;
    var spore = canvas(32, 32);
    bloom(spore, 16, 16, 16, 16, '#e5ffea88');
    oval(spore, 16, 16, 4, 4, 0, '#fbfff1');
    this.spore = spore.canvas;
    this.motes = [];
    for (var i = 0; i < 288; i++) {
      this.motes.push({ x: rand(), y: rand(), a: rand() * tau, speed: rand() * 17 + 7, r: 3 + rand() * 10 });
    }
  }

  function wrap(x, width) { return x - Math.floor(x / width) * width; }

  // Repeat on both axes. Snap adjoining boundaries together, never the camera.
  function tile(r, p, art, roofOnly) {
    var h = r.height, w = r.width, c = r.ctx;
    if (!w || !h) return;
    var s = Math.max(0.65, h / 820) * p.size;
    var tw = art.width * s, th = art.height * s;
    var ox = p.x + 420 * p.scale - tw / 2;
    var oy = p.y + 430 * p.scale - th * 0.54;
    var top = wrap(oy, th) - th;
    if (roofOnly) {
      // Extend the roof above the frustum, limiting coverage during long climbs.
      top = -s * 56 + 0.105 * h * Math.tanh((p.y + 430 * p.scale - h * 0.54) / (h * 0.105));
      if (top > 0) {
        c.fillStyle = '#01030a';
        c.fillRect(0, 0, w, Math.ceil(top));
      }
    }
    for (var y = top; y < h; y += th) {
      for (var x = wrap(ox, tw) - tw; x < w; x += tw) {
        c.drawImage(art, Math.floor(x), Math.floor(y), Math.ceil(x + tw) - Math.floor(x),
          Math.ceil(y + th) - Math.floor(y));
      }
      if (roofOnly) break;
    }
  }

  EnvironmentArt.prototype.paint = function (r, layers, low) {
    var c = r.ctx, w = r.width, h = r.height;
    c.save();
    tile(r, layers[0], this.far);
    c.globalAlpha = 0.73;
    tile(r, layers[1], this.mid);
    c.globalAlpha = 1;
    c.drawImage(this.mist, -w * 0.14, -h * 0.09, w * 1.28, h * 1.21);
    tile(r, layers[2], this.roof, true);
    var bw = r._biomeWeights;
    if (bw[1] > 0.01) {
      c.globalAlpha = 0.13 * bw[1];
      c.fillStyle = '#372e64';
      c.fillRect(0, 0, w, h);
    }
    var warm = 0.22 * bw[2] + 0.09 * bw[3] + 0.16 * r._themeFireBlend;
    if (warm > 0.001) {
      c.globalAlpha = warm;
      c.fillStyle = '#943b1e';
      c.fillRect(0, 0, w, h);
    }
    // Subtle diegetic beat breathing on background light shafts in Rhythm Mode (zero shadowBlur)
    var rp = r._rhythmPulse || 0;
    var rg = r._rhythmGroove || 0;
    if (rp > 0.02 && !low) {
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = rp * (0.04 + rg * 0.016);
      c.fillStyle = rg >= 4 ? '#ffe28a' : (bw[2] > 0.4 ? '#ff9d5c' : '#7ef4e6');
      for (var bi = 0; bi < 3; bi++) {
        var bx = ((bi * 0.36 + 0.12 - (layers[1].x * 0.00018)) % 1.1 + 1.1) % 1.1 * w - w * 0.05;
        c.beginPath();
        c.moveTo(bx, 0);
        c.lineTo(bx + w * 0.11, 0);
        c.lineTo(bx - w * 0.05, h);
        c.lineTo(bx - w * 0.15, h);
        c.closePath();
        c.fill();
      }
    }
    c.restore();
    this.drift(r, layers[2], low);
  };

  EnvironmentArt.prototype.drift = function (r, p, low) {
    var c = r.ctx, t = r._realTime, near = p.z < 0;
    var rp = r._rhythmPulse || 0, rg = r._rhythmGroove || 0;
    var beatScale = 1 + rp * (low ? 0.08 : 0.16 + rg * 0.05);
    // Wrap in layer coordinates first. Screen-space wrapping would cause a
    // long-distance camera zoom to fling spores across the entire viewport.
    var s = p.size, w = (r.width + 80) / s, h = (r.height + 80) / s;
    var left = (-40 - p.x) / s, top = (-40 - p.y) / s;
    var periodX = (r.width + 80) * 1.7, periodY = (r.height + 80) * 1.7;
    var count = Math.min(this.motes.length, Math.ceil(periodX * periodY / (low ? 28500 : 10400)));
    c.save();
    for (var i = 0; i < count; i++) {
      if ((i % 5 === 0) !== near) continue;
      var m = this.motes[i], leaf = i % 13 === 0;
      var a = t * 0.85 + m.a;
      var u = wrap(m.x * periodX + t * m.speed * 0.55 + 17 * Math.sin(a) - left, periodX);
      var v = wrap(m.y * periodY + t * m.speed * (leaf ? 1.3 : -0.62) - top, periodY);
      if (u > w || v > h) continue;
      var x = u * s - 40, y = v * s - 40;
      var size = m.r * s * (near ? 1.75 : 1) * beatScale;
      c.globalAlpha = Math.min(1, 0.56 + 0.34 * Math.sin(a) + rp * 0.14);
      if (leaf) {
        oval(c, x, y, (1 + Math.abs(Math.cos(a)) * 2) * s, 6 * s, a, '#e58e41');
      } else {
        c.drawImage(this.spore, x - size, y - size, size * 2, size * 2);
      }
    }
    c.restore();
  };

  Game.EnvironmentArt = EnvironmentArt;
})(window.Game);
