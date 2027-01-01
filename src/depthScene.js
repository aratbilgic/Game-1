(function (Game) {
  'use strict';

  // Reference frustum in world units. Zoom moves the eye along Z, not the lens.
  var focal = 450 / Math.tan(11 * Math.PI / 180);
  var planes = [
    ['Uzak mağara', 11200], ['Kemerler', 4300], ['Kökler', 1720],
    ['Oyun', 0], ['Ön plan', -350]
  ];

  function DepthScene() {
    this.art = new Game.EnvironmentArt();
    this.layers = planes.map(function (pair) {
      return { name: pair[0], z: pair[1], fit: 1 + pair[1] / focal };
    });
    this.inspect = false;
    var scene = this;
    window.addEventListener('keydown', function (e) {
      if (e.code === 'KeyV' && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey &&
          !document.querySelector('dialog[open]')) scene.inspect = !scene.inspect;
    });
  }

  DepthScene.prototype.background = function (r, state, off) {
    var w = r.width, h = r.height;
    var cx = w * 0.5, cy = h * 0.54;
    var eye = focal / off.zoom;
    for (var i = 0; i < this.layers.length; i++) {
      var p = this.layers[i];
      p.scale = focal / (eye + p.z);
      p.size = p.scale * p.fit;
      // Use the actual rounded screen translation, including camera shake.
      p.x = cx + (off.x - cx) * p.scale / off.zoom;
      p.y = cy + (off.y - cy) * p.scale / off.zoom;
    }
    this.art.paint(r, this.layers, state.lowEffects);
  };

  DepthScene.prototype.foreground = function (r, state) {
    this.art.drift(r, this.layers[4], state.lowEffects);
  };

  // A live side section. Rays bound the visible width at each physical depth.
  DepthScene.prototype.diagram = function (r, cam) {
    if (!this.inspect) return;
    var c = r.ctx, size = Math.min(1, (r.width - 16) / 420, r.height / 420);
    var eye = focal / cam.zoom, span = eye + this.layers[0].z;
    c.save();
    c.translate(r.width - 420 * size - 8, Math.min(108, r.height * 0.24));
    c.scale(size, size);
    c.fillStyle = 'rgba(2,9,17,.94)';
    c.fillRect(0, 0, 420, 236);
    c.font = '14px Georgia';
    c.fillStyle = '#f1f4e8';
    c.fillText('V   /   DERİNLİK      ·      22°      ·      zoom ' + cam.zoom.toFixed(3), 16, 23);
    c.strokeStyle = '#526e75';
    c.beginPath();
    c.moveTo(392, 36); c.lineTo(19, 84); c.lineTo(392, 132); c.stroke();
    c.fillStyle = '#f0ad68'; c.fillRect(12, 81, 7, 6);
    c.font = '12px monospace';
    this.layers.forEach(function (p, i) {
      var t = (eye + p.z) / span;
      c.fillStyle = p.z === 0 ? '#f6c580' : ['#688fa0', '#85bcb5', '#61d7c0', '', '#eaf8ef'][i];
      c.fillRect(18 + 373 * t, 84 - 48 * t, 3, 96 * t);
      c.fillText(p.name.padEnd(13) + ('Z ' + p.z).padEnd(9) +
        'XY ' + p.scale.toFixed(3) + '   Boy ' + p.size.toFixed(3), 16, 150 + i * 17);
    });
    c.restore();
  };

  Game.DepthScene = DepthScene;
})(window.Game);
