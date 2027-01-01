(function (Game) {
  'use strict';

  var ink = '#02040a';
  var leaves = ['#132235', '#163337', '#164540', '#246051', '#337967', '#5a9a80'];

  function tile(w, h) {
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return canvas.getContext('2d');
  }

  function oval(c, x, y, w, h, tilt, color, line) {
    c.beginPath();
    c.ellipse(x, y, w, h, tilt, 0, Math.PI * 2);
    c.fillStyle = color;
    c.fill();
    if (line) {
      c.strokeStyle = ink;
      c.lineWidth = line;
      c.stroke();
    }
  }

  // The first ten rows are transparent padding for leaves growing over the rim.
  function bank(random, wall) {
    var c = tile(2048, 78);
    c.translate(0, 10);
    c.fillStyle = wall ? '#284849' : '#528a79';
    c.fillRect(0, 0, 2048, 2);
    for (var x = -20; x < 2080;) {
      var r = 6 + random() * (wall ? 10 : 17);
      var y = r * 0.6 + random() * (wall ? 4 : 11);
      var a = random() * 0.9 - 0.45;
      oval(c, x, y, r, r * 0.78, a, '#10192a', 3);
      oval(c, x, y - r * 0.16, r * 0.92, r * 0.55, a, '#1d3945');
      oval(c, x, y + r * 0.18, r * 0.92, r * 0.61, a, '#0a1120');
      oval(c, x - r * 0.23, y - r * 0.51, r * 0.46, r * 0.1, a - 0.18, '#365958');
      x += r * (1.4 + random() * 1.6);
    }
    // Irregular patches, with a cold shaded skirt below the lighter new growth.
    for (x = -18; x < 2070; x += 9 + random() * 17) {
      var size = random();
      var depth = (wall ? 3 : 6) + size * size * (wall ? 12 : 27);
      for (var i = 0; i < depth + 6; i++) {
        var t = random();
        var dx = (random() - 0.5) * (36 - t * 22);
        var h = 2 + random() * 4;
        var tone = Math.floor((1 - t) * 3 + random() * (wall ? 2 : 3));
        oval(c, x + dx, t * depth + 1, h * 0.68, h, random() * 2 - 1,
          leaves[tone], 1.35);
      }
    }
    return c.canvas;
  }

  function roots(random) {
    var c = tile(2048, 75);
    for (var x = -10; x < 2060; x += 6 + random() * 11) {
      var h = 6 + random() * 18;
      oval(c, x, 7, 12, h * 0.57, random() * 0.5, ink);
      if (random() > 0.27) continue;
      h += random() * 42;
      c.fillStyle = ink;
      c.beginPath();
      c.moveTo(x - 7, 5);
      c.quadraticCurveTo(x, 14, x + 1, h);
      c.quadraticCurveTo(x + 3, 14, x + 9, 4);
      c.fill();
      for (var j = 12; j < h; j += 7) {
        var side = j % 2 ? -1 : 1;
        oval(c, x + 1 + side * 3, j, 2.4, 4.8, side * 0.65, leaves[j % 3], 1.2);
      }
    }
    return c.canvas;
  }

  // A spray of leaves, used at fractures and on exposed cliff faces.
  function spray(rand) {
    var c = tile(104, 136);
    for (var i = 0; i < 130; i++) {
      var t = rand(), a = rand() * 6.28;
      var x = 51 + 11 * Math.sin(t * 6) + Math.cos(a) * (1 - t) * 33 * rand();
      var y = 12 + 110 * t;
      var size = (2 + rand() * 6) * (1 - t * 0.54);
      oval(c, x, y, size * 0.68, size, a, leaves[Math.floor(rand() * 4 + 1 - t)], 1.6);
    }
    return c.canvas;
  }

  // Eroded shelves. Keep the light on the upper lip and lose the foot in shadow.
  function shelf(rand, rooted) {
    var c = tile(348, 240);
    c.translate(18, 15);
    for (var i = 0; i < 15; i++) {
      var x = rand() * 203, y = 14 + rand() * 71;
      var w = 22 + rand() * 82, h = 17 + rand() * 70;
      c.beginPath();
      c.moveTo(x, y + h);
      c.bezierCurveTo(x + w * 0.32, y + 7, x - 6, y, x + w, y - 20);
      c.quadraticCurveTo(x + w * 0.72, y, x + w * 0.77, y + h * 0.57);
      c.lineTo(x + w * 0.26, y + h * 1.3);
      c.closePath();
      var shade = c.createLinearGradient(x, y - 18, x + 16, y + h * 0.86);
      shade.addColorStop(0, i % 2 ? '#172739' : '#122233');
      shade.addColorStop(0.16, '#0c1524');
      shade.addColorStop(1, ink);
      c.fillStyle = shade;
      c.fill();
      c.lineWidth = 3;
      c.strokeStyle = ink;
      c.stroke();
    }
    // Forking roots wrap around rock strata and taper into fissures.
    for (i = 0; i < (rooted ? 5 : 0); i++) {
      var u = 22 + rand() * 80, v = rand() * 35;
      var end = 110 + rand() * 180, depth = 74 + rand() * 138;
      c.beginPath();
      c.moveTo(u, v);
      c.bezierCurveTo(u + 56, v + 95, end - 17, depth * 0.31, end, depth);
      c.bezierCurveTo(end - 33, depth * 0.33, u + 17, v + 86, u - 18, v);
      c.fillStyle = '#0d1b25';
      c.fill();
      c.strokeStyle = ink;
      c.lineWidth = 2;
      c.stroke();
    }
    return c.canvas;
  }

  function grounded(p) {
    return p.runway || (!p.crumble && p.h >= 200 && p.w >= 200);
  }

  // Build forked, tapered ribs once per ledge. The pale ridges follow the
  // same curves as the body so they remain aligned through bends in the trunk.
  function buttress(p, platforms, rand) {
    var x = p.x + p.w / 2, base = p.y + p.h, tall = p.h > 80;
    var reach = p.w * 0.39, sign = rand() < 0.5 ? -1 : 1;
    var height = 660 + rand() * 160, foot = 0, bank = null;
    platforms.forEach(function (q) {
      if (!grounded(q) || q.y < base || q.x > x || q.x + q.w < x) return;
      if (q.y - base + 26 < height) {
        height = q.y - base + 26;
        bank = q;
        // Draw the transition behind the wall rather than filling the seal opening.
        foot = Math.max(q.x + 26 - x, Math.min(q.x + q.w - 26 - x, -sign * 100));
      }
    });
    var paths = [], moss = [];
    function limb(x0, y0, r0, u, v, x1, y1, r1) {
      var body = new Path2D(), vein = new Path2D();
      var a = y0 + (y1 - y0) * 0.44, b = y0 + (y1 - y0) * 0.68;
      var waist = Math.min(r0, r1) * 0.55 + 3;
      body.moveTo(x0 - r0, y0);
      body.bezierCurveTo(u - waist, a, v - waist, b, x1 - r1, y1);
      body.lineTo(x1 + r1, y1);
      body.bezierCurveTo(v + waist, b, u + waist, a, x0 + r0, y0);
      body.closePath();
      vein.moveTo(x0 - 0.7 * r0, y0);
      vein.bezierCurveTo(u - waist * 0.7, a, v - waist * 0.7, b, x1 - r1 * 0.85, y1);
      paths.push({ body: body, vein: vein });
    }
    var bow = sign * Math.min(height * 0.56, 63 + rand() * 72);
    var knee = height * (0.39 + rand() * 0.19);
    var radius = tall ? 24 : 15 + rand() * 17;
    var split = Math.min(103, height * 0.38);
    // Keep both ends buried inside the supporting stone on offset shelves.
    if (bank) {
      var inset = radius * 1.95 + 10;
      var low = bank.x + inset - x, high = bank.x + bank.w - inset - x;
      split = Math.min(split, (high - low) * 0.5);
      foot = Math.max(low + split, Math.min(high - split, foot));
    }
    // Splayed roots below a knotted junction and a second, thinner winding rib.
    limb(bow, knee - 5, radius, bow, foot - split, foot - split, height, radius * 1.95);
    limb(bow, knee - 5, radius * 0.82, bow * 1.45, foot, foot + split, height, radius);
    limb(-reach * 0.74, -6, reach * 0.39, -reach, bow * 0.8, bow, knee + 6, radius);
    limb(reach * 0.66, -6, reach * 0.42, reach * 0.2, bow * 1.22, bow, knee + 6, radius * 0.89);
    limb(0, -6, reach * 0.35, -bow * 0.75, bow * 0.58, foot + split * 0.55, height, 7);
    if (tall) {
      // Wrap around the outside of the shaft, leaving the usable face crisp.
      var flank = sign * (reach + 65);
      limb(0, -p.h * 0.88, reach, flank, flank * 0.84, bow, knee, 14);
      limb(0, -p.h * 0.54, reach, flank * 0.76, flank, bow, knee, 8);
      moss.push([flank * 0.66, -p.h * 0.51, 0.48]);
    }
    moss.push([bow, knee - 13, 0.42 + rand() * 0.33]);
    if (!p.crumble) moss.push([-reach * 0.55, 0, 0.36 + rand() * 0.41]);
    return { paths: paths, moss: moss, height: height };
  }

  function profile(p, platforms) {
    var seed = (p.x * 731 + p.y * 173 + p.w * 11) >>> 0;
    function rand() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    var ledge = !grounded(p);
    var leftJoin = Infinity, rightJoin = Infinity;
    if (!ledge) {
      platforms.forEach(function (q) {
        if (q === p || !grounded(q)) return;
        if (q.x < p.x && q.x + q.w >= p.x) leftJoin = Math.min(leftJoin, q.y - p.y);
        if (q.x > p.x && q.x <= p.x + p.w) rightJoin = Math.min(rightJoin, q.y - p.y);
      });
    }
    var h = ledge ? p.h : Math.max(2300 - p.y, p.h);
    var outline = new Path2D(), details = [];
    var w = p.w;
    outline.moveTo(0, 5);
    for (var x = 0; x < w; x += 28) {
      outline.lineTo(Math.min(w, x + 28), rand() * 4);
    }
    // Actual wall contacts stay close to the collision plane. Farther down,
    // the rock swells out into buttresses and curls back into the ravine.
    function edge(side) {
      var points = [], phase = rand() * 6;
      var joint = side > 0 ? rightJoin : leftJoin;
      var sweep = rand() * 24 + 8;
      for (var y = 8; y < h; y += 10 + rand() * 24) {
        var f = ledge ? 0 : Math.min(1, Math.max(0, (y - 248) / 140));
        var dx = (rand() - 0.5) * 6 + 3 * Math.sin(y / 26 + phase) +
          f * (15 + sweep * Math.sin(y / 62 + phase) + 7 * Math.cos(y / 23));
        if (y >= joint) dx = 3;
        var px = side === 1 ? w + dx : -dx;
        points.push([px, y]);
        if (y < Math.min(740, joint) && rand() < 0.49) {
          var size = Math.min(w / 104, 0.35 + rand() * 0.62);
          var anchor = f < 1 ? (side === 1 ? w - 47 * size : 47 * size) : px - 5 * side;
          details.push([anchor, Math.max(-5, y - 25), size]);
        }
      }
      if (side < 0) points.reverse();
      points.forEach(function (pt) { outline.lineTo(pt[0], pt[1]); });
    }
    edge(1);
    outline.lineTo(w - 4, h);
    if (ledge) {
      var knot = w * (0.28 + rand() * 0.44);
      var drop = Math.min(h < 80 ? 15 : 9, w * 0.13) * (0.55 + rand() * 0.45);
      outline.quadraticCurveTo(w * 0.8, h - 1, knot, h + drop);
      outline.quadraticCurveTo(knot * 0.35, h + drop * 0.23, 4, h - 3);
    } else outline.lineTo(0, h);
    edge(-1);
    outline.closePath();
    var rocks = [];
    if (ledge && h > 80) {
      for (var y = -18; y < h; y += 85 + rand() * 60) {
        rocks.push([-82, y, 0.66, rand() < 0.5, Math.floor(rand() * 3), 0.81]);
      }
    } else if (!ledge) {
      // Half-buried outcrops, with long stretches of uninterrupted shadow.
      for (x = -60; x < w; x += 168 + rand() * 253) {
        var scale = 0.55 + rand() * 0.92;
        rocks.push([x, rand() * 45 - 24, scale, rand() < 0.5, Math.floor(rand() * 6), 0.67]);
        if (rand() > 0.35) {
          rocks.push([x - 45, 95 + rand() * 140, scale * 1.37, rand() < 0.5, 3 + Math.floor(rand() * 3), 0.3]);
        }
        var tuft = 0.43 + rand() * 0.64;
        details.push([Math.min(w - 47 * tuft, Math.max(47 * tuft, x + 22)), -9, tuft]);
      }
    }
    return { outline: outline, rocks: rocks, details: details, ledge: ledge,
      support: ledge ? buttress(p, platforms, rand) : null };
  }

  function StoneArt() {
    var seed = 719;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    this.top = bank(random, false);
    this.side = bank(random, true);
    this.roots = roots(random);
    this.sprays = [spray(random), spray(random), spray(random)];
    this.shelves = [];
    for (var i = 0; i < 6; i++) this.shelves.push(shelf(random, i < 3));
    this.profiles = new WeakMap();
  }

  // Crop in ledge space. Camera position and zoom never affect the sample.
  function strip(c, image, seed, length, height, y) {
    var start = seed % 1024;
    for (var x = 0; x < length;) {
      var w = Math.min(length - x, image.width - start);
      c.drawImage(image, start, 0, w, height, x, y, w, height);
      x += w;
      start = 0;
    }
  }

  StoneArt.prototype.getProfile = function (p, platforms) {
    var shape = this.profiles.get(p);
    if (!shape) {
      shape = profile(p, platforms);
      this.profiles.set(p, shape);
    }
    return shape;
  };

  // Recessed roots are scenery. They sit behind pickups and paths beneath ledges.
  StoneArt.prototype.drawRoots = function (c, platforms, off, width, height) {
    for (var i = 0; i < platforms.length; i++) {
      var p = platforms[i];
      if (grounded(p) || (p.x + p.w + 240) * off.zoom + off.x < 0 ||
          (p.x - 240) * off.zoom + off.x > width || p.y * off.zoom + off.y > height) continue;
      var support = this.getProfile(p, platforms).support;
      if ((p.y + p.h + support.height) * off.zoom + off.y < 0) continue;
      c.save();
      c.translate(p.x + p.w / 2, p.y + p.h);
      c.globalAlpha = p.crumbleState === 'broken' ? 0.18 : p.h > 80 ? 0.56 : 0.74;
      c.lineWidth = 2;
      for (var j = 0; j < support.paths.length; j++) {
        var rib = support.paths[j];
        c.fillStyle = j % 2 ? '#102c36' : '#091c2c';
        c.fill(rib.body);
        c.strokeStyle = '#05111f';
        c.stroke(rib.body);
        c.strokeStyle = '#265053';
        c.stroke(rib.vein);
      }
      for (j = 0; j < support.moss.length; j++) {
        var m = support.moss[j];
        c.drawImage(this.sprays[(i + j) % 3], m[0] - 52 * m[2], m[1], 104 * m[2], 136 * m[2]);
      }
      c.restore();
    }
  };

  StoneArt.prototype.grounded = grounded;

  StoneArt.prototype.draw = function (c, p, platforms) {
    var w = p.w, h = p.h;
    var seed = Math.abs(Math.floor(p.x * 13 + p.y * 7));
    c.save();
    c.translate(p.x, p.y);
    var shape = this.getProfile(p, platforms);
    c.fillStyle = ink;
    c.fill(shape.outline);
    c.save();
    c.clip(shape.outline);
    for (var i = 0; i < shape.rocks.length; i++) {
      var rock = shape.rocks[i];
      c.save();
      c.translate(rock[0] + (rock[3] ? 310 * rock[2] : 0), rock[1]);
      c.scale(rock[3] ? -rock[2] : rock[2], rock[2]);
      c.globalAlpha = rock[5];
      c.drawImage(this.shelves[rock[4]], 0, 0);
      c.restore();
    }
    c.restore();
    if (shape.ledge) {
      strip(c, this.roots, seed, w, 75, h - 5);
      if (h > 60) {
        c.save();
        c.rotate(Math.PI / 2);
        c.scale(1, -1);
        strip(c, this.side, seed, h, Math.min(78, 10 + w / 2), -10);
        c.translate(0, w);
        c.scale(1, -1);
        strip(c, this.side, seed + 391, h, Math.min(78, 10 + w / 2), -10);
        c.restore();
      }
    }
    for (i = 0; i < shape.details.length; i++) {
      var d = shape.details[i], size = d[2];
      c.drawImage(this.sprays[i % 3], d[0] - 52 * size, d[1], 104 * size, 136 * size);
    }
    strip(c, this.top, seed, w, Math.min(78, h + 10), -10);
    if (p.crumble) {
      c.strokeStyle = p.crumbleState === 'shaking' ? '#ffc183' : '#bc965f';
      c.lineWidth = 1.8;
      c.beginPath();
      c.moveTo(1, 1);
      c.lineTo(w - 1, 1);
      for (i = 0.3; i < 0.8; i += 0.38) {
        c.moveTo(i * w, 1);
        c.lineTo(i * w + 5, h * 0.52);
        c.lineTo(i * w - 3, h);
      }
      c.stroke();
    }
    c.restore();
  };

  Game.StoneArt = StoneArt;
})(window.Game);
