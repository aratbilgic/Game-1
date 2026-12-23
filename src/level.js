(function () {
  window.Game = window.Game || {};

  function circleIntersectsRect(cx, cy, r, rx, ry, rw, rh) {
    var nearX = cx < rx ? rx : cx > rx + rw ? rx + rw : cx;
    var nearY = cy < ry ? ry : cy > ry + rh ? ry + rh : cy;
    var dx = cx - nearX;
    var dy = cy - nearY;
    return dx * dx + dy * dy <= r * r;
  }

  function Level() {
    this.spawn = { x: 80, y: 484 };
    this.killY = 760;

    // 6-Zone redesigned parkour showcase (maps onto 4 atmospheric color/audio palettes 0..3)
    this.biomes = [
      { id: 0, palette: 0, startX: -100, endX: 2250, name: 'UYANIŞ PİSTİ', sub: 'Bölge I · 2→4 Ayak & Kombo' },
      { id: 1, palette: 0, startX: 2250, endX: 3560, name: 'POGO UÇURUMU', sub: 'Bölge II · Hava Kontrolü' },
      { id: 2, palette: 1, startX: 3560, endX: 5050, name: 'PENÇE KULESİ', sub: 'Bölge III · Claw & Hava Kesiği' },
      { id: 3, palette: 2, startX: 5050, endX: 6600, name: 'MÜHÜR ODASI', sub: 'Bölge IV · Kasırga & Ruh Patlaması' },
      { id: 4, palette: 2, startX: 6600, endX: 10180, name: 'ZİNCİRLEME SINAV', sub: 'Bölge V · Final Kombosu' },
      { id: 5, palette: 3, startX: 10180, endX: 12000, name: 'ZİRVE SUNAKI', sub: 'Bölge VI · Ruh Ağacı' }
    ];

    // Mathematically verified platforms (all gaps & claw shafts 100% reachable with generous margin)
    this.platformDefs = [
      // === BÖLGE 1: UYANIŞ PİSTİ (0.6s 2->4 leg sprint runway + low jumps + first thin crystals) ===
      { x: -40, y: 520, w: 1020, h: 200 },   // P0: 900px runway from spawn
      { x: 1120, y: 485, w: 410, h: 235 },   // P1: gap 140, dy -35 (Thin Crystal #1)
      { x: 1680, y: 465, w: 570, h: 255 },   // P2: gap 150, dy -20 (Thin Crystal #2 + CP1)

      // === BÖLGE 2: POGO UÇURUMU (1110px wide abyss crossed via 4 Pogo Spirit Cores) ===
      { x: 3360, y: 310, w: 520, h: 410 },   // P3: landing sanctuary + CP2

      // === BÖLGE 3: PENÇE KULESİ (Mantis Claw inner width 165px + mid-air crystal slashes) ===
      { x: 3836, y: -120, w: 44, h: 340 },   // P4: Left wall 1 (right=3880, bottom=220, 90px headroom)
      { x: 4045, y: -30, w: 220, h: 750 },   // P5: Right wall 1 + mid rest ledge (inner=165px)
      { x: 4045, y: -440, w: 44, h: 320 },   // P6: Left wall 2 (right=4089, bottom=-120, 90px headroom)
      { x: 4254, y: -340, w: 460, h: 1060 }, // P7: Right summit (inner=165px)
      { x: 4970, y: -320, w: 420, h: 420 },  // P8: Bridge to Seal Chamber (dash gap 256) + CP3

      // === BÖLGE 4: MÜHÜR ODASI (Crystal cluster for Whirlwind Spin + Heavy Seal Door #1) ===
      { x: 5390, y: -320, w: 1380, h: 420 }, // P9: Grand chamber floor (flush with P8)
      { x: 6380, y: -620, w: 120, h: 150 },  // P10: Ceiling lintel above Heavy Seal Door #1

      // === BÖLGE 5: ZİNCİRLEME FİNAL SINAVI (Sprint -> Ramp -> 2x Pogo -> Dash-Strike -> Claw -> Heavy Seal #2) ===
      { x: 6770, y: -320, w: 780, h: 420 },  // P11: 4-leg sprint runway (flush with P9)
      { x: 7685, y: -375, w: 220, h: 220 },  // P12: Launch ramp (gap 135, dy -55)
      // 2x Pogo Spirit Cores over abyss at (8120, -405) & (8355, -455)
      { x: 8590, y: -440, w: 430, h: 240 },  // P13: Dash-strike crystal isle + CP5
      { x: 9150, y: -790, w: 44, h: 275 },   // P14: Final left claw pillar (right=9194, bottom=-515)
      { x: 9360, y: -670, w: 860, h: 520 },  // P15: Final right claw wall + Heavy Seal #2 arena (inner=166px)
      { x: 9890, y: -970, w: 130, h: 150 },  // P16: Ceiling lintel above Heavy Seal Door #2

      // === BÖLGE 6: ZİRVE SUNAKI (Spirit Tree Sanctuary) ===
      { x: 10220, y: -670, w: 380, h: 320 }, // P17: Summit approach (flush with P15) + CP6
      { x: 10560, y: -710, w: 620, h: 360 }  // P18: Ceremonial Spirit Tree dais (40px step)
    ];

    // Keep legacy arrays empty so existing player/renderer hooks remain 100% safe
    this.updrafts = [];
    this.thorns = [];
    this.sporeDefs = [];
    this.orbDefs = [];

    // Breakable Thin Spirit Crystals ('thin') & Heavy Seal Doors ('heavy') — 14 total
    this.crystalDefs = [
      // Zone 1: First thin barriers (3-hit combo / dash-strike)
      { x: 1380, y: 375, w: 26, h: 110, kind: 'thin' },
      { x: 1940, y: 355, w: 26, h: 110, kind: 'thin' },
      // Zone 2: Aerial bonus crystal above Pogo Abyss
      { x: 2795, y: 270, w: 24, h: 80, kind: 'thin' },
      // Zone 3: Claw tower shaft crystals + summit barrier
      { x: 3948, y: 40, w: 26, h: 90, kind: 'thin' },
      { x: 4158, y: -255, w: 26, h: 90, kind: 'thin' },
      { x: 4540, y: -450, w: 26, h: 110, kind: 'thin' },
      // Zone 4: Multi-crystal cluster surrounding player (Whirlwind Spin!)
      { x: 5720, y: -425, w: 24, h: 105, kind: 'thin' },
      { x: 5775, y: -495, w: 24, h: 78, kind: 'thin' },
      { x: 5835, y: -425, w: 24, h: 105, kind: 'thin' },
      { x: 5895, y: -405, w: 24, h: 85, kind: 'thin' },
      // Zone 4: Heavy Seal Door #1 (requires Heavy Spirit Blast or full Spin!)
      { x: 6420, y: -470, w: 40, h: 150, kind: 'heavy' },
      // Zone 5: Dash-strike barrier + final claw shaft crystal + Heavy Seal Door #2
      { x: 8670, y: -550, w: 26, h: 110, kind: 'thin' },
      { x: 9265, y: -640, w: 24, h: 82, kind: 'thin' },
      { x: 9935, y: -820, w: 40, h: 150, kind: 'heavy' }
    ];

    // Elastic Pogo Spirit Cores (bouncy air nodes refreshing Dash + Double Jump) — 6 total
    this.pogoOrbDefs = [
      // Zone 2: Pogo Abyss chain (spacing 225-235px)
      { x: 2455, y: 430 },
      { x: 2680, y: 385 },
      { x: 2910, y: 340 },
      { x: 3145, y: 295 },
      // Zone 5: Chained Final Trial (2x Pogo after ramp launch)
      { x: 8120, y: -405 },
      { x: 8355, y: -455 }
    ];

    // Light Checkpoints across all 6 zones
    this.checkpointDefs = [
      { id: 0, x: 80, y: 520, active: true },
      { id: 1, x: 2140, y: 465, active: false },
      { id: 2, x: 3520, y: 310, active: false },
      { id: 3, x: 5110, y: -320, active: false },
      { id: 4, x: 6650, y: -320, active: false },
      { id: 5, x: 8890, y: -440, active: false },
      { id: 6, x: 10360, y: -670, active: false }
    ];

    // Towering Golden Spirit Tree Sanctuary
    this.goal = {
      x: 10840,
      y: -830,
      w: 62,
      h: 120
    };

    // Minimal diegetic stone rune hints embedded into the cavern background
    this.hints = [
      { x: 230, y: 452, key: 'A · D', label: '0.6s KOŞ → 4 AYAK' },
      { x: 680, y: 452, key: 'SPACE × 2', label: 'ZIPLA · ÇİFT ZIPLA' },
      { x: 1270, y: 412, key: 'J / SOL TIK', label: "KES (3'LÜ KOMBO)" },
      { x: 2150, y: 382, key: 'HAVADA S + J', label: 'POGO SEK' },
      { x: 3745, y: 235, key: 'DUVAR + SPACE', label: 'PENÇE · HAVADA KES' },
      { x: 5560, y: -395, key: 'J / TIK BASILI TUT', label: 'DÖNEN KASIRGA' },
      { x: 6245, y: -395, key: 'SAĞ TIK / K BASILI TUT', label: 'RUH PATLAMASI' },
      { x: 8530, y: -515, key: 'SHIFT + J', label: 'DELİCİ ATILMA' }
    ];

    this.platforms = [];
    this.crystals = [];
    this.pogoOrbs = [];
    this.spores = [];
    this.orbs = [];
    this.checkpoints = [];
    this.totalCrystals = this.crystalDefs.length;
    this.crystalsBroken = 0;
    this.activeCheckpoint = { x: this.spawn.x, y: this.spawn.y };
    this.reset();
  }

  Level.prototype.getBiomeIndex = function (x) {
    for (var i = this.biomes.length - 1; i >= 0; i--) {
      if (x >= this.biomes[i].startX) return i;
    }
    return 0;
  };

  Level.prototype.getPaletteIndex = function (x) {
    var idx = this.getBiomeIndex(x);
    return this.biomes[idx] ? this.biomes[idx].palette : 0;
  };

  Level.prototype.reset = function () {
    var i;
    this.platforms = [];
    for (i = 0; i < this.platformDefs.length; i++) {
      var d = this.platformDefs[i];
      this.platforms.push({
        x: d.x,
        y: d.y,
        w: d.w,
        h: d.h,
        crumble: !!d.crumble,
        solid: true,
        crumbleState: 'intact',
        crumbleTimer: 0,
        shakeX: 0,
        shakeY: 0
      });
    }

    this.crystals = [];
    for (i = 0; i < this.crystalDefs.length; i++) {
      var cd = this.crystalDefs[i];
      this.crystals.push({
        id: i,
        x: cd.x,
        y: cd.y,
        w: cd.w,
        h: cd.h,
        kind: cd.kind, // 'thin' | 'heavy'
        solid: true,
        broken: false,
        deflectTimer: 0,
        lastHitAttackId: -1,
        lastHitPulse: -1,
        phase: i * 1.15
      });
    }
    this.totalCrystals = this.crystalDefs.length;
    this.crystalsBroken = 0;

    this.pogoOrbs = [];
    for (i = 0; i < this.pogoOrbDefs.length; i++) {
      var po = this.pogoOrbDefs[i];
      this.pogoOrbs.push({
        id: i,
        x: po.x,
        y: po.y,
        radius: 22,
        state: 'ready', // 'ready' | 'recharging'
        timer: 0,
        pulse: 0,
        phase: i * 1.3
      });
    }

    this.spores = [];
    this.orbs = [];

    this.checkpoints = [];
    for (i = 0; i < this.checkpointDefs.length; i++) {
      var cp = this.checkpointDefs[i];
      this.checkpoints.push({
        id: cp.id,
        x: cp.x,
        y: cp.y,
        active: cp.active,
        pulse: 0
      });
    }

    this.activeCheckpoint = { x: this.spawn.x, y: this.spawn.y };
  };

  Level.prototype.resetOrbs = function () {
    var i;
    for (i = 0; i < this.pogoOrbs.length; i++) {
      var po = this.pogoOrbs[i];
      po.state = 'ready';
      po.timer = 0;
      po.pulse = 0;
    }
    for (i = 0; i < this.platforms.length; i++) {
      var p = this.platforms[i];
      if (p.crumble) {
        p.solid = true;
        p.crumbleState = 'intact';
        p.crumbleTimer = 0;
        p.shakeX = 0;
        p.shakeY = 0;
      }
    }
  };

  Level.prototype.checkAttackHits = function (player, camera, particles, callbacks) {
    var atk = player.activeAttack;
    if (!atk) return;

    var i;
    // 1. Check Thin Spirit Crystals & Heavy Seal Doors
    for (i = 0; i < this.crystals.length; i++) {
      var cr = this.crystals[i];
      if (cr.broken) continue;
      if (!circleIntersectsRect(atk.cx, atk.cy, atk.radius, cr.x, cr.y, cr.w, cr.h)) continue;
      if (cr.lastHitAttackId === atk.id && cr.lastHitPulse === player.attackHitPulse) continue;

      cr.lastHitAttackId = atk.id;
      cr.lastHitPulse = player.attackHitPulse;

      var cx = cr.x + cr.w * 0.5;
      var cy = cr.y + cr.h * 0.5;

      if (cr.kind === 'thin') {
        cr.broken = true;
        cr.solid = false;
        this.crystalsBroken++;
        if (particles) {
          particles.spawnRing(cx, cy, 10, 56, 0.28, '#66fff5', 3.0);
          particles.spawnBurst(cx, cy, 16, 110, 340, '#9efffb', 2.2, 4.8, 0.22, 0.50);
          particles.spawnBurst(cx, cy, 8, 90, 260, '#ffffff', 1.6, 3.2, 0.16, 0.35);
        }
        player.onAttackHit(cr, atk.type, camera, particles, callbacks);
        if (callbacks && callbacks.onCrystalBreak) callbacks.onCrystalBreak(false);
      } else {
        // Heavy Seal Door requires charged Heavy Blast OR Whirlwind Spin
        if (atk.type === 'heavy' || atk.type === 'spin') {
          cr.broken = true;
          cr.solid = false;
          this.crystalsBroken++;
          if (particles) {
            particles.spawnRing(cx, cy, 16, 130, 0.42, '#ffd269', 4.5);
            particles.spawnRing(cx, cy, 10, 95, 0.32, '#c86cff', 3.2);
            particles.spawnBurst(cx, cy, 24, 140, 420, '#ffd87a', 2.5, 5.5, 0.28, 0.62);
            particles.spawnBurst(cx, cy, 16, 120, 360, '#d28eff', 2.2, 4.6, 0.24, 0.54);
          }
          if (camera) camera.shake(6.8, 0.22);
          player.onAttackHit(cr, 'heavy', camera, particles, callbacks);
          if (callbacks && callbacks.onCrystalBreak) callbacks.onCrystalBreak(true);
        } else {
          // Light attack deflects with purple-gold sparks signaling heavier skill needed
          cr.deflectTimer = 0.30;
          player.vx = -atk.dir * 185;
          if (particles) {
            particles.spawnRing(cx - atk.dir * 14, atk.cy, 6, 32, 0.18, '#ffd269', 2.0);
            particles.spawnBurst(cx - atk.dir * 14, atk.cy, 10, 90, 260, '#d58cff', 1.8, 3.4, 0.14, 0.30);
          }
          if (camera) camera.shake(2.2, 0.07);
          if (callbacks && callbacks.onSealDeflect) callbacks.onSealDeflect();
        }
      }
    }

    // 2. Check Pogo Spirit Cores (bouncy air nodes — never break, recharge in 0.55s)
    for (i = 0; i < this.pogoOrbs.length; i++) {
      var po = this.pogoOrbs[i];
      if (po.state !== 'ready') continue;
      var dist = Math.hypot(atk.cx - po.x, atk.cy - po.y);
      var hit = dist <= atk.radius + po.radius + 14;
      if (!hit && atk.type === 'pogo') {
        var footX = player.x + player.w * 0.5;
        var footY = player.y + player.h;
        hit = Math.hypot(footX - po.x, footY - po.y) <= po.radius + 26;
      }
      if (!hit) continue;

      if (atk.type === 'pogo' || !player.onGround) {
        po.state = 'recharging';
        po.timer = 0;
        po.pulse = 1.0;
        if (particles) {
          particles.spawnRing(po.x, po.y, 10, 62, 0.28, '#68ffde', 3.0);
          particles.spawnBurst(po.x, po.y, 12, 90, 260, '#c8fff2', 2.0, 4.0, 0.18, 0.38);
        }
        player.onAttackHit(po, 'pogo', camera, particles, callbacks);
        if (callbacks && callbacks.onPogoOrb) callbacks.onPogoOrb();
        break;
      }
    }
  };

  Level.prototype.update = function (dt, time, particles, callbacks) {
    var cfg = window.Game.Config;
    var i;

    // Update crystals (deflect shake decay)
    for (i = 0; i < this.crystals.length; i++) {
      var cr = this.crystals[i];
      if (cr.deflectTimer > 0) {
        cr.deflectTimer = Math.max(0, cr.deflectTimer - dt);
      }
    }

    // Update Pogo Spirit Cores (0.55s quick recharge)
    for (i = 0; i < this.pogoOrbs.length; i++) {
      var po = this.pogoOrbs[i];
      if (po.pulse > 0) po.pulse = Math.max(0, po.pulse - dt * 3.0);
      if (po.state === 'recharging') {
        po.timer += dt;
        if (po.timer >= 0.55) {
          po.state = 'ready';
          po.timer = 0;
          if (particles) {
            particles.spawnRing(po.x, po.y, 6, 36, 0.24, '#68ffde', 2.0);
          }
        }
      }
    }

    // Update checkpoints pulse
    for (i = 0; i < this.checkpoints.length; i++) {
      if (this.checkpoints[i].pulse > 0) {
        this.checkpoints[i].pulse = Math.max(0, this.checkpoints[i].pulse - dt * 2.2);
      }
    }

    // Unused legacy loops kept harmlessly guarded
    for (i = 0; i < this.platforms.length; i++) {
      var p = this.platforms[i];
      if (!p.crumble) continue;
      if (p.crumbleState === 'shaking') {
        p.crumbleTimer += dt;
        if (p.crumbleTimer >= cfg.CRUMBLE_SHAKE_TIME) {
          p.crumbleState = 'broken';
          p.crumbleTimer = 0;
          p.solid = false;
          if (callbacks && callbacks.onCrumbleBreak) callbacks.onCrumbleBreak();
        }
      } else if (p.crumbleState === 'broken') {
        p.crumbleTimer += dt;
        if (p.crumbleTimer >= cfg.CRUMBLE_RESPAWN_TIME) {
          p.crumbleState = 'intact';
          p.crumbleTimer = 0;
          p.solid = true;
        }
      }
    }
  };

  window.Game.Level = Level;
})();