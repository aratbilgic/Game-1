(function () {
  window.Game = window.Game || {};

  function Player(spawnX, spawnY) {
    var cfg = window.Game.Config;
    this.w = cfg.PLAYER_W;
    this.h = cfg.PLAYER_H;
    this.reset(spawnX, spawnY);
  }

  Player.prototype.reset = function (x, y) {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;

    this.onGround = false;
    this.wasOnGround = false;
    this.wallDir = 0; // -1 left wall, 1 right wall
    this.prevWallDir = 0;
    this.wallStickTimer = 0;
    this.wallSliding = false;
    this.inUpdraft = false;
    this.hitHazard = false;

    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.wallCoyoteTimer = 0;
    this.lastWallDir = 0;
    this.wallJumpLockTimer = 0;
    this.wallRegrabTimer = 0;
    this.wallControlTimer = 99; // seconds since last wall-jump (control ramp), 99 = fully recovered
    this.wallControlDir = 0; // wall side that was just left via wall-jump
    this.wallClinging = false; // visual flag: gripping / climbing / sliding along a wall
    this.jumpCutApplied = false;

    this.dashAvailable = true;
    this.dashTimer = 0;
    this.dashCooldown = 0;
    this.dashDir = 1;
    this.dashY = 0;
    this.ledge = null;
    this.ledgeTime = 0;

    this.bashing = false;
    this.bashOrb = null;
    this.nearbyOrb = null;
    this.bashAngle = -Math.PI * 0.25;
    this.bashHoldRealTime = 0;
    this.bashMomentumTimer = 0;

    // Visual squash & stretch
    this.scaleX = 1;
    this.scaleY = 1;
    this.afterimageTimer = 0;
    this.wallDustTimer = 0;
    this.stepSoundTimer = 0;
    this.bashCombo = 0;
    this.chain = 0;
    this.lastChainDash = false;
    this.chainTime = 0;

    // Speed+time-gated sprint posture hysteresis (2-leg athletic run -> 4-leg gallop after 0.60s @ >=82% speed)
    this.sprintTime = 0;
    this.quadSprintReady = false;
    this.doubleJumpAvailable = true;

    // Fast full-body spirit combat & 4 skills
    this.attackActive = false;
    this.attackStep = 0; // 1..3 for ground combo
    this.attackKind = ''; // 'combo1'|'combo2'|'combo3'|'uppercut'|'dashStrike'|'air'|'pogo'|'spin'|'heavy'
    this.attackPowerType = 'light'; // 'light'|'spin'|'heavy'|'pogo'
    this.attackTimer = 0;
    this.attackDuration = 0;
    this.attackStartup = 0;
    this.cancelCharge();
    this.attackComboWindow = 0;
    this.attackQueued = false;
    this.attackDir = 1;
    this.attackAimY = 0;
    this.attackAir = false;
    this.attackId = this.attackId || 0;
    this.attackHitPulse = 0;
    this.activeAttack = null; // externally readable hitbox while active
    this.lastPogoBounceId = 0;

    // Extensible Element System ('wind' default, 'fire' after absorbing Fire Core)
    this.element = 'wind';
    window.Game.Config.element = 'wind';
    this.flying = false;
    this.flightFuel = window.Game.Config.FIRE_FLIGHT_MAX;
    this.flightEmberTimer = 0;
    this.spinEmberTimer = 0;

  };

  Player.prototype.setElement = function (el) {
    var cfg = window.Game.Config;
    this.element = el === 'fire' ? 'fire' : 'wind';
    cfg.element = this.element;
    if (this.element === 'fire') {
      this.flightFuel = cfg.FIRE_FLIGHT_MAX;
    } else {
      this.flying = false;
    }
  };

  Player.prototype.extendChain = function (dash) {
    if (dash && (!this.chain || this.lastChainDash)) return;
    this.lastChainDash = !!dash;
    this.chain++;
    this.chainTime = window.Game.Config.CHAIN_WINDOW;
  };

  Player.prototype.cancelCharge = function () {
    this.chargeSource = '';
    this.chargeTime = 0;
    this.chargeReady = false;
  };

  Player.prototype.chargeProgress = function () {
    return Math.min(1, this.chargeTime / (this.chargeSource === 'heavy' ? window.Game.Config.HEAVY_CHARGE_TIME : 0.64));
  };

  Player.prototype.getCenter = function () {
    return {
      x: this.x + this.w * 0.5,
      y: this.y + this.h * 0.5
    };
  };

  Player.prototype.findNearbyOrb = function (level) {
    var cfg = window.Game.Config;
    var c = this.getCenter();
    var best = null;
    var bestDistSq = cfg.BASH_RADIUS * cfg.BASH_RADIUS;

    for (var i = 0; i < level.orbs.length; i++) {
      var orb = level.orbs[i];
      if (orb.state !== 'ready') continue;
      var dx = orb.x - c.x;
      var dy = orb.y - c.y;
      var dSq = dx * dx + dy * dy;
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        best = orb;
      }
    }
    return best;
  };

  Player.prototype.updateBashAim = function (input, camera) {
    if (!this.bashOrb) return;

    var mx = input.getMoveX();
    var my = input.getMoveY();

    if (input.lastAimMode === 'keyboard' && (mx !== 0 || my !== 0)) {
      this.bashAngle = Math.atan2(my, mx);
    } else if (input.lastAimMode === 'mouse') {
      var worldMouse = camera.screenToWorld(input.mouseX, input.mouseY);
      var dx = worldMouse.x - this.bashOrb.x;
      var dy = worldMouse.y - this.bashOrb.y;
      if (dx * dx + dy * dy > 16) {
        this.bashAngle = Math.atan2(dy, dx);
      }
    }
  };

  Player.prototype.startBash = function (orb, input, camera) {
    this.bashing = true;
    this.bashOrb = orb;
    this.bashHoldRealTime = 0;
    this.dashTimer = 0;

    var mx = input.getMoveX();
    var my = input.getMoveY();

    if (input.bashSource === 'mouse') {
      var worldMouse = camera.screenToWorld(input.mouseX, input.mouseY);
      var dx = worldMouse.x - orb.x;
      var dy = worldMouse.y - orb.y;
      if (dx * dx + dy * dy > 16) {
        this.bashAngle = Math.atan2(dy, dx);
      } else {
        this.bashAngle = Math.atan2(-0.7, this.facing);
      }
    } else if (mx !== 0 || my !== 0) {
      this.bashAngle = Math.atan2(my, mx);
    } else {
      this.bashAngle = Math.atan2(-0.7, this.facing);
    }
  };

  Player.prototype.releaseBash = function (camera, particles, callbacks) {
    var cfg = window.Game.Config;
    var orb = this.bashOrb;
    var angle = this.bashAngle;

    this.bashing = false;
    this.bashOrb = null;
    this.bashHoldRealTime = 0;
    var comboIndex = this.bashCombo;
    this.bashCombo++;
    this.extendChain();

    // Launch player
    this.vx = Math.cos(angle) * cfg.BASH_LAUNCH_SPEED;
    this.vy = Math.sin(angle) * cfg.BASH_LAUNCH_SPEED;
    if (Math.abs(this.vx) > 20) {
      this.facing = this.vx > 0 ? 1 : -1;
    }

    this.onGround = false;
    this.coyoteTimer = 0;
    this.jumpCutApplied = true;
    this.dashAvailable = true; // Bash refreshes air dash!
    this.doubleJumpAvailable = true; // Bash also refreshes double jump!
    this.flightFuel = cfg.FIRE_FLIGHT_MAX;
    this.bashMomentumTimer = cfg.BASH_MOMENTUM_TIME;

    // Subtle athletic stretch along launch (volume-preserving)
    this.scaleX = 1.14;
    this.scaleY = 0.88;

    // Recoil orb in opposite direction
    if (orb) {
      orb.state = 'recoil';
      orb.timer = 0;
      orb.vx = -Math.cos(angle) * cfg.BASH_ORB_RECOIL_SPEED;
      orb.vy = -Math.sin(angle) * cfg.BASH_ORB_RECOIL_SPEED;

      particles.spawnRing(orb.x, orb.y, 14, 96, 0.30, cfg.COLORS.orbGlow, 3.5);
      particles.spawnRing(orb.x, orb.y, 8, 56, 0.20, '#ffffff', 2);
      particles.spawnBurst(orb.x, orb.y, 16, 120, 360, cfg.COLORS.orbGlow, 2, 4.5, 0.2, 0.42);
    }

    camera.shake(cfg.BASH_SHAKE_INTENSITY, cfg.BASH_SHAKE_DURATION);
    if (callbacks && callbacks.onHitstop) {
      callbacks.onHitstop(cfg.BASH_HITSTOP);
    }
    if (callbacks && callbacks.onBashRelease) {
      callbacks.onBashRelease(comboIndex);
    }
  };

  Player.prototype.updateBashControls = function (rawDt, input, level, camera, particles, callbacks) {
    var cfg = window.Game.Config;

    if (!this.bashing) {
      this.nearbyOrb = this.findNearbyOrb(level);
      if (input.bashPressed && this.nearbyOrb) {
        this.cancelCharge();
        this.startBash(this.nearbyOrb, input, camera);
        // Clicking a Bash orb starts Bash, not a melee slash
        input.mouseAttackPressed = false;
        this.attackActive = false;
        this.attackQueued = false;
        this.activeAttack = null;
      }
    }

    if (this.bashing) {
      this.bashHoldRealTime += rawDt;
      this.updateBashAim(input, camera);

      var c = this.getCenter();
      var dx = this.bashOrb.x - c.x;
      var dy = this.bashOrb.y - c.y;
      var maxDist = cfg.BASH_RADIUS * 1.45;
      var outOfRange = dx * dx + dy * dy > maxDist * maxDist;

      if (
        input.bashReleased ||
        !input.isBashHeld() ||
        this.bashHoldRealTime >= cfg.BASH_MAX_HOLD ||
        outOfRange
      ) {
        this.releaseBash(camera, particles, callbacks);
      }
    }

    input.bashPressed = false;
    input.bashReleased = false;
  };

  Player.prototype.updatePhysics = function (dt, input, level, camera, particles, callbacks) {
    var cfg = window.Game.Config;
    var moveX = input.getMoveX();
    var moveY = input.getMoveY();

    this.wasOnGround = this.onGround;
    this.chainTime = Math.max(0, this.chainTime - dt);
    if (!this.chainTime) this.chain = 0;

    // Timers
    if (this.coyoteTimer > 0) this.coyoteTimer -= dt;
    if (this.jumpBufferTimer > 0) this.jumpBufferTimer -= dt;
    if (this.wallCoyoteTimer > 0) this.wallCoyoteTimer -= dt;
    if (this.wallJumpLockTimer > 0) this.wallJumpLockTimer -= dt;
    if (this.wallRegrabTimer > 0) this.wallRegrabTimer -= dt;
    if (this.wallControlTimer < cfg.WALL_JUMP_CONTROL_RAMP_TIME) this.wallControlTimer += dt;
    if (this.dashCooldown > 0) this.dashCooldown -= dt;
    if (this.bashMomentumTimer > 0) this.bashMomentumTimer -= dt;

    var tapMouse = input.mouseAttackPressed && !this.nearbyOrb;
    var heavyTap = input.heavyPressed && !this.bashing && !this.wallClinging;
    var tap = !heavyTap && !this.bashing && !this.wallClinging && (tapMouse || input.attackPressed);
    // A dash in progress always takes priority over a held Shift modifier.
    var cyclone = tap && !tapMouse && this.dashTimer <= 0 && (input.shiftAttack || input.isShiftHeld());
    var aimUp = tap && moveY < 0 && !cyclone && this.dashTimer <= 0;
    var aimDown = tap && !this.onGround && moveY > 0 && !cyclone && this.dashTimer <= 0;
    var heavyReleaseUp = this.chargeSource === 'heavy' && this.chargeReady && moveY < 0 &&
      (input.heavyReleased || !input.isHeavyHeld());
    if (input.jumpPressed && !this.bashing && !((aimUp || heavyReleaseUp) && !input.keys.Space)) {
      this.jumpBufferTimer = cfg.JUMP_BUFFER_TIME;
    }

    // Combo decay timer between fast light swings
    if (this.attackComboWindow > 0 && !this.attackActive) {
      this.attackComboWindow -= dt;
      if (this.attackComboWindow <= 0) {
        this.attackComboWindow = 0;
        this.attackStep = 0;
      }
    }

    if (this.ledge) {
      var ledge = this.ledge;
      this.ledgeTime += dt;
      this.cancelCharge();
      this.attackActive = false;
      this.attackQueued = false;
      this.activeAttack = null;
      if (!ledge.solid || moveY > 0 || moveX !== this.wallDir || input.dashPressed || this.bashing) {
        this.ledge = null;
        this.wallRegrabTimer = 0.16;
      } else if (input.jumpPressed || this.ledgeTime >= 0.14) {
        var topX = this.wallDir > 0 ? ledge.x + 1 : ledge.x + ledge.w - this.w - 1;
        if (!this._collidesAny(topX, ledge.y - this.h, level.platforms, level.crystals)) {
          this.x = topX;
          this.y = ledge.y - this.h;
          this.coyoteTimer = cfg.COYOTE_TIME;
          this.vy = 0;
        }
        this.ledge = null;
      } else {
        this.vx = this.vy = 0;
        return;
      }
    }

    // Dash trigger (horizontal or upward/diagonal-up; never dives downward)
    if (
      input.dashPressed && !cyclone &&
      !this.bashing &&
      this.dashAvailable &&
      this.dashCooldown <= 0 &&
      this.dashTimer <= 0
    ) {
      var vertical = moveY < 0 ? -1 : 0;
      var dir = moveX || (vertical ? 0 : this.facing);
      var length = Math.hypot(dir, vertical);
      this.dashDir = dir / length;
      this.dashY = vertical / length;
      if (dir) this.facing = dir;
      if (vertical) {
        this.jumpBufferTimer = 0;
        this.jumpCutApplied = true;
        this.coyoteTimer = 0;
      }
      this.cancelCharge();
      this.dashTimer = cfg.DASH_DURATION;
      this.dashCooldown = cfg.DASH_COOLDOWN;
      this.dashAvailable = false;
      this.vx = this.dashDir * cfg.DASH_SPEED;
      this.vy = this.dashY * cfg.DASH_SPEED;
      this.scaleX = vertical && !dir ? 0.88 : 1.14;
      this.scaleY = vertical && !dir ? 1.14 : 0.88;
      this.bashMomentumTimer = 0;
      this.wallClinging = false;
      // Dash cancels any swing, buffered combo.
      this.attackStep = 0;
      this.attackActive = false;
      this.attackQueued = false;
      this.activeAttack = null;

      var c = this.getCenter();
      var isFireDash = this.element === 'fire';
      particles.spawnRing(c.x, c.y, 8, 42, 0.2, isFireDash ? 'rgba(255, 138, 38, 0.85)' : 'rgba(45, 245, 255, 0.75)', 2.5);
      particles.spawnBurst(c.x, c.y, 8, 60, 200, isFireDash ? '#ffd166' : '#9bfaff', 2, 3.5, 0.14, 0.28);
      camera.shake(2.4, 0.07);
      this.extendChain(true);
      if (callbacks && callbacks.onDash) callbacks.onDash();
    }

    if (this.bashing || this.wallClinging) this.cancelCharge();
    if (this.chargeSource) {
      var released = this.chargeSource === 'heavy' ? input.heavyReleased || !input.isHeavyHeld()
        : this.chargeSource === 'mouse' ? input.mouseAttackReleased || !input.mouseDown
        : input.attackReleased || !input.isKeyAttackHeld();
      if (released) {
        if (this.chargeReady) this._beginCut(this.chargeSource === 'heavy' ? 'heavy' : 'spin', moveX, callbacks, particles, moveY);
        this.cancelCharge();
      }
    }
    if (heavyTap) {
      this.cancelCharge();
      this.chargeSource = 'heavy';
    } else if (tap && this.chargeSource !== 'heavy') {
      var nextCut = this.dashTimer > 0 ? 'dashStrike' : aimDown ? 'pogo'
        : cyclone ? 'spin' : aimUp ? 'uppercut' : this.onGround ? 'combo' : tapMouse ? 'mouseAir' : 'air';
      this.cancelCharge();
      if (!cyclone) this.chargeSource = tapMouse ? 'mouse' : 'key';
      if (!this.attackActive || nextCut === 'dashStrike') this._beginCut(nextCut, moveX, callbacks, particles, moveY);
      else this.attackQueued = nextCut;
    }
    if (this.chargeSource) {
      this.chargeTime += dt;
      if (!this.chargeReady && this.chargeProgress() >= 1 - 1e-8) {
        this.chargeReady = true;
        if (callbacks && callbacks.onChargeReady) callbacks.onChargeReady(this.chargeSource === 'heavy');
      }
    }

    if (this.attackActive) {
      this.attackTimer += dt;
      if (this.attackKind === 'spin') {
        var spinPhase = Math.min(1, this.attackTimer / this.attackDuration);
        this.vx = this.attackDir * (510 - 140 * spinPhase * spinPhase);
        if (!this.onGround && this.vy > 60) this.vy = 60;
        this.attackHitPulse = Math.min(2, Math.floor(this.attackTimer / 0.075));
        if (this.element === 'fire' && particles) {
          this.spinEmberTimer -= dt;
          if (this.spinEmberTimer <= 0) {
            this.spinEmberTimer = 0.024;
            var scSpin = this.getCenter();
            particles.spawnBurst(scSpin.x, scSpin.y, 3, 140, 290, '#ffd166', 1.5, 3.2, 0.14, 0.30);
          }
        }
      } else if (this.attackKind === 'heavy' && !this.onGround && this.attackTimer <= 0.10 && this.vy > 0) {
        this.vy = Math.min(this.vy, 70);
      }
      var chainAt = this.attackKind === 'spin' ? 0.82 : this.attackKind === 'heavy' ? 0.78 : 0.62;
      if (this.attackQueued && this.attackTimer >= this.attackDuration * chainAt) {
        this._beginCut(this.attackQueued, moveX, callbacks, particles, moveY);
      } else if (this.attackTimer >= this.attackDuration) {
        this.attackActive = false;
        this.activeAttack = null;
        this.attackComboWindow = 0.38;
      }
    }

    // Jump cancels a dash as soon as a valid takeoff is available.
    if (this.dashTimer > 0 && input.jumpPressed && this.jumpBufferTimer > 0 &&
        (this.coyoteTimer > 0 || this.wallCoyoteTimer > 0 || this.doubleJumpAvailable)) {
      this.dashTimer = 0;
      this.vx = this.dashDir * cfg.DASH_END_SPEED;
    }

    // Active dash
    if (this.dashTimer > 0) {
      this.flying = false;
      this.dashTimer -= dt;
      this.vx = this.dashDir * cfg.DASH_SPEED;
      this.vy = this.dashY * cfg.DASH_SPEED;

      this.afterimageTimer -= dt;
      if (this.afterimageTimer <= 0) {
        this.afterimageTimer = 0.024;
        particles.spawnAfterimage(
          this.x,
          this.y,
          this.w,
          this.h,
          this.scaleX,
          this.scaleY,
          this.element === 'fire' ? 'rgba(255, 118, 28, 0.46)' : 'rgba(45, 245, 255, 0.42)'
        );
      }

      if (this.dashTimer <= 0) {
        this.dashTimer = 0;
        this.vx = this.dashDir * cfg.DASH_END_SPEED;
        this.vy = this.dashY * cfg.DASH_END_SPEED;
      }
    } else {
      // Horizontal movement (NO hard input lock: keys respond instantly, but air-control is weakened
      // right after a wall-jump and eases back to 100% along a smooth curve)
      if (!this.bashing && !(this.attackActive && this.attackKind === 'spin')) {
        var ctrlToward = 1;
        var ctrlOther = 1;
        if (!this.onGround && this.wallControlTimer < cfg.WALL_JUMP_CONTROL_RAMP_TIME) {
          var ru = Math.min(1, Math.max(0, this.wallControlTimer / cfg.WALL_JUMP_CONTROL_RAMP_TIME));
          var rEase = ru * ru * (3 - 2 * ru); // smoothstep
          ctrlToward = cfg.WALL_JUMP_CONTROL_MIN_TOWARD + (1 - cfg.WALL_JUMP_CONTROL_MIN_TOWARD) * rEase;
          ctrlOther = cfg.WALL_JUMP_CONTROL_MIN_OTHER + (1 - cfg.WALL_JUMP_CONTROL_MIN_OTHER) * rEase;
        }

        if (moveX !== 0) {
          this.facing = moveX;
          var bonus = level.score ? 0 : Math.min(cfg.CHAIN_MAX_BONUS, Math.max(0, this.chain - 1) * cfg.CHAIN_SPEED_STEP);
          var targetVx = moveX * (cfg.RUN_SPEED + bonus);
          var accel = this.onGround ? cfg.GROUND_ACCEL : cfg.AIR_ACCEL;
          // Steering back into the wall just left is the most heavily weakened
          var ctrl = moveX === this.wallControlDir ? ctrlToward : ctrlOther;

          if (level.score && moveX > 0) this.vx = targetVx;
          // Preserve excess momentum from Bash/Dash if moving in same direction
          if (
            !this.onGround &&
            Math.sign(this.vx) === moveX &&
            Math.abs(this.vx) > Math.abs(targetVx)
          ) {
            var drag = this.bashMomentumTimer > 0 ? cfg.MOMENTUM_DECEL * 0.45 : cfg.MOMENTUM_DECEL;
            this.vx = moveToward(this.vx, targetVx, drag * dt);
          } else {
            this.vx = moveToward(this.vx, targetVx, accel * (this.onGround ? 1 : ctrl) * dt);
          }
        } else {
          var decel = this.onGround
            ? cfg.GROUND_DECEL
            : this.bashMomentumTimer > 0
              ? cfg.MOMENTUM_DECEL * 0.5
              : cfg.AIR_DECEL * ctrlOther;
          this.vx = moveToward(this.vx, 0, decel * dt);
        }
      }

      // Jump execution (ground/coyote or wall-jump)
      if (this.jumpBufferTimer > 0 && !this.bashing) {
        if (this.coyoteTimer > 0) {
          this.vy = cfg.JUMP_VELOCITY;
          this.onGround = false;
          this.coyoteTimer = 0;
          this.jumpBufferTimer = 0;
          this.jumpCutApplied = false;
          this.bashMomentumTimer = 0;
          this.scaleX = 0.90;
          this.scaleY = 1.12;
          particles.spawnDust(this.x + this.w * 0.5, this.y + this.h, -this.facing, 6);
          if (callbacks && callbacks.onJump) callbacks.onJump(false);
        } else if (this.wallCoyoteTimer > 0 && this.lastWallDir !== 0) {
          // Hollow Knight Mantis Claw: crisp diagonal-outward kick (~92ms separation arc), then full air control
          var kickDir = -this.lastWallDir;
          this.vx = kickDir * cfg.WALL_JUMP_VX;
          this.vy = cfg.WALL_JUMP_VY;
          this.facing = kickDir;
          this.wallJumpLockTimer = 0; // hard lock removed
          this.wallControlTimer = 0; // start weakened air-control ramp
          this.wallControlDir = this.lastWallDir;
          this.extendChain();
          this.wallRegrabTimer = cfg.WALL_REGRAB_COOLDOWN;
          this.wallCoyoteTimer = 0;
          this.wallStickTimer = 0;
          this.jumpBufferTimer = 0;
          this.jumpCutApplied = false;
          this.bashMomentumTimer = 0;
          this.cancelCharge();
          this.attackActive = false;
          this.attackQueued = false;
          this.activeAttack = null;
          this.attackStep = 0;
          this.scaleX = 0.90;
          this.scaleY = 1.12;

          var wx = this.lastWallDir > 0 ? this.x + this.w : this.x;
          particles.spawnDust(wx, this.y + this.h * 0.5, kickDir, 8, this.element === 'fire' ? '#ffb35c' : '#a6dbe6');
          if (callbacks && callbacks.onJump) callbacks.onJump(true);
        } else if (this.doubleJumpAvailable && !this._landingWithinBuffer(level)) {
          // Agile mid-air double jump (refreshed on ground, Bash, or Pogo Spirit Core)
          this.vy = cfg.JUMP_VELOCITY * 0.94;
          this.onGround = false;
          this.doubleJumpAvailable = false;
          this.jumpBufferTimer = 0;
          this.jumpCutApplied = false;
          this.bashMomentumTimer = 0;
          this.scaleX = 0.88;
          this.scaleY = 1.14;
          var isFireDj = this.element === 'fire';
          particles.spawnRing(this.x + this.w * 0.5, this.y + this.h, 6, 34, 0.22, isFireDj ? '#ff942e' : '#99fff9', 2.2);
          particles.spawnDust(this.x + this.w * 0.5, this.y + this.h, 0, 5, isFireDj ? '#ffe3a3' : '#c8fffc');
          if (callbacks && callbacks.onJump) callbacks.onJump(false);
        }
      }

      // Variable jump height cut
      if (
        !this.bashing &&
        !level.score && !this.jumpCutApplied &&
        (input.jumpReleased || !input.isJumpHeld()) &&
        this.vy < -180 &&
        this.bashMomentumTimer <= 0
      ) {
        this.vy *= cfg.JUMP_CUT_MULT;
        this.jumpCutApplied = true;
      }

      // Updraft wind column check (billows cloak & lifts player smoothly)
      this.inUpdraft = false;
      if (!this.bashing && level.updrafts) {
        var uc = this.getCenter();
        for (var ui = 0; ui < level.updrafts.length; ui++) {
          var u = level.updrafts[ui];
          if (uc.x >= u.x && uc.x <= u.x + u.w && uc.y >= u.y && uc.y <= u.y + u.h) {
            this.inUpdraft = true;
            var lift = u.strength || cfg.UPDRAFT_ACCEL;
            var maxUp = u.maxUpSpeed || cfg.UPDRAFT_MAX_UP;
            this.vy = Math.max(maxUp, this.vy - (lift + cfg.GRAVITY) * dt);
            break;
          }
        }
      }

      // Fire Wings Flight (active when holding Jump in mid-air after apex or double-jump in 'fire' mode)
      var wasFlying = this.flying;
      this.flying = false;
      if (
        this.element === 'fire' &&
        !this.onGround &&
        !this.bashing &&
        !this.wallClinging &&
        !this.ledge &&
        input.isJumpHeld() &&
        this.flightFuel > 0 &&
        // Preserve jump impulse and keep the wings engaged once lift begins.
        this.vy >= cfg.FIRE_FLIGHT_MAX_UP &&
        (wasFlying || !this.doubleJumpAvailable || this.vy > -140)
      ) {
        this.flying = true;
        this.jumpCutApplied = true;
        this.flightFuel = Math.max(0, this.flightFuel - dt);
        this.vy = Math.max(cfg.FIRE_FLIGHT_MAX_UP, this.vy - cfg.FIRE_FLIGHT_ACCEL * dt);
        this.flightEmberTimer -= dt;
        if (this.flightEmberTimer <= 0 && particles) {
          this.flightEmberTimer = 0.045;
          var fc = this.getCenter();
          particles.spawnBurst(fc.x - this.facing * 8, fc.y + 8, 2, 40, 120, '#ffd166', 1.4, 2.8, 0.16, 0.34);
        }
      }

      // Gravity (skipped while actively lifted inside an updraft or flying with Flame Wings)
      if (!this.inUpdraft && !this.flying) {
        var grav = cfg.GRAVITY;
        if (this.attackActive && this.attackKind === 'heavy' && !this.onGround && this.attackTimer <= 0.10 && this.vy >= 0) {
          grav *= 0.22;
        } else if (this.vy > 0) {
          grav *= cfg.FALL_GRAVITY_MULT;
        } else if (this.bashMomentumTimer > 0) {
          grav *= 0.82;
        }
        this.vy = Math.min(cfg.MAX_FALL_SPEED, this.vy + grav * dt);
      }

      // Mantis Claw wall-slide clamp + 50ms initial grip pause (respects 80ms re-grab cooldown)
      this.wallSliding = false;
      if (
        !this.onGround &&
        this.wallDir !== 0 &&
        this.wallRegrabTimer <= 0 &&
        this.vy >= -20 &&
        moveX === this.wallDir &&
        !this.bashing
      ) {
        this.wallSliding = true;
        if (this.wallStickTimer > 0) {
          this.wallStickTimer -= dt;
          this.vy = Math.min(this.vy, 18);
        } else if (this.vy > cfg.WALL_SLIDE_MAX_SPEED) {
          this.vy = cfg.WALL_SLIDE_MAX_SPEED;
        }
        this.wallDustTimer -= dt;
        if (this.wallDustTimer <= 0) {
          this.wallDustTimer = 0.075;
          var slideX = this.wallDir > 0 ? this.x + this.w : this.x;
          particles.spawnDust(slideX, this.y + this.h * 0.32, -this.wallDir, 2, 'rgba(185, 215, 226, 0.72)');
        }
      }

      // Bash high-speed afterimage
      if (this.bashMomentumTimer > 0) {
        this.afterimageTimer -= dt;
        if (this.afterimageTimer <= 0) {
          this.afterimageTimer = 0.026;
          particles.spawnAfterimage(
            this.x,
            this.y,
            this.w,
            this.h,
            this.scaleX,
            this.scaleY,
            'rgba(100, 255, 246, 0.45)'
          );
        }
      }
    }

    // Move & resolve AABB collisions (X then Y) using O(1) spatial bucket query
    var prevVy = this.vy;
    var nearPlats = level.getNearbyPlatforms ? level.getNearbyPlatforms(this.x - 160, this.x + this.w + 160) : level.platforms;
    this._moveAndCollide(dt, nearPlats, level.crystals, callbacks);

    // Bounce Spores interaction
    if (level.spores && !this.bashing) {
      var sc = this.getCenter();
      for (var si = 0; si < level.spores.length; si++) {
        var sp = level.spores[si];
        if (sp.cooldown > 0) continue;
        var sdx = sc.x - sp.x;
        var sdy = (this.y + this.h) - sp.y;
        if (sdx * sdx + sdy * sdy <= (sp.radius + 12) * (sp.radius + 12) && this.vy >= -80) {
          this.vy = sp.bounceVy || cfg.SPORE_BOUNCE_VY;
          this.onGround = false;
          this.dashAvailable = true;
          this.jumpCutApplied = true;
          this.bashMomentumTimer = 0;
          this.scaleX = 0.88;
          this.scaleY = 1.15;
          this.extendChain();
          sp.squash = 1;
          sp.cooldown = 0.22;
          particles.spawnRing(sp.x, sp.y - 6, 10, 56, 0.28, '#9effc8', 2.5);
          particles.spawnBurst(sp.x, sp.y - 6, 12, 80, 240, '#c8ffe0', 2, 3.8, 0.22, 0.42);
          camera.shake(3.0, 0.08);
          if (callbacks && callbacks.onBounceSpore) callbacks.onBounceSpore();
          break;
        }
      }
    }

    // Thorns hazard check (forgiving 4px inset)
    this.hitHazard = false;
    if (level.thorns) {
      for (var ti = 0; ti < level.thorns.length; ti++) {
        var th = level.thorns[ti];
        if (aabbOverlap(this.x + 3, this.y + 4, this.w - 6, this.h - 6, th.x + 4, th.y + 4, th.w - 8, th.h - 6)) {
          this.hitHazard = true;
          break;
        }
      }
    }

    // Refresh coyote, ground, dash, flight fuel, and landing squash
    if (this.onGround) {
      this.coyoteTimer = cfg.COYOTE_TIME;
      if (!this.wasOnGround && this.jumpBufferTimer > 0) this.jumpBufferTimer = Math.max(this.jumpBufferTimer, dt * 2);
      this.dashAvailable = true;
      this.doubleJumpAvailable = true;
      this.flying = false;
      this.flightFuel = Math.min(cfg.FIRE_FLIGHT_MAX, this.flightFuel + cfg.FIRE_FLIGHT_RECHARGE_RATE * dt);
      this.prevWallDir = 0;
      this.wallDir = 0;
      this.wallCoyoteTimer = 0;
      this.wallStickTimer = 0;
      this.wallControlTimer = cfg.WALL_JUMP_CONTROL_RAMP_TIME;
      this.bashCombo = 0;

      if (Math.abs(this.vx) > 120) {
        this.stepSoundTimer -= dt;
        if (this.stepSoundTimer <= 0) {
          this.stepSoundTimer = 0.24;
          if (callbacks && callbacks.onStep) callbacks.onStep();
        }
      } else {
        this.stepSoundTimer = 0.08;
      }

      if (!this.wasOnGround && prevVy > 160) {
        var impact = Math.min(1, prevVy / 750);
        this.scaleX = 1 + 0.15 * impact;
        this.scaleY = 1 - 0.15 * impact;
        particles.spawnDust(this.x + this.w * 0.5, this.y + this.h, 0, Math.round(4 + impact * 5));
        if (impact > 0.78) {
          camera.shake(2.4, 0.09);
        }
        if (callbacks && callbacks.onLand) callbacks.onLand(impact);
      }
    } else {
      // Detect adjacent wall for Mantis Claw wall-slide & wall-jump (respects 80ms re-grab cooldown)
      this.prevWallDir = this.wallDir;
      this.wallDir = this.wallRegrabTimer <= 0 ? this._detectWall(nearPlats) : 0;
      if (this.wallDir && this.wallDir === moveX && moveY !== 1 &&
          this.vy >= 0 && !this.bashing && !this.attackActive && !this.dashTimer) {
        var edge = this.wallDir > 0 ? this.x + this.w : this.x;
        for (var li = 0; li < nearPlats.length; li++) {
          var ledgePlatform = nearPlats[li];
          var lip = this.wallDir > 0 ? ledgePlatform.x : ledgePlatform.x + ledgePlatform.w;
          var depth = this.y + this.h - ledgePlatform.y;
          if (ledgePlatform.solid && Math.abs(edge - lip) <= cfg.WALL_DETECT_MARGIN &&
              depth > cfg.LEDGE_FORGIVENESS && depth <= cfg.LEDGE_REACH) {
            this.ledge = ledgePlatform;
            this.ledgeTime = 0;
            this.vy = 0;
            this.cancelCharge();
            this.attackActive = false;
            this.attackQueued = false;
            this.activeAttack = null;
            break;
          }
        }
      }
      if (this.wallDir !== 0) {
        if (this.prevWallDir === 0 && this.vy >= -20) {
          this.wallStickTimer = cfg.WALL_STICK_PAUSE;
        }
        this.wallCoyoteTimer = cfg.WALL_COYOTE_TIME;
        this.lastWallDir = this.wallDir;
      }
    }

    // Visual-only flag: gripping / climbing / sliding along a wall (drives wall-pose sprite & claw effects)
    this.wallClinging =
      !this.onGround &&
      this.wallDir !== 0 &&
      moveX === this.wallDir &&
      !this.bashing &&
      this.dashTimer <= 0;

    if (this.wallClinging) this.cancelCharge();
    if (this.wallClinging && this.attackActive) {
      this.attackActive = false;
      this.attackQueued = false;
      this.activeAttack = null;
    }

    // Track continuous sprintTime with hysteresis (0.60s @ >=82% max speed -> 4-leg gallop; reset <60%, turn, jump, attack)
    if (
      this.onGround &&
      !this.bashing &&
      !this.attackActive &&
      this.dashTimer <= 0
    ) {
      var absVxSprint = Math.abs(this.vx);
      if (absVxSprint >= cfg.RUN_SPEED * 0.82 && moveX !== 0 && Math.sign(this.vx) === moveX) {
        this.sprintTime += dt;
        if (this.sprintTime >= 0.60) {
          this.quadSprintReady = true;
        }
      } else if (absVxSprint < cfg.RUN_SPEED * 0.60 || (moveX !== 0 && Math.sign(this.vx) !== moveX)) {
        this.sprintTime = 0;
        this.quadSprintReady = false;
      } else if (!this.quadSprintReady) {
        this.sprintTime = Math.max(0, this.sprintTime - dt * 1.5);
      }
    } else {
      this.sprintTime = 0;
      this.quadSprintReady = false;
    }

    // Update externally readable attack hitbox (`player.activeAttack`) during active swing frames
    this._updateActiveAttackHitbox();

    // Snappy, volume-preserving athletic spring recovery
    var spring = 1 - Math.exp(-18 * dt);
    this.scaleX += (1 - this.scaleX) * spring;
    this.scaleY += (1 - this.scaleY) * spring;
  };

  var cutDurations = {
    combo1: 0.155, combo2: 0.16, combo3: 0.19, air: 0.155, uppercut: 0.165,
    pogo: 0.17, dashStrike: 0.17, spin: 0.25, heavy: 0.24
  };

  Player.prototype._beginCut = function (kind, moveX, callbacks, particles, moveY) {
    // Keep the mouse source through the combo queue and after button release.
    this.autoPogo = kind === 'mouseAir' && !this.onGround;
    if (kind === 'mouseAir') kind = 'air';
    this.attackStep = kind === 'combo' ? this.attackStep % 3 + 1 : 0;
    if (this.attackStep) kind = 'combo' + this.attackStep;
    this.attackKind = kind;
    this.attackAir = !this.onGround;
    this.attackDir = (kind === 'dashStrike' && Math.sign(this.dashDir)) || moveX || this.facing;
    this.facing = this.attackDir;
    this.attackAimY = kind === 'heavy' ? (moveY < 0 ? -1 : (!this.onGround && moveY > 0) ? 1 : 0) : 0;
    this.attackPowerType = kind === 'spin' || kind === 'heavy' || kind === 'pogo' ? kind : 'light';
    this.attackDuration = cutDurations[kind];
    this.attackStartup = kind === 'dashStrike' ? 0 : 0.012;
    this.attackActive = true;
    this.attackTimer = 0;
    this.attackComboWindow = 0;
    this.attackQueued = false;
    this.attackHitPulse = 0;
    this.attackId++;
    if (kind === 'spin') {
      this.vx = this.attackDir * 510;
      if (!this.onGround && this.vy > 45) this.vy = 45;
    } else if (kind === 'heavy') {
      if (!this.onGround && this.vy > 0) this.vy = Math.min(this.vy, 70);
      if (this.element === 'fire' && callbacks && callbacks.onFireballLaunch) {
        var fdx = this.attackAimY !== 0 ? 0 : this.attackDir;
        var fdy = this.attackAimY;
        var fcLaunch = this.getCenter();
        callbacks.onFireballLaunch(fcLaunch.x + fdx * 28, fcLaunch.y + fdy * 24, fdx, fdy);
      }
    }
    if (particles && this.onGround && (kind === 'heavy' || kind === 'combo3')) {
      var footX = this.x + this.w * 0.5;
      var footY = this.y + this.h;
      var isHeavy = kind === 'heavy';
      var isFireCut = this.element === 'fire';
      particles.spawnDust(footX - this.attackDir * 4, footY, -this.attackDir, isHeavy ? 8 : 6,
        isFireCut ? 'rgba(255, 168, 72, 0.88)' : 'rgba(220, 238, 245, 0.85)');
      particles.spawnDust(footX + this.attackDir * 8, footY, this.attackDir, isHeavy ? 5 : 4,
        isFireCut ? 'rgba(255, 240, 190, 0.85)' : 'rgba(255, 255, 255, 0.78)');
    }
    if (callbacks && callbacks.onAttack) callbacks.onAttack(kind);
  };

  Player.prototype._updateActiveAttackHitbox = function () {
    var kind = this.attackKind;
    var activeEnd = kind === 'heavy' ? this.attackStartup + 0.12
      : this.attackDuration * (kind === 'spin' ? 0.93 : 0.76);
    if (!this.attackActive || this.attackTimer < this.attackStartup || this.attackTimer > activeEnd) {
      this.activeAttack = null;
      return;
    }

    var c = this.getCenter();
    var dir = this.attackDir;
    var isFire = this.element === 'fire';
    var reachScale = isFire ? 1.20 : 1.0;
    var ox = 0;
    var oy = 0;
    var radius = 36;
    var halfSpan = 0;
    var halfSpanY = 0;
    var damage = isFire ? 2 : 1;

    if (kind === 'combo1' || kind === 'combo2' || kind === 'air') {
      ox = dir * 30 * reachScale;
      radius = 36 * reachScale;
    } else if (kind === 'combo3') {
      ox = dir * 28 * reachScale;
      radius = 52 * reachScale;
      damage = isFire ? 3 : 2;
    } else if (kind === 'uppercut') {
      oy = -32 * reachScale;
      radius = 32 * reachScale;
    } else if (kind === 'dashStrike') {
      ox = dir * 60 * reachScale;
      radius = 13 * reachScale;
      halfSpan = 53 * reachScale;
    } else if (kind === 'pogo') {
      oy = 28 * reachScale;
      radius = 36 * reachScale;
    } else if (kind === 'spin') {
      ox = dir * 6 * reachScale;
      radius = 50 * reachScale;
      damage = isFire ? 2 : 1;
    } else if (kind === 'heavy') {
      if (this.attackAimY < 0) {
        // Upward Great Slash: wide vertical sweep overhead
        ox = 0;
        oy = -56 * reachScale;
        radius = 42 * reachScale;
        halfSpanY = 16 * reachScale;
      } else if (this.attackAimY > 0) {
        // Downward Great Slash: wide vertical sweep underfoot
        ox = 0;
        oy = 56 * reachScale;
        radius = 42 * reachScale;
        halfSpanY = 16 * reachScale;
      } else {
        // Horizontal Great Slash: wide C-crescent arc wrapping forward & overhead
        ox = dir * 56 * reachScale;
        oy = -10 * reachScale;
        radius = 42 * reachScale;
        halfSpan = 16 * reachScale;
      }
      damage = isFire ? 5 : 3;
    }

    var cx = c.x + ox;
    var cy = c.y + oy;
    this.activeAttack = {
      id: this.attackId,
      kind: kind,
      type: this.attackPowerType,
      damage: damage,
      dir: dir,
      aimY: this.attackAimY,
      halfSpan: halfSpan,
      halfSpanY: halfSpanY,
      cx: cx,
      cy: cy,
      radius: radius,
      x: cx - radius - halfSpan,
      y: cy - radius - halfSpanY,
      w: 2 * (radius + halfSpan),
      h: 2 * (radius + halfSpanY)
    };
  };

  // External combat/parkour hook: call when `player.activeAttack` strikes a breakable crystal or target
  Player.prototype.onAttackHit = function (targetHitbox, attackType, camera, particles, callbacks) {
    var type = attackType || (this.activeAttack && this.activeAttack.type) || 'light';
    this.extendChain();
    var strong = type === 'heavy' || type === 'spin' || this.attackKind === 'combo3';
    var hitstop = type === 'heavy' ? 0.049 : strong ? 0.042 : 0.036;
    var great = this.attackKind === 'heavy';
    var aimY = great ? this.attackAimY : 0;
    var dy = great ? (aimY !== 0 ? aimY : -0.22) : type === 'pogo' ? 1 : this.attackKind === 'uppercut' ? -1 : 0;
    var dx = great ? (aimY !== 0 ? 0 : this.attackDir * 0.975) : dy ? 0 : this.attackDir;
    var sliceDx = dx;
    var sliceDy = dy;
    if (great) {
      if (aimY < 0) { sliceDx = this.attackDir * 0.30; sliceDy = -0.95; }
      else if (aimY > 0) { sliceDx = this.attackDir * 0.30; sliceDy = 0.95; }
      else { sliceDx = this.attackDir * 0.94; sliceDy = -0.34; }
    }
    else if (this.attackKind === 'combo1' || this.attackKind === 'air') sliceDy = 0.22;
    else if (this.attackKind === 'combo2') sliceDy = -0.26;
    else if (this.attackKind === 'combo3') sliceDy = 0.08;
    if (this.attackKind === 'spin' && targetHitbox) {
      var tx = targetHitbox.cx === undefined ? targetHitbox.x : targetHitbox.cx;
      var ty = targetHitbox.cy === undefined ? targetHitbox.y : targetHitbox.cy;
      var pc = this.getCenter();
      dx = Math.sign(tx - pc.x) || dx;
      sliceDx = -(ty - pc.y);
      sliceDy = tx - pc.x;
      if (!sliceDx && !sliceDy) { sliceDx = dx; sliceDy = 0; }
    }
    var isPogoOrb = !!(targetHitbox && targetHitbox.state === 'recharging');
    if (callbacks && callbacks.onHitstop) callbacks.onHitstop(hitstop);
    if (camera) camera.shake(strong ? 4.6 : 2.7, 0.084, dx, dy);
    if (particles && !isPogoOrb && type !== 'pogo') {
      var hx = targetHitbox
        ? (targetHitbox.cx !== undefined ? targetHitbox.cx : targetHitbox.x + (targetHitbox.w || 0) * 0.5)
        : (this.activeAttack ? this.activeAttack.cx : this.x + this.w * 0.5);
      var hy = targetHitbox
        ? (targetHitbox.cy !== undefined ? targetHitbox.cy : targetHitbox.y + (targetHitbox.h || 0) * 0.5)
        : (this.activeAttack ? this.activeAttack.cy : this.y + this.h * 0.5);
      if (targetHitbox && targetHitbox.w && this.activeAttack) {
        hx = Math.max(targetHitbox.x, Math.min(this.activeAttack.cx, targetHitbox.x + targetHitbox.w));
        hy = Math.max(targetHitbox.y, Math.min(this.activeAttack.cy, targetHitbox.y + targetHitbox.h));
      }
      particles.spawnCutSparks(hx, hy, dx, dy, strong);
      if (callbacks && callbacks.onSpiritImpact) callbacks.onSpiritImpact(hx, hy, type, sliceDx, sliceDy);
    }

    if (type === 'pogo' && !this.onGround) {
      // Crisp pogo bounce refreshes dash, mid-air double jump, and Flame Wings fuel
      this.vy = -680;
      this.onGround = false;
      this.jumpCutApplied = true;
      this.dashAvailable = true;
      this.doubleJumpAvailable = true;
      this.flightFuel = window.Game.Config.FIRE_FLIGHT_MAX;
      this.scaleX = 0.86;
      this.scaleY = 1.18;
      this.lastPogoBounceId = this.attackId;
    } else if (great && aimY > 0 && !this.onGround) {
      // Downward Great Slash impact in mid-air delivers a strong upward bounce & refreshes air skills
      this.vy = -720;
      this.onGround = false;
      this.jumpCutApplied = true;
      this.dashAvailable = true;
      this.doubleJumpAvailable = true;
      this.flightFuel = window.Game.Config.FIRE_FLIGHT_MAX;
      this.scaleX = 0.85;
      this.scaleY = 1.20;
    }
  };

  Player.prototype._moveAndCollide = function (dt, platforms, crystals, callbacks) {
    var cfg = window.Game.Config;
    var i, p, cr;

    // 1. Horizontal movement + gentle ledge corner forgiveness (platforms only; crystals block solidly)
    this.x += this.vx * dt;
    for (i = 0; i < platforms.length; i++) {
      p = platforms[i];
      if (p.solid === false) continue;
      if (aabbOverlap(this.x, this.y, this.w, this.h, p.x, p.y, p.w, p.h)) {
        // If player's feet just barely catch the top lip of a wall/ledge, pop smoothly up onto it
        var feetDepth = this.y + this.h - p.y;
        if (feetDepth > 0 && feetDepth <= cfg.LEDGE_FORGIVENESS && this.vy >= -140) {
          if (!this._collidesAny(this.x, p.y - this.h, platforms, crystals)) {
            this.y = p.y - this.h;
            this.vy = Math.min(0, this.vy);
            this.onGround = true;
            continue;
          }
        }
        if (this.vx > 0) {
          this.x = p.x - this.w;
          this.vx = 0;
        } else if (this.vx < 0) {
          this.x = p.x + p.w;
          this.vx = 0;
        }
      }
    }
    if (crystals) {
      for (i = 0; i < crystals.length; i++) {
        cr = crystals[i];
        if (cr.broken || cr.solid === false) continue;
        if (aabbOverlap(this.x, this.y, this.w, this.h, cr.x, cr.y, cr.w, cr.h)) {
          if (this.vx > 0) {
            this.x = cr.x - this.w;
            this.vx = 0;
          } else if (this.vx < 0) {
            this.x = cr.x + cr.w;
            this.vx = 0;
          }
        }
      }
    }

    // 2. Vertical movement
    this.onGround = false;
    this.y += this.vy * dt;
    for (i = 0; i < platforms.length; i++) {
      p = platforms[i];
      if (p.solid === false) continue;
      if (aabbOverlap(this.x, this.y, this.w, this.h, p.x, p.y, p.w, p.h)) {
        if (this.vy > 0) {
          this.y = p.y - this.h;
          this.vy = 0;
          this.onGround = true;
          if (p.crumble && p.crumbleState === 'intact') {
            p.crumbleState = 'shaking';
            p.crumbleTimer = 0;
            if (callbacks && callbacks.onCrumbleStart) callbacks.onCrumbleStart();
          }
        } else if (this.vy < 0) {
          // Ceiling corner forgiveness so jumping past ledges never snags
          var leftOverlap = p.x + p.w - this.x;
          var rightOverlap = this.x + this.w - p.x;
          var nudged = false;

          if (rightOverlap > 0 && rightOverlap <= cfg.CORNER_CORRECTION) {
            if (!this._collidesAny(p.x - this.w, this.y, platforms, crystals)) {
              this.x = p.x - this.w;
              nudged = true;
            }
          } else if (leftOverlap > 0 && leftOverlap <= cfg.CORNER_CORRECTION) {
            if (!this._collidesAny(p.x + p.w, this.y, platforms, crystals)) {
              this.x = p.x + p.w;
              nudged = true;
            }
          }

          if (!nudged) {
            this.y = p.y + p.h;
            this.vy = 0;
          }
        }
      }
    }
    if (crystals) {
      for (i = 0; i < crystals.length; i++) {
        cr = crystals[i];
        if (cr.broken || cr.solid === false) continue;
        if (aabbOverlap(this.x, this.y, this.w, this.h, cr.x, cr.y, cr.w, cr.h)) {
          if (this.vy > 0) {
            this.y = cr.y - this.h;
            this.vy = 0;
            this.onGround = true;
          } else if (this.vy < 0) {
            this.y = cr.y + cr.h;
            this.vy = 0;
          }
        }
      }
    }

    // 1px ground probe when vy == 0
    if (!this.onGround && this.vy >= 0) {
      for (i = 0; i < platforms.length; i++) {
        p = platforms[i];
        if (p.solid === false) continue;
        if (aabbOverlap(this.x, this.y + 1, this.w, this.h, p.x, p.y, p.w, p.h)) {
          this.onGround = true;
          if (p.crumble && p.crumbleState === 'intact') {
            p.crumbleState = 'shaking';
            p.crumbleTimer = 0;
            if (callbacks && callbacks.onCrumbleStart) callbacks.onCrumbleStart();
          }
          break;
        }
      }
      if (!this.onGround && crystals) {
        for (i = 0; i < crystals.length; i++) {
          cr = crystals[i];
          if (cr.broken || cr.solid === false) continue;
          if (aabbOverlap(this.x, this.y + 1, this.w, this.h, cr.x, cr.y, cr.w, cr.h)) {
            this.onGround = true;
            break;
          }
        }
      }
    }
  };

  Player.prototype._collidesAny = function (x, y, platforms, crystals) {
    var i;
    for (i = 0; i < platforms.length; i++) {
      var p = platforms[i];
      if (p.solid === false) continue;
      if (aabbOverlap(x, y, this.w, this.h, p.x, p.y, p.w, p.h)) {
        return true;
      }
    }
    if (crystals) {
      for (i = 0; i < crystals.length; i++) {
        var cr = crystals[i];
        if (cr.broken || cr.solid === false) continue;
        if (aabbOverlap(x, y, this.w, this.h, cr.x, cr.y, cr.w, cr.h)) {
          return true;
        }
      }
    }
    return false;
  };

  Player.prototype._landingWithinBuffer = function (level) {
    if (this.vy <= 0) return false;
    var cfg = window.Game.Config;
    var feet = this.y + this.h;
    var time = this.jumpBufferTimer;
    var gravity = cfg.GRAVITY * cfg.FALL_GRAVITY_MULT;
    var maxDrop = this.vy * time + 0.5 * gravity * time * time;
    var plats = level.getNearbyPlatforms ? level.getNearbyPlatforms(this.x - 140, this.x + this.w + 140) : level.platforms;
    var i, p, drop, t, x;
    for (i = 0; i < plats.length; i++) {
      p = plats[i];
      drop = p.y - feet;
      if (p.solid === false || drop < 0 || drop > maxDrop) continue;
      t = (Math.sqrt(this.vy * this.vy + 2 * gravity * drop) - this.vy) / gravity;
      x = this.x + this.vx * t;
      if (x + this.w > p.x && x < p.x + p.w) return true;
    }
    if (level.crystals) {
      for (i = 0; i < level.crystals.length; i++) {
        p = level.crystals[i];
        drop = p.y - feet;
        if (p.solid === false || p.broken || drop < 0 || drop > maxDrop) continue;
        t = (Math.sqrt(this.vy * this.vy + 2 * gravity * drop) - this.vy) / gravity;
        x = this.x + this.vx * t;
        if (x + this.w > p.x && x < p.x + p.w) return true;
      }
    }
    return false;
  };

  Player.prototype._detectWall = function (platforms) {
    var margin = window.Game.Config.WALL_DETECT_MARGIN || 5;
    // Shrink vertical check slightly so feet/head corners don't falsely trigger wall slide
    var probeY = this.y + 4;
    var probeH = this.h - 8;

    for (var i = 0; i < platforms.length; i++) {
      var p = platforms[i];
      if (p.solid === false) continue;
      if (aabbOverlap(this.x + this.w, probeY, margin, probeH, p.x, p.y, p.w, p.h)) {
        return 1;
      }
      if (aabbOverlap(this.x - margin, probeY, margin, probeH, p.x, p.y, p.w, p.h)) {
        return -1;
      }
    }
    return 0;
  };

  function aabbOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  function moveToward(current, target, maxDelta) {
    if (Math.abs(target - current) <= maxDelta) return target;
    return current + Math.sign(target - current) * maxDelta;
  }

  window.Game.Player = Player;
})();
