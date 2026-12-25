(function () {
  var Level = window.Game.Level;

  Level.prototype.resetEncounters = function () {
    this.enemies = this.enemyDefs.map(function (def) {
      return {
        kind: def.kind, x: def.x, y: def.y, home: def, radius: def.kind === 'boss' ? 32 : 16,
        hp: def.hp, phase: 0, flash: 0, lastHit: -1, cooldown: 1.4, warning: 0, aim: 1
      };
    });
    this.boss = this.enemies.find(function (enemy) { return enemy.kind === 'boss'; });
    this.shots = [];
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
      if (!enemy.hp) continue;
      if (Math.abs(center.x - enemy.home.x) > 680) {
        enemy.warning = 0;
        continue;
      }
      enemy.phase += dt;
      enemy.flash = Math.max(0, enemy.flash - dt);
      enemy.x = enemy.home.x + Math.sin(enemy.phase * 1.6) * enemy.home.range;
      if (enemy.kind === 'wing') enemy.y = enemy.home.y + Math.sin(enemy.phase * 3) * 36;
      var dx = center.x - enemy.x;
      var dy = center.y - enemy.y;
      var distance = Math.hypot(dx, dy);
      if (attack && (enemy.lastHit !== attack.id || enemy.lastPulse !== player.attackHitPulse) &&
          this.cutHitsCircle(attack, enemy.x, enemy.y, enemy.radius)) {
        enemy.lastHit = attack.id;
        enemy.lastPulse = player.attackHitPulse;
        enemy.struckAt = performance.now();
        enemy.kickY = attack.kind === 'heavy' ? -0.78 : attack.kind === 'uppercut' ? -1 : attack.kind === 'pogo' ? 1 : 0;
        enemy.kickX = attack.kind === 'heavy' ? 0.7 * attack.dir : enemy.kickY ? 0 : attack.kind === 'spin' ? Math.sign(-dx) || attack.dir : attack.dir;
        var previousHp = enemy.hp;
        enemy.hp = Math.max(0, enemy.hp - attack.damage);
        if (enemy.kind === 'boss' && previousHp > 3 && enemy.hp <= 3) {
          enemy.cooldown = 0;
          enemy.warning = 0;
        }
        enemy.flash = 0.28;
        this.learnedHints[attack.kind] = true;
        player.onAttackHit({ cx: enemy.x, cy: enemy.y }, attack.type, camera, particles, callbacks);
        if (!enemy.hp) {
          if (enemy.kind === 'boss') this.shots.length = 0;
          continue;
        }
      }
      if (enemy.kind !== 'walker' && distance < 380 && (enemy.kind !== 'boss' || center.x > 10480)) {
        enemy.cooldown -= dt;
        if (enemy.cooldown <= 0 && !enemy.warning) {
          enemy.warning = 0.65;
          enemy.aim = Math.atan2(dy, dx);
        }
        if (enemy.warning > 0) {
          enemy.warning = Math.max(0, enemy.warning - dt);
          if (!enemy.warning) {
            this.fireVolley(enemy);
            enemy.cooldown = enemy.kind === 'boss' ? 1.25 : 2.2;
          }
        }
      } else {
        // Re-entry must start a full warning with a fresh aim.
        enemy.warning = 0;
      }
      if (distance < enemy.radius + 10 && !enemy.flash && !player.dashTimer) player.hitHazard = true;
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
  };

  Level.prototype.isShotBlocked = function (shot) {
    for (var i = 0; i < this.platforms.length; i++) {
      var p = this.platforms[i];
      if (p.solid && shot.x >= p.x && shot.x <= p.x + p.w &&
          shot.y >= p.y && shot.y <= p.y + p.h) return true;
    }
    return false;
  };

  Level.prototype.fireVolley = function (enemy) {
    var spread = enemy.kind === 'boss' && enemy.hp <= 3 ? 1 : 0;
    for (var i = -spread; i <= spread; i++) {
      var angle = enemy.aim + i * 0.35;
      this.shots.push({ x: enemy.x, y: enemy.y, vx: Math.cos(angle) * 245,
        vy: Math.sin(angle) * 245, life: 1.8 });
    }
  };
})();
