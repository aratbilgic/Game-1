(function () {
  window.Game = window.Game || {};

  function Particles() {
    this.clouds = [];
    this.cloudSheets = {};
    if (typeof Image !== 'undefined') {
      for (var name of ['dash', 'jump', 'landing', 'propulsion', 'ring']) {
        var sheet = new Image();
        sheet.src = 'assets/vfx/dust/' + name + '.png?v=90';
        this.cloudSheets[name] = sheet;
      }
      this.cloudSheets.impact = new Image();
      this.cloudSheets.impact.src = 'assets/vfx/dust/impact.jpg?v=91';
    }
    this.dots = [];
    this.rings = [];
    this.afterimages = [];
  }

  Particles.prototype.clear = function () {
    this.clouds.length = 0;
    this.dots.length = 0;
    this.rings.length = 0;
    this.afterimages.length = 0;
  };

  Particles.prototype.spawnRing = function (x, y, startR, endR, duration, color, lineWidth) {
    this.rings.push({
      x: x,
      y: y,
      startR: startR,
      endR: endR,
      life: 0,
      duration: duration || 0.28,
      color: color || '#2df5ff',
      lineWidth: lineWidth || 3
    });
  };

  Particles.prototype.spawnBurst = function (x, y, count, speedMin, speedMax, color, sizeMin, sizeMax, lifeMin, lifeMax) {
    for (var i = 0; i < count; i++) {
      var angle = Math.random() * Math.PI * 2;
      var speed = speedMin + Math.random() * (speedMax - speedMin);
      this.dots.push({
        x: x,
        y: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: sizeMin + Math.random() * (sizeMax - sizeMin),
        life: 0,
        duration: lifeMin + Math.random() * (lifeMax - lifeMin),
        color: color || '#ffffff',
        drag: 5.5
      });
    }
  };

  Particles.prototype.spawnCutSparks = function (x, y, dx, dy, strong) {
    var style = window.Game.Config.attackStyle;
    var axis = Math.atan2(dy, dx);
    for (var i = 0; i < (strong ? 16 : 10); i++) {
      var angle = axis + (i % 2 ? 0.65 : -0.8) + (i % 4 < 2 ? 0 : Math.PI) + Math.random() * 0.36;
      var speed = 150 + Math.random() * (strong ? 330 : 205);
      this.dots.push({
        x: x, y: y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        size: 0.7 + Math.random() * 1.6, life: 0, duration: 0.09 + Math.random() * 0.12,
        drag: 5, color: i % 3 ? style.core : style.edge, streak: true
      });
    }
    this.spawnBurst(x, y, 5, 35, 125, style.edge, 0.6, 1.6, 0.12, 0.24);
  };

  Particles.prototype.spawnBubblePop = function (x, y, color) {
    var baseColor = color || '#7cfaff';
    this.spawnRing(x, y, 8, 44, 0.28, 'rgba(155, 252, 255, 0.82)', 1.8);
    this.spawnRing(x, y, 4, 28, 0.20, 'rgba(255, 255, 255, 0.88)', 1.2);
    for (var i = 0; i < 11; i++) {
      var angle = (i / 11) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      var speed = 42 + Math.random() * 118;
      var spread = 4 + Math.random() * 8;
      this.dots.push({
        x: x + Math.cos(angle) * spread,
        y: y + Math.sin(angle) * spread,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (32 + Math.random() * 48),
        size: 3 + Math.random() * 6,
        grow: 0.24 + Math.random() * 0.24,
        life: 0,
        duration: 0.28 + Math.random() * 0.26,
        color: i % 3 === 0 ? '#d8ffff' : baseColor,
        drag: 3.1,
        bubble: true
      });
    }
    for (var j = 0; j < 8; j++) {
      var dAngle = Math.random() * Math.PI * 2;
      var dSpeed = 75 + Math.random() * 125;
      this.dots.push({
        x: x,
        y: y,
        vx: Math.cos(dAngle) * dSpeed,
        vy: Math.sin(dAngle) * dSpeed - 24,
        size: 1.0 + Math.random() * 1.3,
        life: 0,
        duration: 0.16 + Math.random() * 0.14,
        color: j % 2 ? '#ffffff' : baseColor,
        drag: 5.2
      });
    }
  };

  Particles.prototype.spawnDust = function (x, y, dirX, count, color) {
    for (var i = 0; i < count; i++) {
      this.dots.push({
        x: x + (Math.random() - 0.5) * 14,
        y: y + (Math.random() - 0.5) * 4,
        vx: dirX * (35 + Math.random() * 85) + (Math.random() - 0.5) * 70,
        vy: -20 - Math.random() * 65,
        size: 2 + Math.random() * 2.5,
        life: 0,
        duration: 0.18 + Math.random() * 0.16,
        color: color || 'rgba(215, 245, 255, 0.8)',
        drag: 6
      });
    }
  };

  Particles.prototype.spawnAfterimage = function (x, y, w, h, scaleX, scaleY, color) {
    this.afterimages.push({
      x: x,
      y: y,
      w: w,
      h: h,
      scaleX: scaleX,
      scaleY: scaleY,
      life: 0,
      duration: 0.18,
      color: color || 'rgba(45, 245, 255, 0.45)'
    });
  };

  // World anchors stay at the contact point while the player moves away.
  Particles.prototype.cloud = function (name, x, y, size, duration, angle, opacity) {
    if (this.clouds.length >= 8) this.clouds.shift();
    this.clouds.push({ name: name, x: x, y: y, size: size, duration: duration,
      angle: angle || 0, opacity: opacity, age: 0 });
  };

  Particles.prototype.drawClouds = function (ctx, low) {
    for (var c of this.clouds) {
      var sheet = this.cloudSheets[c.name];
      if (!sheet || !sheet.complete || !sheet.naturalWidth) continue;
      var t = c.age / c.duration;
      var impact = c.name === 'impact';
      var cols = impact ? 4 : 5;
      var cell = sheet.naturalWidth / cols;
      var frame = Math.floor(t * (impact ? 16 : 30));
      var foot = c.name === 'jump' ? 0.73 : c.name === 'landing' ? 0.69 : 0.5;
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.angle);
      ctx.globalAlpha *= c.opacity * (low ? 0.6 : 1) * Math.min(1, 2 * (1 - t));
      if (impact) ctx.globalCompositeOperation = 'screen';
      ctx.drawImage(sheet, frame % cols * cell, Math.floor(frame / cols) * cell, cell, cell,
        -c.size / 2, -c.size * foot, c.size, c.size);
      ctx.restore();
    }
  };

  Particles.prototype.update = function (dt) {
    for (var k = this.clouds.length - 1; k >= 0; k--) {
      var cloud = this.clouds[k];
      cloud.age += dt;
      if (cloud.age >= cloud.duration) this.clouds.splice(k, 1);
    }
    var i;
    for (i = this.dots.length - 1; i >= 0; i--) {
      var d = this.dots[i];
      d.life += dt;
      if (d.life >= d.duration) {
        this.dots.splice(i, 1);
        continue;
      }
      var damp = Math.max(0, 1 - d.drag * dt);
      d.vx *= damp;
      d.vy *= damp;
      if (d.bubble) d.vy -= 115 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
    }

    for (i = this.rings.length - 1; i >= 0; i--) {
      var r = this.rings[i];
      r.life += dt;
      if (r.life >= r.duration) {
        this.rings.splice(i, 1);
      }
    }

    for (i = this.afterimages.length - 1; i >= 0; i--) {
      var a = this.afterimages[i];
      a.life += dt;
      if (a.life >= a.duration) {
        this.afterimages.splice(i, 1);
      }
    }
  };

  window.Game.Particles = Particles;
})();
