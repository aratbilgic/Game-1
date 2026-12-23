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
    this.attackComboWindow = 0;
    this.attackQueued = false;
    this.attackDir = 1;
    this.attackAir = false;
    this.attackId = this.attackId || 0;
    this.attackHitPulse = 0;
    this.activeAttack = null; // externally readable hitbox while active

    // Charge trackers (Spin whirlwind >= 0.35s, Heavy spirit blast >= 0.55s)
    this.attackHoldSource = null; // 'key' | 'mouse' | null
    this.spinChargeTime = 0;
    this.chargingSpin = false;
    this.spinChargeReady = false;
    this.heavyChargeTime = 0;
    this.chargingHeavy = false;
    this.heavyChargeReady = false;
  };

  Player.prototype.extendChain = function (dash) {
    if (dash && (!this.chain || this.lastChainDash)) return;
    this.lastChainDash = !!dash;
    this.chain++;
    this.chainTime = window.Game.Config.CHAIN_WINDOW;
  };

  Player.prototype._cancelCharges = function () {
    this.attackHoldSource = null;
    this.spinChargeTime = 0;
    this.chargingSpin = false;
    this.spinChargeReady = false;
    this.heavyChargeTime = 0;
    this.chargingHeavy = false;
    this.heavyChargeReady = false;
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
        this.startBash(this.nearbyOrb, input, camera);
        // Clicking a Bash orb starts Bash, not a melee slash
        input.mouseAttackPressed = false;
        this.attackActive = false;
        this.attackQueued = false;
        this.activeAttack = null;
        this._cancelCharges();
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

    if (input.jumpPressed && !this.bashing) {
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

    // --- Spin Charge (hold J / X / Left Click >= 0.35s, release for 360° Whirlwind) ---
    if (this.attackHoldSource) {
      var spinStillHeld =
        this.attackHoldSource === 'key'
          ? input.isKeyAttackHeld() && !input.attackReleased
          : input.mouseDown && !input.mouseAttackReleased && !this.bashing && !this.nearbyOrb;

      if (this.bashing || this.wallClinging || this.chargingHeavy) {
        this.attackHoldSource = null;
        this.spinChargeTime = 0;
        this.chargingSpin = false;
        this.spinChargeReady = false;
      } else if (spinStillHeld) {
        this.spinChargeTime += dt;
        this.chargingSpin = this.spinChargeTime >= 0.14;
        if (this.spinChargeTime >= 0.35 && !this.spinChargeReady) {
          this.spinChargeReady = true;
          if (callbacks && callbacks.onChargeReady) callbacks.onChargeReady(false);
        }
      } else {
        if (this.spinChargeReady) {
          this._startSkill('spin', moveX, camera, particles, callbacks);
        }
        this.attackHoldSource = null;
        this.spinChargeTime = 0;
        this.chargingSpin = false;
        this.spinChargeReady = false;
      }
    }

    // --- Heavy Spirit Blast Charge (hold K / Right Click >= 0.55s, release for Shockwave) ---
    if (
      input.heavyPressed &&
      !this.bashing &&
      !this.wallClinging &&
      this.dashTimer <= 0
    ) {
      this.attackActive = false;
      this.attackQueued = false;
      this.activeAttack = null;
      this.attackHoldSource = null;
      this.spinChargeTime = 0;
      this.chargingSpin = false;
      this.spinChargeReady = false;
      this.chargingHeavy = true;
      this.heavyChargeTime = 0;
      this.heavyChargeReady = false;
    }

    if (this.chargingHeavy) {
      if (this.bashing || this.wallClinging || this.dashTimer > 0) {
        this.chargingHeavy = false;
        this.heavyChargeTime = 0;
        this.heavyChargeReady = false;
      } else if (input.isHeavyHeld() && !input.heavyReleased) {
        this.heavyChargeTime += dt;
        if (moveX !== 0 && this.heavyChargeTime < 0.25) {
          this.facing = moveX;
        }
        if (this.onGround) {
          this.vx = moveToward(this.vx, 0, cfg.GROUND_DECEL * 1.15 * dt);
        }
        if (this.heavyChargeTime >= 0.55 && !this.heavyChargeReady) {
          this.heavyChargeReady = true;
          if (callbacks && callbacks.onChargeReady) callbacks.onChargeReady(true);
        }
      } else {
        if (this.heavyChargeReady) {
          this._startSkill('heavy', moveX, camera, particles, callbacks);
        }
        this.chargingHeavy = false;
        this.heavyChargeTime = 0;
        this.heavyChargeReady = false;
      }
    }

    if (this.ledge) {
      var ledge = this.ledge;
      this.ledgeTime += dt;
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

    // Dash trigger
    if (
      input.dashPressed &&
      !this.bashing &&
      this.dashAvailable &&
      this.dashCooldown <= 0 &&
      this.dashTimer <= 0
    ) {
      var vertical = this.onGround && moveY > 0 ? 0 : moveY;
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
      this.dashTimer = cfg.DASH_DURATION;
      this.dashCooldown = cfg.DASH_COOLDOWN;
      this.dashAvailable = false;
      this.vx = this.dashDir * cfg.DASH_SPEED;
      this.vy = this.dashY * cfg.DASH_SPEED;
      this.scaleX = 1.14;
      this.scaleY = 0.88;
      this.bashMomentumTimer = 0;
      this.wallClinging = false;
      // Dash cleanly cancels active attack & heavy charge
      this.attackActive = false;
      this.attackQueued = false;
      this.activeAttack = null;
      this.chargingHeavy = false;
      this.heavyChargeTime = 0;
      this.heavyChargeReady = false;

      var c = this.getCenter();
      particles.spawnRing(c.x, c.y, 8, 42, 0.2, 'rgba(45, 245, 255, 0.75)', 2.5);
      particles.spawnBurst(c.x, c.y, 8, 60, 200, '#9bfaff', 2, 3.5, 0.14, 0.28);
      camera.shake(2.4, 0.07);
      this.extendChain(true);
      if (callbacks && callbacks.onDash) callbacks.onDash();
    }

    // Airborne left clicks request pogo without a downward movement input.
    var canStartTap = !this.bashing && !this.wallClinging && !this.chargingHeavy;
    var tapKey = input.attackPressed;
    var tapMouse = input.mouseAttackPressed && !this.nearbyOrb;

    if (canStartTap && (tapKey || tapMouse)) {
      this.attackHoldSource = tapKey ? 'key' : 'mouse';
      this.spinChargeTime = 0;
      this.chargingSpin = false;
      this.spinChargeReady = false;

      if (!this.attackActive || this.attackTimer >= this.attackDuration * 0.65) {
        this._startAttack(moveX, moveY, camera, particles, callbacks, tapMouse);
      } else if (this.attackTimer >= this.attackDuration * 0.28) {
        this.attackQueued = tapMouse ? 'mouse' : 'key';
      }
    }

    // Advance active attack timer & early cancel into queued combo step
    if (this.attackActive) {
      this.attackTimer += dt;
      if (this.attackKind === 'spin') {
        if (!this.onGround && this.vy > 95) this.vy = 95;
        this.attackHitPulse = Math.floor(this.attackTimer / 0.11);
      }
      if (
        this.attackQueued &&
        this.attackTimer >= this.attackDuration * 0.65 &&
        !this.wallClinging &&
        !this.bashing &&
        !this.chargingHeavy
      ) {
        this._startAttack(moveX, moveY, camera, particles, callbacks, this.attackQueued === 'mouse');
      } else if (this.attackTimer >= this.attackDuration) {
        if (this.attackQueued && !this.wallClinging && !this.bashing && !this.chargingHeavy) {
          this._startAttack(moveX, moveY, camera, particles, callbacks, this.attackQueued === 'mouse');
        } else {
          this.attackActive = false;
          this.attackQueued = false;
          this.attackTimer = 0;
          this.activeAttack = null;
          this.attackComboWindow = 0.42;
        }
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
          'rgba(45, 245, 255, 0.42)'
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
      if (!this.bashing) {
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
          var bonus = Math.min(cfg.CHAIN_MAX_BONUS, Math.max(0, this.chain - 1) * cfg.CHAIN_SPEED_STEP);
          var targetVx = moveX * (cfg.RUN_SPEED + bonus);
          var accel = this.onGround ? cfg.GROUND_ACCEL : cfg.AIR_ACCEL;
          // Steering back into the wall just left is the most heavily weakened
          var ctrl = moveX === this.wallControlDir ? ctrlToward : ctrlOther;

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
          // Jump cancels active ground attack & heavy charge so controls are never locked
          this.attackActive = false;
          this.attackQueued = false;
          this.activeAttack = null;
          this.chargingHeavy = false;
          this.heavyChargeTime = 0;
          this.heavyChargeReady = false;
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
          this.attackActive = false;
          this.attackQueued = false;
          this.activeAttack = null;
          this.chargingHeavy = false;
          this.heavyChargeTime = 0;
          this.heavyChargeReady = false;
          this.scaleX = 0.90;
          this.scaleY = 1.12;

          var wx = this.lastWallDir > 0 ? this.x + this.w : this.x;
          particles.spawnDust(wx, this.y + this.h * 0.5, kickDir, 8, '#a6dbe6');
          if (callbacks && callbacks.onJump) callbacks.onJump(true);
        } else if (this.doubleJumpAvailable && !this._landingWithinBuffer(level)) {
          // Agile mid-air double jump (refreshed on ground, Bash, or Pogo Spirit Core)
          this.vy = cfg.JUMP_VELOCITY * 0.94;
          this.onGround = false;
          this.doubleJumpAvailable = false;
          this.jumpBufferTimer = 0;
          this.jumpCutApplied = false;
          this.bashMomentumTimer = 0;
          this.attackActive = false;
          this.attackQueued = false;
          this.activeAttack = null;
          this.chargingHeavy = false;
          this.heavyChargeTime = 0;
          this.heavyChargeReady = false;
          this.scaleX = 0.88;
          this.scaleY = 1.14;
          particles.spawnRing(this.x + this.w * 0.5, this.y + this.h, 6, 34, 0.22, '#99fff9', 2.2);
          particles.spawnDust(this.x + this.w * 0.5, this.y + this.h, 0, 5, '#c8fffc');
          if (callbacks && callbacks.onJump) callbacks.onJump(false);
        }
      }

      // Variable jump height cut
      if (
        !this.bashing &&
        !this.jumpCutApplied &&
        (input.jumpReleased || !input.isJumpHeld()) &&
        this.vy < -180 &&
        this.bashMomentumTimer <= 0
      ) {
        this.vy *= cfg.JUMP_CUT_MULT;
        this.jumpCutApplied = true;
      }

      if (!this.onGround && moveY > 0 && this.vy >= 0 && !this.attackActive && !this.inUpdraft &&
          !this.bashing && !this.wallDir && !this.bashMomentumTimer) {
        this.vy = Math.max(this.vy, cfg.DIVE_SPEED);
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

      // Gravity (skipped while actively lifted inside an updraft)
      if (!this.inUpdraft) {
        var grav = cfg.GRAVITY;
        if (this.vy > 0) {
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

    // Move & resolve AABB collisions (X then Y) including intact solid crystals / seal doors
    var prevVy = this.vy;
    this._moveAndCollide(dt, level.platforms, level.crystals, callbacks);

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

    // Refresh coyote, ground, dash, and landing squash
    if (this.onGround) {
      this.coyoteTimer = cfg.COYOTE_TIME;
      if (!this.wasOnGround && this.jumpBufferTimer > 0) this.jumpBufferTimer = Math.max(this.jumpBufferTimer, dt * 2);
      this.dashAvailable = true;
      this.doubleJumpAvailable = true;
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
      this.wallDir = this.wallRegrabTimer <= 0 ? this._detectWall(level.platforms) : 0;
      if (this.wallDir && this.wallDir === moveX && moveY !== 1 &&
          this.vy >= 0 && !this.bashing && !this.attackActive && !this.dashTimer) {
        var edge = this.wallDir > 0 ? this.x + this.w : this.x;
        for (var li = 0; li < level.platforms.length; li++) {
          var ledgePlatform = level.platforms[li];
          var lip = this.wallDir > 0 ? ledgePlatform.x : ledgePlatform.x + ledgePlatform.w;
          var depth = this.y + this.h - ledgePlatform.y;
          if (ledgePlatform.solid && Math.abs(edge - lip) <= cfg.WALL_DETECT_MARGIN &&
              depth > cfg.LEDGE_FORGIVENESS && depth <= cfg.LEDGE_REACH) {
            this.ledge = ledgePlatform;
            this.ledgeTime = 0;
            this.vy = 0;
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

    if (this.wallClinging && (this.attackActive || this.chargingHeavy)) {
      this.attackActive = false;
      this.attackQueued = false;
      this.activeAttack = null;
      this._cancelCharges();
    }

    // Track continuous sprintTime with hysteresis (0.60s @ >=82% max speed -> 4-leg gallop; reset <60%, turn, jump, attack)
    if (
      this.onGround &&
      !this.bashing &&
      !this.attackActive &&
      !this.chargingHeavy &&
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

  Player.prototype._startAttack = function (moveX, moveY, camera, particles, callbacks, mouseAttack) {
    var cfg = window.Game.Config;
    if (moveX !== 0) {
      this.facing = moveX;
    }
    this.attackDir = this.facing;
    this.attackActive = true;
    this.attackTimer = 0;
    this.attackQueued = false;
    this.attackHitPulse = 0;
    this.attackId++;

    var dir = this.attackDir;

    // 1. Dash + Attack -> Fast Piercing Dash Strike (preserves dash momentum)
    if (this.dashTimer > 0) {
      this.dashTimer = 0;
      this.attackAir = !this.onGround;
      this.attackKind = 'dashStrike';
      this.attackPowerType = 'light';
      this.attackDuration = 0.22;
      this.vx = dir * Math.max(Math.abs(this.vx), 540);
      this.vy = 0;
      this.scaleX = 1.24;
      this.scaleY = 0.82;
    } else if (!this.onGround && (mouseAttack || moveY > 0)) {
      // 2. Airborne click or down + keyboard attack -> pogo
      this.attackAir = true;
      this.attackKind = 'pogo';
      this.attackPowerType = 'pogo';
      this.attackDuration = 0.21;
    } else if (this.onGround && (this.quadSprintReady || Math.abs(this.vx) >= cfg.RUN_SPEED * 0.78)) {
      // 3. Quadruped Sprint + Attack -> Leaping Sliding Uppercut
      this.attackAir = true;
      this.attackKind = 'uppercut';
      this.attackPowerType = 'light';
      this.attackDuration = 0.24;
      this.vx = dir * Math.max(Math.abs(this.vx), 330);
      this.vy = -310;
      this.onGround = false;
      this.coyoteTimer = 0;
      this.jumpCutApplied = true;
      this.quadSprintReady = false;
      this.sprintTime = 0;
      this.scaleX = 0.86;
      this.scaleY = 1.18;
    } else if (!this.onGround) {
      // 4. Mid-Air Agile Slash
      this.attackAir = true;
      this.attackKind = 'air';
      this.attackPowerType = 'light';
      this.attackDuration = 0.20;
    } else {
      // 5. Fast 3-Hit Ground Combo: combo1 (0.19s) -> combo2 (0.20s) -> combo3 360° finisher (0.24s)
      this.attackAir = false;
      var nextStep = (this.attackStep >= 1 && this.attackStep < 3) ? this.attackStep + 1 : 1;
      this.attackStep = nextStep;
      this.attackKind = 'combo' + nextStep;
      this.attackPowerType = 'light';
      this.attackDuration = nextStep === 3 ? 0.24 : nextStep === 2 ? 0.20 : 0.19;

      if (nextStep === 3) {
        // 360° spinning finisher + crisp forward hop
        this.vx = dir * Math.max(Math.abs(this.vx), 295);
        this.vy = -165;
        this.onGround = false;
        this.coyoteTimer = 0;
        this.jumpCutApplied = true;
        this.scaleX = 1.18;
        this.scaleY = 0.86;
      } else if (nextStep === 2) {
        this.vx = dir * Math.max(Math.abs(this.vx), 145);
      } else if (Math.abs(this.vx) < 140) {
        this.vx = dir * 135;
      }
    }

    if (callbacks && callbacks.onAttack) {
      callbacks.onAttack(this.attackKind);
    }
  };

  Player.prototype._startSkill = function (kind, moveX, camera, particles, callbacks) {
    if (moveX !== 0) {
      this.facing = moveX;
    }
    var dir = this.facing;
    this.attackDir = dir;
    this.attackActive = true;
    this.attackTimer = 0;
    this.attackQueued = false;
    this.attackStep = 0;
    this.attackHitPulse = 0;
    this.attackKind = kind;
    this.attackId++;
    this.attackAir = !this.onGround;

    var c = this.getCenter();
    if (kind === 'spin') {
      // 1.5-turn 360° Whirlwind vortex
      this.attackPowerType = 'spin';
      this.attackDuration = 0.34;
      if (!this.onGround && this.vy > 80) this.vy = 80;
      if (particles) {
        particles.spawnRing(c.x, c.y, 14, 72, 0.30, 'rgba(100, 255, 248, 0.82)', 3.0);
      }
      if (camera) camera.shake(2.6, 0.10);
    } else if (kind === 'heavy') {
      // Heavy Spirit Blast shockwave with light recoil & crystal burst
      this.attackPowerType = 'heavy';
      this.attackDuration = 0.30;
      this.vx = -dir * 165;
      this.scaleX = 1.24;
      this.scaleY = 0.80;
      if (particles) {
        particles.spawnRing(c.x + dir * 18, c.y - 4, 16, 130, 0.38, 'rgba(125, 255, 252, 0.92)', 4.2);
        particles.spawnRing(c.x + dir * 18, c.y - 4, 10, 82, 0.24, '#ffffff', 2.6);
        particles.spawnBurst(c.x + dir * 24, c.y - 4, 20, 120, 380, '#a8ffff', 2.0, 4.6, 0.22, 0.48);
      }
      if (camera) camera.shake(6.2, 0.18);
    }

    if (callbacks && callbacks.onAttack) {
      callbacks.onAttack(kind);
    }
  };

  Player.prototype._updateActiveAttackHitbox = function () {
    if (!this.attackActive) {
      this.activeAttack = null;
      return;
    }
    var kind = this.attackKind;
    var isBig = kind === 'heavy' || kind === 'spin';
    var startT = isBig ? 0.02 : 0.03;
    var endT = this.attackDuration * (isBig ? 0.85 : 0.78);
    if (this.attackTimer < startT || this.attackTimer > endT) {
      this.activeAttack = null;
      return;
    }

    var c = this.getCenter();
    var dir = this.attackDir;
    var ox = 0;
    var oy = 0;
    var radius = 36;
    var damage = 1;

    if (kind === 'combo1' || kind === 'combo2' || kind === 'air') {
      ox = dir * 26;
      radius = 36;
    } else if (kind === 'combo3') {
      ox = dir * 20;
      radius = 52;
      damage = 2;
    } else if (kind === 'uppercut') {
      ox = dir * 22;
      oy = -16;
      radius = 44;
    } else if (kind === 'dashStrike') {
      ox = dir * 34;
      radius = 42;
    } else if (kind === 'pogo') {
      oy = 28;
      radius = 36;
    } else if (kind === 'spin') {
      radius = 58;
      damage = 2;
    } else if (kind === 'heavy') {
      ox = dir * 28;
      oy = -4;
      radius = 86;
      damage = 3;
    }

    var cx = c.x + ox;
    var cy = c.y + oy;
    this.activeAttack = {
      id: this.attackId,
      kind: kind,
      type: this.attackPowerType,
      damage: damage,
      dir: dir,
      shape: 'circle',
      cx: cx,
      cy: cy,
      radius: radius,
      x: cx - radius,
      y: cy - radius,
      w: radius * 2,
      h: radius * 2
    };
  };

  // External combat/parkour hook: call when `player.activeAttack` strikes a breakable crystal or target
  Player.prototype.onAttackHit = function (targetHitbox, attackType, camera, particles, callbacks) {
    var type = attackType || (this.activeAttack && this.activeAttack.type) || 'light';
    this.extendChain();
    var hitstop = type === 'heavy' ? 0.045 : type === 'pogo' ? 0.038 : type === 'spin' ? 0.030 : 0.034;

    if (callbacks && callbacks.onHitstop) {
      callbacks.onHitstop(hitstop);
    }
    if (camera) {
      if (type === 'heavy') camera.shake(5.2, 0.14);
      else if (type === 'pogo') camera.shake(3.2, 0.09);
      else camera.shake(2.6, 0.08);
    }
    if (particles) {
      var hx = targetHitbox
        ? (targetHitbox.cx !== undefined ? targetHitbox.cx : targetHitbox.x + (targetHitbox.w || 0) * 0.5)
        : (this.activeAttack ? this.activeAttack.cx : this.x + this.w * 0.5);
      var hy = targetHitbox
        ? (targetHitbox.cy !== undefined ? targetHitbox.cy : targetHitbox.y + (targetHitbox.h || 0) * 0.5)
        : (this.activeAttack ? this.activeAttack.cy : this.y + this.h * 0.5);
      particles.spawnBurst(hx, hy, type === 'heavy' ? 12 : 6, 95, 270, '#baf8ff', 1.3, 3.2, 0.12, 0.26);
      particles.spawnRing(hx, hy, 6, type === 'heavy' ? 52 : 31, 0.18, '#36C9D4', 1.6);
      if (callbacks && callbacks.onSpiritImpact) callbacks.onSpiritImpact(hx, hy, type);
    }

    if (type === 'pogo') {
      // Crisp pogo bounce refreshes dash & mid-air double jump
      this.vy = -680;
      this.onGround = false;
      this.jumpCutApplied = true;
      this.dashAvailable = true;
      this.doubleJumpAvailable = true;
      this.scaleX = 0.86;
      this.scaleY = 1.18;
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
    var surfaces = level.platforms.concat(level.crystals);
    for (var i = 0; i < surfaces.length; i++) {
      var p = surfaces[i];
      var drop = p.y - feet;
      if (p.solid === false || p.broken || drop < 0 || drop > maxDrop) continue;
      var t = (Math.sqrt(this.vy * this.vy + 2 * gravity * drop) - this.vy) / gravity;
      var x = this.x + this.vx * t;
      if (x + this.w > p.x && x < p.x + p.w) return true;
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
