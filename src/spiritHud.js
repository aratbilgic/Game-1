(function () {
  'use strict';

  var ivory = '#f3f3e9', ink = '#061019';
  var shell = new Path2D('M-13 -19 C-41 6 -11 37 12 21 Q5 26 1 31 C-30 25 -34 -6 -13 -19 Z M-13 -18 Q-5 -30 8 -24 Q17 -20 30 -24 Q21 -15 6 -20 Q-2 -23 -13 -18 Z M13 -18 Q28 -16 35 -21 Q26 -11 13 -18 Z M-16 -17 Q-17 -25 -6 -29 Q-9 -21 -16 -17 Z');
  var wind = new Path2D('M-14 6 Q-7 -6 5 -6 L14 -10 Q11 -1 -5 1 L4 1 Q-1 6 -9 4 L-14 9 Z');
  var flame = new Path2D('M-2 12 Q-13 8 -8 -4 L-5 1 Q2 -4 -1 -14 Q14 -2 7 8 L5 3 Q4 10 -2 12 Z');
  var seal = new Path2D('M0 -8 Q10 0 0 8 Q-10 0 0 -8 Z M0 -4 Q-4 0 0 4 Q4 0 0 -4 Z M-7 -4 L-5 4 Q-11 0 -7 -4 Z M7 -4 L5 4 Q11 0 7 -4 Z');
  var fall = new Path2D('M-8 -5 L-2 -2 L0 3 L2 -2 L8 -5 Q7 0 0 8 Q-7 0 -8 -5 Z');

  function fraction(n) { return Math.min(1, Math.max(0, n)); }

  function vessel(ctx, spirit, fire, time) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, 2 * Math.PI);
    ctx.fillStyle = '#10182b';
    ctx.fill();
    ctx.strokeStyle = ivory;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.save();
    ctx.clip();
    var y = 21 - 42 * spirit;
    var wave = Math.sin(time * 3) * 4 * spirit * (1 - spirit);
    ctx.beginPath();
    ctx.moveTo(-22, y);
    ctx.bezierCurveTo(-6, y + wave * 5, 6, y - wave * 5, 22, y);
    ctx.lineTo(22, 22);
    ctx.lineTo(-22, 22);
    ctx.closePath();
    ctx.fillStyle = fire ? '#efaa63' : '#a6d8d3';
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = spirit > 0.5 ? ink : ivory;
    ctx.fill(fire ? flame : wind);
    ctx.fillStyle = ivory;
    ctx.fill(shell);
    ctx.restore();
  }

  function guardian(ctx, renderer, state) {
    var level = state.level, x = state.player.x, boss = level.boss;
    if (!boss || !boss.hp || x <= (level.bossArenaX || 12020)) {
      boss = level.enemies && level.enemies.find(function (e) {
        return e.kind === 'miniboss' && e.hp > 0 && Math.abs(x - e.home.x) < 580;
      });
    }
    if (!boss) return;
    var total = boss.home.hp || 12;
    var width = Math.min(renderer.width - 28, boss.kind === 'boss' ? 240 : 196);
    var step = width / total;
    ctx.translate(renderer.width / 2, renderer.width < 600 ? 213 : 127);
    ctx.textAlign = 'center';
    ctx.font = '15px Georgia, serif';
    ctx.fillStyle = ivory;
    ctx.fillText(boss.name || 'ZİRVE BEKÇİSİ', 0, 0);
    for (var i = 0; i < total; i++) {
      ctx.fillStyle = i < boss.hp ? '#e09078' : '#423739';
      ctx.fillRect(-width / 2 + i * step, 13, step - 2, 4);
    }
  }

  function draw(renderer, ctx, state, formatTime) {
    if (state.mode !== 'playing') return;
    var p = state.player, level = state.level, cfg = window.Game.Config;
    var fire = p.element === 'fire';
    var spirit = fraction(fire ? p.flightFuel / cfg.FIRE_FLIGHT_MAX :
      p.dashAvailable ? 1 - p.dashCooldown / cfg.DASH_COOLDOWN : 0);
    var time = state.lowEffects ? 0 : state.time;
    ctx.save();
    if (spirit < 0.25) {
      var w = renderer.width, h = renderer.height, radius = Math.hypot(w, h) / 2;
      var edge = ctx.createRadialGradient(w / 2, h / 2, radius * 0.46, w / 2, h / 2, radius);
      var pulse = Math.pow(Math.max(0, Math.sin(time * 8)), 6);
      edge.addColorStop(0, 'transparent');
      edge.addColorStop(1, 'rgba(91,13,10,' + (0.24 + pulse * 0.19) + ')');
      ctx.fillStyle = edge;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.shadowColor = '#020408';
    ctx.shadowBlur = 3;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.save();
    var scale = Math.min(1.1, Math.max(0.72, (renderer.width - 104) / 254));
    ctx.scale(scale, scale);
    ctx.translate(45, 44);
    vessel(ctx, spirit, fire, time);
    ctx.fillStyle = ivory;
    ctx.font = '21px Georgia, serif';
    ctx.fillText(formatTime(state.runTime), 36, -9);
    ctx.font = '13px Georgia, serif';
    if (state.fireTrial) ctx.fillText('DENEME', 134, -8);
    ctx.font = '16px Georgia, serif';
    ctx.translate(44, 14);
    ctx.fill(seal, 'evenodd');
    ctx.fillText(level.score ? (level.getBiomeIndex(p.x + p.w / 2) + 1) + '/10' : level.crystalsBroken + '/' + level.totalCrystals, 13, 0);
    ctx.translate(66, 0);
    ctx.fill(fall);
    ctx.fillText(state.falls, 12, 0);
    var found = 0;
    for (var i = 0; i < level.secrets.length; i++) if (level.secrets[i].found) found++;
    ctx.font = '14px Georgia, serif';
    if (found) ctx.fillText('Töz  ' + found + '/' + level.secrets.length, -132, 34);
    if (p.chain > 1) {
      ctx.fillStyle = '#f3ca94';
      ctx.fillText('Zincir ×' + p.chain, -44, 34);
      ctx.fillRect(-44, 45, 72 * fraction(p.chainTime / cfg.CHAIN_WINDOW), 2);
    }

    // Rhythm Mode: Minimal 4-Layer Groove Bar + Beat Pulse + Streak & Sync %
    if (level.score && state.rhythm) {
      var rh = state.rhythm;
      var gLvl = rh.getGrooveLevel ? rh.getGrooveLevel() : 0;
      var rPulse = rh.pulse || 0;
      var rStreak = rh.getStreak ? rh.getStreak() : 0;
      var syncPct = rh.getSyncPercent ? rh.getSyncPercent() : 100;
      var layerLabels = ['NABIZ', 'PERKÜSYON', 'YAYLI', 'KORNO', 'SENFONİ'];
      var ry = p.chain > 1 || found ? 64 : 40;

      // Subtle beat pulse dot + 4 musical layer pips
      ctx.save();
      ctx.translate(-128, ry);
      var dotR = 3.6 + rPulse * 2.4;
      ctx.fillStyle = gLvl >= 4 ? '#ffe27a' : '#8cf8ff';
      ctx.beginPath();
      ctx.arc(0, 0, dotR, 0, Math.PI * 2);
      ctx.fill();

      for (var lv = 1; lv <= 4; lv++) {
        var active = lv <= gLvl;
        var px = 14 + (lv - 1) * 20;
        ctx.fillStyle = active ? (lv === 4 ? '#ffe27a' : '#8cf8ff') : 'rgba(180, 195, 205, 0.24)';
        ctx.fillRect(px, -3, 15, 6);
        if (active && rPulse > 0.1) {
          ctx.fillStyle = 'rgba(255, 255, 255, ' + (rPulse * 0.55).toFixed(2) + ')';
          ctx.fillRect(px, -3, 15, 6);
        }
      }

      ctx.font = '11px "Courier New", monospace';
      ctx.fillStyle = gLvl >= 4 ? '#ffe27a' : '#c6eae6';
      ctx.fillText(layerLabels[gLvl] || 'NABIZ', 98, 0);

      // Streak & Sync % neatly beneath
      ctx.font = '12px "Courier New", monospace';
      ctx.fillStyle = ivory;
      var statLine = 'SENKRON %' + syncPct + (rStreak > 1 ? '  ·  ×' + rStreak : '');
      ctx.fillText(statLine, 14, 17);
      ctx.restore();
    }

    ctx.restore();

    // New Groove Layer unlocked notification (short 1.15s refined banner)
    if (level.score && state.rhythm && state.rhythm.layerBanner) {
      var lb = state.rhythm.layerBanner;
      var lt = lb.life / lb.dur;
      var la = lt < 0.16 ? lt / 0.16 : lt > 0.72 ? Math.max(0, (1 - lt) / 0.28) : 1;
      ctx.save();
      ctx.globalAlpha = la;
      ctx.textAlign = 'center';
      ctx.font = 'bold 14px Georgia, serif';
      ctx.fillStyle = lb.level >= 4 ? '#ffe27a' : '#b8fff6';
      ctx.fillText('♪  ' + lb.text, renderer.width * 0.5, 44 - lt * 8);
      ctx.restore();
    }

    guardian(ctx, renderer, state);
    ctx.restore();
  }

  window.Game.SpiritHud = { draw: draw };
})();
