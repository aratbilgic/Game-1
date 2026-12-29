(function () {
  'use strict';

  var RX = 64, RY = 24, END = 2.94;
  // 18 frames extracted from slash.mp4. The source blade faces left.
  var water = new Image();
  water.src = 'assets/player/slash_water.png?v=66';
  var angles = { combo1: -0.12, combo2: 0.18, combo3: 0, uppercut: -Math.PI / 2, pogo: Math.PI / 2 };
  function unit(x) { return Math.max(0, Math.min(1, x)); }

  function SlashVfx() { this.active = []; }
  SlashVfx.DEFAULT_DURATION = 18 / 60;
  SlashVfx.prototype.clear = function () { this.active.length = 0; };
  SlashVfx.prototype.spawn = function (player, kind, lowEffects) {
    var facing = player.attackDir < 0 ? -1 : 1;
    // A 36 px collision body renders as a 60 px spirit, ears included.
    var height = player.h * 60 / 36;
    var vertical = kind === 'uppercut' || kind === 'pogo';
    this.active.push({
      player: player, facing: facing, offset: height * 0.3,
      vertical: vertical, reverse: kind === 'combo2',
      angle: angles[kind] || 0, size: height * 0.8 / RX * (kind === 'combo3' ? 1.25 : 1),
      count: lowEffects ? 6 : 9, age: 0
    });
  };
  SlashVfx.prototype.update = function (dt) {
    for (var i = this.active.length - 1; i >= 0; i--) {
      if ((this.active[i].age += dt) >= SlashVfx.DEFAULT_DURATION) this.active.splice(i, 1);
    }
  };

  // Both edges meet at the tips. Zero radians is always the leading edge.
  function ribbon(ctx, start, end, inner, outer, thickness, color) {
    if (end <= start) return;
    var steps = Math.ceil((end - start) * 10);
    ctx.beginPath();
    for (var i = 0; i <= steps * 2; i++) {
      var u = i <= steps ? i / steps : 2 - i / steps;
      var a = start + (end - start) * u;
      var x = Math.cos(a), y = Math.sin(a);
      var taper = Math.min(1, 7 * u, 7 * (1 - u));
      var w = thickness * taper * (0.1 + 0.9 * Math.pow((1 + x) / 2, 1.15));
      var d = w * (i <= steps ? outer : inner);
      ctx.lineTo((RX - 36 * d) * x, (RY - 15 * d) * y);
    }
    ctx.closePath();
    var ink = ctx.createLinearGradient(-RX, 0, RX, 0);
    ink.addColorStop(0, color + '23');
    ink.addColorStop(0.66, color);
    ctx.fillStyle = ink;
    ctx.fill();
  }

  function needle(ctx, x, y, dx, dy, width, color) {
    ctx.beginPath();
    ctx.moveTo(x - dx, y - dy);
    ctx.lineTo(x - dx * 0.34, y - dy * 0.34 - width);
    ctx.lineTo(x, y);
    ctx.lineTo(x - dx * 0.34, y - dy * 0.34 + width);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  // Caller supplies the attack origin, direction and element scale.
  SlashVfx.waterReady = function () {
    return water.complete && water.naturalWidth === 1440;
  };
  SlashVfx.drawWater = function (ctx, t, scaleX, scaleY) {
    if (!SlashVfx.waterReady()) return false;
    var frame = Math.min(17, Math.floor(unit(t) * 18));
    ctx.scale(-scaleX, scaleY);
    ctx.globalAlpha *= 1 - unit((t - 0.78) / 0.22);
    ctx.drawImage(water, frame % 6 * 240, Math.floor(frame / 6) * 144,
      240, 144, -69, -41.4, 138, 82.8);
    return true;
  };

  // The caller draws the body and spines over the wake, never inside its alpha.
  SlashVfx.drawSpinWake = function (ctx, t, angle, lowEffects) {
    if (!SlashVfx.waterReady() || t <= 0) return;
    var open = unit(t / 0.16);
    var radius = 0.72 + 0.28 * open;
    ctx.rotate(angle);
    ctx.scale(radius, radius);
    ctx.globalAlpha *= open;
    ctx.save();
    SlashVfx.drawWater(ctx, t, 0.94, 1.66);
    ctx.restore();
    if (!lowEffects && t > 0.08) {
      ctx.rotate(Math.PI);
      ctx.globalAlpha *= 0.58;
      SlashVfx.drawWater(ctx, (t - 0.08) / 0.92, 0.78, 1.36);
    }
  };

  // Split the water frames into two swept wakes behind a straight piercing point.
  // Local +X already follows the dash, including when movement input reverses.
  SlashVfx.drawWaterLance = function (ctx, t, lowEffects) {
    if (!SlashVfx.waterReady()) return false;
    var thrust = 1 - Math.pow(1 - unit(t / 0.24), 3);
    var release = unit((t - 0.56) / 0.44);
    var tip = 20 + 106 * thrust;
    var tail = -33 - 24 * thrust + 136 * release * release;
    var span = tip - tail;
    var height = (6 + 7 * thrust) * (1 - release * 0.84);
    var frame = 2 + Math.min(15, Math.floor(t * 16));
    var fade = 1 - release * release;
    ctx.globalAlpha = fade;
    needle(ctx, tip, 0, span, 0, height, '#082859');
    needle(ctx, tip, 0, span * 0.95, 0, height * 0.84, '#1278cf');
    needle(ctx, tip, 0, span * 0.82, 0, height * 0.62, '#2ce6ff');

    for (var side = -1; side <= 1; side += 2) {
      // Crop away the round front. Shear each foamy lip back from the point.
      var f = side < 0 ? frame : Math.max(2, frame - 1);
      var reach = span * (side < 0 ? 0.88 : 0.78);
      ctx.save();
      ctx.translate(tip - span * 0.14, -side * height * 0.36);
      ctx.transform(-1, side * height / reach, 0, 1, 0, 0);
      ctx.drawImage(water, f % 6 * 240 + 28, Math.floor(f / 6) * 144 + (side < 0 ? 0 : 72),
        212, 72, 0, side < 0 ? -height * 1.45 : 0, reach, height * 1.45);
      ctx.restore();
    }
    needle(ctx, tip, 0, span * 0.77, 0, height * 0.32, '#ffffff');
    for (var i = 0; i < (lowEffects ? 4 : 9); i++) {
      var drift = (t * 1.42 + i * 0.37) % 1;
      var sign = i % 2 ? -1 : 1;
      var y = sign * height * (0.58 + drift * (0.8 + i % 3 * 0.33));
      ctx.globalAlpha = fade * Math.sin(drift * Math.PI);
      needle(ctx, tip - span * (0.19 + drift * 0.76), y, (16 + i % 4 * 9) * thrust,
        -sign * 3, 1.1, i % 3 ? '#e6ffff' : '#41deff');
    }
    return true;
  };

  function drawSlash(ctx, s) {
    var t = s.age / SlashVfx.DEFAULT_DURATION;
    // The leading edge rounds the front before the returning upper lip appears.
    var sweep = unit(t / 0.34);
    var decay = unit((t - 0.45) / 0.55);
    var start = -END * (1 - decay);
    var end = Math.min(END * (2 * sweep - 1), END * (1 - decay * 0.9)) + 0.18 * (1 - sweep);
    var width = (1 - decay) * (0.45 + 0.55 * unit(sweep * 1.6));
    var gap = unit((t - 0.18) / 0.16) * 0.069;
    ctx.save();
    var p = s.player;
    var anchorX = p.x + p.w / 2 + (s.vertical ? 0 : s.facing * s.offset);
    var anchorY = p.y + p.h / 2 + (s.vertical ? Math.sign(s.angle) * s.offset : -4);
    ctx.translate(anchorX, anchorY);
    ctx.scale(s.facing, 1);
    ctx.rotate(s.angle);
    if (SlashVfx.drawWater(ctx, t, s.size, s.reverse ? -s.size : s.size)) {
      ctx.restore();
      return;
    }
    // Vector fallback while the atlas loads.
    ctx.scale(s.size, s.reverse ? s.size : -s.size);
    ctx.globalAlpha = 1 - decay * decay;
    // Leave actual openings between bands. Stagger their ends as the wake breaks up.
    ribbon(ctx, start + decay, end - decay, 1.07, 0.88, width, '#08182B');
    ribbon(ctx, start + decay, end - decay, 0.97, 0.65 + gap, width, '#0A58CA');
    ribbon(ctx, start + decay * 0.55, end - decay * 0.55, 0.66, 0.27 + gap, width, '#2CE6FF');
    ribbon(ctx, start, end, 0.28, 0, width, '#FFFFFF');
    // Narrow crests chase the cutting edge, then peel away in the wake.
    for (var j = 0; j < 3; j++) {
      var crest = end - (0.24 + j * 1.58) * sweep + 0.8 * decay;
      ribbon(ctx, Math.max(start, crest - 1.13), Math.min(end, crest),
        -0.03 - decay * 0.34, -0.16 - decay * 0.34, width, j === 1 ? '#2CE6FF' : '#FFFFFF');
    }
    if (t < 2 / (60 * SlashVfx.DEFAULT_DURATION)) {
      needle(ctx, RX, 0, RX * 2, 0, 1.45, '#FFFFFF');
    }
    for (var i = 0; i < s.count; i++) {
      var p = (t - 0.18 - (i % 3) * 0.026) / 0.32;
      if (p <= 0 || p >= 1) continue;
      var slope = (i / (s.count - 1) - 0.5) * 1.35;
      var travel = (1 - (1 - p) * (1 - p)) * (18 + (i * 13 % 23));
      var len = (9 + i % 4 * 3) * (1 - p);
      ctx.globalAlpha = 1 - p * p;
      needle(ctx, RX - slope * slope * 21 + travel, slope * (22 + travel),
        len, len * slope, 1.5 * (1 - p), i % 2 ? '#2CE6FF' : '#FFFFFF');
    }
    ctx.restore();
  }

  SlashVfx.prototype.draw = function (ctx) {
    for (var i = 0; i < this.active.length; i++) drawSlash(ctx, this.active[i]);
  };
  window.Game.SlashVfx = SlashVfx;
})();
