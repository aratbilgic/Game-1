(function () {
  window.Game = window.Game || {};

  function Particles() {
    this.dots = [];
    this.rings = [];
    this.afterimages = [];
  }

  Particles.prototype.clear = function () {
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

  Particles.prototype.update = function (dt) {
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
