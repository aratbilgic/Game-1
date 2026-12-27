(function () {
  window.Game = window.Game || {};

  function circleIntersectsRect(cx, cy, r, rx, ry, rw, rh) {
    var nearX = cx < rx ? rx : cx > rx + rw ? rx + rw : cx;
    var nearY = cy < ry ? ry : cy > ry + rh ? ry + rh : cy;
    var dx = cx - nearX;
    var dy = cy - nearY;
    return dx * dx + dy * dy <= r * r;
  }

  function cutHitsCircle(atk, x, y, radius) {
    var dx = Math.max(0, Math.abs(atk.cx - x) - (atk.halfSpan || 0));
    var dy = Math.max(0, Math.abs(atk.cy - y) - (atk.halfSpanY || 0));
    return Math.hypot(dx, dy) <= atk.radius + radius;
  }

  function Level() {
    this.spawn = { x: 80, y: 484 };
    // Quick F-key teleport lands directly at Zone IV (Kor Tapınağı / CP4, right in front of the Fire Core)
    this.fireTrialSpawn = { x: 7328, y: -366 };
    this.killY = 760;

    // 6-Zone Kishotenketsu Journey: Wind Awakening -> Emerald Pogo & Claw -> Seal Hall -> Fire Temple -> Ember Canyon -> Summit Boss
    this.biomes = [
      { id: 0, palette: 0, startX: -100, endX: 2560, name: 'RÜZGARIN UYANIŞI', sub: 'Bölge I · Akış, Kombo & Bash' },
      { id: 1, palette: 1, startX: 2560, endX: 5520, name: 'ZÜMRÜT UÇURUM & PENÇE KULESİ', sub: 'Bölge II · Pogo & Dikey Tırmanış' },
      { id: 2, palette: 2, startX: 5520, endX: 7420, name: 'MÜHÜR SALONU', sub: 'Bölge III · Kasırga & Great Slash' },
      { id: 3, palette: 2, startX: 7420, endX: 9380, name: 'KOR TAPINAĞI', sub: 'Bölge IV · Alev Çekirdeği, Katon & Kanatlar' },
      { id: 4, palette: 2, startX: 9380, endX: 12160, name: 'ALEV KANYONU & GÖK YÜKSELİŞİ', sub: 'Bölge V · Kinetik Sentez' },
      { id: 5, palette: 3, startX: 12160, endX: 13300, name: 'ZİRVE SUNAKI', sub: 'Bölge VI · Zirve Bekçisi & Ruh Ağacı' }
    ];

    // Mathematically verified platforms (clear sightlines, zero blind drops, generous reach margins)
    this.platformDefs = [
      // === BÖLGE I: RÜZGARIN UYANIŞI (Ki · Safe Introduction) ===
      { x: -40, y: 520, w: 960, h: 220 },    // P0: 840px 2->4 leg sprint runway
      { x: 1080, y: 485, w: 460, h: 255 },   // P1: gap 160, dy -35 (3-hit combo & upward cut crystals)
      { x: 1700, y: 460, w: 860, h: 280 },   // P2: gap 160, dy -25 (First walker + risk-free Bash over solid floor + CP1)
      { x: 2240, y: 220, w: 150, h: 24 },    // P2b: Optional elevated Bash reward perch

      // === BÖLGE II: ZÜMRÜT UÇURUM & PENÇE KULESİ (Sho · Verticality & Pogo) ===
      // 4 ascending Pogo Spirit Cores over abyss (2770, 2990, 3210, 3435)
      { x: 3040, y: 120, w: 130, h: 22 },    // P2_sec: High risk-reward shortcut above Pogo Abyss (Secret #1)
      { x: 3640, y: 300, w: 625, h: 460 },   // P3: Pogo landing sanctuary + CP2 + safe Claw Shaft 1 floor
      { x: 4056, y: -110, w: 44, h: 310 },   // P4: Left claw wall 1 (right=4100, bottom=200, 100px headroom)
      { x: 4265, y: -20, w: 220, h: 780 },   // P5: Right claw wall 1 + mid rest ledge (inner=165px)
      { x: 4265, y: -430, w: 44, h: 310 },   // P6: Left claw wall 2 (right=4309, bottom=-120, 100px headroom)
      { x: 4474, y: -330, w: 420, h: 1090 }, // P7: Claw tower summit (inner=165px)
      { x: 5015, y: -270, w: 110, h: 36 },   // P7b: Spore rest ledge below bridge
      { x: 5190, y: -330, w: 360, h: 460 },  // P8: Bridge landing sanctuary (Updraft or Spore) + CP3

      // === BÖLGE III: MÜHÜR SALONU (Sho+ · Charged Attacks & Combat) ===
      { x: 5580, y: -330, w: 120, h: 36, crumble: true }, // P8c1: Crumble rhythm #1
      { x: 5760, y: -330, w: 320, h: 460 },  // P8m: Thorn leap isle
      { x: 6120, y: -330, w: 120, h: 36, crumble: true }, // P8c2: Crumble rhythm #2
      { x: 6280, y: -330, w: 1160, h: 460 }, // P9: Grand Seal Hall (Spin cluster + Wing + Heavy Seal #1 + CP4)
      { x: 7100, y: -640, w: 120, h: 160 },  // P9_top: Ceiling lintel above Heavy Seal Door #1

      // === BÖLGE IV: KOR TAPINAĞI (Ten · Element Twist — Fire Core!) ===
      { x: 7440, y: -330, w: 540, h: 460 },  // P10: Ceremonial Fire Core Sanctum (flush with P9)
      { x: 7480, y: -480, w: 120, h: 22 },   // P10_wind: Optional side perch with Wind Core to switch back
      { x: 7980, y: -230, w: 520, h: 360 },  // P10_safe: Safe floor under first Flame Wings flight introduction
      { x: 8420, y: -450, w: 960, h: 580 },  // P11: Flame Wings landing + Ash Seal #1 + Ember Guardian + CP5
      { x: 8740, y: -760, w: 120, h: 160 },  // P11_top: Ceiling lintel above Ash Seal #1

      // === BÖLGE V: ALEV KANYONU & GÖK YÜKSELİŞİ (Ori Kinetic Synthesis) ===
      // Wide Ember Chasm (Flame Wings + fuel-refilling Pogo Core #5 at 9800)
      { x: 10020, y: -470, w: 190, h: 36 },  // P12: Mid-canyon ember rest islet
      // Pogo Core #6 at 10490 + Wing enemy
      { x: 10710, y: -500, w: 340, h: 420 }, // P13: Vertical Flame Chimney base (flush with P14Ra)
      { x: 10840, y: -960, w: 44, h: 350 },  // P14L: Left chimney wall (right=10884, bottom=-610, 110px headroom)
      { x: 10680, y: -1020, w: 130, h: 22 }, // P14_sec: High risk-reward Flight perch (Secret #2)
      { x: 11050, y: -820, w: 370, h: 620 }, // P14Ra: Right chimney summit + sprint runway (inner=166px)
      { x: 11420, y: -820, w: 130, h: 36, crumble: true }, // P14c: Final crumble bridge
      { x: 11550, y: -820, w: 630, h: 620 }, // P15: Ash Seal #2 approach + CP6
      { x: 11850, y: -1130, w: 120, h: 160 },// P15_top: Ceiling lintel above Ash Seal #2

      // === BÖLGE VI: ZİRVE SUNAKI (Ketsu · Final Boss & Spirit Tree) ===
      { x: 12180, y: -820, w: 1020, h: 520 } // P16: Grand Ceremonial Boss Arena & Golden Spirit Tree dais
    ];

    this.updrafts = [
      { x: 4920, y: -560, w: 80, h: 360 }
    ];
    this.thorns = [
      { x: 5880, y: -355, w: 68, h: 25 },
      { x: 11260, y: -845, w: 68, h: 25 }
    ];
    this.sporeDefs = [
      { x: 5070, y: -270, radius: 22 }
    ];
    this.secretDefs = [
      { x: 3105, y: 80 },    // Secret #1: High above Zone II Pogo Abyss
      { x: 10745, y: -1062 } // Secret #2: High above Zone V Flame Chimney
    ];
    this.elementCoreDefs = [
      { x: 7690, y: -386, element: 'fire' }, // Zone IV Ceremonial Fire Core
      { x: 7540, y: -522, element: 'wind' }  // Optional Wind Core on side perch
    ];
    this.enemyDefs = [
      { kind: 'walker', x: 1890, y: 444, range: 48, hp: 1 },
      { kind: 'wing', x: 6870, y: -425, range: 70, hp: 1 },
      { kind: 'emberDummy', x: 9070, y: -474, range: 36, hp: 8 },
      { kind: 'wing', x: 10400, y: -560, range: 75, hp: 2 },
      { kind: 'boss', x: 12680, y: -862, range: 90, hp: 12 }
    ];
    this.orbDefs = [
      { x: 2150, y: 355 },
      { x: 2330, y: 295 }
    ];

    // Breakable Thin Spirit Crystals ('thin'), Heavy Seal Doors ('heavy'), & Fire-only Ash Seals ('ash')
    this.crystalDefs = [
      // Zone I: 3-hit combo barrier + overhead upward-cut bonus crystal
      { x: 1290, y: 375, w: 26, h: 110, kind: 'thin' },
      { x: 1410, y: 350, w: 26, h: 65, kind: 'thin' },
      // Zone II: Aerial Pogo crystal + Claw shaft crystals + summit barrier
      { x: 3100, y: 210, w: 24, h: 80, kind: 'thin' },
      { x: 4168, y: 40, w: 26, h: 86, kind: 'thin' },
      { x: 4378, y: -250, w: 26, h: 86, kind: 'thin' },
      { x: 4720, y: -440, w: 26, h: 110, kind: 'thin' },
      // Zone III: Spin crystal cluster + Heavy Seal Door #1
      { x: 6470, y: -435, w: 24, h: 105, kind: 'thin' },
      { x: 6530, y: -505, w: 24, h: 78, kind: 'thin' },
      { x: 6590, y: -435, w: 24, h: 105, kind: 'thin' },
      { x: 6650, y: -415, w: 24, h: 85, kind: 'thin' },
      { x: 7140, y: -480, w: 40, h: 150, kind: 'heavy' },
      // Zone IV: Fire-only Ash Seal #1 + piercing target crystal behind it
      { x: 8780, y: -600, w: 40, h: 150, kind: 'ash' },
      { x: 8890, y: -555, w: 26, h: 105, kind: 'thin' },
      // Zone V: Overhead Flame Chimney Ash Seal (seals full 166px shaft) + Final Ash Seal #2 before Summit Boss
      { x: 10884, y: -740, w: 166, h: 28, kind: 'ash' },
      { x: 11890, y: -970, w: 40, h: 150, kind: 'ash' }
    ];

    // Elastic Pogo Spirit Cores (refresh Dash + Double Jump + Flame Wings fuel) — 6 total
    this.pogoOrbDefs = [
      // Zone II: Ascending 4-core Pogo Abyss (spacing 210-225px)
      { x: 2770, y: 420 },
      { x: 2990, y: 375 },
      { x: 3210, y: 330 },
      { x: 3435, y: 285 },
      // Zone V: Mid-flight Ember Canyon fuel-refill Pogo Cores
      { x: 9800, y: -490 },
      { x: 10490, y: -500 }
    ];

    // Light Checkpoints at every zone entrance (CP0..CP6)
    this.checkpointDefs = [
      { id: 0, x: 80, y: 520, active: true },
      { id: 1, x: 2470, y: 460, active: false },
      { id: 2, x: 3760, y: 300, active: false },
      { id: 3, x: 5330, y: -330, active: false },
      { id: 4, x: 7340, y: -330, active: false },
      { id: 5, x: 9280, y: -450, active: false },
      { id: 6, x: 12080, y: -820, active: false }
    ];

    // Towering Golden Spirit Tree Sanctuary at Zone VI Summit
    this.goal = {
      x: 12960,
      y: -940,
      w: 62,
      h: 120
    };

    // Minimal diegetic stone rune hints embedded into the cavern background
    this.hints = [
      { x: 240, y: 445, key: 'A · D', label: '0.6s KOŞ → 4 AYAK' },
      { x: 660, y: 445, key: 'SPACE × 2', label: 'ZIPLA · ÇİFT ZIPLA' },
      { x: 1200, y: 415, key: 'SOL TIK / W+TIK', label: "3'LÜ KOMBO · YUKARI KES" },
      { x: 1840, y: 385, key: 'SOL TIK · SHIFT', label: 'NÖBETÇİ · YATAY DASH' },
      { x: 2130, y: 290, key: 'E BASILI TUT → BIRAK', label: 'BASH · YUKARI FIRLA', skill: 'bash' },
      { x: 2510, y: 390, key: 'HAVADA SOL TIK / S+TIK', label: 'POGO SEK · HAK YENİLE', skill: 'pogo' },
      { x: 3980, y: 225, key: 'DUVAR + SPACE', label: 'PENÇE TIRMANIŞI' },
      { x: 4955, y: -595, key: 'HAVA AKIMI', label: 'YÜKSEL · KÖPRÜYE GEÇ' },
      { x: 5070, y: -215, key: 'SPORUN ÜSTÜNE İN', label: 'YÜKSEĞE SEK', skill: 'spore' },
      { x: 6385, y: -405, key: 'SOL TIK BASILI', label: 'DÖNEN DİKENLİ KUYRUK', skill: 'spin' },
      { x: 7010, y: -405, key: 'SAĞ TIK BASILI', label: 'GREAT SLASH · MÜHRÜ KIR', skill: 'heavy' },
      { x: 7690, y: -460, key: 'ALEV ÇEKİRDEĞİ', label: 'DOKUN · KATON & KANATLAR' },
      { x: 8180, y: -425, key: 'SPACE / W BASILI', label: 'ALEV KANATLARI · UÇ' },
      { x: 8620, y: -525, key: 'SAĞ TIK BASILI (ALEV)', label: 'KATON ATEŞ TOPU · KÜL MÜHRÜ' },
      { x: 10780, y: -570, key: 'W + SAĞ TIK · KANAT', label: 'YUKARI KATON · ALEV BACASI' },
      { x: 12240, y: -900, key: 'ZİRVE BEKÇİSİ', label: 'KATON & KESİKLERLE YEN' }
    ];

    this.platforms = [];
    this.crystals = [];
    this.pogoOrbs = [];
    this.spores = [];
    this.orbs = [];
    this.elementCores = [];
    this.checkpoints = [];
    this.totalCrystals = this.crystalDefs.length;
    this.crystalsBroken = 0;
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
    for (i = 0; i < this.sporeDefs.length; i++) {
      var sp = this.sporeDefs[i];
      this.spores.push({ x: sp.x, y: sp.y, radius: sp.radius, cooldown: 0, squash: 0, phase: i * 1.5 });
    }
    this.orbs = [];
    for (i = 0; i < this.orbDefs.length; i++) {
      var orb = this.orbDefs[i];
      this.orbs.push({ id: i, x: orb.x, y: orb.y, homeX: orb.x, homeY: orb.y,
        radius: 18, state: 'ready', timer: 0, vx: 0, vy: 0, phase: i * 1.5 });
    }
    this.secrets = this.secretDefs.map(function (point) {
      return { x: point.x, y: point.y, found: false };
    });
    this.elementCores = this.elementCoreDefs.map(function (core, idx) {
      return {
        id: idx, x: core.x, y: core.y, element: core.element,
        radius: 20, state: 'ready', timer: 0, phase: idx * 1.7
      };
    });
    this.resetEncounters();
    this.learnedHints = {};
    for (i = 0; i < this.hints.length; i++) this.hints[i].opacity = 1;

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

    this.activeCheckpoint = { id: 0, x: this.spawn.x, y: this.spawn.y };
  };

  Level.prototype.resetOrbs = function () {
    var i;
    for (i = 0; i < this.orbs.length; i++) {
      var orb = this.orbs[i];
      orb.x = orb.homeX;
      orb.y = orb.homeY;
      orb.vx = orb.vy = orb.timer = 0;
      orb.state = 'ready';
    }
    for (i = 0; i < this.spores.length; i++) {
      this.spores[i].cooldown = 0;
      this.spores[i].squash = 0;
    }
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

  Level.prototype.cutHitsCircle = cutHitsCircle;

  Level.prototype.checkAttackHits = function (player, camera, particles, callbacks) {
    var atk = player.activeAttack;
    if (!atk) return;

    var i;
    var span = atk.halfSpan || 0;
    var spanY = atk.halfSpanY || 0;
    // 1. Check Thin Spirit Crystals & Heavy Seal Doors
    for (i = 0; i < this.crystals.length; i++) {
      var cr = this.crystals[i];
      if (cr.broken) continue;
      if (!circleIntersectsRect(atk.cx, atk.cy, atk.radius, cr.x - span, cr.y - spanY, cr.w + 2 * span, cr.h + 2 * spanY)) continue;
      if (cr.lastHitAttackId === atk.id && cr.lastHitPulse === player.attackHitPulse) continue;

      cr.lastHitAttackId = atk.id;
      cr.lastHitPulse = player.attackHitPulse;

      var cx = cr.x + cr.w * 0.5;
      var cy = cr.y + cr.h * 0.5;

      if (cr.kind === 'thin' || atk.type === 'heavy' || atk.type === 'spin') {
        this.learnedHints[atk.kind] = true;
      }
      if (cr.kind === 'thin') {
        cr.broken = true;
        cr.solid = false;
        this.crystalsBroken++;
        if (particles) {
          particles.spawnBurst(cx, cy, 8, 90, 260, player.element === 'fire' ? '#ffd166' : '#ffffff', 1.6, 3.2, 0.16, 0.35);
        }
        player.onAttackHit(cr, atk.type, camera, particles, callbacks);
        if (callbacks && callbacks.onCrystalBreak) callbacks.onCrystalBreak(false);
      } else if (cr.kind === 'ash') {
        // Ash/Ember Seal melts ONLY under fire attacks!
        if (player.element === 'fire') {
          cr.broken = true;
          cr.solid = false;
          this.crystalsBroken++;
          if (particles) {
            particles.spawnRing(cx, cy, 10, 74, 0.32, '#ff8a2b', 3.0);
            particles.spawnBurst(cx, cy, 18, 110, 320, '#ffd166', 2.0, 4.2, 0.2, 0.45);
          }
          player.onAttackHit(cr, 'heavy', camera, particles, callbacks);
          if (callbacks && callbacks.onCrystalBreak) callbacks.onCrystalBreak(true);
        } else {
          cr.deflectTimer = 0.30;
          player.vx = -atk.dir * 185;
          if (particles) {
            particles.spawnCutSparks(cx - atk.dir * 14, atk.cy, -atk.dir, 0, false);
          }
          if (camera) camera.shake(2.2, 0.07);
          if (callbacks && callbacks.onSealDeflect) callbacks.onSealDeflect();
        }
      } else {
        // Heavy Seal Door requires charged Heavy Blast OR Whirlwind Spin
        if (atk.type === 'heavy' || atk.type === 'spin') {
          cr.broken = true;
          cr.solid = false;
          this.crystalsBroken++;
          player.onAttackHit(cr, 'heavy', camera, particles, callbacks);
          if (callbacks && callbacks.onCrystalBreak) callbacks.onCrystalBreak(true);
        } else {
          // Light attack deflects with purple-gold sparks signaling heavier skill needed
          cr.deflectTimer = 0.30;
          player.vx = -atk.dir * 185;
          if (particles) {
            particles.spawnCutSparks(cx - atk.dir * 14, atk.cy, -atk.dir, 0, false);
          }
          if (camera) camera.shake(2.2, 0.07);
          if (callbacks && callbacks.onSealDeflect) callbacks.onSealDeflect();
        }
      }
    }

    // Green pogo cores respond to airborne auto-pogo, downward pogo, and downward Great Slash.
    var auto = player.autoPogo && atk.kind === 'air' && !player.onGround;
    var downHeavy = atk.kind === 'heavy' && atk.aimY > 0 && !player.onGround;
    if (!auto && !downHeavy && atk.type !== 'pogo') return;
    var center = player.getCenter();
    for (i = 0; i < this.pogoOrbs.length; i++) {
      var po = this.pogoOrbs[i];
      if (po.state !== 'ready') continue;
      var hit = cutHitsCircle(atk, po.x, po.y, po.radius + 14);
      if (auto && !hit) {
        hit = Math.hypot(center.x - po.x, center.y + 28 - po.y) <= atk.radius + po.radius + 14;
      }
      if (!hit && Math.hypot(center.x - po.x, player.y + player.h - po.y) > po.radius + 26) continue;
      player.autoPogo = false;
      po.state = 'recharging';
      po.timer = 0;
      po.pulse = 1.0;
      if (particles) {
        particles.spawnBubblePop(po.x, po.y, '#7cfaff');
      }
      player.onAttackHit(po, 'pogo', camera, particles, callbacks);
      if (callbacks && callbacks.onPogoOrb) callbacks.onPogoOrb();
      break;
    }
  };

  Level.prototype.checkElementCores = function (player, camera, particles, callbacks) {
    if (!this.elementCores || !this.elementCores.length) return;
    var c = player.getCenter();
    for (var i = 0; i < this.elementCores.length; i++) {
      var core = this.elementCores[i];
      if (core.state !== 'ready' || player.element === core.element) continue;
      if (Math.hypot(c.x - core.x, c.y - core.y) <= core.radius + 16) {
        core.state = 'recharging';
        core.timer = 0;
        player.setElement(core.element);
        if (particles) {
          var isFire = core.element === 'fire';
          particles.spawnRing(core.x, core.y, 10, 96, 0.38, isFire ? '#ff8a2b' : '#7cfaff', 3.4);
          particles.spawnRing(core.x, core.y, 6, 58, 0.26, isFire ? '#fff6d6' : '#ffffff', 2.2);
          particles.spawnBurst(core.x, core.y, 24, 90, 320, isFire ? '#ffd166' : '#9ff6ff', 2.0, 4.5, 0.24, 0.52);
          if (isFire) {
            particles.spawnBurst(core.x, core.y, 14, 140, 360, '#ff4818', 2.2, 4.2, 0.2, 0.44);
          }
        }
        if (camera) camera.shake(5.2, 0.16);
        if (callbacks && callbacks.onHitstop) callbacks.onHitstop(0.055);
        if (callbacks && callbacks.onElementAbsorb) callbacks.onElementAbsorb(core.element);
      }
    }
  };

  Level.prototype.update = function (dt, time, particles, callbacks, player) {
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

    for (i = 0; i < this.hints.length; i++) {
      var hint = this.hints[i];
      if (hint.skill && this.learnedHints[hint.skill]) hint.opacity = Math.max(0, hint.opacity - dt * 1.8);
    }

    for (i = 0; i < this.spores.length; i++) {
      var sp = this.spores[i];
      sp.cooldown = Math.max(0, sp.cooldown - dt);
      sp.squash = Math.max(0, sp.squash - dt * 5);
    }

    for (i = 0; i < this.elementCores.length; i++) {
      var ec = this.elementCores[i];
      if (ec.state === 'recharging') {
        ec.timer += dt;
        if (ec.timer >= 2.2) {
          ec.state = 'ready';
          ec.timer = 0;
        }
      }
    }

    for (i = 0; i < this.orbs.length; i++) {
      var orb = this.orbs[i];
      if (orb.state === 'ready') continue;
      orb.timer += dt;
      if (orb.state === 'recoil') {
        orb.x += orb.vx * dt;
        orb.y += orb.vy * dt;
        if (orb.timer >= 0.24) {
          orb.state = 'cooldown';
          orb.timer = 0;
        }
      } else if (orb.timer >= cfg.BASH_ORB_RESPAWN_TIME) {
        orb.x = orb.homeX;
        orb.y = orb.homeY;
        orb.state = 'ready';
        orb.timer = 0;
      }
    }

    // Crumbling platforms shake, disappear, then recover when clear.
    for (i = 0; i < this.platforms.length; i++) {
      var p = this.platforms[i];
      if (!p.crumble) continue;
      if (p.crumbleState === 'shaking') {
        p.crumbleTimer += dt;
        p.shakeX = Math.sin(time * 90) * 2.5;
        p.shakeY = Math.cos(time * 75) * 1.5;
        if (p.crumbleTimer >= cfg.CRUMBLE_SHAKE_TIME) {
          p.crumbleState = 'broken';
          p.crumbleTimer = 0;
          p.solid = false;
          p.shakeX = p.shakeY = 0;
          if (callbacks && callbacks.onCrumbleBreak) callbacks.onCrumbleBreak();
        }
      } else if (p.crumbleState === 'broken') {
        p.crumbleTimer += dt;
        var occupied = player && player.x < p.x + p.w && player.x + player.w > p.x &&
          player.y < p.y + p.h && player.y + player.h > p.y;
        if (p.crumbleTimer >= cfg.CRUMBLE_RESPAWN_TIME && !occupied) {
          p.crumbleState = 'intact';
          p.crumbleTimer = 0;
          p.solid = true;
        }
      }
    }
  };

  window.Game.Level = Level;
})();
