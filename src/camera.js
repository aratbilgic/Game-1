(function () {
  window.Game = window.Game || {};

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function dampFactor(speed, dt) {
    return 1 - Math.exp(-speed * dt);
  }

  function Camera() {
    this.x = 0;
    this.y = 0;
    this.viewW = window.innerWidth;
    this.viewH = window.innerHeight;

    // Deadzone & ground-anchored vertical state
    this.focusX = 0;
    this.anchorY = 0;

    // Hysteresis look-ahead state
    this.lookDir = 1;
    this.pendingDir = 1;
    this.pendingDirTimer = 0;
    this.lookX = 0;

    // Gentle zoom state
    this.zoom = 1;
    this.baseZoom = 1;

    // Subtle screen shake
    this.shakeTimer = 0;
    this.shakeDuration = 0;
    this.shakeIntensity = 0;
    this.shakeOffsetX = 0;
    this.shakeOffsetY = 0;
  }

  Camera.prototype.setViewport = function (w, h) {
    this.viewW = w;
    this.viewH = h;
    // Gently pull back on narrow viewports so next platform/Bash orb stays readable
    this.baseZoom = clamp(w / 960, 0.72, 1.0);
  };

  Camera.prototype.snapTo = function (targetX, targetY, facing) {
    var cfg = window.Game.Config;
    var dir = facing === -1 ? -1 : 1;

    this.baseZoom = clamp(this.viewW / 960, 0.72, 1.0);
    this.zoom = this.baseZoom;

    this.focusX = targetX;
    this.anchorY = targetY;
    this.lookDir = dir;
    this.pendingDir = dir;
    this.pendingDirTimer = 0;
    this.lookX = dir * cfg.CAMERA_LOOKAHEAD_X * 0.55;

    var clamped = this._clampToBounds(targetX + this.lookX, targetY - cfg.CAMERA_LOOKAHEAD_Y);
    this.x = clamped.x;
    this.y = clamped.y;

    this.shakeTimer = 0;
    this.shakeIntensity = 0;
    this.shakeOffsetX = 0;
    this.shakeOffsetY = 0;
  };

  Camera.prototype.shake = function (intensity, duration, dx, dy) {
    // Only replace if stronger or current shake is nearly finished
    if (intensity >= this.shakeIntensity || this.shakeTimer < 0.03) {
      this.shakeX = dx || 0;
      this.shakeY = dy || 0;
      this.shakeIntensity = intensity;
      this.shakeDuration = duration;
      this.shakeTimer = duration;
    }
  };

  Camera.prototype._clampToBounds = function (cx, cy) {
    var b = window.Game.Config.CAMERA_BOUNDS;
    if (!b) return { x: cx, y: cy };

    var halfW = (this.viewW * 0.5) / this.zoom;
    var halfHTop = (this.viewH * 0.54) / this.zoom;
    var halfHBot = (this.viewH * 0.46) / this.zoom;

    var minX = b.minX + halfW;
    var maxX = b.maxX - halfW;
    var x = minX <= maxX ? clamp(cx, minX, maxX) : (b.minX + b.maxX) * 0.5;

    var minY = b.minY + halfHTop;
    var maxY = b.maxY - halfHBot;
    var y = minY <= maxY ? clamp(cy, minY, maxY) : (b.minY + b.maxY) * 0.5;

    return { x: x, y: y };
  };

  Camera.prototype.update = function (dt, targetX, targetY, opts) {
    var cfg = window.Game.Config;
    opts = opts || {};

    var vx = opts.vx || 0;
    var vy = opts.vy || 0;
    var onGround = !!opts.onGround;
    var goalDist = typeof opts.goalDist === 'number' ? opts.goalDist : Infinity;
    var freeTarget = !!opts.freeTarget; // used on title / end screen

    if (freeTarget) {
      var tx = dampFactor(cfg.CAMERA_SMOOTH_X * 0.7, dt);
      var ty = dampFactor(cfg.CAMERA_SMOOTH_Y * 0.7, dt);
      var fz = opts.targetZoom || this.baseZoom;
      this.zoom += (fz - this.zoom) * dampFactor(cfg.CAMERA_ZOOM_SMOOTH, dt);
      var fc = this._clampToBounds(targetX, targetY);
      this.x += (fc.x - this.x) * tx;
      this.y += (fc.y - this.y) * ty;
    } else {
      // 1. Horizontal deadzone box
      var dx = targetX - this.focusX;
      if (dx > cfg.CAMERA_DEADZONE_X) {
        this.focusX = targetX - cfg.CAMERA_DEADZONE_X;
      } else if (dx < -cfg.CAMERA_DEADZONE_X) {
        this.focusX = targetX + cfg.CAMERA_DEADZONE_X;
      }

      // 2. Hysteresis look-ahead: only flip look-ahead after sustained movement (~0.30s)
      var moveDir = Math.abs(vx) > 45 ? (vx > 0 ? 1 : -1) : 0;
      if (moveDir !== 0 && moveDir !== this.lookDir) {
        if (moveDir === this.pendingDir) {
          this.pendingDirTimer += dt;
          if (this.pendingDirTimer >= cfg.CAMERA_LOOKAHEAD_DELAY) {
            this.lookDir = moveDir;
            this.pendingDirTimer = 0;
          }
        } else {
          this.pendingDir = moveDir;
          this.pendingDirTimer = 0;
        }
      } else {
        this.pendingDir = this.lookDir;
        this.pendingDirTimer = Math.max(0, this.pendingDirTimer - dt * 1.5);
      }

      var lead = clamp((Math.abs(vx) - cfg.RUN_SPEED) / 600, 0, 1);
      var desiredLookX = this.lookDir * cfg.CAMERA_LOOKAHEAD_X + Math.sign(vx) * lead * 94;
      // Add slight cinematic framing towards the Spirit Tree when nearing goal
      if (goalDist < 520) {
        desiredLookX += (1 - goalDist / 520) * 55;
      }
      this.lookX += (desiredLookX - this.lookX) * dampFactor(cfg.CAMERA_LOOKAHEAD_SMOOTH, dt);

      // 3. Ground-aware vertical tracking (platform snapping + vertical deadzone)
      var fallingFast = !onGround && vy > 220;
      var dy = targetY - this.anchorY;

      if (onGround) {
        // Calmly adopt new platform elevation when landed
        if (Math.abs(dy) > 6) {
          this.anchorY = targetY;
        }
      } else {
        // Stay rock-steady on flat-ground jumps inside deadzone
        if (dy < -cfg.CAMERA_DEADZONE_UP) {
          this.anchorY = targetY + cfg.CAMERA_DEADZONE_UP;
        } else if (dy > cfg.CAMERA_DEADZONE_DOWN) {
          this.anchorY = targetY - cfg.CAMERA_DEADZONE_DOWN;
        }
      }

      // 4. Gentle dynamic zoom (never nauseating)
      var speed = Math.hypot(vx, vy);
      var speedZoomOut = clamp((speed - 380) / 620, 0, 1) * 0.065;
      var goalZoomOut = goalDist < 540 ? (1 - goalDist / 540) * 0.075 : 0;
      var desiredZoom = this.baseZoom - Math.max(speedZoomOut, goalZoomOut);
      this.zoom += (desiredZoom - this.zoom) * dampFactor(cfg.CAMERA_ZOOM_SMOOTH, dt);

      // 5. Frame-rate independent exponential damping
      var desiredY = this.anchorY - cfg.CAMERA_LOOKAHEAD_Y + (fallingFast ? clamp(vy * 0.13, 48, 110) : Math.min(0, vy * 0.055));
      var clamped = this._clampToBounds(this.focusX + this.lookX, desiredY);

      var smoothY = fallingFast ? cfg.CAMERA_SMOOTH_FALL : cfg.CAMERA_SMOOTH_Y;
      this.x += (clamped.x - this.x) * dampFactor(cfg.CAMERA_SMOOTH_X, dt);
      this.y += (clamped.y - this.y) * dampFactor(smoothY, dt);
    }

    // 6. Refined short screen shake
    if (this.shakeTimer > 0) {
      this.shakeTimer -= dt;
      if (this.shakeTimer <= 0) {
        this.shakeTimer = 0;
        this.shakeIntensity = 0;
        this.shakeOffsetX = 0;
        this.shakeOffsetY = 0;
      } else {
        var progress = this.shakeTimer / this.shakeDuration;
        var mag = this.shakeIntensity * progress * progress;
        if (this.shakeX || this.shakeY) {
          var kick = Math.cos((1 - progress) * Math.PI * 3) * mag;
          this.shakeOffsetX = kick * this.shakeX;
          this.shakeOffsetY = kick * this.shakeY;
        } else {
          this.shakeOffsetX = (Math.random() * 2 - 1) * mag;
          this.shakeOffsetY = (Math.random() * 2 - 1) * mag;
        }
      }
    }
  };

  Camera.prototype.getRenderOffset = function () {
    return {
      x: Math.round(this.viewW * 0.5 - this.x * this.zoom + this.shakeOffsetX),
      y: Math.round(this.viewH * 0.54 - this.y * this.zoom + this.shakeOffsetY),
      zoom: this.zoom
    };
  };

  Camera.prototype.screenToWorld = function (sx, sy) {
    var off = this.getRenderOffset();
    return {
      x: (sx - off.x) / this.zoom,
      y: (sy - off.y) / this.zoom
    };
  };

  window.Game.Camera = Camera;
})();
