(function () {
  var Level = window.Game.Level;

  Level.prototype.resetEncounters = function () {
    this.enemies = this.enemyDefs.map(function (def) {
      return {
        kind: def.kind, name: def.name || '', x: def.x, y: def.y, home: def,
        radius: def.kind === 'boss' ? 32 : def.kind === 'miniboss' ? 26 : def.kind === 'emberDummy' ? 22 : 16,
        hp: def.hp, maxHp: def.hp, phase: 0, flash: 0, lastHit: -1, cooldown: 1.4,
        warning: 0, aim: 1, respawnTimer: 0, lastFireBeat: -1,
        beatLock: !!def.beatLock, beatPeriod: def.beatPeriod || 50
      };
    });
    this.boss = this.enemies.find(function (enemy) { return enemy.kind === 'boss'; });
    this.shots = [];
    this.playerShots = [];
  };

  Level.prototype._unlockMiniBossGates = function (enemyIdx, camera, particles, callbacks) {
    if (!this.crystals) return;
    for (var i = 0; i < this.crystals.length; i++) {
      var cr = this.crystals[i];
      if (cr.broken || cr.lockedBy !== enemyIdx) continue;
      cr.broken = true;
      cr.solid = false;
      this.crystalsBroken++;
      var cx = cr.x + cr.w * 0.5;
      var cy = cr.y + cr.h * 0.5;
      if (particles) {
        particles.spawnRing(cx, cy, 12, 92, 0.40, '#ffd269', 3.4);
        particles.spawnBurst(cx, cy, 24, 120, 340, '#ffe89a', 2.2, 4.6, 0.24, 0.52);
      }
      if (camera) camera.shake(5.5, 0.16);
      if (callbacks && callbacks.onCrystalBreak) callbacks.onCrystalBreak(true);
    }
  };

  Level.prototype.spawnFireball = function (x, y, dx, dy) {
    var len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    this.playerShots.push({
      kind: 'katon',
      x: x,
      y: y,
      vx: dx * 560,
      vy: dy * 560,
      radius: 26,
      damage: 4,
      life: 0,
      maxLife: 1.05,
      angle: Math.atan2(dy, dx),
      spin: 0,
      emberTimer: 0,
      hitEnemies: Object.create(null)
    });
  };

  Level.prototype.updateEncounters = function (dt, player, camera, particles, callbacks) {
    var center = player.getCenter();
    var attack = player.activeAttack;
    for (var k = 0; k < this.secrets.length; k++) {
      var secret = this.secrets[k];
      if (!secret.found && Math.hypot(secret.x - center.x, secret.y - center.y) < 32) {
        secret.found = true;
        player.extendChain();
        player.dashAvailable = player.doubleJumpAvailable = true;
        particles.spawnRing(secret.x, secret.y, 8, 90, 0.45, '#ffda82', 3);
        callbacks.onChargeReady(false);
      }
    }
    for (var i = 0; i < this.enemies.length; i++) {
      var enemy = this.enemies[i];
      if (!enemy.hp) {
        if (enemy.kind === 'emberDummy') {
          enemy.respawnTimer += dt;
          if (enemy.respawnTimer >= 2.8) {
            enemy.hp = enemy.maxHp;
            enemy.respawnTimer = 0;
            enemy.flash = 0.25;
            if (particles) particles.spawnRing(enemy.x, enemy.y, 8, 44, 0.3, '#ff8a2b', 2.4);
          }
        }
        continue;
      }
      if (Math.abs(center.x - enemy.home.x) > 680) {
        enemy.warning = 0;
        continue;
      }
      enemy.phase += dt;
      enemy.flash = Math.max(0, enemy.flash - dt);
      enemy.x = enemy.home.x + Math.sin(enemy.phase * (enemy.kind === 'emberDummy' ? 1.1 : 1.6)) * enemy.home.range;
      if (enemy.kind === 'wing') enemy.y = enemy.home.y + Math.sin(enemy.phase * 3) * 36;
      var dx = center.x - enemy.x;
      var dy = center.y - enemy.y;
      var distance = Math.hypot(dx, dy);
      if (attack && (enemy.lastHit !== attack.id || enemy.lastPulse !== player.attackHitPulse) &&
          this.cutHitsCircle(attack, enemy.x, enemy.y, enemy.radius)) {
        enemy.lastHit = attack.id;
        enemy.lastPulse = player.attackHitPulse;
        enemy.struckAt = performance.now();
        enemy.kickY = attack.kind === 'heavy' ? (attack.aimY ? attack.aimY : -0.78) : attack.kind === 'uppercut' ? -1 : attack.kind === 'pogo' ? 1 : 0;
        enemy.kickX = attack.kind === 'heavy' ? (attack.aimY ? 0 : 0.7 * attack.dir) : enemy.kickY ? 0 : attack.kind === 'spin' ? Math.sign(-dx) || attack.dir : attack.dir;
        var previousHp = enemy.hp;
        var dmg = attack.damage;
        if (this.score && callbacks && callbacks.onRhythmEnemyHit) {
          var rBonus = callbacks.onRhythmEnemyHit(enemy, attack);
          if (rBonus && rBonus.bonusDamage) dmg += rBonus.bonusDamage;
        }
        enemy.hp = Math.max(0, enemy.hp - dmg);
        var halfHp = Math.ceil((enemy.maxHp || 12) * 0.5);
        if ((enemy.kind === 'boss' || enemy.kind === 'miniboss') && previousHp > halfHp && enemy.hp <= halfHp) {
          enemy.cooldown = 0;
          enemy.warning = 0;
        }
        enemy.flash = 0.28;
        this.learnedHints[attack.kind] = true;
        player.onAttackHit({ cx: enemy.x, cy: enemy.y }, attack.type, camera, particles, callbacks);
        if (!enemy.hp) {
          if (enemy.kind === 'boss') this.shots.length = 0;
          if (enemy.kind === 'miniboss') {
            this.shots.length = 0;
            this._unlockMiniBossGates(i, camera, particles, callbacks);
          }
          continue;
        }
      }
      var bossTriggerX = this.bossArenaX || 12120;
      var engageRange = enemy.kind === 'miniboss' ? 480 : 420;
      if (enemy.kind !== 'walker' && enemy.kind !== 'emberDummy' && distance < engageRange && (enemy.kind !== 'boss' || center.x > bossTriggerX)) {
        if (this.score && enemy.beatLock && callbacks && callbacks.getRhythmBeatInfo) {
          // Beat-locked SON VURUŞ Boss: telegraphs & fires volleys strictly on musical beats!
          var bInfo = callbacks.getRhythmBeatInfo();
          var beatNum = Math.floor(bInfo.beatFloat);
          var halfHpB = Math.ceil((enemy.maxHp || 8) * 0.5);
          var cadence = enemy.hp <= halfHpB ? 2 : 4;
          var nextBeat = Math.floor(beatNum / cadence) * cadence + cadence;
          var beatsUntil = nextBeat - bInfo.beatFloat;
          if (beatsUntil <= 1.0 && !enemy.warning && enemy.lastFireBeat !== nextBeat) {
            enemy.warning = Math.max(0.28, beatsUntil * bInfo.periodSec);
            enemy.aim = Math.atan2(dy, dx);
            enemy.targetFireBeat = nextBeat;
          }
          if (enemy.warning > 0) {
            enemy.warning = Math.max(0, enemy.warning - dt);
            if (!enemy.warning || bInfo.beatFloat >= (enemy.targetFireBeat || nextBeat)) {
              enemy.warning = 0;
              enemy.lastFireBeat = enemy.targetFireBeat || nextBeat;
              this.fireVolley(enemy);
            }
          }
        } else {
          enemy.cooldown -= dt;
          if (enemy.cooldown <= 0 && !enemy.warning) {
            enemy.warning = 0.65;
            enemy.aim = Math.atan2(dy, dx);
          }
          if (enemy.warning > 0) {
            enemy.warning = Math.max(0, enemy.warning - dt);
            if (!enemy.warning) {
              this.fireVolley(enemy);
              enemy.cooldown = enemy.kind === 'boss' ? 1.25 : enemy.kind === 'miniboss' ? 1.55 : 2.2;
            }
          }
        }
      } else {
        // Re-entry must start a full warning with a fresh aim.
        enemy.warning = 0;
      }
      if (enemy.kind !== 'emberDummy' && distance < enemy.radius + 10 && !enemy.flash && !player.dashTimer) player.hitHazard = true;
    }
    for (var j = this.shots.length - 1; j >= 0; j--) {
      var shot = this.shots[j];
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      shot.life -= dt;
      var destroyed = attack && this.cutHitsCircle(attack, shot.x, shot.y, 6);
      if (destroyed || shot.life <= 0 || this.isShotBlocked(shot)) {
        this.shots.splice(j, 1);
      } else if (!player.dashTimer && Math.hypot(shot.x - center.x, shot.y - center.y) < 17) {
        player.hitHazard = true;
      }
    }

    // Update player Katon fireballs: pierce crystals, scorch enemies (4 dmg), explode on solid walls
    for (var pIdx = this.playerShots.length - 1; pIdx >= 0; pIdx--) {
      var fb = this.playerShots[pIdx];
      fb.x += fb.vx * dt;
      fb.y += fb.vy * dt;
      fb.life += dt;
      fb.spin += dt * 15;
      fb.emberTimer -= dt;
      if (particles && fb.emberTimer <= 0) {
        fb.emberTimer = 0.022;
        particles.spawnBurst(fb.x - Math.cos(fb.angle) * 14, fb.y - Math.sin(fb.angle) * 14, 2, 35, 115, '#ffd166', 1.4, 2.8, 0.14, 0.28);
      }

      // 1. Pierce & shatter any unlocked crystal/seal in path (mini-boss locked gates block Katon!)
      var blockedByLockedGate = false;
      for (var ci = 0; ci < this.crystals.length; ci++) {
        var cr = this.crystals[ci];
        if (cr.broken) continue;
        var nearX = fb.x < cr.x ? cr.x : fb.x > cr.x + cr.w ? cr.x + cr.w : fb.x;
        var nearY = fb.y < cr.y ? cr.y : fb.y > cr.y + cr.h ? cr.y + cr.h : fb.y;
        var cdx = fb.x - nearX, cdy = fb.y - nearY;
        if (cdx * cdx + cdy * cdy <= fb.radius * fb.radius) {
          if (cr.lockedBy >= 0 && this.enemies && this.enemies[cr.lockedBy] && this.enemies[cr.lockedBy].hp > 0) {
            cr.deflectTimer = 0.30;
            blockedByLockedGate = true;
            break;
          }
          cr.broken = true;
          cr.solid = false;
          this.crystalsBroken++;
          var ccx = cr.x + cr.w * 0.5, ccy = cr.y + cr.h * 0.5;
          if (particles) {
            particles.spawnRing(ccx, ccy, 10, 68, 0.28, '#ff8a2b', 2.8);
            particles.spawnBurst(ccx, ccy, 14, 110, 290, '#ffd166', 1.8, 3.8, 0.18, 0.4);
          }
          if (camera) camera.shake(3.8, 0.09);
          if (callbacks && callbacks.onCrystalBreak) callbacks.onCrystalBreak(cr.kind !== 'thin');
        }
      }

      // 2. Incinerate enemy projectiles in path
      for (var sj = this.shots.length - 1; sj >= 0; sj--) {
        var es = this.shots[sj];
        if (Math.hypot(fb.x - es.x, fb.y - es.y) <= fb.radius + 8) {
          this.shots.splice(sj, 1);
        }
      }

      // 3. Scorch enemies along path (4 damage once per fireball)
      for (var ei = 0; ei < this.enemies.length; ei++) {
        var en = this.enemies[ei];
        if (!en.hp || fb.hitEnemies[ei]) continue;
        if (Math.hypot(fb.x - en.x, fb.y - en.y) <= fb.radius + en.radius) {
          fb.hitEnemies[ei] = true;
          en.struckAt = performance.now();
          en.kickX = Math.cos(fb.angle);
          en.kickY = Math.sin(fb.angle) - 0.35;
          var prevHp = en.hp;
          en.hp = Math.max(0, en.hp - fb.damage);
          var halfHpFb = Math.ceil((en.maxHp || 12) * 0.5);
          if ((en.kind === 'boss' || en.kind === 'miniboss') && prevHp > halfHpFb && en.hp <= halfHpFb) {
            en.cooldown = 0;
            en.warning = 0;
          }
          en.flash = 0.32;
          if (!en.hp && en.kind === 'boss') this.shots.length = 0;
          if (!en.hp && en.kind === 'miniboss') {
            this.shots.length = 0;
            this._unlockMiniBossGates(ei, camera, particles, callbacks);
          }
          if (particles) {
            particles.spawnRing(en.x, en.y, 10, 62, 0.26, '#ff8a2b', 2.8);
            particles.spawnBurst(en.x, en.y, 16, 100, 300, '#ffd166', 2.0, 4.0, 0.16, 0.38);
          }
          if (camera) camera.shake(4.8, 0.12, Math.cos(fb.angle), Math.sin(fb.angle));
          if (callbacks && callbacks.onSpiritImpact) callbacks.onSpiritImpact(en.x, en.y, 'heavy', Math.cos(fb.angle), Math.sin(fb.angle));
        }
      }

      // 4. Explode dramatically on solid platform wall, locked gate, or max lifetime
      var hitWall = blockedByLockedGate || this.isShotBlocked(fb);
      if (hitWall || fb.life >= fb.maxLife) {
        if (particles) {
          particles.spawnRing(fb.x, fb.y, 12, 92, 0.34, '#ff541a', 3.6);
          particles.spawnRing(fb.x, fb.y, 8, 64, 0.26, '#ffb238', 2.6);
          particles.spawnRing(fb.x, fb.y, 4, 38, 0.18, '#fff6d6', 2.0);
          particles.spawnBurst(fb.x, fb.y, 20, 120, 360, '#ffd166', 2.0, 4.5, 0.20, 0.46);
          particles.spawnBurst(fb.x, fb.y, 14, 90, 280, '#ff4d1a', 2.2, 4.4, 0.18, 0.42);
        }
        if (camera) camera.shake(hitWall ? 5.6 : 3.2, hitWall ? 0.16 : 0.10);
        if (callbacks && callbacks.onFireballExplode) callbacks.onFireballExplode();
        this.playerShots.splice(pIdx, 1);
      }
    }
  };

  Level.prototype.isShotBlocked = function (shot) {
    var plats = this.getNearbyPlatforms ? this.getNearbyPlatforms(shot.x - 16, shot.x + 16) : this.platforms;
    for (var i = 0; i < plats.length; i++) {
      var p = plats[i];
      if (p.solid && shot.x >= p.x && shot.x <= p.x + p.w &&
          shot.y >= p.y && shot.y <= p.y + p.h) return true;
    }
    return false;
  };

  Level.prototype.fireVolley = function (enemy) {
    var halfHp = Math.ceil((enemy.maxHp || 12) * 0.5);
    var spread = (enemy.kind === 'boss' || enemy.kind === 'miniboss') && enemy.hp <= halfHp ? 1 : 0;
    for (var i = -spread; i <= spread; i++) {
      var angle = enemy.aim + i * 0.35;
      this.shots.push({ x: enemy.x, y: enemy.y, vx: Math.cos(angle) * 245,
        vy: Math.sin(angle) * 245, life: 1.8 });
    }
  };
})();
