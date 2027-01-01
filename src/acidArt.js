(function (Game) {
  'use strict';

  // Tile a vertical colour ramp without allocating gradients in the frame loop.
  function AcidArt() {
    var tile = document.createElement('canvas');
    tile.width = 64;
    tile.height = 280;
    var g = tile.getContext('2d');
    var ramp = g.createLinearGradient(0, 0, 0, 280);
    ramp.addColorStop(0, '#97d74500');
    ramp.addColorStop(0.23, '#9ccd4330');
    ramp.addColorStop(0.29, '#c8fc69a8');
    ramp.addColorStop(0.30, '#defc87');
    ramp.addColorStop(0.32, '#90ba38');
    ramp.addColorStop(0.395, '#457328');
    ramp.addColorStop(0.6, '#14372a');
    ramp.addColorStop(1, '#05111b');
    g.fillStyle = ramp;
    g.fillRect(0, 0, 64, 280);
    this.tile = tile;
  }

  AcidArt.prototype.draw = function (r, state, off) {
    var c = r.ctx, t = r._realTime, low = state.lowEffects;
    var bottom = (r.height - off.y) / off.zoom;
    var pools = state.level.acidPools;
    c.save();
    for (var i = 0; i < pools.length; i++) {
      var pool = pools[i], y = pool.y;
      if (y - 84 > bottom || pool.right < r._viewMinX - 50 || pool.left > r._viewMaxX + 50) continue;
      // Overlap the rock contours, which are painted over the liquid.
      var x0 = Math.max(r._viewMinX, pool.left - 48);
      var x1 = Math.min(r._viewMaxX, pool.right + 48);
      if (x1 <= x0) continue;
      c.drawImage(this.tile, x0, y - 84, x1 - x0, 280);
      c.fillStyle = '#05111b';
      if (bottom > y + 195) c.fillRect(x0, y + 195, x1 - x0, bottom - y - 194);
      c.beginPath();
      for (var x = Math.floor(x0 / 5) * 5; x <= x1 + 5; x += 5) {
        var wave = low ? 0 : 1.6 * Math.sin(x * 0.05 + t * 2.8) + Math.sin(x * 0.12 - t * 3);
        c.lineTo(x, y + wave);
      }
      c.strokeStyle = '#edffb0';
      c.lineWidth = 2.6;
      c.stroke();
      if (low) continue;
      for (var j = Math.floor(x0 / 27); j * 27 < x1; j++) {
        var phase = j * 7.19;
        var u = (t * (0.32 + 0.16 * Math.cos(phase)) + Math.abs(phase)) % 1;
        var bx = j * 27 + Math.sin(phase + t) * 5;
        var by = y + 43 * (1 - u) - 6;
        c.beginPath();
        c.arc(bx, by, 1.4 + u * (3 + 1.5 * Math.sin(phase)), 0, Math.PI * 2);
        c.strokeStyle = u > 0.8 ? '#efffa3' : '#c5ee795e';
        c.lineWidth = 1.2;
        c.stroke();
        c.fillStyle = '#d8ff9380';
        c.fillRect(bx - 4, y + 6 + 6 * Math.cos(phase + t), 7 + Math.sin(phase) * 5, 1.3);
        if (j % 3 === 0) {
          c.globalAlpha = 1 - u;
          c.beginPath();
          c.arc(bx + 7, y - 42 * u, 1.7, 0, Math.PI * 2);
          c.fill();
          c.globalAlpha = 1;
        }
      }
    }
    c.restore();
  };

  Game.AcidArt = AcidArt;
})(window.Game);
