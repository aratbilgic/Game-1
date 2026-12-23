(function () {
  window.Game = window.Game || {};

  // Toggle between new multi-jointed procedural spirit (true) and legacy PNG sprite sheets (false)
  var USE_PROCEDURAL_SPIRIT = true;
  window.Game.USE_PROCEDURAL_SPIRIT = USE_PROCEDURAL_SPIRIT;

  // Analytical 2-bone Inverse Kinematics solver (in local character space)
  function solveIK2D(ax, ay, tx, ty, l1, l2, bendSign) {
    var dx = tx - ax;
    var dy = ty - ay;
    var dist = Math.sqrt(dx * dx + dy * dy);
    var minD = Math.abs(l1 - l2) + 0.4;
    var maxD = l1 + l2 - 0.15;
    if (dist < 0.001) {
      dx = 0;
      dy = 1;
      dist = 0.001;
    }
    var d = clamp(dist, minD, maxD);
    var nx = dx / dist;
    var ny = dy / dist;
    var along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    var h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    // Perpendicular: for downward limb (0,1), (ny,-nx) points toward +X (forward)
    var px = ny * bendSign;
    var py = -nx * bendSign;
    return {
      jx: ax + nx * along + px * h,
      jy: ay + ny * along + py * h,
      ex: ax + nx * d,
      ey: ay + ny * d
    };
  }

  // Deterministic PRNG for stable procedural rock/flora/parallax details
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function lerpRgb(c1, c2, t) {
    var r = Math.round(lerp(c1[0], c2[0], t));
    var g = Math.round(lerp(c1[1], c2[1], t));
    var b = Math.round(lerp(c1[2], c2[2], t));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  function Renderer(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = 1;

    // Visual-only state (does not touch game physics)
    this._lastTime = 0;
    this._realTime = 0;
    this._cape = []; // Voluminous luminous neck scarf (10 nodes)
    this._capeCount = 10;
    this._tail = []; // Physics glowing spirit tail (8 nodes)
    this._tailCount = 8;
    this._orbFocus = {};
    this._runDustTimer = 0;
    this._bashBlend = 0;
    this._ambientDust = [];
    this._speedLines = [];
    this._platformCache = null;

    // Procedural character animation state (with smooth dt pose blending)
    this._anim = {
      state: 'idle',
      runPhase: 0,
      prevFootSide: 0,
      lean: 0,
      spineBend: 0,
      earLag: 0,
      crouch: 0,
      frontFootX: 4.5,
      frontFootY: 0,
      backFootX: -4.5,
      backFootY: 0,
      landTimer: 0,
      landIntensity: 0,
      skidTimer: 0,
      prevOnGround: false,
      prevVy: 0,
      prevFacing: 1,
      blinkTimer: 2.4,
      blinkClosed: 0,
      earTwitchTimer: 4.0,
      earTwitch: 0,
      footSparks: []
    };

    // Luminous fading ribbon trail behind cloak hem (high speed / dash / bash)
    this._ribbon = [];
    this._ribbonSampleTimer = 0;

    // 4-Biome smooth visual blend & Hollow Knight-style biome banner
    this._biomeWeights = [1, 0, 0, 0];
    this._bannerName = '';
    this._bannerSub = '';
    this._bannerTimer = 0;
    this._bannerDur = 3.2;

    // Player 6x6 sprite sheets (idle, run, jump) with cache-busting ?v=4
    this._sprites = {
      idle: this._loadImage('assets/player/idle.png?v=4'),
      run: this._loadImage('assets/player/run.png?v=4'),
      jump: this._loadImage('assets/player/jump.png?v=4')
    };
    this._farCave = this._loadImage('assets/bg_far_cave.png');
    this._enemyAtlas = this._loadImage('assets/enemy_geodes.png');
    this._midCave = this._loadImage('assets/bg_mid_silhouettes.png');
    this._stonePattern = null;
    var self = this;
    this._loadImage('assets/tex_stone_crystal.png', function (img) {
      var pattern = self.ctx.createPattern(img, 'repeat');
      if (!pattern || !pattern.setTransform || !window.DOMMatrix) return;
      pattern.setTransform(new DOMMatrix().scale(0.4));
      self._stonePattern = pattern;
    });
    this._spriteAnim = {
      state: 'idle',
      frame: 0,
      prevState: 'idle',
      prevFrame: 0,
      blend: 0,
      blendDur: 0.08, // 80ms smooth crossfade between idle / run / jump
      timer: 0,
      cols: 6,
      rows: 6,
      totalFrames: 36
    };

    // Ori-style procedural juice (spring squash & stretch, forward run lean/crouch, wing & tail energy ribbons)
    this._juice = {
      sx: 1,
      sy: 1,
      vsx: 0,
      vsy: 0,
      tilt: 0,
      runCrouch: 0,
      auraBoost: 0,
      prevOnGround: true,
      prevVy: 0,
      ghostTimer: 0,
      moteTimer: 0,
      trailTimer: 0,
      ghosts: [],
      motes: [],
      wingTrail: [],
      tailTrail: [],
      // Wall cling / climb / slide pose state
      wallBlend: 0,
      wallSide: 1,
      flipX: 1,
      prevClinging: false,
      wallClimbing: false,
      wallFxTimer: 0,
      climbPhase: 0,
      wallSx: 1,
      wallSy: 1,
      drawAx: 0,
      drawAy: 0,
      drawAngle: 0
    };

    // Multi-jointed Verlet + 4-paw IK procedural spirit state (active when USE_PROCEDURAL_SPIRIT = true)
    this._spirit = {
      initialized: false,
      state: 'idle',
      prevState: 'idle',
      quadBlend: 0,      // 0.0 = upright bipedal, 1.0 = full quadruped gallop sprint
      flipX: 1,
      bodyAngle: 0,
      anchorX: 0,
      anchorY: 0,
      sx: 1,
      sy: 1,
      vsx: 0,
      vsy: 0,
      spineArch: 0,
      headTilt: 0,
      lookX: 1,
      lookY: 0,
      runPhase: 0,
      prevRunStep: 0,
      climbPhase: 0,
      skidTimer: 0,
      landTimer: 0,
      landPower: 0,
      blinkTimer: 2.4,
      blinkClosed: 0,
      earTwitchTimer: 3.6,
      earTwitch: 0,
      // Attack / Slash combo visual state
      lastAttackId: 0,
      slashes: [],
      heavyWaves: [],
      chargeMotes: [],
      chargeMoteTimer: 0,
      airSpinAngle: 0,
      // Wall cling / climb / slide
      wallBlend: 0,
      wallSide: 1,
      wallClimbing: false,
      wallFxTimer: 0,
      prevClinging: false,
      // 360-degree acrobatic somersault (wall-jump / double-jump / spore)
      flipActive: false,
      flipTime: 0,
      flipDur: 0.36,
      flipDir: 1,
      flipAngle: 0,
      flipRing: null,
      flipArc: [],
      prevWallCtrlTimer: 99,
      prevOnGround: true,
      prevVy: 0,
      // Smoothly blended local skeleton & 4 paw targets
      hipX: -4, hipY: -14,
      chestX: 2, chestY: -21,
      headX: 4, headY: -30,
      flX: 8, flY: -2,   // front-near paw
      frX: 5, frY: -4,   // front-far paw
      blX: -6, blY: 0,   // back-near paw
      brX: -1, brY: 0,   // back-far paw
      // Verlet physics chains (world space)
      earFront: [],      // 6 nodes
      earBack: [],       // 6 nodes
      tail: [],          // 7 nodes
      // Procedural energy afterimages (Dash / Bash / Flip)
      ghosts: [],
      ghostTimer: 0
    };

    // 2x oversampled offscreen buffer for unified seamless spirit silhouette (covers 128x128 world px)
    this._spiritBuf = document.createElement('canvas');
    this._spiritBuf.width = 256;
    this._spiritBuf.height = 256;
    this._spiritCtx = this._spiritBuf.getContext('2d');

    // Living world details
    this._grass = [];
    this._mushrooms = [];
    this._drips = [];
    this._ripples = [];
    this._treeLeaves = [];
    this._fgRocks = [];
    this._initAtmosphere();
    this.resize();
  }

  Renderer.prototype._loadImage = function (src, ready) {
    var img = new Image();
    img._srcPath = src;
    if (ready) img.onload = function () { ready(img); };
    img.onerror = function () {
      console.warn('[Aether Leap] Görsel yüklenemedi:', src);
    };
    img.src = src;
    return img;
  };

  Renderer.prototype.showBiomeBanner = function (name, sub) {
    this._bannerName = name || '';
    this._bannerSub = sub || '';
    this._bannerTimer = this._bannerDur;
  };

  Renderer.prototype.resize = function () {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  };

  Renderer.prototype._initAtmosphere = function () {
    var rand = mulberry32(20261222);
    var i;

    // Distant ruined arches & pillars (parallax layer 1)
    this._farArches = [];
    for (i = 0; i < 18; i++) {
      this._farArches.push({
        x: i * 320 + rand() * 90,
        w: 150 + rand() * 140,
        h: 420 + rand() * 260,
        pillarW: 26 + rand() * 24,
        broken: rand() > 0.55,
        hasGlow: rand() > 0.5
      });
    }

    // Mid-far cavern rock ridges (parallax layer 2)
    this._midRocks = [];
    for (i = 0; i < 24; i++) {
      this._midRocks.push({
        x: i * 240 + rand() * 60,
        w: 180 + rand() * 180,
        h: 220 + rand() * 260,
        peakOffset: 0.28 + rand() * 0.44,
        isCeiling: i % 3 === 0
      });
    }

    // Mid hanging vines / roots (parallax layer 3)
    this._vines = [];
    for (i = 0; i < 34; i++) {
      this._vines.push({
        x: i * 165 + rand() * 90,
        len: 95 + rand() * 210,
        swayAmp: 7 + rand() * 12,
        swaySpeed: 0.7 + rand() * 0.9,
        phase: rand() * Math.PI * 2,
        thickness: 1.4 + rand() * 1.8,
        glowTip: rand() > 0.45,
        nodes: 3 + Math.floor(rand() * 3)
      });
    }

    // Volumetric god rays (diagonal breathing shafts)
    this._godRays = [];
    for (i = 0; i < 7; i++) {
      this._godRays.push({
        x: i * 380 + rand() * 140,
        w: 90 + rand() * 150,
        skew: 160 + rand() * 120,
        alpha: 0.045 + rand() * 0.055,
        speed: 0.35 + rand() * 0.45,
        phase: rand() * Math.PI * 2,
        tint: rand() > 0.3 ? 'cyan' : 'pale'
      });
    }

    // Floating bioluminescent spores / fireflies
    this._spores = [];
    for (i = 0; i < 56; i++) {
      var depth = 0.25 + rand() * 0.95;
      this._spores.push({
        x: rand() * 2000,
        y: rand() * 1200,
        size: (1.2 + rand() * 2.4) * (0.65 + depth * 0.5),
        depth: depth,
        driftX: (rand() - 0.5) * 14,
        driftY: -6 - rand() * 14,
        pulseSpeed: 1.2 + rand() * 2.2,
        phase: rand() * Math.PI * 2,
        hue: rand() > 0.22 ? 'cyan' : 'amber'
      });
    }

    // Speed lines pool for Dash / Bash
    this._speedLines = [];
    for (i = 0; i < 16; i++) {
      this._speedLines.push({
        x: rand(),
        y: rand(),
        len: 70 + rand() * 140,
        alpha: 0.2 + rand() * 0.38,
        speed: 0.7 + rand() * 0.8
      });
    }

    // Foreground parallax framing silhouettes (1.22x speed, only very bottom & top edges)
    this._fgRocks = [];
    for (i = 0; i < 14; i++) {
      this._fgRocks.push({
        x: i * 480 + rand() * 180,
        w: 140 + rand() * 160,
        h: 48 + rand() * 58,
        peak: 0.3 + rand() * 0.4,
        isTop: i % 3 === 0,
        hasVine: rand() > 0.45,
        vineLen: 55 + rand() * 75,
        phase: rand() * Math.PI * 2
      });
    }
  };

  Renderer.prototype._buildPlatformCache = function (platforms) {
    if (this._platformCache && this._platformCache.count === platforms.length) {
      return;
    }

    var entries = [];
    for (var i = 0; i < platforms.length; i++) {
      var p = platforms[i];
      var rand = mulberry32(104729 + i * 7919 + Math.round(p.x) * 13);

      // Subtle organic stone notches along sides/bottom (never shifts walkable top edge)
      var topCracks = [];
      var mossTufts = [];
      var crystals = [];
      var innerFacets = [];
      var bottomJags = [];

      var step;
      for (step = 18; step < p.w - 18; step += 28 + rand() * 48) {
        if (rand() > 0.38) {
          mossTufts.push({
            x: p.x + step,
            w: 14 + rand() * 26,
            drop: 5 + rand() * 11,
            highlight: rand() > 0.4
          });
        }
        if (rand() > 0.72) {
          topCracks.push({
            x: p.x + step,
            len: 10 + rand() * 20,
            dx: (rand() - 0.5) * 10
          });
        }
      }

      // Small glowing crystals on edges and top corners
      var crystalCount = Math.max(1, Math.min(4, Math.floor(p.w / 140)));
      for (var c = 0; c < crystalCount; c++) {
        if (rand() > 0.25) {
          crystals.push({
            x: p.x + 22 + rand() * Math.max(10, p.w - 44),
            y: p.y + (rand() > 0.65 ? p.h : 0),
            hanging: false,
            h: 8 + rand() * 14,
            w: 4 + rand() * 5,
            tilt: (rand() - 0.5) * 0.45,
            phase: rand() * Math.PI * 2
          });
        }
      }
      // Make last crystal hang under tall floating platforms
      if (p.h < 220 && p.w > 180) {
        crystals.push({
          x: p.x + 40 + rand() * (p.w - 80),
          y: p.y + p.h - 2,
          hanging: true,
          h: 10 + rand() * 16,
          w: 5 + rand() * 5,
          tilt: (rand() - 0.5) * 0.3,
          phase: rand() * Math.PI * 2
        });
      }

      // Inner stone facet polygons for carved silhouette depth
      var facetCount = Math.max(2, Math.floor((p.w * p.h) / 28000));
      for (var f = 0; f < Math.min(facetCount, 9); f++) {
        var fx = p.x + 12 + rand() * Math.max(10, p.w - 60);
        var fy = p.y + 12 + rand() * Math.max(10, p.h - 50);
        var fw = 30 + rand() * Math.min(110, p.w * 0.4);
        var fh = 20 + rand() * Math.min(80, p.h * 0.4);
        innerFacets.push({
          x1: fx,
          y1: fy,
          x2: fx + fw * (0.6 + rand() * 0.4),
          y2: fy + fh * 0.15,
          x3: fx + fw,
          y3: fy + fh,
          x4: fx + fw * 0.1,
          y4: fy + fh * (0.7 + rand() * 0.3)
        });
      }

      // Organic stone rock polygon (natural jagged sides + stalactite bottom + hanging roots)
      var leftEdge = [];
      var rightEdge = [];
      var bottomJags = [];
      var hangingRoots = [];
      var strataLines = [];
      var mossCap = [];

      var yStep;
      var sideSteps = Math.max(2, Math.floor(p.h / 34));
      for (yStep = 1; yStep < sideSteps; yStep++) {
        var frac = yStep / sideSteps;
        var sy = p.y + frac * p.h;
        // Keep tall wall-jumpable faces clean (tiny subtle stone texture only)
        var jagAmp = p.h >= 200 ? 2.2 : 7.5;
        leftEdge.push({ x: p.x - rand() * jagAmp, y: sy });
        rightEdge.push({ x: p.x + p.w + rand() * jagAmp, y: sy });
      }

      // Bottom edge with organic stalactite points
      for (step = 0; step <= p.w; step += 22 + rand() * 24) {
        var isEnd = step === 0 || step >= p.w - 10;
        var stalactite = !isEnd && p.h < 260 && rand() > 0.74 ? 14 + rand() * 22 : (rand() - 0.3) * 14;
        bottomJags.push({
          x: p.x + Math.min(step, p.w),
          dy: isEnd ? 0 : stalactite
        });
      }
      if (bottomJags[bottomJags.length - 1].x < p.x + p.w) {
        bottomJags.push({ x: p.x + p.w, dy: 0 });
      }

      // Delicate hanging roots underneath floating platforms
      if (p.h < 250 && p.w > 130) {
        for (step = 26; step < p.w - 26; step += 42 + rand() * 54) {
          if (rand() > 0.42) {
            hangingRoots.push({
              x: p.x + step,
              y: p.y + p.h - 2,
              len: 22 + rand() * 44,
              sway: 3 + rand() * 5,
              phase: rand() * Math.PI * 2
            });
          }
        }
      }

      // Subtle sedimentary / ancient stone strata lines inside rock body
      for (yStep = 24; yStep < p.h - 20; yStep += 26 + rand() * 26) {
        var sx1 = p.x + 10 + rand() * Math.max(8, p.w * 0.25);
        var sx2 = sx1 + Math.min(p.w - 24, 38 + rand() * (p.w * 0.45));
        strataLines.push({
          x1: sx1,
          y1: p.y + yStep,
          x2: Math.min(p.x + p.w - 10, sx2),
          y2: p.y + yStep + (rand() - 0.5) * 6
        });
      }

      // Organic undulating moss cap along walkable top surface
      for (step = 0; step <= p.w; step += 16 + rand() * 14) {
        mossCap.push({
          x: p.x + Math.min(step, p.w),
          drop: 4 + rand() * 9
        });
      }
      if (mossCap[mossCap.length - 1].x < p.x + p.w) {
        mossCap.push({ x: p.x + p.w, drop: 5 });
      }

      // Detect if platform is a tall wall-jumpable surface
      var isTallWall = p.h >= 200;

      entries.push({
        p: p,
        topCracks: topCracks,
        mossTufts: mossTufts,
        crystals: crystals,
        innerFacets: innerFacets,
        leftEdge: leftEdge,
        rightEdge: rightEdge,
        bottomJags: bottomJags,
        hangingRoots: hangingRoots,
        strataLines: strataLines,
        mossCap: mossCap,
        isTallWall: isTallWall
      });
    }

    // Clustered organic fern/grass tufts + tiny bioluminescent cave mushrooms on walkable tops
    this._grass = [];
    this._mushrooms = [];
    var gRand = mulberry32(881231);
    for (i = 0; i < platforms.length; i++) {
      var gp = platforms[i];
      if (gp.w < 80) continue;
      for (var gx = gp.x + 18; gx < gp.x + gp.w - 18; gx += 26 + gRand() * 28) {
        if (gRand() > 0.28) {
          // Cluster of 3-4 varied curved blades radiating from one natural root
          var blades = 3 + Math.floor(gRand() * 2);
          for (var b = 0; b < blades; b++) {
            var spread = ((b / (blades - 1)) - 0.5) * 0.65 + (gRand() - 0.5) * 0.16;
            this._grass.push({
              x: gx + (gRand() - 0.5) * 5,
              y: gp.y,
              h: 9 + gRand() * 13,
              baseAngle: spread,
              angle: spread,
              vel: 0,
              glow: gRand() > 0.62,
              phase: gRand() * Math.PI * 2,
              width: 1.4 + gRand() * 1.1
            });
          }
        }
        // Occasional tiny glowing mushroom pair
        if (gRand() > 0.80) {
          this._mushrooms.push({
            x: gx + 10,
            y: gp.y,
            h: 6 + gRand() * 6,
            capW: 5 + gRand() * 4,
            lean: (gRand() - 0.5) * 4,
            hue: gRand() > 0.35 ? 'teal' : 'amber',
            phase: gRand() * Math.PI * 2
          });
        }
      }
    }

    // Water drips falling from floating platform undersides
    this._drips = [];
    var dRand = mulberry32(55219);
    for (i = 0; i < platforms.length; i++) {
      var dp = platforms[i];
      if (dp.h < 220 && dp.w > 180) {
        var count = Math.min(3, Math.floor(dp.w / 140));
        for (var di = 0; di < count; di++) {
          this._drips.push({
            x: dp.x + 30 + dRand() * (dp.w - 60),
            startY: dp.y + dp.h,
            y: dp.y + dp.h + dRand() * 200,
            vy: 0,
            delay: dRand() * 3.5,
            active: false,
            maxY: Math.min(760, dp.y + dp.h + 260)
          });
        }
      }
    }

    // Spirit Tree falling/drifting glowing leaves
    this._treeLeaves = [];
    var tRand = mulberry32(77319);
    for (i = 0; i < 18; i++) {
      this._treeLeaves.push({
        ox: (tRand() - 0.5) * 140,
        oy: -70 + tRand() * 150,
        phase: tRand() * Math.PI * 2,
        speed: 0.25 + tRand() * 0.35,
        size: 2.2 + tRand() * 2.8,
        drift: 16 + tRand() * 28,
        hue: tRand() > 0.3 ? 'cyan' : 'amber'
      });
    }

    this._platformCache = {
      count: platforms.length,
      entries: entries
    };
  };

  // Sharp neon claw sparks spraying off the paws at wall contact height
  Renderer.prototype._spawnClawSparks = function (player, count, power) {
    var sd = player.wallDir || this._juice.wallSide || 1;
    var wallX = sd > 0 ? player.x + player.w + 1 : player.x - 1;
    for (var i = 0; i < count; i++) {
      var r = Math.random();
      this._ambientDust.push({
        x: wallX,
        y: player.y + player.h * (0.18 + Math.random() * 0.64),
        vx: -sd * (28 + Math.random() * 130) * power,
        vy: (-24 - Math.random() * 120) * power + (Math.random() - 0.5) * 36,
        size: 1.3 + Math.random() * 1.4,
        life: 0,
        dur: 0.16 + Math.random() * 0.16,
        color: r < 0.4 ? 'rgba(255, 255, 255, 0.95)' : r < 0.75 ? 'rgba(150, 255, 250, 0.95)' : 'rgba(80, 245, 230, 0.9)'
      });
    }
  };

  // Shared Ori-style neon spirit ribbon helper (used by both procedural spirit & legacy sprite mode)
  Renderer.prototype._drawSpiritRibbon = function (ctx, pts, outerRgb, coreRgb) {
    if (pts.length < 2) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[i];
      var p1 = pts[i + 1];
      var dx = p1.x - p0.x;
      var dy = p1.y - p0.y;
      if (dx * dx + dy * dy > 140 * 140) continue;

      var ageFade = Math.max(0, 1 - p0.life / p0.dur);
      var posFade = (i + 1) / pts.length;
      var fade = ageFade * ageFade * posFade;
      var w = p0.width * fade;
      if (w < 0.25 || fade < 0.01) continue;

      var mx = (p0.x + p1.x) * 0.5;
      var my = (p0.y + p1.y) * 0.5;
      var prevX = i > 0 ? (pts[i - 1].x + p0.x) * 0.5 : p0.x;
      var prevY = i > 0 ? (pts[i - 1].y + p0.y) * 0.5 : p0.y;

      // Outer neon turquoise / emerald-cyan spirit glow
      ctx.strokeStyle = 'rgba(' + outerRgb + ',' + (fade * 0.48 * p0.energy).toFixed(3) + ')';
      ctx.lineWidth = w * 2.5;
      ctx.beginPath();
      ctx.moveTo(prevX, prevY);
      ctx.quadraticCurveTo(p0.x, p0.y, mx, my);
      ctx.stroke();

      // Crisp luminous white-cyan inner core
      ctx.strokeStyle = 'rgba(' + coreRgb + ',' + (fade * 0.88 * p0.energy).toFixed(3) + ')';
      ctx.lineWidth = Math.max(0.7, w * 0.72);
      ctx.beginPath();
      ctx.moveTo(prevX, prevY);
      ctx.quadraticCurveTo(p0.x, p0.y, mx, my);
      ctx.stroke();
    }
  };

  // Transform a local spirit point (+lx forward, -ly up, ly=0 ground/wall surface) into world space
  Renderer.prototype._spiritToWorld = function (lx, ly) {
    var sp = this._spirit;
    var fx = lx * sp.flipX * sp.sx;
    var fy = (ly + 18) * sp.sy;
    var rx = fx;
    var ry = fy;
    if (sp.flipAngle !== 0) {
      var cf = Math.cos(sp.flipAngle);
      var sf = Math.sin(sp.flipAngle);
      rx = fx * cf - fy * sf;
      ry = fx * sf + fy * cf;
    }
    ry -= 18 * sp.sy;
    var ca = Math.cos(sp.bodyAngle);
    var sa = Math.sin(sp.bodyAngle);
    return {
      x: sp.anchorX + rx * ca - ry * sa,
      y: sp.anchorY + rx * sa + ry * ca
    };
  };

  Renderer.prototype._headPoint = function (x, y) {
    var sp = this._spirit;
    var c = Math.cos(sp.headTilt), s = Math.sin(sp.headTilt);
    return this._spiritToWorld(sp.headX + x * c - y * s, sp.headY + x * s + y * c);
  };

  Renderer.prototype._initSpiritChains = function (earF, earB, tailR, dirX, dirY) {
    var sp = this._spirit;
    var i;
    sp.earFront = [];
    sp.earBack = [];
    sp.tail = [];
    for (i = 0; i < 6; i++) {
      sp.earFront.push({ x: earF.x + dirX * i * 5.2, y: earF.y + dirY * i * 5.2, ox: earF.x + dirX * i * 5.2, oy: earF.y + dirY * i * 5.2 });
      sp.earBack.push({ x: earB.x + dirX * i * 4.8, y: earB.y + dirY * i * 4.8, ox: earB.x + dirX * i * 4.8, oy: earB.y + dirY * i * 4.8 });
    }
    for (i = 0; i < 7; i++) {
      sp.tail.push({ x: tailR.x + dirX * i * 5.4, y: tailR.y - i * 1.4, ox: tailR.x + dirX * i * 5.4, oy: tailR.y - i * 1.4 });
    }
    sp.initialized = true;
  };

  // Real-time Verlet chain solver for ears and multi-segment spirit tail
  Renderer.prototype._stepVerletChain = function (nodes, rootX, rootY, segLen, gravY, windX, windY, dirX, dirY, stiffness, damping, dt) {
    // Previous displacement represents a velocity over the preceding render interval.
    var vdt = Math.min(dt, 1 / 30);
    var stepRatio = vdt / (nodes.lastDt || vdt);
    nodes.lastDt = vdt;
    damping = Math.pow(damping, 60 * vdt) * stepRatio;
    var dt2 = vdt * vdt;
    var i, iter;
    var n = nodes.length;

    nodes[0].x = rootX;
    nodes[0].y = rootY;
    nodes[0].ox = rootX;
    nodes[0].oy = rootY;

    for (i = 1; i < n; i++) {
      var p = nodes[i];
      var vx = (p.x - p.ox) * damping;
      var vy = (p.y - p.oy) * damping;
      p.ox = p.x;
      p.oy = p.y;

      var tFrac = i / (n - 1);
      // Base keeps stronger pose direction; tip stays freer to whip and billow
      var stiff = stiffness * (1.15 - 0.55 * tFrac);
      var ax = windX + dirX * stiff;
      var ay = gravY + windY + dirY * stiff;

      p.x += vx + ax * dt2;
      p.y += vy + ay * dt2;
    }

    // Distance constraints (4 relaxation passes for crisp, zero-stretch length)
    for (iter = 0; iter < 4; iter++) {
      nodes[0].x = rootX;
      nodes[0].y = rootY;
      for (i = 1; i < n; i++) {
        var a = nodes[i - 1];
        var b = nodes[i];
        var dx = b.x - a.x;
        var dy = b.y - a.y;
        var dist = Math.sqrt(dx * dx + dy * dy) || 0.0001;
        var diff = (dist - segLen) / dist;
        if (i === 1) {
          b.x -= dx * diff;
          b.y -= dy * diff;
        } else {
          a.x += dx * diff * 0.35;
          a.y += dy * diff * 0.35;
          b.x -= dx * diff * 0.65;
          b.y -= dy * diff * 0.65;
        }
      }
    }

    // Keep a moving ear from folding through the crown during a fast strike.
    if (nodes === this._spirit.tail) return;
    var length = Math.hypot(dirX, dirY) || 1;
    var ux = dirX / length, uy = dirY / length;
    for (i = 1; i < n; i++) {
      var root = nodes[i - 1], tip = nodes[i];
      var ex = tip.x - root.x, ey = tip.y - root.y;
      var limit = i === 1 ? 0.68 : 0.32;
      var turn = clamp(Math.atan2(ux * ey - uy * ex, ux * ex + uy * ey), -limit, limit);
      var cos = Math.cos(turn), sin = Math.sin(turn);
      var nx = ux * cos - uy * sin;
      uy = ux * sin + uy * cos;
      ux = nx;
      tip.x = root.x + ux * segLen;
      tip.y = root.y + uy * segLen;
    }
  };

  Renderer.prototype._updateProceduralSpirit = function (state, dt) {
    var player = state.player;
    var sp = this._spirit;
    var jc = this._juice;
    var anim = this._anim;
    var i, j;

    var absVx = Math.abs(player.vx);
    var clinging = !!player.wallClinging;

    // 1. Climb vs Slide hysteresis on wall
    if (clinging) {
      if (player.vy < -5) sp.wallClimbing = true;
      else if (player.vy > 12) sp.wallClimbing = false;
    } else {
      sp.wallClimbing = false;
    }

    // 2. Event detection: Landing, Jump, Skid/Turn, Wall Attach/Detach, 360° Flip (Wall-Jump / Air-Jump / Spore)
    var justJumped = !player.onGround && sp.prevOnGround && player.vy < -100;
    var justLanded = player.onGround && !sp.prevOnGround && sp.prevVy > 130;
    var justAttached = clinging && !sp.prevClinging;
    var justDetached = !clinging && sp.prevClinging;

    // Detect Wall-Jump (wallControlTimer reset to 0) OR mid-air jump / double-jump / bounce spore impulse
    var wallJumpTriggered =
      !player.onGround &&
      ((player.wallControlTimer < 0.05 && sp.prevWallCtrlTimer >= 0.05) ||
        (justDetached && player.vy < -320));
    var airJumpTriggered =
      !player.onGround &&
      !sp.prevOnGround &&
      !clinging &&
      player.dashTimer <= 0 &&
      player.bashMomentumTimer <= 0 &&
      player.vy < -360 &&
      sp.prevVy - player.vy > 250;

    if (wallJumpTriggered || airJumpTriggered) {
      sp.flipActive = true;
      sp.flipTime = 0;
      sp.flipDur = 0.36;
      sp.flipDir = Math.abs(player.vx) > 30 ? Math.sign(player.vx) : player.facing;
      sp.flipAngle = 0;
      sp.flipArc.length = 0;
      sp.flipRing = {
        x: player.x + player.w * 0.5,
        y: player.y + player.h * 0.5,
        life: 0,
        dur: 0.34,
        r0: 9,
        r1: 38
      };
      sp.sx = 0.88;
      sp.sy = 1.18;
      sp.vsx = 0;
      sp.vsy = 0;
      jc.auraBoost = 1.0;

      // Crisp neon somersault launch burst
      var fcx = player.x + player.w * 0.5;
      var fcy = player.y + player.h * 0.5;
      for (i = 0; i < 8; i++) {
        var ang = (i / 8) * Math.PI * 2 + Math.random() * 0.4;
        this._ambientDust.push({
          x: fcx + Math.cos(ang) * 8,
          y: fcy + Math.sin(ang) * 8,
          vx: Math.cos(ang) * (55 + Math.random() * 75) + player.vx * 0.12,
          vy: Math.sin(ang) * (55 + Math.random() * 75) + player.vy * 0.08,
          size: 1.6 + Math.random() * 1.6,
          life: 0,
          dur: 0.24 + Math.random() * 0.14,
          color: i % 2 === 0 ? 'rgba(235, 255, 255, 0.92)' : 'rgba(92, 250, 242, 0.88)'
        });
      }
    }

    if (justJumped && !sp.flipActive) {
      sp.sx = 0.80;
      sp.sy = 1.24;
      sp.vsx = 0;
      sp.vsy = 0;
      jc.auraBoost = Math.max(jc.auraBoost, 0.9);
      for (i = 0; i < 6; i++) {
        this._ambientDust.push({
          x: player.x + player.w * 0.5 + (Math.random() - 0.5) * 14,
          y: player.y + player.h - 1,
          vx: (Math.random() - 0.5) * 110,
          vy: -18 - Math.random() * 44,
          size: 1.8 + Math.random() * 2.0,
          life: 0,
          dur: 0.24 + Math.random() * 0.14,
          color: i % 2 === 0 ? 'rgba(220, 253, 255, 0.86)' : 'rgba(110, 248, 240, 0.76)'
        });
      }
    }

    if (justLanded) {
      sp.landPower = clamp(sp.prevVy / 660, 0.35, 1.0);
      sp.landTimer = 0.20;
      sp.sx = 1 + 0.26 * sp.landPower;
      sp.sy = 1 - 0.24 * sp.landPower;
      sp.vsx = 0;
      sp.vsy = 0;
      jc.auraBoost = Math.max(jc.auraBoost, 0.45 * sp.landPower);
      for (i = -1; i <= 1; i += 2) {
        for (j = 0; j < 3; j++) {
          this._ambientDust.push({
            x: player.x + player.w * 0.5 + i * (5 + j * 3),
            y: player.y + player.h - 1,
            vx: i * (45 + sp.landPower * 95 + Math.random() * 30),
            vy: -10 - Math.random() * 32,
            size: 2.0 + Math.random() * 2.0,
            life: 0,
            dur: 0.26 + Math.random() * 0.14,
            color: j === 0 ? 'rgba(225, 252, 255, 0.86)' : 'rgba(110, 245, 238, 0.72)'
          });
        }
      }
    }
    if (sp.landTimer > 0) sp.landTimer = Math.max(0, sp.landTimer - dt);

    // Wall attach / detach squash-stretch & claw sparks
    if (justAttached) {
      sp.sx = 1.12;
      sp.sy = 0.82;
      sp.vsx = 0;
      sp.vsy = 0;
      jc.auraBoost = Math.max(jc.auraBoost, 0.55);
      this._spawnClawSparks(player, 10, 1.0);
    }

    // Skid / Turn detection when sharply reversing while grounded
    if (
      player.onGround &&
      absVx > 115 &&
      Math.sign(player.vx) !== 0 &&
      Math.sign(player.vx) !== player.facing
    ) {
      sp.skidTimer = 0.16;
    } else if (sp.skidTimer > 0) {
      sp.skidTimer = Math.max(0, sp.skidTimer - dt);
    }

    // Advance / cancel 360° somersault
    if (
      player.onGround ||
      clinging ||
      player.dashTimer > 0 ||
      player.bashing ||
      player.bashMomentumTimer > 0.03 ||
      player.attackActive
    ) {
      sp.flipActive = false;
      sp.flipAngle = 0;
    } else if (sp.flipActive) {
      sp.flipTime += dt;
      var fu = clamp(sp.flipTime / sp.flipDur, 0, 1);
      var fEase = 1 - Math.pow(1 - fu, 2.2);
      sp.flipAngle = sp.flipDir * fEase * Math.PI * 2;
      if (fu >= 1) {
        sp.flipActive = false;
        sp.flipAngle = 0;
      }
    }

    // Detect newly triggered spirit slash / skill -> spawn VFX, whip ears/tail opposite, spray sparks
    if (player.activeAttack && player.attackId !== sp.lastAttackId) {
      sp.lastAttackId = player.attackId;
      var atkKind = player.attackKind || 'combo1';
      var atkDir = player.attackDir || player.facing;
      var pcxA = player.x + player.w * 0.5;
      var pcyA = player.y + player.h - 20;

      // Opposite-direction Verlet whip impulse on ears & tail for full-body momentum!
      var whipPower = atkKind === 'heavy' ? 4.4 : atkKind === 'combo3' || atkKind === 'spin' ? 3.6 : 2.5;
      // Verlet stores the prior step's displacement, not a per-second velocity.
      var impulseScale = 60 * (sp.earFront.lastDt || dt);
      var wxImp = -atkDir * whipPower * impulseScale * 0.58;
      var wyImp = (atkKind === 'pogo' ? -whipPower * 0.65 : atkKind === 'uppercut' ? whipPower * 0.55 : -0.6) * impulseScale;
      var wi;
      for (wi = 1; wi < sp.earFront.length; wi++) {
        sp.earFront[wi].ox -= wxImp * (wi / sp.earFront.length);
        sp.earFront[wi].oy -= wyImp * (wi / sp.earFront.length);
      }
      for (wi = 1; wi < sp.earBack.length; wi++) {
        sp.earBack[wi].ox -= wxImp * 0.9 * (wi / sp.earBack.length);
        sp.earBack[wi].oy -= wyImp * 0.9 * (wi / sp.earBack.length);
      }
      for (wi = 1; wi < sp.tail.length; wi++) {
        sp.tail[wi].ox -= wxImp * 1.15 * (wi / sp.tail.length);
        sp.tail[wi].oy -= wyImp * 0.85 * (wi / sp.tail.length);
      }

      if (atkKind === 'heavy') {
        // Advancing Heavy Spirit Blast shockwave crescent
        sp.heavyWaves.push({
          x: pcxA + atkDir * 16,
          y: pcyA - 2,
          dir: atkDir,
          vx: atkDir * 290,
          life: 0,
          dur: 0.36,
          r0: 26,
          r1: 112
        });
        sp.slashes.push({
          kind: 'heavy',
          dir: atkDir,
          ox: atkDir * 16,
          oy: -22,
          life: 0,
          dur: 0.30,
          radius: 78,
          thick: 20
        });
        sp.sx = 1.30;
        sp.sy = 0.76;
        jc.auraBoost = 1.0;
      } else if (atkKind === 'spin') {
        sp.slashes.push({
          kind: 'spin',
          dir: atkDir,
          ox: 0,
          oy: -18,
          life: 0,
          dur: 0.36,
          radius: 56,
          thick: 15
        });
        sp.sx = 1.18;
        sp.sy = 0.88;
        jc.auraBoost = 1.0;
      } else {
        var slDur = atkKind === 'combo3' ? 0.24 : atkKind === 'uppercut' ? 0.23 : atkKind === 'dashStrike' ? 0.20 : atkKind === 'pogo' ? 0.20 : 0.18;
        var slRad = atkKind === 'combo3' ? 54 : atkKind === 'uppercut' ? 44 : atkKind === 'dashStrike' ? 46 : atkKind === 'pogo' ? 38 : atkKind === 'combo2' ? 42 : 40;
        var slThick = atkKind === 'combo3' ? 16 : atkKind === 'dashStrike' ? 14 : 12.5;
        var slOx = atkKind === 'pogo' ? 0 : atkKind === 'combo3' ? atkDir * 8 : atkKind === 'dashStrike' ? atkDir * 18 : atkDir * 8;
        var slOy = atkKind === 'pogo' ? 2 : atkKind === 'uppercut' ? -30 : -20;

        sp.slashes.push({
          kind: atkKind,
          dir: atkDir,
          ox: slOx,
          oy: slOy,
          life: 0,
          dur: slDur,
          radius: slRad,
          thick: slThick
        });
        sp.sx = atkKind === 'combo3' || atkKind === 'dashStrike' ? 1.24 : 1.15;
        sp.sy = atkKind === 'combo3' || atkKind === 'dashStrike' ? 0.82 : 0.89;
        jc.auraBoost = Math.max(jc.auraBoost, atkKind === 'combo3' ? 1.0 : 0.78);
      }

      sp.vsx = 0;
      sp.vsy = 0;

      // Directional neon spark burst
      var sparkCount = atkKind === 'heavy' ? 8 : atkKind === 'combo3' || atkKind === 'spin' ? 6 : 3;
      for (i = 0; i < sparkCount; i++) {
        var spreadAng =
          atkKind === 'spin'
            ? (i / sparkCount) * Math.PI * 2
            : atkKind === 'pogo'
              ? Math.PI * 0.5 + ((i / sparkCount) - 0.5) * 1.4
              : atkKind === 'uppercut'
                ? -Math.PI * 0.35 + ((i / sparkCount) - 0.5) * 1.1
                : ((i / sparkCount) - 0.5) * 1.35;
        var sSpd = (atkKind === 'heavy' ? 190 : atkKind === 'combo3' ? 150 : 100) + Math.random() * 150;
        var sxVel = atkKind === 'spin' || atkKind === 'pogo'
          ? Math.cos(spreadAng) * sSpd
          : Math.cos(spreadAng) * sSpd * atkDir;
        var syVel = Math.sin(spreadAng) * sSpd;
        this._ambientDust.push({
          x: pcxA + (atkKind === 'pogo' ? 0 : atkDir * (12 + Math.random() * 16)),
          y: pcyA + (atkKind === 'pogo' ? 18 : (Math.random() - 0.5) * 18),
          vx: sxVel + player.vx * 0.16,
          vy: syVel - 10,
          size: 1.5 + Math.random() * (atkKind === 'heavy' ? 2.6 : 1.7),
          life: 0,
          dur: 0.20 + Math.random() * 0.18,
          color: i % 3 === 0 ? 'rgba(255, 255, 255, 0.96)' : 'rgba(95, 255, 248, 0.92)'
        });
      }
    }

    // Tick active crescent slashes & advancing heavy shockwaves
    for (j = sp.slashes.length - 1; j >= 0; j--) {
      sp.slashes[j].life += dt;
      if (sp.slashes[j].life >= sp.slashes[j].dur) sp.slashes.splice(j, 1);
    }
    for (j = sp.heavyWaves.length - 1; j >= 0; j--) {
      var hw = sp.heavyWaves[j];
      hw.life += dt;
      hw.x += hw.vx * dt;
      hw.vx *= Math.max(0, 1 - 2.6 * dt);
      if (hw.life >= hw.dur) sp.heavyWaves.splice(j, 1);
    }

    // Spawn radially inward-pulling energy motes while charging Heavy Blast
    if (player.chargingHeavy) {
      sp.chargeMoteTimer -= dt;
      if (sp.chargeMoteTimer <= 0) {
        sp.chargeMoteTimer = player.heavyChargeReady ? 0.022 : 0.036;
        var mAng = Math.random() * Math.PI * 2;
        var mDist = 42 + Math.random() * 26;
        sp.chargeMotes.push({
          ang: mAng,
          dist: mDist,
          speed: 125 + Math.random() * 75,
          size: 1.4 + Math.random() * 1.8,
          ready: player.heavyChargeReady
        });
        if (sp.chargeMotes.length > 26) sp.chargeMotes.shift();
      }
      jc.auraBoost = Math.max(jc.auraBoost, clamp(player.heavyChargeTime / 0.55, 0.2, 1.0));
    }
    for (j = sp.chargeMotes.length - 1; j >= 0; j--) {
      sp.chargeMotes[j].dist -= sp.chargeMotes[j].speed * dt;
      sp.chargeMotes[j].ang += dt * 1.8;
      if (sp.chargeMotes[j].dist <= 4) sp.chargeMotes.splice(j, 1);
    }

    // Full-body spin angle for Combo 3 (360°), Whirlwind Spin (1.5 turns = 540°), & Air slash
    if (player.attackActive) {
      var au = clamp(player.attackTimer / Math.max(0.01, player.attackDuration), 0, 1);
      if (player.attackKind === 'spin') {
        var sEase = 1 - Math.pow(1 - au, 1.85);
        sp.flipAngle = player.attackDir * sEase * Math.PI * 3.0; // 1.5 full rotations!
      } else if (player.attackKind === 'combo3') {
        var c3Ease = 1 - Math.pow(1 - au, 2.2);
        sp.flipAngle = player.attackDir * c3Ease * Math.PI * 2.0; // 360° spinning finisher!
      } else if (player.attackKind === 'air') {
        var airEase = 1 - Math.pow(1 - au, 2.3);
        sp.flipAngle = player.attackDir * airEase * Math.PI * 2.0;
      } else {
        sp.flipAngle = 0;
      }
    } else if (!sp.flipActive) {
      sp.flipAngle = 0;
    }

    if (sp.flipRing) {
      sp.flipRing.life += dt;
      if (sp.flipRing.life >= sp.flipRing.dur) sp.flipRing = null;
    }

    // 3. Determine Primary Animation State
    if (player.bashing) {
      sp.state = 'bashAim';
    } else if (player.bashMomentumTimer > 0.03) {
      sp.state = 'bashLaunch';
    } else if (player.dashTimer > 0) {
      sp.state = 'dash';
    } else if (clinging) {
      sp.state = sp.wallClimbing ? 'wallClimb' : 'wallSlide';
    } else if (player.chargingHeavy) {
      sp.state = 'chargeHeavy';
    } else if (player.attackActive) {
      sp.state = 'attack';
    } else if (sp.flipActive) {
      sp.state = 'flip';
    } else if (!player.onGround) {
      if (player.vy < -130) sp.state = 'jump';
      else if (Math.abs(player.vy) <= 130) sp.state = 'apex';
      else sp.state = 'fall';
    } else if (sp.landTimer > 0.05 && absVx < 210) {
      sp.state = 'land';
    } else if (sp.skidTimer > 0 && absVx > 55) {
      sp.state = 'skid';
    } else if (absVx > 20) {
      sp.state = 'run';
    } else {
      sp.state = 'idle';
    }

    // Speed+time-gated Bipedal (0.0) <-> Quadruped Gallop (1.0) Posture Blend
    // Requires >=82% max speed for >=0.60s continuous sprint (computed with hysteresis in player.js)
    var targetQuad = (player.onGround && sp.state === 'run' && player.quadSprintReady) ? 1 : 0;
    var quadRate = player.attackActive || player.chargingHeavy
      ? 30 // instant yet smooth upright pop to combat stance
      : !player.onGround
        ? 20 // agile spring-open into bipedal jump/air pose
        : targetQuad > sp.quadBlend
          ? 9.5 // ~0.30s graceful forward dive onto all fours once sprint threshold holds
          : 13.0; // smooth upright rise when slowing, turning, or stopping
    sp.quadBlend += (targetQuad - sp.quadBlend) * (1 - Math.exp(-quadRate * dt));
    if (sp.quadBlend < 0.002) sp.quadBlend = 0;
    if (sp.quadBlend > 0.998) sp.quadBlend = 1;

    if (player.dashTimer > 0 || player.bashMomentumTimer > 0.02) {
      jc.auraBoost = 1.0;
    } else {
      jc.auraBoost = Math.max(0, jc.auraBoost - dt * 2.8);
    }

    // 4. Harmonic Spring Squash & Stretch
    var targetSx = 1;
    var targetSy = 1;
    if (sp.state === 'dash' || sp.state === 'bashLaunch') {
      targetSx = 1.28;
      targetSy = 0.78;
    } else if (sp.state === 'bashAim') {
      targetSx = 0.90;
      targetSy = 0.90;
    } else if (sp.state === 'wallClimb') {
      sp.climbPhase += dt * Math.PI * 2 * (3.2 + clamp(-player.vy / 500, 0, 1.4));
      targetSx = 1 + Math.sin(sp.climbPhase) * 0.06;
      targetSy = 1 - Math.sin(sp.climbPhase) * 0.04;
    } else if (sp.state === 'wallSlide') {
      var slT = clamp(player.vy / 135, 0, 1);
      targetSx = 1 + slT * 0.09;
      targetSy = 1 - slT * 0.04;
    } else if (sp.state === 'jump' || sp.state === 'fall' || sp.state === 'apex') {
      var lift = clamp(-player.vy / 680, -1, 1);
      targetSy = 0.98 + Math.max(0, lift) * 0.15 - Math.min(0, lift) * 0.06;
      targetSx = 1.02 - lift * 0.09;
    }

    var kSpring = 360;
    var kDamp = 21;
    sp.vsx += ((targetSx - sp.sx) * kSpring - sp.vsx * kDamp) * dt;
    sp.vsy += ((targetSy - sp.sy) * kSpring - sp.vsy * kDamp) * dt;
    sp.sx = clamp(sp.sx + sp.vsx * dt, 0.70, 1.38);
    sp.sy = clamp(sp.sy + sp.vsy * dt, 0.70, 1.38);

    // 5. Anchor, Mirror & Body Rotation (Ground / Air / Wall / Dash / Bash)
    if (clinging) sp.wallSide = player.wallDir;
    var wbRate = clinging ? 36 : 42;
    sp.wallBlend += ((clinging ? 1 : 0) - sp.wallBlend) * (1 - Math.exp(-wbRate * dt));
    if (sp.wallBlend < 0.003) sp.wallBlend = 0;
    var wb = sp.wallBlend;

    var flipTarget = wb > 0.3 ? sp.wallSide : (player.attackActive ? player.attackDir : player.facing);
    // Mirror immediately; interpolating through zero collapses the silhouette.
    sp.flipX = flipTarget || sp.flipX;

    var groundAx = player.x + player.w * 0.5;
    var groundAy = player.y + player.h;
    var wallAx = sp.wallSide > 0 ? player.x + player.w : player.x;
    var wallAy = player.y + player.h * 0.5 + 3;
    // Energetic shiver while charging Heavy Spirit Blast
    var chShake = player.chargingHeavy
      ? Math.sin(this._realTime * 64) * (1.2 + (player.heavyChargeReady ? 1.4 : clamp(player.heavyChargeTime / 0.55, 0, 1)))
      : 0;
    sp.anchorX = groundAx + (wallAx - groundAx) * wb + chShake;
    sp.anchorY = groundAy + (wallAy - groundAy) * wb;

    var freeAngle = 0;
    if (sp.state === 'bashLaunch') {
      var vAng = Math.atan2(player.vy, player.vx);
      if (sp.flipX < 0) {
        vAng -= Math.PI;
        while (vAng < -Math.PI) vAng += Math.PI * 2;
        while (vAng > Math.PI) vAng -= Math.PI * 2;
      }
      freeAngle = clamp(vAng, -1.35, 1.35);
    } else if (sp.state === 'dash') {
      freeAngle = 0;
    } else if (sp.state === 'attack') {
      var atkP = clamp(player.attackTimer / Math.max(0.01, player.attackDuration), 0, 1);
      var atkWave = Math.sin(atkP * Math.PI);
      var ak = player.attackKind;
      var atkLean =
        ak === 'heavy' ? -0.26
          : ak === 'dashStrike' ? 0.28
            : ak === 'uppercut' ? -0.18
              : ak === 'combo2' ? -0.14
                : ak === 'pogo' ? 0.22
                  : 0.16;
      freeAngle = player.attackDir * atkLean * atkWave;
    } else if (sp.state === 'chargeHeavy') {
      freeAngle = player.facing * 0.16;
    } else if (sp.state === 'run') {
      // Energetic forward-leaning athletic 2-legged run (0.16 rad) deepening into gallop
      freeAngle = clamp(player.vx / 345, -1, 1) * (0.16 + 0.04 * sp.quadBlend);
    } else if (sp.state === 'skid') {
      freeAngle = -Math.sign(player.vx) * 0.24;
    } else if (sp.state === 'jump') {
      freeAngle = clamp(player.vy / 720, -1, 0) * 0.14 * sp.flipX;
    } else if (sp.state === 'fall') {
      freeAngle = clamp(player.vy / 780, 0, 1) * 0.12 * sp.flipX;
    }

    // On both walls: head points UP, belly/paws flush against the wall
    var wallAngle = -sp.wallSide * 1.52;
    var targetBodyAngle = freeAngle + (wallAngle - freeAngle) * wb;
    var angDiff = targetBodyAngle - sp.bodyAngle;
    while (angDiff > Math.PI) angDiff -= Math.PI * 2;
    while (angDiff < -Math.PI) angDiff += Math.PI * 2;
    sp.bodyAngle += angDiff * (1 - Math.exp(-(wb > 0 || sp.state === 'flip' ? 42 : 27) * dt));

    // 6. Compute Local Skeleton & 4-Paw IK Targets per State
    var breath = Math.sin(this._realTime * 3.1);
    var weightShift = Math.sin(this._realTime * 1.55);

    var tHipX, tHipY, tChestX, tChestY, tHeadX, tHeadY;
    var tFlX, tFlY, tFrX, tFrY, tBlX, tBlY, tBrX, tBrY;
    var tArch = 0;
    var tHeadTilt = 0;

    if (sp.state === 'chargeHeavy') {
      // Deep coiled crouch gathering surging spirit energy before Heavy Blast!
      var hcProg = clamp(player.heavyChargeTime / 0.55, 0, 1);
      var hcPulse = Math.sin(this._realTime * (player.heavyChargeReady ? 42 : 22)) * 1.1;
      tHipX = -3.8;
      tHipY = -11.0 + hcProg * 2.2 + hcPulse * 0.5;
      tChestX = 2.8;
      tChestY = -17.2 + hcProg * 2.6 + hcPulse;
      tHeadX = 5.4;
      tHeadY = -24.5 + hcProg * 2.4 + hcPulse;
      tArch = 3.8 + hcProg * 2.2;
      tHeadTilt = 0.20;

      tBlX = -9.0; tBlY = 0;
      tBrX = 6.5;  tBrY = 0;
      tFlX = 9.5;  tFlY = -8.0 + hcPulse;
      tFrX = -6.5; tFrY = -12.0 - hcPulse;
    } else if (sp.state === 'attack') {
      // Coil until the first active frame, then release and settle.
      var ap = clamp(player.attackTimer / Math.max(0.01, player.attackDuration), 0, 1);
      var winding = player.attackId !== sp.lastAttackId;
      var sw = winding ? -0.34 : 1 - 0.8 * Math.pow(Math.max(0, (ap - 0.44) / 0.56), 2);
      var follow = Math.sin(ap * Math.PI);
      var kind = player.attackKind;

      if (kind === 'combo1') {
        // Hit 1: Full-body hip twist + low shoulder drop + horizontal forward lunge slash
        tHipX = -2.2 + sw * 4.5;
        tHipY = -13.8;
        tChestX = 1.0 + sw * 6.5;
        tChestY = -21.2 + follow * 1.4;
        tHeadX = 3.2 + sw * 6.8;
        tHeadY = -29.8 + follow * 1.2;
        tArch = -2.0 + sw * 3.8;
        tHeadTilt = -0.09 * follow;

        tBlX = -9.5; tBlY = 0;
        tBrX = 8.2;  tBrY = 0;
        tFlX = lerp(-12.0, 21.0, clamp(sw, 0, 1));
        tFlY = -20.5 + Math.sin(clamp(sw, 0, 1) * Math.PI) * 3.8;
        tFrX = lerp(9.0, -11.5, clamp(sw, 0, 1));
        tFrY = -18.0;
      } else if (kind === 'combo2') {
        // Hit 2: Deep low coil -> explosive rising reverse diagonal cleave!
        tHipX = -1.2 + sw * 3.2;
        tHipY = lerp(-12.0, -16.2, clamp(sw, 0, 1));
        tChestX = 1.5 + sw * 4.8;
        tChestY = lerp(-19.5, -26.2, clamp(sw, 0, 1));
        tHeadX = 3.5 + sw * 4.5;
        tHeadY = lerp(-28.0, -35.0, clamp(sw, 0, 1));
        tArch = lerp(3.4, -3.5, clamp(sw, 0, 1));
        tHeadTilt = lerp(0.16, -0.18, clamp(sw, 0, 1));

        tBlX = -8.5; tBlY = 0;
        tBrX = 7.5;  tBrY = 0;
        tFlX = lerp(-4.0, 18.5, clamp(sw, 0, 1));
        tFlY = lerp(-9.0, -37.5, clamp(sw, 0, 1));
        tFrX = lerp(10.0, -11.0, clamp(sw, 0, 1));
        tFrY = lerp(-24.0, -12.0, clamp(sw, 0, 1));
      } else if (kind === 'combo3') {
        // Hit 3 (360° Finisher): Tucked spinning body + heroic wide energy cleave
        tHipX = -2.2 + sw * 3.8;
        tHipY = -14.5;
        tChestX = 2.8 + sw * 5.2;
        tChestY = -22.8;
        tHeadX = 5.4 + sw * 5.4;
        tHeadY = -30.5;
        tArch = -3.0 * follow;
        tHeadTilt = -0.12 * follow;

        tBlX = -9.5; tBlY = -2.0;
        tBrX = 9.0;  tBrY = -4.0;
        tFlX = lerp(-11.0, 22.0, clamp(sw, 0, 1));
        tFlY = -21.5;
        tFrX = lerp(8.0, -13.0, clamp(sw, 0, 1));
        tFrY = -24.5;
      } else if (kind === 'uppercut') {
        // Quadruped Sprint -> Leaping sliding uppercut!
        tHipX = -2.5;
        tHipY = -13.5;
        tChestX = 2.5;
        tChestY = -24.8;
        tHeadX = 4.5;
        tHeadY = -34.2;
        tArch = -3.2;
        tHeadTilt = -0.22;

        tBlX = -8.5; tBlY = 3.5;
        tBrX = 5.5;  tBrY = -8.0;
        tFlX = lerp(4.0, 15.5, clamp(sw, 0, 1));
        tFlY = lerp(-10.0, -40.0, clamp(sw, 0, 1));
        tFrX = -9.5; tFrY = -14.0;
      } else if (kind === 'dashStrike') {
        // Dash + Attack -> Stretched piercing forward lance!
        tHipX = -11.5;
        tHipY = -16.5;
        tChestX = 6.5;
        tChestY = -17.5;
        tHeadX = 14.5;
        tHeadY = -19.2;
        tArch = -2.0;
        tHeadTilt = -0.06;

        tBlX = -21.0; tBlY = -14.0;
        tBrX = -17.0; tBrY = -17.0;
        tFlX = 23.0;  tFlY = -17.0;
        tFrX = -10.0; tFrY = -14.5;
      } else if (kind === 'pogo') {
        // Downward Pogo Slash: tucked body overhead, legs drawn up, claw cleaving straight DOWN!
        tHipX = -2.5;
        tHipY = -17.5;
        tChestX = 2.0;
        tChestY = -24.5;
        tHeadX = 4.2;
        tHeadY = -32.2;
        tArch = 3.2;
        tHeadTilt = 0.24;

        tBlX = -6.5; tBlY = -8.5;
        tBrX = 5.5;  tBrY = -10.5;
        tFlX = lerp(12.0, 0.5, clamp(sw, 0, 1));
        tFlY = lerp(-14.0, 6.0, clamp(sw, 0, 1));
        tFrX = -9.0; tFrY = -25.0;
      } else if (kind === 'spin') {
        // 1.5-turn Whirlwind Vortex: compact dynamic spin flare with arms wide!
        tHipX = -1.5;
        tHipY = -15.0;
        tChestX = 1.8;
        tChestY = -23.5;
        tHeadX = 3.6;
        tHeadY = -31.8;
        tArch = 2.6;
        tHeadTilt = 0.08;

        tBlX = -6.5; tBlY = -3.0;
        tBrX = 6.5;  tBrY = -3.5;
        tFlX = 19.5; tFlY = -22.5;
        tFrX = -17.5; tFrY = -21.5;
      } else if (kind === 'heavy') {
        // Heavy Spirit Blast release: dramatic chest-open recoil burst!
        tHipX = -4.0;
        tHipY = -13.5;
        tChestX = -2.5 + sw * 6.5;
        tChestY = -22.0;
        tHeadX = -1.0 + sw * 6.5;
        tHeadY = -30.5;
        tArch = -3.8 * follow;
        tHeadTilt = -0.14 * follow;

        tBlX = -11.5; tBlY = 0;
        tBrX = 8.5;   tBrY = 0;
        tFlX = 20.5;  tFlY = -22.0;
        tFrX = -12.5; tFrY = -24.5;
      } else {
        // Agile mid-air slash
        tHipX = -1.5;
        tHipY = -15.5;
        tChestX = 2.0;
        tChestY = -24.0;
        tHeadX = 4.5;
        tHeadY = -32.0;
        tArch = 3.0 * follow;
        tHeadTilt = 0.08;

        tBlX = -5.5; tBlY = -4.0;
        tBrX = 5.0;  tBrY = -8.5;
        tFlX = lerp(-8.0, 20.0, clamp(sw, 0, 1));
        tFlY = lerp(-30.0, -14.0, clamp(sw, 0, 1));
        tFrX = -9.5; tFrY = -22.0;
      }
    } else if (sp.state === 'run') {
      var speedRatio = clamp(absVx / 345, 0.30, 1.35);
      sp.runPhase += speedRatio * dt * (13.8 + 3.2 * sp.quadBlend);
      var rp = sp.runPhase;
      var qb = sp.quadBlend;

      // --- A) Energetic Forward-Leaning Athletic 2-Legged Run (quadBlend = 0) ---
      var walkBob = (1 - Math.cos(2 * rp)) * 1.1;
      var bHipX = -2.0;
      var bHipY = -14.6 - walkBob * 0.5;
      var bChestX = 3.4;
      var bChestY = -23.0 - walkBob;
      var bHeadX = 5.8 + speedRatio * 1.8;
      var bHeadY = -31.8 - walkBob;
      var bArch = 1.6;

      // Wide vigorous athletic bipedal strides + pumping counter-phase arms!
      var bBlX = Math.sin(rp) * 10.6;
      var bBlY = -Math.max(0, Math.cos(rp)) * 6.4;
      var bBrX = Math.sin(rp + Math.PI) * 10.6;
      var bBrY = -Math.max(0, Math.cos(rp + Math.PI)) * 6.4;

      var bFlX = 4.2 + Math.sin(rp + Math.PI) * 9.8;
      var bFlY = -14.2 - Math.abs(Math.sin(rp + Math.PI)) * 2.8;
      var bFrX = 3.2 + Math.sin(rp) * 9.2;
      var bFrY = -14.6 - Math.abs(Math.sin(rp)) * 2.8;

      // --- B) Predatory 4-Paw Bounding Gallop Pose (quadBlend = 1, after 0.60s @ >=82% speed) ---
      var gallopBounce = Math.sin(rp * 2) * 2.2;
      var spineWave = Math.cos(rp);
      var qHipX = -10.5 - spineWave * 2.4;
      var qHipY = -11.8 + gallopBounce;
      var qChestX = 5.6 + spineWave * 2.4;
      var qChestY = -14.6 - gallopBounce * 0.85;
      var qHeadX = 13.4 + spineWave * 1.6;
      var qHeadY = -19.6 - gallopBounce * 0.7;
      var qArch = -spineWave * 4.8;

      var fp1 = rp;
      var fp2 = rp + 0.65;
      var bp1 = rp + Math.PI;
      var bp2 = rp + Math.PI + 0.65;

      var qFlX = 8.5 + Math.sin(fp1) * 11.0;
      var qFlY = -Math.max(0, Math.cos(fp1)) * 7.2;
      var qFrX = 7.0 + Math.sin(fp2) * 10.0;
      var qFrY = -Math.max(0, Math.cos(fp2)) * 6.5;

      var qBlX = -9.0 + Math.sin(bp1) * 11.0;
      var qBlY = -Math.max(0, Math.cos(bp1)) * 7.2;
      var qBrX = -7.5 + Math.sin(bp2) * 10.0;
      var qBrY = -Math.max(0, Math.cos(bp2)) * 6.5;

      // Smoothly interpolate EVERY joint between Bipedal Walk (0) and Quadruped Gallop (1)
      tHipX = lerp(bHipX, qHipX, qb);
      tHipY = lerp(bHipY, qHipY, qb);
      tChestX = lerp(bChestX, qChestX, qb);
      tChestY = lerp(bChestY, qChestY, qb);
      tHeadX = lerp(bHeadX, qHeadX, qb);
      tHeadY = lerp(bHeadY, qHeadY, qb);
      tArch = lerp(bArch, qArch, qb);
      tHeadTilt = lerp(-0.02, -0.09, qb);

      tFlX = lerp(bFlX, qFlX, qb);
      tFlY = lerp(bFlY, qFlY, qb);
      tFrX = lerp(bFrX, qFrX, qb);
      tFrY = lerp(bFrY, qFrY, qb);
      tBlX = lerp(bBlX, qBlX, qb);
      tBlY = lerp(bBlY, qBlY, qb);
      tBrX = lerp(bBrX, qBrX, qb);
      tBrY = lerp(bBrY, qBrY, qb);

      // Footstep sparks & tiny rings synced with stride contact
      var stepSide = Math.sin(rp) >= 0 ? 1 : -1;
      if (stepSide !== sp.prevRunStep) {
        sp.prevRunStep = stepSide;
        var fsx = player.x + player.w * 0.5 - player.facing * 2;
        var fsy = player.y + player.h;
        anim.footSparks.push({ x: fsx, y: fsy, life: 0, dur: 0.24, r: 2 });
        this._ambientDust.push({
          x: fsx,
          y: fsy - 1,
          vx: -player.facing * (35 + Math.random() * 45),
          vy: -14 - Math.random() * 24,
          size: 1.9 + Math.random() * 1.6,
          life: 0,
          dur: 0.24,
          color: Math.random() > 0.4 ? 'rgba(130, 255, 248, 0.78)' : 'rgba(228, 252, 255, 0.72)'
        });
      }
    } else if (sp.state === 'skid') {
      // Lean backward in bipedal braking pose, feet braced forward, arms thrown out for balance
      tHipX = 0.5;
      tHipY = -12.5;
      tChestX = -4.5;
      tChestY = -21.5;
      tHeadX = -2.0;
      tHeadY = -30.0;
      tArch = -2.8;
      tHeadTilt = 0.14;

      tFlX = 10.5; tFlY = -16.5;
      tFrX = -9.5; tFrY = -19.5;
      tBlX = 7.5;  tBlY = 0;
      tBrX = 1.5;  tBrY = 0;

      if (Math.random() < dt * 32) {
        var skidDir = Math.sign(player.vx) || player.facing;
        this._ambientDust.push({
          x: player.x + player.w * 0.5 + skidDir * 8,
          y: player.y + player.h - 1,
          vx: skidDir * (40 + Math.random() * 55),
          vy: -16 - Math.random() * 28,
          size: 1.8 + Math.random() * 1.4,
          life: 0,
          dur: 0.22 + Math.random() * 0.1,
          color: Math.random() > 0.45 ? 'rgba(145, 255, 248, 0.88)' : 'rgba(240, 255, 255, 0.84)'
        });
      }
    } else if (sp.state === 'land') {
      // Agile spring crouch absorbing impact (light landing stays nimble, hard landing touches front paw)
      var lp = sp.landPower;
      var drop = 5.5 * lp;
      tHipX = -3.8 - 2.8 * lp;
      tHipY = -14.0 + drop;
      tChestX = 2.5 + 1.5 * lp;
      tChestY = -20.0 + drop * 0.9;
      tHeadX = 6.2 + 2.2 * lp;
      tHeadY = -28.0 + drop * 0.85;
      tArch = 2.6 * lp;
      tHeadTilt = 0.12 * lp;

      tFlX = 10.5 + 2.0 * lp; tFlY = lerp(-8.0, 0, lp);
      tFrX = -6.0;            tFrY = -11.0 + drop * 0.6;
      tBlX = -7.5;            tBlY = 0;
      tBrX = 3.5;             tBrY = 0;
    } else if (sp.state === 'flip') {
      // Tight acrobatic tucked curl during 360° somersault
      tHipX = -4.0;
      tHipY = -15.5;
      tChestX = 3.0;
      tChestY = -21.0;
      tHeadX = 5.0;
      tHeadY = -27.0;
      tArch = 5.5;
      tHeadTilt = 0.25;

      tFlX = 7.5;  tFlY = -13.0;
      tFrX = 4.0;  tFrY = -15.0;
      tBlX = -4.5; tBlY = -8.5;
      tBrX = -1.0; tBrY = -10.5;
    } else if (sp.state === 'jump') {
      // Aesthetic BIPEDAL upward leap: upright/slightly tilted torso, one knee tucked, one leg extended, arms open for balance!
      tHipX = -1.5;
      tHipY = -15.0;
      tChestX = 1.8;
      tChestY = -25.2;
      tHeadX = 4.0;
      tHeadY = -34.5;
      tArch = -1.8;
      tHeadTilt = -0.14;

      // Arms open gracefully for balance; one knee raised agilely, trailing leg stretched downward
      tFlX = 11.2; tFlY = -23.5;
      tFrX = -8.5; tFrY = -18.5;
      tBlX = -5.8; tBlY = 4.2;   // trailing leg stretched down
      tBrX = 5.5;  tBrY = -7.8;  // leading knee bent upward
    } else if (sp.state === 'apex') {
      // Brief weightless bipedal suspended float & gentle gather at jump peak
      tHipX = -2.2;
      tHipY = -16.0;
      tChestX = 1.6;
      tChestY = -24.5;
      tHeadX = 4.2;
      tHeadY = -33.0;
      tArch = 2.8;
      tHeadTilt = 0.04;

      tFlX = 10.5; tFlY = -21.5;
      tFrX = -7.5; tFrY = -22.5;
      tBlX = -5.5; tBlY = -5.5;
      tBrX = 4.5;  tBrY = -8.0;
    } else if (sp.state === 'fall') {
      // Upright bipedal descent: legs open ready to land, arms swept upward by rushing air!
      tHipX = -1.8;
      tHipY = -15.5;
      tChestX = 1.8;
      tChestY = -24.8;
      tHeadX = 4.5;
      tHeadY = -33.2;
      tArch = -1.5;
      tHeadTilt = 0.14;

      // Arms billowing up in the wind; legs open & poised downward
      tFlX = 10.5; tFlY = -28.5;
      tFrX = -8.8; tFrY = -27.5;
      tBlX = -5.8; tBlY = -1.8;
      tBrX = 5.2;  tBrY = -3.8;
    } else if (sp.state === 'wallClimb') {
      // Climbing upward along wall: all 4 paws actively reach & pull on ly = 0!
      var cp = sp.climbPhase;
      var reach1 = Math.sin(cp);
      var reach2 = Math.sin(cp + Math.PI);
      tHipX = -8.5;
      tHipY = -10.5 + Math.cos(cp) * 1.2;
      tChestX = 4.5;
      tChestY = -10.5 - Math.cos(cp) * 1.0;
      tHeadX = 12.2;
      tHeadY = -13.8;
      tArch = Math.sin(cp) * 2.4;
      tHeadTilt = -0.10;

      // Diagonal pairs alternate gripping (ly = 0) and reaching (ly = -4.5)
      tFlX = 11.5 + reach1 * 5.0;
      tFlY = -Math.max(0, Math.cos(cp)) * 4.5;
      tFrX = 11.5 + reach2 * 5.0;
      tFrY = -Math.max(0, Math.cos(cp + Math.PI)) * 4.5;

      tBlX = -9.5 + reach2 * 4.8;
      tBlY = -Math.max(0, Math.cos(cp + Math.PI)) * 4.2;
      tBrX = -9.5 + reach1 * 4.8;
      tBrY = -Math.max(0, Math.cos(cp)) * 4.2;
    } else if (sp.state === 'wallSlide') {
      // Tense claw grip sliding down: front claws dug high into wall, rear paws braced firmly
      tHipX = -9.5;
      tHipY = -10.5;
      tChestX = 4.0;
      tChestY = -10.2;
      tHeadX = 11.8;
      tHeadY = -13.5;
      tArch = -1.4;
      tHeadTilt = -0.06;

      tFlX = 14.5; tFlY = 0;
      tFrX = 10.5; tFrY = 0;
      tBlX = -8.5; tBlY = 0;
      tBrX = -12.5; tBrY = 0;
    } else if (sp.state === 'dash' || sp.state === 'bashLaunch') {
      // Sleek stretched energy arrow along travel vector
      tHipX = -11.5;
      tHipY = -16.5;
      tChestX = 5.5;
      tChestY = -17.5;
      tHeadX = 13.5;
      tHeadY = -18.5;
      tArch = -1.5;
      tHeadTilt = -0.05;

      tFlX = 15.0;  tFlY = -13.5;
      tFrX = 10.5;  tFrY = -15.5;
      tBlX = -20.5; tBlY = -14.5;
      tBrX = -17.5; tBrY = -17.5;
    } else if (sp.state === 'bashAim') {
      // Coiled glowing energy gathering pose
      var pulseAim = Math.sin(this._realTime * 16) * 0.8;
      tHipX = -2.5;
      tHipY = -16.5 + pulseAim;
      tChestX = 2.0;
      tChestY = -22.5 + pulseAim;
      tHeadX = 4.5;
      tHeadY = -30.0 + pulseAim;
      tArch = 3.8;
      tHeadTilt = 0.06;

      tFlX = 9.0;  tFlY = -17.5;
      tFrX = -6.0; tFrY = -19.0;
      tBlX = -5.5; tBlY = -7.5;
      tBrX = 4.0;  tBrY = -9.5;
    } else {
      // BIPEDAL IDLE: upright & agile on two legs, gentle S-curved spine, front arms swinging freely!
      tHipX = -1.6 + weightShift * 0.9;
      tHipY = -15.4 + breath * 0.45;
      tChestX = 0.8 + weightShift * 0.6;
      tChestY = -24.6 + breath * 1.05;
      tHeadX = 2.6 + weightShift * 0.45;
      tHeadY = -33.8 + breath * 1.25;
      tArch = 1.6 + breath * 0.5; // gentle S-curve
      tHeadTilt = breath * 0.055 + weightShift * 0.035;

      // Free hanging/poised arms swaying lightly with breath; 2 hind legs planted firmly on ground
      tFlX = 7.4 + weightShift * 0.7; tFlY = -13.8 + breath * 1.2;
      tFrX = -4.2 - weightShift * 0.5; tFrY = -14.2 + breath * 1.0;
      tBlX = -4.6;                     tBlY = 0;
      tBrX = 3.4;                      tBrY = 0;
    }

    // Transfer weight through the shoulders while the feet stay planted.
    var acceleration = (player.vx - (sp.previousSpeed || 0)) / dt;
    sp.previousSpeed = player.vx;
    var drive = player.onGround && !player.attackActive && !player.dashTimer
      ? clamp(acceleration * player.facing / 3000, -1, 1) : 0;
    sp.drive = (sp.drive || 0) + (drive - (sp.drive || 0)) * (1 - Math.exp(-18 * dt));
    var compression = Math.max(0, sp.landTimer || 0) * (sp.landPower || 0) * 14;
    tChestX += sp.drive * 3;
    tHeadX += sp.drive * 4;
    tHeadTilt += sp.drive * 0.12;
    tHipY += compression + Math.abs(sp.drive) * 1.6;
    tChestY += compression;
    tHeadY += compression * 0.7;

    if (sp.impact) {
      sp.impact.age += dt;
      if (sp.impact.age > 0.14) sp.impact = null;
    }
    var recoil = sp.recoil || 0;
    tChestX -= recoil * 2.6;
    tHeadX -= recoil * 3.8;
    tHeadTilt -= recoil * 0.10;
    sp.recoil = recoil * Math.exp(-24 * dt);
    var poseRate = sp.state === 'attack' || sp.state === 'dash' || sp.state === 'bashLaunch'
      ? 64 : clinging || sp.state === 'flip' ? 46 : sp.state === 'idle' ? 19 : 32;
    var poseBlend = 1 - Math.exp(-poseRate * dt);
    sp.hipX += (tHipX - sp.hipX) * poseBlend;
    sp.hipY += (tHipY - sp.hipY) * poseBlend;
    sp.chestX += (tChestX - sp.chestX) * poseBlend;
    sp.chestY += (tChestY - sp.chestY) * poseBlend;
    sp.headX += (tHeadX - sp.headX) * poseBlend;
    sp.headY += (tHeadY - sp.headY) * poseBlend;
    sp.spineArch += (tArch - sp.spineArch) * poseBlend;
    sp.headTilt += (tHeadTilt - sp.headTilt) * poseBlend;

    sp.flX += (tFlX - sp.flX) * poseBlend;
    sp.flY += (tFlY - sp.flY) * poseBlend;
    sp.frX += (tFrX - sp.frX) * poseBlend;
    sp.frY += (tFrY - sp.frY) * poseBlend;
    sp.blX += (tBlX - sp.blX) * poseBlend;
    sp.blY += (tBlY - sp.blY) * poseBlend;
    sp.brX += (tBrX - sp.brX) * poseBlend;
    sp.brY += (tBrY - sp.brY) * poseBlend;

    // 7. Eye gaze & natural blinking + idle ear twitch
    var tLookX = 0.8;
    var tLookY = 0;
    if (player.bashing) {
      var bDx = Math.cos(player.bashAngle);
      var bDy = Math.sin(player.bashAngle);
      tLookX = clamp(bDx * (sp.flipX >= 0 ? 1 : -1), -0.6, 1.1);
      tLookY = clamp(bDy, -0.8, 0.8);
    } else if (clinging) {
      tLookX = 0.9;
      tLookY = -0.2;
    } else if (!player.onGround) {
      tLookX = 0.85;
      tLookY = clamp(player.vy / 650, -0.65, 0.65);
    } else if (absVx > 30) {
      tLookX = 1.0;
      tLookY = -0.05;
    } else {
      tLookX = 0.75 + Math.sin(this._realTime * 0.9) * 0.2;
      tLookY = Math.sin(this._realTime * 0.6) * 0.12;
    }
    var lookSmooth = 1 - Math.exp(-14 * dt);
    sp.lookX += (tLookX - sp.lookX) * lookSmooth;
    sp.lookY += (tLookY - sp.lookY) * lookSmooth;

    sp.blinkTimer -= dt;
    if (sp.blinkTimer <= 0) {
      sp.blinkClosed = 0.12;
      sp.blinkTimer = 2.4 + Math.random() * 3.4;
    }
    if (sp.blinkClosed > 0) sp.blinkClosed = Math.max(0, sp.blinkClosed - dt);

    sp.earTwitchTimer -= dt;
    if (sp.earTwitchTimer <= 0) {
      sp.earTwitch = 0.22;
      sp.earTwitchTimer = 3.0 + Math.random() * 4.2;
    }
    if (sp.earTwitch > 0) sp.earTwitch = Math.max(0, sp.earTwitch - dt);

    // 8. Wall claw & friction sparks
    if (clinging) {
      sp.wallFxTimer -= dt;
      if (sp.wallFxTimer <= 0) {
        if (sp.wallClimbing) {
          sp.wallFxTimer = 0.055;
          this._spawnClawSparks(player, 2, 1.0);
        } else {
          sp.wallFxTimer = 0.045;
          var fsd = player.wallDir;
          var fr = Math.random();
          this._ambientDust.push({
            x: fsd > 0 ? player.x + player.w + 1 : player.x - 1,
            y: player.y + player.h * (0.28 + Math.random() * 0.55),
            vx: -fsd * (8 + Math.random() * 24),
            vy: -(18 + Math.random() * 44) - clamp(player.vy, 0, 200) * 0.2,
            size: 1.1 + Math.random() * 1.3,
            life: 0,
            dur: 0.26 + Math.random() * 0.2,
            color: fr > 0.5 ? 'rgba(205, 236, 248, 0.78)' : 'rgba(120, 255, 240, 0.88)'
          });
        }
      }
    }

    // 9. Update Verlet Ears (2 long spirit ears) & Multi-Segment Tail (7 nodes)
    var earFRoot = this._headPoint(-3.2, -5.4);
    var earBRoot = this._headPoint(1.1, -6.1);
    var tailRoot = this._spiritToWorld(sp.hipX - 4.5, sp.hipY - 0.5);

    var facingSign = sp.flipX >= 0 ? 1 : -1;
    var needSnap = !sp.initialized;
    if (!needSnap && sp.tail.length > 0) {
      var snapDx = tailRoot.x - sp.tail[0].x;
      var snapDy = tailRoot.y - sp.tail[0].y;
      if (snapDx * snapDx + snapDy * snapDy > 160 * 160) needSnap = true;
    }
    if (needSnap) {
      this._initSpiritChains(earFRoot, earBRoot, tailRoot, -facingSign, -0.45);
      jc.wingTrail.length = 0;
      jc.tailTrail.length = 0;
      sp.flipArc.length = 0;
      sp.ghosts.length = 0;
    }

    // Compute world-space rest directions & aerodynamic forces for ears and tail
    var highEnergy = sp.state === 'dash' || sp.state === 'bashLaunch';
    var speedTotal = Math.hypot(player.vx, player.vy);
    var vDirX = speedTotal > 25 ? -player.vx / speedTotal : -facingSign;
    var vDirY = speedTotal > 25 ? -player.vy / speedTotal : 0;

    var breezeX = Math.sin(this._realTime * 2.6) * 45;
    var breezeY = Math.cos(this._realTime * 3.3) * 28;
    var updraftY = player.inUpdraft ? -680 : 0;
    var fallLiftY = !player.onGround && !clinging && player.vy > 80 ? -clamp(player.vy * 1.15, 0, 620) : 0;

    // Ear desired world direction
    var earDirX, earDirY, earStiff, earGrav;
    if (player.chargingHeavy) {
      // Surging spirit energy lifts ears straight skyward!
      earDirX = -facingSign * 0.14;
      earDirY = -0.99;
      earStiff = 1200;
      earGrav = -520;
    } else if (highEnergy) {
      earDirX = vDirX;
      earDirY = vDirY;
      earStiff = 1650;
      earGrav = 0;
    } else if (clinging) {
      // Swept gently back-down away from wall
      earDirX = -sp.wallSide * 0.72;
      earDirY = 0.68;
      earStiff = 460;
      earGrav = 120;
    } else if (sp.state === 'run') {
      earDirX = -facingSign * 0.94;
      earDirY = -0.32 + Math.sin(sp.runPhase * 2) * 0.14;
      earStiff = 520;
      earGrav = 60;
    } else if (sp.state === 'fall') {
      earDirX = -facingSign * 0.55;
      earDirY = -0.84;
      earStiff = 420;
      earGrav = -260;
    } else if (sp.state === 'jump') {
      earDirX = -facingSign * 0.68;
      earDirY = 0.72;
      earStiff = 360;
      earGrav = 220;
    } else {
      // Idle / apex / land / bashAim: lively perked ears sweeping gracefully back-up
      var twitchAng = sp.earTwitch > 0 ? Math.sin(sp.earTwitch * 28) * 0.45 : 0;
      earDirX = -facingSign * (0.64 + twitchAng * 0.3);
      earDirY = -0.76 - twitchAng * 0.25;
      earStiff = 500;
      earGrav = 40;
    }

    var earWindX = breezeX - player.vx * 0.52;
    var earWindY = breezeY + updraftY + fallLiftY - player.vy * 0.28;
    if (sp.state === 'attack') earStiff *= 1.65;
    this._stepVerletChain(sp.earFront, earFRoot.x, earFRoot.y, 5.2, earGrav, earWindX, earWindY, earDirX, earDirY, earStiff, 0.84, dt);
    var earSpread = sp.state === 'idle' || sp.state === 'apex' ? 0.36 : 0.09;
    this._stepVerletChain(sp.earBack, earBRoot.x, earBRoot.y, 4.8, earGrav, earWindX * 0.9, earWindY * 0.9, earDirX + facingSign * earSpread, earDirY - 0.15, earStiff * 0.92, 0.83, dt);

    // Tail desired world direction (7 Verlet nodes)
    var tailDirX, tailDirY, tailStiff, tailGrav;
    if (player.chargingHeavy) {
      // Surging energy lifts tail dramatically upward!
      tailDirX = -facingSign * 0.28;
      tailDirY = -0.96;
      tailStiff = 1150;
      tailGrav = -520;
    } else if (highEnergy) {
      tailDirX = vDirX;
      tailDirY = vDirY;
      tailStiff = 1750;
      tailGrav = 0;
    } else if (clinging) {
      // Freely hanging downward & fluttering gently away from wall
      tailDirX = -sp.wallSide * 0.26 + Math.sin(this._realTime * 4.5) * 0.22;
      tailDirY = 0.96;
      tailStiff = 260;
      tailGrav = 480;
    } else if (sp.state === 'run') {
      tailDirX = -facingSign * 0.98;
      tailDirY = -0.14 + Math.sin(sp.runPhase) * 0.22;
      tailStiff = 460;
      tailGrav = 80;
    } else if (sp.state === 'fall') {
      tailDirX = -facingSign * 0.45;
      tailDirY = -0.90;
      tailStiff = 360;
      tailGrav = -320;
    } else if (sp.state === 'jump') {
      tailDirX = -facingSign * 0.55;
      tailDirY = 0.82;
      tailStiff = 300;
      tailGrav = 260;
    } else {
      // Idle graceful S-curve float
      tailDirX = -facingSign * 0.84;
      tailDirY = -0.48 + Math.sin(this._realTime * 2.35) * 0.36;
      tailStiff = 380;
      tailGrav = 75;
    }

    var tailWaveX = Math.sin(this._realTime * 5.2) * (sp.state === 'idle' ? 70 : 40);
    var tailWaveY = Math.cos(this._realTime * 3.1 - 0.8) * (sp.state === 'idle' ? 68 : 32);
    var tailWindX = breezeX + tailWaveX - player.vx * 0.58;
    var tailWindY = breezeY + tailWaveY + updraftY + fallLiftY - player.vy * 0.34;
    this._stepVerletChain(sp.tail, tailRoot.x, tailRoot.y, 5.4, tailGrav, tailWindX, tailWindY, tailDirX, tailDirY, tailStiff, 0.85, dt);

    // 10. Somersault arc samples during 360° flip
    if (sp.flipActive) {
      var headW = this._spiritToWorld(sp.headX, sp.headY);
      sp.flipArc.push({ x: headW.x, y: headW.y, life: 0, dur: 0.24 });
      if (sp.flipArc.length > 18) sp.flipArc.shift();
    }
    for (j = sp.flipArc.length - 1; j >= 0; j--) {
      sp.flipArc[j].life += dt;
      if (sp.flipArc[j].life >= sp.flipArc[j].dur) sp.flipArc.splice(j, 1);
    }

    // 11. Connect Neon Spirit Energy Ribbons directly to Verlet Ear & Tail tips!
    var earTip = sp.earFront[sp.earFront.length - 1];
    var earMid = sp.earFront[Math.floor(sp.earFront.length * 0.65)];
    var tailTip = sp.tail[sp.tail.length - 1];
    var wingX = (earTip.x + earMid.x) * 0.5;
    var wingY = (earTip.y + earMid.y) * 0.5;
    var tailX = tailTip.x;
    var tailY = tailTip.y;

    var moving = speedTotal > 40 || !player.onGround || highEnergy || sp.flipActive;
    jc.trailTimer -= dt;
    if (moving && jc.trailTimer <= 0) {
      jc.trailTimer = highEnergy ? 0.010 : 0.015;
      var energyLvl = highEnergy ? 1.0 : sp.flipActive ? 0.95 : clamp(speedTotal / 410, 0.42, 0.90);
      var trailDur = highEnergy ? 0.46 : sp.flipActive ? 0.36 : 0.30;

      jc.wingTrail.push({
        x: wingX,
        y: wingY,
        vx: -player.vx * 0.05,
        vy: -8,
        life: 0,
        dur: trailDur,
        width: highEnergy ? 4.8 : 2.9,
        energy: energyLvl
      });
      jc.tailTrail.push({
        x: tailX,
        y: tailY,
        vx: -player.vx * 0.04,
        vy: -5,
        life: 0,
        dur: trailDur * 1.12,
        width: highEnergy ? 5.2 : 3.4,
        energy: energyLvl
      });
      if (jc.wingTrail.length > 28) jc.wingTrail.shift();
      if (jc.tailTrail.length > 28) jc.tailTrail.shift();
    }

    for (j = jc.wingTrail.length - 1; j >= 0; j--) {
      var wp = jc.wingTrail[j];
      wp.life += dt;
      wp.x += wp.vx * dt;
      wp.y += wp.vy * dt;
      if (wp.life >= wp.dur) jc.wingTrail.splice(j, 1);
    }
    for (j = jc.tailTrail.length - 1; j >= 0; j--) {
      var tp = jc.tailTrail[j];
      tp.life += dt;
      tp.x += tp.vx * dt;
      tp.y += tp.vy * dt;
      if (tp.life >= tp.dur) jc.tailTrail.splice(j, 1);
    }

    // Subtle upward-drifting energy sparks when idle, shedding motes while moving
    jc.moteTimer -= dt;
    if (jc.moteTimer <= 0) {
      jc.moteTimer = moving ? 0.052 : 0.18;
      var useTail = Math.random() > 0.45;
      var mx0 = useTail ? tailX : wingX;
      var my0 = useTail ? tailY : wingY;
      jc.motes.push({
        x: mx0 + (Math.random() - 0.5) * 8,
        y: my0 + (Math.random() - 0.5) * 8,
        vx: moving ? -player.vx * 0.09 + (Math.random() - 0.5) * 18 : (Math.random() - 0.5) * 10,
        vy: moving ? -12 - Math.random() * 18 : -16 - Math.random() * 18,
        r: moving ? 1.2 + Math.random() * 1.5 : 1.0 + Math.random() * 1.1,
        life: 0,
        dur: moving ? 0.40 + Math.random() * 0.22 : 0.54 + Math.random() * 0.34,
        cyan: Math.random() > 0.3
      });
      if (jc.motes.length > 22) jc.motes.shift();
    }
    for (j = jc.motes.length - 1; j >= 0; j--) {
      var mt = jc.motes[j];
      mt.life += dt;
      mt.x += mt.vx * dt;
      mt.y += mt.vy * dt;
      mt.vx *= Math.max(0, 1 - 2.6 * dt);
      if (mt.life >= mt.dur) jc.motes.splice(j, 1);
    }

    // 12. Procedural silhouette afterimages during Dash, Bash launch, or 360° Flip
    sp.ghostTimer -= dt;
    if ((highEnergy || sp.flipActive) && sp.ghostTimer <= 0) {
      sp.ghostTimer = highEnergy ? 0.022 : 0.036;
      var ghHead = this._spiritToWorld(sp.headX, sp.headY);
      var ghChest = this._spiritToWorld(sp.chestX, sp.chestY);
      var ghHip = this._spiritToWorld(sp.hipX, sp.hipY);
      sp.ghosts.push({
        hx: ghHead.x, hy: ghHead.y,
        cx: ghChest.x, cy: ghChest.y,
        px: ghHip.x, py: ghHip.y,
        etx: earTip.x, ety: earTip.y,
        ttx: tailTip.x, tty: tailTip.y,
        life: 0,
        dur: highEnergy ? 0.24 : 0.18,
        alpha: highEnergy ? 0.42 : 0.28
      });
      if (sp.ghosts.length > 10) sp.ghosts.shift();
    }
    for (j = sp.ghosts.length - 1; j >= 0; j--) {
      sp.ghosts[j].life += dt;
      if (sp.ghosts[j].life >= sp.ghosts[j].dur) sp.ghosts.splice(j, 1);
    }

    // Tick footstep expanding mini rings
    for (j = anim.footSparks.length - 1; j >= 0; j--) {
      var fs = anim.footSparks[j];
      fs.life += dt;
      if (fs.life >= fs.dur) anim.footSparks.splice(j, 1);
    }

    sp.prevState = sp.state;
    sp.prevClinging = clinging;
    sp.prevOnGround = player.onGround;
    sp.prevVy = player.vy;
    sp.prevWallCtrlTimer = player.wallControlTimer;
  };

  // Draw a tapered multi-node Verlet organic limb (spirit ear or flowing tail)
  Renderer.prototype._drawVerletChain = function (ctx, nodes, baseW, tipW, fillStyle, strokeStyle, innerGlow) {
    var n = nodes.length;
    if (n < 2) return;

    var left = [];
    var right = [];
    var i;
    for (i = 0; i < n; i++) {
      var p = nodes[i];
      var prev = nodes[i > 0 ? i - 1 : i];
      var next = nodes[i < n - 1 ? i + 1 : i];
      var tx = next.x - prev.x;
      var ty = next.y - prev.y;
      var tl = Math.sqrt(tx * tx + ty * ty) || 1;
      var nx = -ty / tl;
      var ny = tx / tl;

      var u = i / (n - 1);
      // Slight organic bulge around 25% length then graceful taper to sharp tip
      var bulge = Math.sin(u * Math.PI) * 0.22;
      var w = (baseW * (1 - u) + tipW * u) * (1 + bulge);
      left.push({ x: p.x + nx * w, y: p.y + ny * w });
      right.push({ x: p.x - nx * w, y: p.y - ny * w });
    }

    ctx.beginPath();
    ctx.moveTo(left[0].x, left[0].y);
    for (i = 1; i < n - 1; i++) {
      ctx.quadraticCurveTo(left[i].x, left[i].y, (left[i].x + left[i + 1].x) * 0.5, (left[i].y + left[i + 1].y) * 0.5);
    }
    ctx.lineTo(nodes[n - 1].x, nodes[n - 1].y);
    for (i = n - 2; i >= 1; i--) {
      ctx.quadraticCurveTo(right[i].x, right[i].y, (right[i].x + right[i - 1].x) * 0.5, (right[i].y + right[i - 1].y) * 0.5);
    }
    ctx.lineTo(right[0].x, right[0].y);
    ctx.closePath();

    ctx.fillStyle = fillStyle;
    ctx.fill();
    if (strokeStyle) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = 1.15;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    if (innerGlow) {
      ctx.save();
      ctx.strokeStyle = innerGlow;
      ctx.lineWidth = Math.max(1.0, baseW * 0.42);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(nodes[0].x, nodes[0].y);
      for (i = 1; i < n - 1; i++) {
        ctx.quadraticCurveTo(nodes[i].x, nodes[i].y, (nodes[i].x + nodes[i + 1].x) * 0.5, (nodes[i].y + nodes[i + 1].y) * 0.5);
      }
      ctx.stroke();
      ctx.restore();
    }
  };

  // Draw a seamless tapered 2-bone IK limb with ZERO outlines or elbow/knee gaps
  // Root starts slightly INSIDE the hip/chest so limbs melt organically into the torso silhouette
  Renderer.prototype._drawSeamlessLimb = function (ctx, root, joint, paw, wRoot, wJoint, wPaw, fillStyle) {
    var d1x = joint.x - root.x;
    var d1y = joint.y - root.y;
    var l1 = Math.sqrt(d1x * d1x + d1y * d1y) || 1;
    var n1x = -d1y / l1;
    var n1y = d1x / l1;

    var d2x = paw.x - joint.x;
    var d2y = paw.y - joint.y;
    var l2 = Math.sqrt(d2x * d2x + d2y * d2y) || 1;
    var n2x = -d2y / l2;
    var n2y = d2x / l2;

    var njx = (n1x + n2x) * 0.5;
    var njy = (n1y + n2y) * 0.5;
    var njl = Math.sqrt(njx * njx + njy * njy) || 1;
    njx /= njl;
    njy /= njl;

    ctx.beginPath();
    ctx.moveTo(root.x + n1x * wRoot, root.y + n1y * wRoot);
    ctx.quadraticCurveTo(joint.x + njx * wJoint, joint.y + njy * wJoint, paw.x + n2x * wPaw, paw.y + n2y * wPaw);
    ctx.arc(paw.x, paw.y, wPaw, Math.atan2(n2y, n2x), Math.atan2(-n2y, -n2x), true);
    ctx.quadraticCurveTo(joint.x - njx * wJoint, joint.y - njy * wJoint, root.x - n1x * wRoot, root.y - n1y * wRoot);
    ctx.arc(root.x, root.y, wRoot, Math.atan2(-n1y, -n1x), Math.atan2(n1y, n1x), true);
    ctx.closePath();

    ctx.fillStyle = fillStyle;
    ctx.fill();
  };

  Renderer.prototype.showImpact = function (x, y, type) {
    this._spirit.impact = { x: x, y: y, age: 0, size: type === 'heavy' ? 29 : 19 };
    this._spirit.recoil = type === 'heavy' ? 1.35 : type === 'pogo' ? 0.35 : 0.85;
  };

  Renderer.prototype._drawProceduralSpirit = function (ctx, player) {
    var sp = this._spirit;
    var jc = this._juice;
    if (!sp.initialized) return;

    var highEnergy =
      sp.state === 'dash' ||
      sp.state === 'bashLaunch' ||
      (player.attackActive && (player.attackKind === 'dashStrike' || player.attackKind === 'spin' || player.attackKind === 'heavy'));

    // Unified frameless lineless palette: cool pale cyan for far depth limbs vs pure glowing white-ice core
    var farFill = player.dashAvailable ? '#83c9ef' : '#669ac8';
    var coreFill = player.dashAvailable ? '#f4ffff' : '#d2ecfa';
    var coreSoft = player.dashAvailable ? '#daf8ff' : '#a8d3e8';

    // World-space anatomical landmarks
    var hipW = this._spiritToWorld(sp.hipX, sp.hipY);
    var chestW = this._spiritToWorld(sp.chestX, sp.chestY);
    var midSpineW = this._spiritToWorld((sp.hipX + sp.chestX) * 0.5, (sp.hipY + sp.chestY) * 0.5 - sp.spineArch);
    var headW = this._spiritToWorld(sp.headX, sp.headY);

    // 4-paw analytical 2-bone IK (roots tucked slightly inside torso so joints fuse seamlessly)
    var flRootL = { x: sp.chestX + 0.5, y: sp.chestY + 1.5 };
    var frRootL = { x: sp.chestX + 2.0, y: sp.chestY + 1.0 };
    var blRootL = { x: sp.hipX - 0.2, y: sp.hipY + 0.5 };
    var brRootL = { x: sp.hipX + 1.2, y: sp.hipY + 0.4 };

    var flIK = solveIK2D(flRootL.x, flRootL.y, sp.flX, sp.flY, 8.6, 8.6, -1);
    var frIK = solveIK2D(frRootL.x, frRootL.y, sp.frX, sp.frY, 8.4, 8.4, -1);
    var blIK = solveIK2D(blRootL.x, blRootL.y, sp.blX, sp.blY, 9.0, 9.0, 1);
    var brIK = solveIK2D(brRootL.x, brRootL.y, sp.brX, sp.brY, 8.8, 8.8, 1);

    var flRoot = this._spiritToWorld(flRootL.x, flRootL.y);
    var flJoint = this._spiritToWorld(flIK.jx, flIK.jy);
    var flPaw = this._spiritToWorld(flIK.ex, flIK.ey);
    var frRoot = this._spiritToWorld(frRootL.x, frRootL.y);
    var frJoint = this._spiritToWorld(frIK.jx, frIK.jy);
    var frPaw = this._spiritToWorld(frIK.ex, frIK.ey);
    var blRoot = this._spiritToWorld(blRootL.x, blRootL.y);
    var blJoint = this._spiritToWorld(blIK.jx, blIK.jy);
    var blPaw = this._spiritToWorld(blIK.ex, blIK.ey);
    var brRoot = this._spiritToWorld(brRootL.x, brRootL.y);
    var brJoint = this._spiritToWorld(brIK.jx, brIK.jy);
    var brPaw = this._spiritToWorld(brIK.ex, brIK.ey);

    var auraCx = (chestW.x + hipW.x) * 0.5;
    var auraCy = (chestW.y + hipW.y) * 0.5;

    // --- 1. Background Soft Halo + Neon Ribbons + Charge Rings/Motes + Ghosts (lighter blend, NO shadowBlur) ---
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    var breathWave = Math.sin(this._realTime * 3.1);
    var auraPulse = 1 + breathWave * 0.08 + jc.auraBoost * 0.25;
    var haloR = (player.bashing ? 68 : player.chargingHeavy ? 64 : highEnergy ? 58 : player.dashAvailable ? 48 : 36) * auraPulse;
    var centerAlpha = Math.min(0.30, (player.bashing || player.chargingHeavy ? 0.24 : highEnergy ? 0.22 : player.dashAvailable ? 0.14 : 0.09) + jc.auraBoost * 0.08);

    var glow = ctx.createRadialGradient(auraCx, auraCy, 3, auraCx, auraCy, haloR);
    glow.addColorStop(0, 'rgba(225, 254, 255, ' + centerAlpha.toFixed(3) + ')');
    glow.addColorStop(0.38, 'rgba(72, 175, 255, ' + (centerAlpha * 0.72).toFixed(3) + ')');
    glow.addColorStop(1, 'rgba(64, 220, 230, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(auraCx, auraCy, haloR, 0, Math.PI * 2);
    ctx.fill();

    if (player.onGround) {
      var groundBounce = ctx.createRadialGradient(sp.anchorX, sp.anchorY, 2, sp.anchorX, sp.anchorY, 40);
      groundBounce.addColorStop(0, 'rgba(155, 250, 245, 0.16)');
      groundBounce.addColorStop(1, 'rgba(72, 235, 230, 0)');
      ctx.fillStyle = groundBounce;
      ctx.beginPath();
      ctx.ellipse(sp.anchorX, sp.anchorY + 1, 40, 9, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Twin neon energy ribbons streaming from Verlet ear & tail tips
    this._drawSpiritRibbon(ctx, jc.wingTrail, '56, 248, 226', '238, 255, 252');
    this._drawSpiritRibbon(ctx, jc.tailTrail, '72, 236, 255', '242, 255, 255');

    // Spin charge ring (thin rotating neon ring filling until 0.35s ready)
    if (player.chargingSpin) {
      var spP = clamp(player.spinChargeTime / 0.35, 0, 1);
      var spR = 30 + (player.spinChargeReady ? Math.sin(this._realTime * 28) * 2.5 : 0);
      var spinRot = this._realTime * (player.spinChargeReady ? 12 : 6);
      ctx.strokeStyle = player.spinChargeReady ? 'rgba(240, 255, 255, 0.92)' : 'rgba(92, 252, 246, 0.72)';
      ctx.lineWidth = player.spinChargeReady ? 2.6 : 1.8;
      ctx.beginPath();
      ctx.arc(auraCx, auraCy, spR, spinRot, spinRot + Math.PI * 2 * spP);
      ctx.stroke();
    }

    // Heavy Spirit Blast charge ring & inward-pulling glowing motes
    if (player.chargingHeavy) {
      var hP = clamp(player.heavyChargeTime / 0.55, 0, 1);
      var hR = lerp(52, 28, hP) + (player.heavyChargeReady ? Math.sin(this._realTime * 32) * 3.0 : 0);
      ctx.strokeStyle = player.heavyChargeReady ? 'rgba(255, 255, 255, 0.94)' : 'rgba(110, 255, 250, 0.65)';
      ctx.lineWidth = player.heavyChargeReady ? 3.2 : 2.0;
      ctx.beginPath();
      ctx.arc(auraCx, auraCy, hR, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * hP);
      ctx.stroke();
    }
    for (var cm = 0; cm < sp.chargeMotes.length; cm++) {
      var cmt = sp.chargeMotes[cm];
      var cmx = auraCx + Math.cos(cmt.ang) * cmt.dist;
      var cmy = auraCy + Math.sin(cmt.ang) * cmt.dist;
      var cma = clamp(1 - cmt.dist / 70, 0.15, 0.95);
      ctx.fillStyle = cmt.ready ? 'rgba(255, 255, 255, ' + cma.toFixed(3) + ')' : 'rgba(120, 255, 250, ' + cma.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(cmx, cmy, cmt.size, 0, Math.PI * 2);
      ctx.fill();
    }

    // 360° Somersault glowing neon ring & crescent arc
    if (sp.flipRing) {
      var frt = sp.flipRing.life / sp.flipRing.dur;
      var frEase = 1 - Math.pow(1 - frt, 3);
      var frRad = sp.flipRing.r0 + (sp.flipRing.r1 - sp.flipRing.r0) * frEase;
      ctx.strokeStyle = 'rgba(130, 255, 248, ' + ((1 - frt) * 0.72).toFixed(3) + ')';
      ctx.lineWidth = Math.max(0.8, 2.8 * (1 - frt));
      ctx.beginPath();
      ctx.arc(sp.flipRing.x, sp.flipRing.y, frRad, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (sp.flipArc.length >= 2) {
      ctx.lineCap = 'round';
      for (var fi = 0; fi < sp.flipArc.length - 1; fi++) {
        var fa0 = sp.flipArc[fi];
        var fa1 = sp.flipArc[fi + 1];
        var ff = Math.max(0, 1 - fa0.life / fa0.dur) * ((fi + 1) / sp.flipArc.length);
        ctx.strokeStyle = 'rgba(110, 252, 246, ' + (ff * 0.55).toFixed(3) + ')';
        ctx.lineWidth = 6.5 * ff;
        ctx.beginPath();
        ctx.moveTo(fa0.x, fa0.y);
        ctx.lineTo(fa1.x, fa1.y);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(245, 255, 255, ' + (ff * 0.88).toFixed(3) + ')';
        ctx.lineWidth = Math.max(0.8, 2.2 * ff);
        ctx.beginPath();
        ctx.moveTo(fa0.x, fa0.y);
        ctx.lineTo(fa1.x, fa1.y);
        ctx.stroke();
      }
    }

    // Dash / Bash / Flip luminous afterimage ghosts
    for (var gi = 0; gi < sp.ghosts.length; gi++) {
      var gh = sp.ghosts[gi];
      var gFade = Math.max(0, 1 - gh.life / gh.dur);
      var ga = gFade * gFade * gh.alpha;
      ctx.strokeStyle = 'rgba(120, 252, 248, ' + (ga * 0.85).toFixed(3) + ')';
      ctx.lineWidth = 7 * gFade;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(gh.ttx, gh.tty);
      ctx.quadraticCurveTo(gh.px, gh.py, gh.cx, gh.cy);
      ctx.lineTo(gh.hx, gh.hy);
      ctx.stroke();

      ctx.fillStyle = 'rgba(215, 255, 255, ' + ga.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(gh.hx, gh.hy, 6.2 * (0.6 + 0.4 * gFade), 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle shedding energy motes
    for (var mi = 0; mi < jc.motes.length; mi++) {
      var m = jc.motes[mi];
      var mf = Math.max(0, 1 - m.life / m.dur);
      var mr = m.r * (0.45 + 0.55 * mf);
      var mg = ctx.createRadialGradient(m.x, m.y, 0.2, m.x, m.y, mr * 2.2);
      mg.addColorStop(0, m.cyan ? 'rgba(170, 255, 245, ' + (mf * 0.82).toFixed(3) + ')' : 'rgba(255, 255, 255, ' + (mf * 0.85).toFixed(3) + ')');
      mg.addColorStop(1, 'rgba(64, 240, 228, 0)');
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(m.x, m.y, mr * 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Dash / Bash blazing energy lance
    if (player.dashTimer > 0 || player.bashMomentumTimer > 0.03) {
      var tailEnd = sp.tail[sp.tail.length - 1];
      var lanceGrad = ctx.createLinearGradient(headW.x, headW.y, tailEnd.x, tailEnd.y);
      lanceGrad.addColorStop(0, 'rgba(240, 255, 255, 0.55)');
      lanceGrad.addColorStop(0.5, 'rgba(85, 250, 245, 0.32)');
      lanceGrad.addColorStop(1, 'rgba(72, 235, 245, 0)');
      ctx.strokeStyle = lanceGrad;
      ctx.lineWidth = 11;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(headW.x, headW.y);
      ctx.lineTo(tailEnd.x, tailEnd.y);
      ctx.stroke();
    }
    ctx.restore();

    // --- 2. UNIFIED SEAMLESS ORGANIC SILHOUETTE (2x Offscreen Buffer, ZERO dark outlines!) ---
    var bctx = this._spiritCtx;
    var bufCx = auraCx;
    var bufCy = auraCy;
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.clearRect(0, 0, 256, 256);
    bctx.setTransform(2, 0, 0, 2, 128 - bufCx * 2, 128 - bufCy * 2);

    // Pass A: Far Depth Layer (cool glacier-cyan #a8dff0, lineless)
    this._drawVerletChain(bctx, sp.earBack, 3.2, 0.72, farFill, null, null);
    this._drawSeamlessLimb(bctx, brRoot, brJoint, brPaw, 3.5, 2.35, 1.7, farFill);
    this._drawSeamlessLimb(bctx, frRoot, frJoint, frPaw, 3.1, 2.1, 1.55, farFill);

    // Pass B: Continuous Unified Spine-Waist-Chest-Neck-Head-Snout Envelope (ONE unbroken Bezier path!)
    var headForward = this._headPoint(10, 0);
    var headUp = this._headPoint(0, -10);
    var fvx = headForward.x - headW.x;
    var fvy = headForward.y - headW.y;
    var fvl = Math.sqrt(fvx * fvx + fvy * fvy) || 1;
    fvx /= fvl;
    fvy /= fvl;
    var uvx = headUp.x - headW.x;
    var uvy = headUp.y - headW.y;
    var uvl = Math.sqrt(uvx * uvx + uvy * uvy) || 1;
    uvx /= uvl;
    uvy /= uvl;

    // Dorsal/ventral unit vector perpendicular to torso spine
    var backRef = this._spiritToWorld((sp.hipX + sp.chestX) * 0.5, (sp.hipY + sp.chestY) * 0.5 - 10);
    var bnx = backRef.x - midSpineW.x;
    var bny = backRef.y - midSpineW.y;
    var bnl = Math.sqrt(bnx * bnx + bny * bny) || 1;
    bnx /= bnl;
    bny /= bnl;

    var hipBack = { x: hipW.x + bnx * 5.4, y: hipW.y + bny * 5.4 };
    var hipTail = { x: hipW.x - fvx * 5.2, y: hipW.y - fvy * 5.2 };
    var hipBelly = { x: hipW.x - bnx * 4.8, y: hipW.y - bny * 4.8 };
    var waistBack = { x: midSpineW.x + bnx * 4.8, y: midSpineW.y + bny * 4.8 };
    var waistBelly = { x: midSpineW.x - bnx * 4.1, y: midSpineW.y - bny * 4.1 };
    var chestBack = { x: chestW.x + bnx * 5.8, y: chestW.y + bny * 5.8 };
    var chestBelly = { x: chestW.x - bnx * 5.2, y: chestW.y - bny * 5.2 };

    // Head landmarks fused directly onto neck (NO separate floating ball!)
    var nape = { x: headW.x - fvx * 6.5 + uvx * 2.5, y: headW.y - fvy * 6.5 + uvy * 2.5 };
    var crown = { x: headW.x - fvx * 1.2 + uvx * 8.4, y: headW.y - fvy * 1.2 + uvy * 8.4 };
    var tuftTip = { x: headW.x + fvx * 4.2 + uvx * 11.4, y: headW.y + fvy * 4.2 + uvy * 11.4 };
    var brow = { x: headW.x + fvx * 5.8 + uvx * 5.8, y: headW.y + fvy * 5.8 + uvy * 5.8 };
    var snout = { x: headW.x + fvx * 9.8 - uvx * 0.4, y: headW.y + fvy * 9.8 - uvy * 0.4 };
    var chin = { x: headW.x + fvx * 4.2 - uvx * 5.8, y: headW.y + fvy * 4.2 - uvy * 5.8 };
    var throat = { x: (headW.x + chestW.x) * 0.5 + fvx * 2.2 - uvx * 3.0, y: (headW.y + chestW.y) * 0.5 + fvy * 2.2 - uvy * 3.0 };

    var coreGrad = bctx.createLinearGradient(crown.x, crown.y, hipBelly.x, hipBelly.y);
    coreGrad.addColorStop(0, '#ffffff');
    coreGrad.addColorStop(0.55, coreFill);
    coreGrad.addColorStop(1, coreSoft);

    bctx.beginPath();
    bctx.moveTo(hipTail.x, hipTail.y);
    bctx.quadraticCurveTo(hipBack.x, hipBack.y, waistBack.x, waistBack.y);
    bctx.quadraticCurveTo(chestBack.x, chestBack.y, nape.x, nape.y);
    bctx.quadraticCurveTo(headW.x - fvx * 6.8 + uvx * 8.2, headW.y - fvy * 6.8 + uvy * 8.2, crown.x, crown.y);
    // Agile forehead spirit tuft merged right into crown
    bctx.quadraticCurveTo(headW.x + fvx * 1.4 + uvx * 10.6, headW.y + fvy * 1.4 + uvy * 10.6, tuftTip.x, tuftTip.y);
    bctx.quadraticCurveTo(headW.x + fvx * 3.0 + uvx * 7.8, headW.y + fvy * 3.0 + uvy * 7.8, brow.x, brow.y);
    // Tapered spirit snout -> chin -> throat -> belly -> hip
    bctx.quadraticCurveTo(headW.x + fvx * 10.2 + uvx * 2.4, headW.y + fvy * 10.2 + uvy * 2.4, snout.x, snout.y);
    bctx.quadraticCurveTo(headW.x + fvx * 9.0 - uvx * 4.5, headW.y + fvy * 9.0 - uvy * 4.5, chin.x, chin.y);
    bctx.quadraticCurveTo(throat.x, throat.y, chestBelly.x, chestBelly.y);
    bctx.quadraticCurveTo(waistBelly.x, waistBelly.y, hipBelly.x, hipBelly.y);
    bctx.quadraticCurveTo(hipW.x - fvx * 4.8 - bnx * 3.8, hipW.y - fvy * 4.8 - bny * 3.8, hipTail.x, hipTail.y);
    bctx.closePath();
    bctx.fillStyle = coreGrad;
    bctx.fill();

    // Flowing Verlet tail & near limbs merged cleanly with ZERO outlines!
    var tailGrad = bctx.createLinearGradient(sp.tail[0].x, sp.tail[0].y, sp.tail[sp.tail.length - 1].x, sp.tail[sp.tail.length - 1].y);
    tailGrad.addColorStop(0, coreFill);
    tailGrad.addColorStop(0.65, '#a1dcff');
    tailGrad.addColorStop(1, '#59f4ef');
    this._drawVerletChain(bctx, sp.tail, 4.0, 0.85, tailGrad, null, 'rgba(130, 252, 248, 0.34)');

    this._drawSeamlessLimb(bctx, blRoot, blJoint, blPaw, 3.85, 2.55, 1.8, coreFill);
    this._drawSeamlessLimb(bctx, flRoot, flJoint, flPaw, 3.35, 2.2, 1.7, coreFill);

    // Near Ear (Verlet) merged over crown base
    var earGrad = bctx.createLinearGradient(sp.earFront[0].x, sp.earFront[0].y, sp.earFront[sp.earFront.length - 1].x, sp.earFront[sp.earFront.length - 1].y);
    earGrad.addColorStop(0, coreFill);
    earGrad.addColorStop(0.7, '#d6f6ff');
    earGrad.addColorStop(1, '#78d6ff');
    this._drawVerletChain(bctx, sp.earFront, 3.6, 0.78, earGrad, null, 'rgba(116, 248, 244, 0.36)');

    // Pass C: Expressive Glowing Eyes & Delicate Nose Tip (on top of unified silhouette)
    var headAng = Math.atan2(fvy, fvx);
    var cross = fvx * uvy - fvy * uvx;
    var headMirrorY = cross > 0 ? -1 : 1;

    bctx.save();
    bctx.translate(headW.x, headW.y);
    bctx.rotate(headAng);
    bctx.scale(1, headMirrorY);

    // Subtle dark-cyan nose dot at snout tip
    bctx.fillStyle = '#1d4163';
    bctx.beginPath();
    bctx.ellipse(9.1, -0.3, 1.15, 0.85, 0.18, 0, Math.PI * 2);
    bctx.fill();

    // Expressive eyes (tracking gaze / Bash / Charge + natural blinking)
    var eyeX = 3.0 + sp.lookX * 1.1;
    var eyeY = -1.8 + sp.lookY * 1.3;
    var blinkScale = sp.blinkClosed > 0 ? Math.max(0.12, 1 - Math.sin((sp.blinkClosed / 0.12) * Math.PI) * 0.92) : 1;

    if (blinkScale <= 0.22) {
      bctx.strokeStyle = '#123152';
      bctx.lineWidth = 1.45;
      bctx.lineCap = 'round';
      bctx.beginPath();
      bctx.moveTo(eyeX - 2.3, eyeY + 0.3);
      bctx.quadraticCurveTo(eyeX, eyeY + 1.4, eyeX + 2.3, eyeY + 0.1);
      bctx.stroke();
    } else {
      bctx.fillStyle = '#050c20';
      bctx.beginPath();
      bctx.ellipse(eyeX, eyeY, 2.85, 3.45 * blinkScale, -0.18, 0, Math.PI * 2);
      bctx.fill();

      bctx.fillStyle = player.bashing || player.chargingHeavy ? '#96fffc' : '#185681';
      bctx.beginPath();
      bctx.ellipse(eyeX + 0.2, eyeY + 1.05 * blinkScale, 1.35, 0.95 * blinkScale, 0, 0, Math.PI * 2);
      bctx.fill();

      bctx.fillStyle = '#ffffff';
      bctx.beginPath();
      bctx.arc(eyeX + 0.75, eyeY - 0.95 * blinkScale, 0.92, 0, Math.PI * 2);
      bctx.fill();
    }
    bctx.restore();

    // --- 3. Composite Offscreen Buffer onto Main Canvas (1 soft unified outer rim glow + crisp silhouette) ---
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = player.chargingHeavy ? 0.28 : highEnergy ? 0.24 : 0.16;
    ctx.drawImage(this._spiritBuf, bufCx - 67.2, bufCy - 67.2, 134.4, 134.4);
    ctx.restore();

    ctx.drawImage(this._spiritBuf, bufCx - 64, bufCy - 64, 128, 128);

    // --- 4. Combat Smears, Crescent Slashes, 360° Vortex & Heavy Shockwaves ---
    if (sp.slashes.length > 0 || sp.heavyWaves.length > 0) {
      this._drawSpiritSlashes(ctx, player, sp.slashes, sp.heavyWaves);
    }
    if (sp.impact) {
      var hit = sp.impact;
      var progress = hit.age / 0.14;
      ctx.save();
      ctx.translate(hit.x, hit.y);
      ctx.rotate(-0.55 + progress * 0.25);
      ctx.globalAlpha = 1 - progress * progress;
      for (var ray = 0; ray < 6; ray++) {
        var reach = hit.size * (ray % 3 ? 0.62 : 1.2);
        ctx.fillStyle = ray % 3 ? '#ffcf7a' : '#f4ffff';
        ctx.beginPath();
        ctx.moveTo(reach * progress, 0);
        ctx.lineTo(reach * (progress + 0.18), -1.8 * (1 - progress));
        ctx.lineTo(reach * (0.84 + progress * 0.4), 0);
        ctx.lineTo(reach * (progress + 0.18), 1.8 * (1 - progress));
        ctx.fill();
        ctx.rotate(Math.PI / 3);
      }
      ctx.restore();
    }
  };

  // Render sharp neon-cyan + pure-white crescent energy slashes, 360° whirlwind vortex & heavy shockwaves
  Renderer.prototype._drawSpiritSlashes = function (ctx, player, slashes, heavyWaves) {
    var baseCx = player.x + player.w * 0.5;
    var baseCy = player.y + player.h;

    function fillCrescent(r, thick, a0, a1, fillStyle) {
      var steps = 18;
      var k, u, ang, prof;
      ctx.beginPath();
      for (k = 0; k <= steps; k++) {
        u = k / steps;
        ang = a0 + (a1 - a0) * u;
        prof = Math.pow(Math.sin(u * Math.PI), 0.65);
        var ro = r + thick * 0.36 * prof;
        var ox = Math.cos(ang) * ro;
        var oy = Math.sin(ang) * ro;
        if (k === 0) ctx.moveTo(ox, oy);
        else ctx.lineTo(ox, oy);
      }
      for (k = steps; k >= 0; k--) {
        u = k / steps;
        ang = a0 + (a1 - a0) * u;
        prof = Math.pow(Math.sin(u * Math.PI), 0.65);
        var ri = Math.max(2, r - thick * 0.64 * prof);
        ctx.lineTo(Math.cos(ang) * ri, Math.sin(ang) * ri);
      }
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (var i = 0; i < slashes.length; i++) {
      var sl = slashes[i];
      var t = clamp(sl.life / sl.dur, 0, 1);
      var sweepOut = 1 - Math.pow(1 - Math.min(1, t / 0.34), 3);
      var tailChase = Math.pow(Math.max(0, (t - 0.14) / 0.86), 1.45);
      var alpha = t < 0.12 ? 1 : Math.pow((1 - t) / 0.88, 1.5);
      if (alpha <= 0.01) continue;

      if (sl.kind === 'spin') {
        // Multi-ring swirling 360° whirlwind vortex!
        var rotSpin = sl.dir * t * Math.PI * 4.5;
        ctx.save();
        ctx.translate(baseCx, baseCy - 18);
        ctx.rotate(rotSpin);
        var sr = sl.radius * (0.85 + 0.25 * sweepOut);
        var st = sl.thick * (1 - t * 0.35);
        for (var arm = 0; arm < 2; arm++) {
          var offA = arm * Math.PI;
          fillCrescent(sr, st * 1.9, offA - 1.35, offA + 1.05, 'rgba(42, 240, 236, ' + (alpha * 0.32).toFixed(3) + ')');
          fillCrescent(sr, st * 0.95, offA - 1.25, offA + 1.0, 'rgba(120, 255, 252, ' + (alpha * 0.78).toFixed(3) + ')');
          fillCrescent(sr + 2, st * 0.38, offA - 1.15, offA + 0.92, 'rgba(255, 255, 255, ' + (alpha * 0.94).toFixed(3) + ')');
        }
        ctx.strokeStyle = 'rgba(145, 255, 250, ' + (alpha * 0.55).toFixed(3) + ')';
        ctx.lineWidth = 2.0 * (1 - t * 0.4);
        ctx.beginPath();
        ctx.arc(0, 0, sr * 0.72, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      if (sl.kind === 'dashStrike') {
        // Sharp horizontal piercing spirit lance smear!
        ctx.save();
        ctx.translate(baseCx + sl.ox, baseCy + sl.oy);
        ctx.scale(sl.dir, 1);
        var len = 76 * (0.7 + 0.5 * sweepOut);
        var hw = sl.thick * (1 - t * 0.55);
        ctx.beginPath();
        ctx.moveTo(-24, 0);
        ctx.quadraticCurveTo(len * 0.35, -hw, len, 0);
        ctx.quadraticCurveTo(len * 0.35, hw, -24, 0);
        ctx.closePath();
        ctx.fillStyle = 'rgba(64, 248, 244, ' + (alpha * 0.52).toFixed(3) + ')';
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(-10, 0);
        ctx.quadraticCurveTo(len * 0.42, -hw * 0.45, len + 10, 0);
        ctx.quadraticCurveTo(len * 0.42, hw * 0.45, -10, 0);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255, 255, 255, ' + (alpha * 0.94).toFixed(3) + ')';
        ctx.fill();
        ctx.restore();
        continue;
      }

      var fullA0, fullA1, tilt, scaleY;
      if (sl.kind === 'combo1') {
        fullA0 = -1.16; fullA1 = 1.04; tilt = -0.06; scaleY = 0.68;
      } else if (sl.kind === 'combo2') {
        fullA0 = 0.95; fullA1 = -1.78; tilt = -0.22; scaleY = 0.88;
      } else if (sl.kind === 'combo3') {
        fullA0 = -2.2; fullA1 = 1.95; tilt = 0.04; scaleY = 0.82;
      } else if (sl.kind === 'uppercut') {
        fullA0 = 0.72; fullA1 = -1.92; tilt = -0.18; scaleY = 0.98;
      } else if (sl.kind === 'pogo') {
        fullA0 = 2.65; fullA1 = 0.48; tilt = 0.0; scaleY = 0.88;
      } else if (sl.kind === 'heavy') {
        fullA0 = -1.42; fullA1 = 1.42; tilt = 0.0; scaleY = 0.92;
      } else {
        // mid-air slash
        fullA0 = -2.1; fullA1 = 1.75; tilt = 0.14; scaleY = 0.90;
      }

      var aMin = Math.min(fullA0, fullA1);
      var aMax = Math.max(fullA0, fullA1);
      var rev = fullA1 < fullA0;
      var curA0 = rev ? lerp(fullA0, fullA1 + 0.18, tailChase) : lerp(fullA0, fullA1 - 0.18, tailChase);
      var curA1 = rev ? lerp(fullA0 - 0.25, fullA1, sweepOut) : lerp(fullA0 + 0.25, fullA1, sweepOut);
      if (curA0 > curA1) { var tmpA = curA0; curA0 = curA1; curA1 = tmpA; }
      curA0 = clamp(curA0, aMin - 0.1, aMax);
      curA1 = clamp(curA1, aMin, aMax + 0.1);

      var expand = 0.82 + 0.28 * sweepOut;

      ctx.save();
      ctx.translate(baseCx + sl.ox, baseCy + sl.oy);
      ctx.scale(sl.dir, 1);
      ctx.rotate(tilt);
      ctx.scale(1, scaleY);

      var r = sl.radius * expand;
      var th = sl.thick * (1 - t * 0.34);

      ctx.globalAlpha = alpha * 0.26;
      fillCrescent(r, th * 1.85, curA0, curA1, '#36C9D4');
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = alpha * 0.92;
      fillCrescent(r, th * 0.82, curA0, curA1, '#36C9D4');
      fillCrescent(r + th * 0.22, th * 0.32, curA0, curA1, '#f7ffff');
      var lead = rev ? curA0 : curA1;
      fillCrescent(r + th * 0.28, 2.4, lead - 0.13, lead + 0.13, '#ffda92');
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1;

      if (sl.kind === 'combo3' || sl.kind === 'heavy') {
        var r2 = r * 0.72;
        var th2 = th * 0.62;
        fillCrescent(r2, th2 * 1.65, curA0 + 0.12, curA1 - 0.12, 'rgba(72, 246, 255, ' + (alpha * 0.48).toFixed(3) + ')');
        fillCrescent(r2 + th2 * 0.12, th2 * 0.38, curA0 + 0.12, curA1 - 0.12, 'rgba(245, 255, 255, ' + (alpha * 0.85).toFixed(3) + ')');
      }
      ctx.restore();
    }

    // Advancing Heavy Spirit Blast Shockwaves
    if (heavyWaves && heavyWaves.length > 0) {
      for (var hwi = 0; hwi < heavyWaves.length; hwi++) {
        var hw = heavyWaves[hwi];
        var ht = clamp(hw.life / hw.dur, 0, 1);
        var hAlpha = Math.pow(1 - ht, 1.35);
        var hRad = lerp(hw.r0, hw.r1, 1 - Math.pow(1 - ht, 2.4));

        ctx.save();
        ctx.translate(hw.x, hw.y);
        ctx.scale(hw.dir, 1);
        fillCrescent(hRad * 0.78, 24 * (1 - ht * 0.45), -1.18, 1.18, 'rgba(62, 248, 244, ' + (hAlpha * 0.42).toFixed(3) + ')');
        fillCrescent(hRad * 0.84, 10 * (1 - ht * 0.45), -1.05, 1.05, 'rgba(248, 255, 255, ' + (hAlpha * 0.90).toFixed(3) + ')');
        ctx.restore();
      }
    }

    ctx.restore();
  };

  Renderer.prototype._updateVisualState = function (state, dt) {
    var player = state.player;
    var anim = this._anim;
    var i, j;

    if (USE_PROCEDURAL_SPIRIT) {
      this._updateProceduralSpirit(state, dt);
    } else {
    // --- 1. Determine Procedural Animation State ---
    var absVx = Math.abs(player.vx);
    if (player.onGround && !anim.prevOnGround && anim.prevVy > 150) {
      anim.landTimer = 0.19;
      anim.landIntensity = clamp(anim.prevVy / 720, 0.25, 1);
      // Side landing dust puffs
      for (i = -1; i <= 1; i += 2) {
        this._ambientDust.push({
          x: player.x + player.w * 0.5 + i * 6,
          y: player.y + player.h - 2,
          vx: i * (55 + anim.landIntensity * 85),
          vy: -12 - Math.random() * 25,
          size: 2.6 + anim.landIntensity * 2.4,
          life: 0,
          dur: 0.28 + Math.random() * 0.12,
          color: 'rgba(195, 245, 255, 0.65)'
        });
      }
    }

    if (anim.landTimer > 0) anim.landTimer = Math.max(0, anim.landTimer - dt);

    // Detect sharp direction change (turn / skid)
    if (
      player.onGround &&
      absVx > 140 &&
      Math.sign(player.vx) !== 0 &&
      Math.sign(player.vx) !== player.facing
    ) {
      anim.skidTimer = 0.14;
    } else if (anim.skidTimer > 0) {
      anim.skidTimer = Math.max(0, anim.skidTimer - dt);
    }

    if (player.bashing) {
      anim.state = 'bashAim';
    } else if (player.bashMomentumTimer > 0.04) {
      anim.state = 'bashLaunch';
    } else if (player.dashTimer > 0) {
      anim.state = 'dash';
    } else if (player.wallJumpLockTimer > 0.01 && !player.onGround) {
      anim.state = 'wallJump';
    } else if (player.wallSliding) {
      anim.state = 'wallSlide';
    } else if (!player.onGround) {
      if (player.vy < -120) {
        anim.state = 'jump';
      } else if (Math.abs(player.vy) <= 120) {
        anim.state = 'apex';
      } else {
        anim.state = 'fall';
      }
    } else if (anim.landTimer > 0.06 && absVx < 220) {
      anim.state = 'land';
    } else if (anim.skidTimer > 0 && absVx > 70) {
      anim.state = 'skid';
    } else if (absVx > 32) {
      anim.state = 'run';
    } else {
      anim.state = 'idle';
    }

    // --- 1b. Update 6x6 Sprite Sheet State, vy-Driven Jump & Ori-Style Procedural Juice ---
    var sa = this._spriteAnim;
    var jc = this._juice;
    var WALL_HOLD_FRAME = 26; // jump.png: limbs reaching toward the wall = tense gripping pose
    var clinging = !!player.wallClinging;

    // Climb (rising along wall) vs hold/slide hysteresis
    if (clinging) {
      if (player.vy < -5) jc.wallClimbing = true;
      else if (player.vy > 12) jc.wallClimbing = false;
    } else {
      jc.wallClimbing = false;
    }

    var nextSpriteState;
    if (clinging) {
      // Climbing up -> run.png cycle; holding / sliding down -> tense grip frame from jump.png
      nextSpriteState = jc.wallClimbing ? 'run' : 'jump';
    } else if (!player.onGround || Math.abs(player.vy) > 5) {
      nextSpriteState = 'jump';
    } else if (Math.abs(player.vx) > 0.1) {
      nextSpriteState = 'run';
    } else {
      nextSpriteState = 'idle';
    }

    if (nextSpriteState !== sa.state || clinging !== jc.prevClinging) {
      sa.prevState = sa.state;
      sa.prevFrame = sa.frame;
      sa.blend = 1;
      sa.state = nextSpriteState;
      sa.frame = clinging && nextSpriteState === 'jump' ? WALL_HOLD_FRAME : 0;
      sa.timer = 0;
    }

    if (sa.blend > 0) {
      sa.blend = Math.max(0, sa.blend - dt / sa.blendDur);
    }

    if (sa.state === 'jump') {
      // Velocity-driven jump animation: rising (0..15), apex hang (16..22), falling (23..31)
      var targetJumpFrame;
      if (clinging) {
        targetJumpFrame = WALL_HOLD_FRAME;
      } else if (player.vy < -140) {
        var riseFrac = clamp((-player.vy - 140) / 560, 0, 1);
        targetJumpFrame = Math.round((1 - riseFrac) * 15);
      } else if (player.vy <= 140) {
        var apexFrac = clamp((player.vy + 140) / 280, 0, 1);
        targetJumpFrame = 16 + Math.round(apexFrac * 6);
      } else {
        var fallFrac = clamp((player.vy - 140) / 520, 0, 1);
        targetJumpFrame = 23 + Math.round(fallFrac * 8);
      }
      var jRate = 1 / 38;
      sa.timer += dt;
      while (sa.timer >= jRate) {
        sa.timer -= jRate;
        if (sa.frame < targetJumpFrame) sa.frame++;
        else if (sa.frame > targetJumpFrame) sa.frame--;
      }
    } else {
      // Lively idle (19 FPS), brisk agile run (34 FPS)
      // Wall climb plays run.png at ~28-32 FPS proportional to climb speed
      var fps = sa.state === 'idle' ? 19 : (clinging ? 28 + clamp(-player.vy / 600, 0, 1) * 4 : 34);
      var frameDur = 1 / fps;
      sa.timer += dt;
      while (sa.timer >= frameDur) {
        sa.timer -= frameDur;
        sa.frame = (sa.frame + 1) % sa.totalFrames;
      }
    }

    // Spring-damped Squash & Stretch triggers + Spirit Aura flare
    var justJumped = !player.onGround && jc.prevOnGround && player.vy < -100;
    var justLanded = player.onGround && !jc.prevOnGround && jc.prevVy > 140;

    if (justJumped) {
      jc.sx = 0.82;
      jc.sy = 1.22;
      jc.vsx = 0;
      jc.vsy = 0;
      jc.auraBoost = 1.0;
      for (i = 0; i < 6; i++) {
        this._ambientDust.push({
          x: player.x + player.w * 0.5 + (Math.random() - 0.5) * 14,
          y: player.y + player.h - 1,
          vx: (Math.random() - 0.5) * 110,
          vy: -18 - Math.random() * 45,
          size: 2.0 + Math.random() * 2.2,
          life: 0,
          dur: 0.24 + Math.random() * 0.14,
          color: i % 2 === 0 ? 'rgba(215, 252, 255, 0.85)' : 'rgba(115, 248, 240, 0.75)'
        });
      }
    } else if (justLanded) {
      var landStrength = clamp(jc.prevVy / 620, 0.45, 1.0);
      jc.sx = 1 + 0.24 * landStrength;
      jc.sy = 1 - 0.22 * landStrength;
      jc.vsx = 0;
      jc.vsy = 0;
      jc.auraBoost = Math.max(jc.auraBoost, 0.45 * landStrength);
      for (i = -1; i <= 1; i += 2) {
        for (j = 0; j < 3; j++) {
          this._ambientDust.push({
            x: player.x + player.w * 0.5 + i * (4 + j * 3),
            y: player.y + player.h - 1,
            vx: i * (45 + landStrength * 95 + Math.random() * 35),
            vy: -10 - Math.random() * 34,
            size: 2.2 + Math.random() * 2.2,
            life: 0,
            dur: 0.26 + Math.random() * 0.14,
            color: j === 0 ? 'rgba(225, 252, 255, 0.85)' : 'rgba(110, 245, 238, 0.72)'
          });
        }
      }
    }

    if (player.dashTimer > 0 || player.bashMomentumTimer > 0.02) {
      jc.auraBoost = 1.0;
    } else {
      jc.auraBoost = Math.max(0, jc.auraBoost - dt * 2.8);
    }

    // Wall grab / release squash & stretch + claw sparks on impact
    var justAttached = clinging && !jc.prevClinging;
    var justDetached = !clinging && jc.prevClinging;
    if (justAttached) {
      jc.sx = 1.10; // along-wall stretch
      jc.sy = 0.84; // compressed against the wall
      jc.vsx = 0;
      jc.vsy = 0;
      jc.auraBoost = Math.max(jc.auraBoost, 0.5);
      this._spawnClawSparks(player, 10, 1.0);
    } else if (justDetached && player.vy < -150) {
      jc.sx = 0.90;
      jc.sy = 1.16;
      jc.vsx = 0;
      jc.vsy = 0;
      jc.auraBoost = Math.max(jc.auraBoost, 0.7);
    }

    // Snappier harmonic spring recovery back to (1, 1)
    var stiffness = 380;
    var damping = 22;
    jc.vsx += ((1 - jc.sx) * stiffness - jc.vsx * damping) * dt;
    jc.vsy += ((1 - jc.sy) * stiffness - jc.vsy * damping) * dt;
    jc.sx = clamp(jc.sx + jc.vsx * dt, 0.68, 1.38);
    jc.sy = clamp(jc.sy + jc.vsy * dt, 0.68, 1.38);

    // Pronounced forward run lean (~18 deg) + low agile run crouch (+4px)
    var targetTilt = 0;
    var targetRunCrouch = 0;
    if (player.onGround) {
      var runRatio = clamp(player.vx / 345, -1, 1);
      targetTilt = runRatio * 0.315; // ~18 degrees forward lean
      targetRunCrouch = Math.abs(runRatio) * 4.2;
    } else if (player.dashTimer > 0) {
      targetTilt = player.facing * 0.34;
    } else {
      targetTilt = clamp(player.vy / 850, -1, 1) * 0.16 * player.facing;
    }
    var tiltSmooth = 1 - Math.exp(-20 * dt);
    jc.tilt += (targetTilt - jc.tilt) * tiltSmooth;
    jc.runCrouch += (targetRunCrouch - jc.runCrouch) * tiltSmooth;

    // --- Wall pose: short lerp blend, latched side, continuous mirror turn ---
    if (clinging) jc.wallSide = player.wallDir;
    var wbRate = clinging ? 22 : 16;
    jc.wallBlend += ((clinging ? 1 : 0) - jc.wallBlend) * (1 - Math.exp(-wbRate * dt));
    if (jc.wallBlend < 0.003) jc.wallBlend = 0;
    var wb = jc.wallBlend;

    // Keep the wall-side mirror while the wall pose is still dominant, then turn to facing
    var flipTarget = wb > 0.3 ? jc.wallSide : player.facing;
    jc.flipX += (flipTarget - jc.flipX) * (1 - Math.exp(-30 * dt));
    if (Math.abs(flipTarget - jc.flipX) < 0.02) jc.flipX = flipTarget;

    // Sprite faces right: rotate -/+ ~85deg so head points UP and belly/paws face the wall on BOTH sides
    var wallAngle = -jc.wallSide * 1.48;
    var groundAx = player.x + player.w * 0.5;
    var groundAy = player.y + player.h + jc.runCrouch;
    var wallAx = jc.wallSide > 0 ? player.x + player.w + 1 : player.x - 1; // paws flush on wall surface (no gap)
    var wallAy = player.y + player.h * 0.5 + 5;
    jc.drawAx = groundAx + (wallAx - groundAx) * wb;
    jc.drawAy = groundAy + (wallAy - groundAy) * wb;
    jc.drawAngle = jc.tilt + (wallAngle - jc.tilt) * wb;

    // Local axes in wall pose: x = along the wall (vertical), y = wall normal
    var wallSxT = 1;
    var wallSyT = 1;
    if (clinging) {
      if (jc.wallClimbing) {
        jc.climbPhase += dt * Math.PI * 2 * 3.4; // rhythmic claw pull-ups
        wallSxT = 1 + Math.sin(jc.climbPhase) * 0.065;
        wallSyT = 1 - Math.sin(jc.climbPhase) * 0.04;
      } else {
        var slideT = clamp(player.vy / 135, 0, 1);
        wallSxT = 1 + slideT * 0.11; // stretches along the wall the faster it slides
        wallSyT = 1 - slideT * 0.05;
      }
    }
    jc.wallSx += (wallSxT - jc.wallSx) * (1 - Math.exp(-24 * dt));
    jc.wallSy += (wallSyT - jc.wallSy) * (1 - Math.exp(-24 * dt));

    // Claw sparks (climb) & rising friction dust/sparks (slide)
    if (clinging) {
      jc.wallFxTimer -= dt;
      if (jc.wallFxTimer <= 0) {
        if (jc.wallClimbing) {
          jc.wallFxTimer = 0.055;
          this._spawnClawSparks(player, 2, 1.0);
        } else {
          jc.wallFxTimer = 0.045;
          var fsd = player.wallDir;
          var fr = Math.random();
          this._ambientDust.push({
            x: fsd > 0 ? player.x + player.w + 1 : player.x - 1,
            y: player.y + player.h * (0.3 + Math.random() * 0.55),
            vx: -fsd * (8 + Math.random() * 24),
            vy: -(18 + Math.random() * 44) - clamp(player.vy, 0, 200) * 0.2,
            size: 1.1 + Math.random() * 1.3,
            life: 0,
            dur: 0.26 + Math.random() * 0.2,
            color: fr > 0.5 ? 'rgba(205, 236, 248, 0.78)' : 'rgba(120, 255, 240, 0.88)'
          });
        }
      }
    }

    jc.prevClinging = clinging;
    jc.prevOnGround = player.onGround;
    jc.prevVy = player.vy;

    // Sprite afterimage trail on fast run, jump, dash, or Bash launch
    var fastMotion =
      Math.abs(player.vx) > 270 ||
      !player.onGround ||
      player.dashTimer > 0 ||
      player.bashMomentumTimer > 0;
    jc.ghostTimer -= dt;
    if (fastMotion && jc.wallBlend < 0.5 && jc.ghostTimer <= 0) {
      var highBurst = player.dashTimer > 0 || player.bashMomentumTimer > 0;
      jc.ghostTimer = highBurst ? 0.02 : 0.052;
      jc.ghosts.push({
        state: sa.state,
        frame: sa.frame,
        ax: jc.drawAx,
        ay: jc.drawAy,
        angle: jc.drawAngle,
        flip: jc.flipX,
        sx: jc.sx,
        sy: jc.sy,
        life: 0,
        dur: highBurst ? 0.24 : 0.17,
        alpha: highBurst ? 0.44 : 0.22
      });
      if (jc.ghosts.length > 14) jc.ghosts.shift();
    }
    for (j = jc.ghosts.length - 1; j >= 0; j--) {
      jc.ghosts[j].life += dt;
      if (jc.ghosts[j].life >= jc.ghosts[j].dur) jc.ghosts.splice(j, 1);
    }

    // Wing & Tail neon spirit energy ribbons + subtle idle sparks
    var speedTotal = Math.hypot(player.vx, player.vy);
    var moving = speedTotal > 45 || !player.onGround || player.dashTimer > 0 || player.bashMomentumTimer > 0;
    var pivotX = jc.drawAx;
    var pivotY = jc.drawAy;
    var cosT = Math.cos(jc.drawAngle);
    var sinT = Math.sin(jc.drawAngle);
    var facing = player.facing;
    var emitScale = 1 - 0.12 * jc.wallBlend;

    // Two emitter points follow the exact draw transform (mirror, lean tilt, runCrouch AND rotated wall pose)
    var wLocalX = -jc.flipX * 14 * emitScale;
    var wLocalY = -29 * emitScale;
    var wingX = pivotX + wLocalX * cosT - wLocalY * sinT;
    var wingY = pivotY + wLocalX * sinT + wLocalY * cosT;

    var tLocalX = -jc.flipX * 33 * emitScale;
    var tLocalY = -19 * emitScale;
    var tailX = pivotX + tLocalX * cosT - tLocalY * sinT;
    var tailY = pivotY + tLocalX * sinT + tLocalY * cosT;

    // Clear trails on teleport / respawn
    if (jc.wingTrail.length > 0) {
      var lastW = jc.wingTrail[jc.wingTrail.length - 1];
      if ((wingX - lastW.x) * (wingX - lastW.x) + (wingY - lastW.y) * (wingY - lastW.y) > 180 * 180) {
        jc.wingTrail.length = 0;
        jc.tailTrail.length = 0;
      }
    }

    var highEnergy = player.dashTimer > 0 || player.bashMomentumTimer > 0.02;
    jc.trailTimer -= dt;
    if (moving && jc.trailTimer <= 0) {
      jc.trailTimer = highEnergy ? 0.011 : 0.016;
      var energyLvl = highEnergy ? 1.0 : clamp(speedTotal / 420, 0.45, 0.92);
      var trailDur = highEnergy ? 0.46 : 0.32;

      jc.wingTrail.push({
        x: wingX,
        y: wingY,
        vx: -player.vx * 0.06,
        vy: -10,
        life: 0,
        dur: trailDur,
        width: highEnergy ? 5.2 : 3.4,
        energy: energyLvl
      });
      jc.tailTrail.push({
        x: tailX,
        y: tailY,
        vx: -player.vx * 0.05,
        vy: -6,
        life: 0,
        dur: trailDur * 1.08,
        width: highEnergy ? 4.4 : 2.8,
        energy: energyLvl
      });
      if (jc.wingTrail.length > 26) jc.wingTrail.shift();
      if (jc.tailTrail.length > 26) jc.tailTrail.shift();
    }

    for (j = jc.wingTrail.length - 1; j >= 0; j--) {
      var wp = jc.wingTrail[j];
      wp.life += dt;
      wp.x += wp.vx * dt;
      wp.y += wp.vy * dt;
      if (wp.life >= wp.dur) jc.wingTrail.splice(j, 1);
    }
    for (j = jc.tailTrail.length - 1; j >= 0; j--) {
      var tp = jc.tailTrail[j];
      tp.life += dt;
      tp.x += tp.vx * dt;
      tp.y += tp.vy * dt;
      if (tp.life >= tp.dur) jc.tailTrail.splice(j, 1);
    }

    // Subtle upward-drifting energy sparks when idle, or light motes shedding off trails while moving
    jc.moteTimer -= dt;
    if (jc.moteTimer <= 0) {
      jc.moteTimer = moving ? 0.055 : 0.19;
      var useTail = Math.random() > 0.5;
      var mx0 = useTail ? tailX : wingX;
      var my0 = useTail ? tailY : wingY;
      jc.motes.push({
        x: mx0 + (Math.random() - 0.5) * 10,
        y: my0 + (Math.random() - 0.5) * 8,
        vx: moving ? -player.vx * 0.1 + (Math.random() - 0.5) * 20 : (Math.random() - 0.5) * 12,
        vy: moving ? -12 - Math.random() * 20 : -16 - Math.random() * 18,
        r: moving ? 1.3 + Math.random() * 1.6 : 1.0 + Math.random() * 1.2,
        life: 0,
        dur: moving ? 0.42 + Math.random() * 0.25 : 0.55 + Math.random() * 0.35,
        cyan: Math.random() > 0.3
      });
      if (jc.motes.length > 22) jc.motes.shift();
    }
    for (j = jc.motes.length - 1; j >= 0; j--) {
      var mt = jc.motes[j];
      mt.life += dt;
      mt.x += mt.vx * dt;
      mt.y += mt.vy * dt;
      mt.vx *= Math.max(0, 1 - 2.6 * dt);
      if (mt.life >= mt.dur) jc.motes.splice(j, 1);
    }

    // Smooth torso lean & crouch targets
    var targetLean = 0;
    var targetCrouch = 0;
    if (anim.state === 'run') {
      targetLean = clamp(player.vx / 345, -1, 1) * 0.28;
      anim.runPhase += (absVx / 345) * dt * 13.5;

      // Footstep sync: spawn spark + tiny ring when each foot hits ground crossing
      var footWave = Math.sin(anim.runPhase);
      var footSide = footWave >= 0 ? 1 : -1;
      if (footSide !== anim.prevFootSide) {
        anim.prevFootSide = footSide;
        var fx = player.x + player.w * 0.5 - player.facing * 2;
        var fy = player.y + player.h;
        anim.footSparks.push({ x: fx, y: fy, life: 0, dur: 0.24, r: 2 });
        this._ambientDust.push({
          x: fx,
          y: fy - 1,
          vx: -player.facing * (30 + Math.random() * 40),
          vy: -16 - Math.random() * 24,
          size: 2 + Math.random() * 1.8,
          life: 0,
          dur: 0.24,
          color: Math.random() > 0.4 ? 'rgba(130, 255, 248, 0.75)' : 'rgba(225, 250, 255, 0.7)'
        });
      }
    } else if (anim.state === 'skid') {
      targetLean = -Math.sign(player.vx) * 0.28;
      targetCrouch = 3;
      if (Math.random() < dt * 26) {
        this._ambientDust.push({
          x: player.x + player.w * 0.5 + Math.sign(player.vx) * 8,
          y: player.y + player.h - 1,
          vx: Math.sign(player.vx) * (35 + Math.random() * 40),
          vy: -18 - Math.random() * 24,
          size: 2,
          life: 0,
          dur: 0.22,
          color: 'rgba(160, 255, 250, 0.8)'
        });
      }
    } else if (anim.state === 'land') {
      targetCrouch = anim.landIntensity * 8.5;
    } else if (anim.state === 'dash') {
      targetLean = player.facing * 0.88;
      targetCrouch = 3;
    } else if (anim.state === 'wallSlide') {
      targetLean = -player.wallDir * 0.18;
    } else if (anim.state === 'bashAim') {
      targetCrouch = 4.5;
    } else if (anim.state === 'bashLaunch') {
      targetLean = clamp(Math.cos(Math.atan2(player.vy, player.vx)), -1, 1) * 0.65;
    }

    var leanSmooth = 1 - Math.exp(-15 * dt);
    anim.lean += (targetLean - anim.lean) * leanSmooth;
    anim.crouch += (targetCrouch - anim.crouch) * (1 - Math.exp(-17 * dt));

    // Spine curve bend & ear follow-through lag
    var targetSpine = 0;
    if (anim.state === 'run') targetSpine = clamp(player.vx / 345, -1, 1) * 4.5;
    else if (anim.state === 'skid') targetSpine = -Math.sign(player.vx) * 5.2;
    else if (anim.state === 'jump') targetSpine = player.facing * 2.2;
    else if (anim.state === 'apex') targetSpine = player.facing * 4.8;
    else if (anim.state === 'fall') targetSpine = -player.facing * 2.4;
    else if (anim.state === 'dash' || anim.state === 'bashLaunch') targetSpine = player.facing * 6.5;
    else if (anim.state === 'bashAim') targetSpine = player.facing * 5.2;

    anim.spineBend += (targetSpine - anim.spineBend) * (1 - Math.exp(-12 * dt));
    var targetEarLag = -clamp(player.vx / 420, -1.2, 1.2) * 5.5 - anim.lean * 3.5;
    anim.earLag += (targetEarLag - anim.earLag) * (1 - Math.exp(-10 * dt));

    // Smooth pose-blended foot targets relative to (cx, footY)
    var f = player.facing;
    var tfx, tfy, tbx, tby;
    if (anim.state === 'run') {
      var rp = anim.runPhase;
      var stride = 11.5;
      var lift = 7.4;
      tfx = Math.sin(rp) * stride * f;
      tfy = -Math.max(0, Math.cos(rp)) * lift;
      tbx = Math.sin(rp + Math.PI) * stride * f;
      tby = -Math.max(0, Math.cos(rp + Math.PI)) * lift;
    } else if (anim.state === 'skid') {
      tfx = Math.sign(player.vx) * 9.5;
      tfy = 0;
      tbx = -Math.sign(player.vx) * 6;
      tby = -1;
    } else if (anim.state === 'land') {
      tfx = f * 6.5;
      tfy = 0;
      tbx = -f * 6.5;
      tby = 0;
    } else if (anim.state === 'jump') {
      tfx = f * 2.5;
      tfy = 1.5;
      tbx = -f * 6.5;
      tby = -2.5;
    } else if (anim.state === 'apex') {
      tfx = f * 5;
      tfy = -5.5;
      tbx = -f * 4;
      tby = -6.5;
    } else if (anim.state === 'fall') {
      tfx = f * 4.5;
      tfy = -2;
      tbx = -f * 7.5;
      tby = -6;
    } else if (anim.state === 'wallSlide') {
      var wd = player.wallDir || f;
      tfx = wd * 10;
      tfy = -4;
      tbx = wd * 3;
      tby = 2;
    } else if (anim.state === 'wallJump') {
      tfx = f * 8.5;
      tfy = -5;
      tbx = -f * 9.5;
      tby = 1;
    } else if (anim.state === 'dash' || anim.state === 'bashLaunch') {
      tfx = -f * 15;
      tfy = -9;
      tbx = -f * 19;
      tby = -6;
    } else if (anim.state === 'bashAim') {
      tfx = f * 4;
      tfy = -4.5;
      tbx = -f * 4;
      tby = -5.5;
    } else {
      tfx = f * 4.6;
      tfy = 0;
      tbx = -f * 4.6;
      tby = 0;
    }

    var footBlend = anim.state === 'run' ? 1 - Math.exp(-32 * dt) : 1 - Math.exp(-16 * dt);
    anim.frontFootX += (tfx - anim.frontFootX) * footBlend;
    anim.frontFootY += (tfy - anim.frontFootY) * footBlend;
    anim.backFootX += (tbx - anim.backFootX) * footBlend;
    anim.backFootY += (tby - anim.backFootY) * footBlend;

    // Natural eye blink & idle ear twitch
    anim.blinkTimer -= dt;
    if (anim.blinkTimer <= 0) {
      anim.blinkClosed = 0.12;
      anim.blinkTimer = 2.6 + Math.random() * 3.8;
    }
    if (anim.blinkClosed > 0) anim.blinkClosed = Math.max(0, anim.blinkClosed - dt);

    anim.earTwitchTimer -= dt;
    if (anim.earTwitchTimer <= 0) {
      anim.earTwitch = 0.22;
      anim.earTwitchTimer = 3.2 + Math.random() * 4.5;
    }
    if (anim.earTwitch > 0) anim.earTwitch = Math.max(0, anim.earTwitch - dt);

    anim.prevOnGround = player.onGround;
    anim.prevVy = player.vy;
    anim.prevFacing = player.facing;

    // Update footstep expanding mini rings
    for (j = anim.footSparks.length - 1; j >= 0; j--) {
      var fs = anim.footSparks[j];
      fs.life += dt;
      if (fs.life >= fs.dur) anim.footSparks.splice(j, 1);
    }

    // --- 2. Update Voluminous Luminous Scarf (neck) & Glowing Physics Tail (lower back) ---
    var neckX = player.x + player.w * 0.5 - player.facing * 2 + Math.sin(anim.lean) * 12;
    var neckY = player.y + 11 + anim.crouch * 0.6;
    var tailBaseX = player.x + player.w * 0.5 - player.facing * 5;
    var tailBaseY = player.y + player.h - 14 + anim.crouch * 0.8;

    if (this._cape.length === 0) {
      for (i = 0; i < this._capeCount; i++) {
        this._cape.push({ x: neckX - player.facing * i * 5.2, y: neckY + i * 1.6 });
      }
    } else {
      var dx0 = neckX - this._cape[0].x;
      var dy0 = neckY - this._cape[0].y;
      if (dx0 * dx0 + dy0 * dy0 > 180 * 180) {
        for (i = 0; i < this._cape.length; i++) {
          this._cape[i].x = neckX - player.facing * i * 5.2;
          this._cape[i].y = neckY + i * 1.6;
        }
        this._ribbon.length = 0;
      }
    }

    if (this._tail.length === 0) {
      for (i = 0; i < this._tailCount; i++) {
        this._tail.push({ x: tailBaseX - player.facing * i * 3.8, y: tailBaseY - i * 1.2 });
      }
    } else {
      var tdx0 = tailBaseX - this._tail[0].x;
      var tdy0 = tailBaseY - this._tail[0].y;
      if (tdx0 * tdx0 + tdy0 * tdy0 > 180 * 180) {
        for (i = 0; i < this._tail.length; i++) {
          this._tail[i].x = tailBaseX - player.facing * i * 3.8;
          this._tail[i].y = tailBaseY - i * 1.2;
        }
      }
    }

    var windX = -player.facing * 28 + Math.sin(this._realTime * 2.8) * 18;
    var windY = player.inUpdraft
      ? -135 + Math.sin(this._realTime * 9) * 22
      : Math.cos(this._realTime * 3.6) * 8 + (player.dashTimer > 0 ? 2 : 34);
    var segLen = 5.4;
    var c = this._cape;
    c[0].x = neckX;
    c[0].y = neckY;

    for (j = 1; j < c.length; j++) {
      var wave = Math.sin(this._realTime * 11 - j * 0.85) * (j * 0.65);
      c[j].x += (windX - player.vx * 0.095 + wave * 4) * dt;
      c[j].y += (windY - player.vy * 0.045) * dt;

      var prev = c[j - 1];
      var dx = c[j].x - prev.x;
      var dy = c[j].y - prev.y;
      var dist = Math.sqrt(dx * dx + dy * dy) || 0.0001;
      if (dist > segLen) {
        c[j].x = prev.x + (dx / dist) * segLen;
        c[j].y = prev.y + (dy / dist) * segLen;
      }
    }

    // Glowing S-curved physics tail
    var tail = this._tail;
    var tailSeg = 3.8;
    tail[0].x = tailBaseX;
    tail[0].y = tailBaseY;
    for (j = 1; j < tail.length; j++) {
      var sCurve = Math.sin(this._realTime * 4.2 - j * 0.72) * (anim.state === 'idle' ? 22 : 10);
      var liftTail = anim.state === 'idle' ? -24 : -14;
      tail[j].x += (-player.facing * 36 - player.vx * 0.11 + sCurve) * dt;
      tail[j].y += (liftTail - player.vy * 0.05 + Math.cos(this._realTime * 3.4 - j * 0.6) * 10) * dt;

      var tp = tail[j - 1];
      var tdx = tail[j].x - tp.x;
      var tdy = tail[j].y - tp.y;
      var td = Math.sqrt(tdx * tdx + tdy * tdy) || 0.0001;
      if (td > tailSeg) {
        tail[j].x = tp.x + (tdx / td) * tailSeg;
        tail[j].y = tp.y + (tdy / td) * tailSeg;
      }
    }

    // --- 2b. Rich Fading Luminous Ribbon Trail behind the scarf ---
    var speedMag = Math.hypot(player.vx, player.vy);
    var highEnergy = player.dashTimer > 0 || player.bashMomentumTimer > 0.02;
    this._ribbonSampleTimer -= dt;
    if (this._ribbonSampleTimer <= 0 && (speedMag > 45 || highEnergy || player.inUpdraft)) {
      this._ribbonSampleTimer = highEnergy ? 0.012 : 0.022;
      var tip = c[c.length - 1];
      var mid = c[Math.floor(c.length * 0.6)];
      this._ribbon.push({
        x: (tip.x + mid.x) * 0.5,
        y: (tip.y + mid.y) * 0.5,
        life: 0,
        dur: highEnergy ? 0.52 : 0.36,
        width: highEnergy ? 9.5 : clamp(3.0 + speedMag / 160, 3.0, 5.6),
        energy: highEnergy ? 1.0 : clamp(speedMag / 480, 0.3, 0.72)
      });
      if (this._ribbon.length > 34) {
        this._ribbon.shift();
      }
      if (highEnergy && Math.random() < 0.72) {
        this._ambientDust.push({
          x: tip.x + (Math.random() - 0.5) * 6,
          y: tip.y + (Math.random() - 0.5) * 6,
          vx: -player.vx * 0.08 + (Math.random() - 0.5) * 24,
          vy: -12 + (Math.random() - 0.5) * 24,
          size: 1.8 + Math.random() * 2.2,
          life: 0,
          dur: 0.34 + Math.random() * 0.18,
          color: 'rgba(185, 255, 252, 0.85)'
        });
      }
    }

    for (j = this._ribbon.length - 1; j >= 0; j--) {
      var rb = this._ribbon[j];
      rb.life += dt;
      rb.y -= 6 * dt;
      if (rb.life >= rb.dur) {
        this._ribbon.splice(j, 1);
      }
    }
    } // end else (!USE_PROCEDURAL_SPIRIT)

    // Smoothly blend 4-biome visual palettes across all 6 zones & tick banner
    var activeBiome = state.level.getPaletteIndex
      ? state.level.getPaletteIndex(state.camera.x)
      : state.level.getBiomeIndex(state.camera.x);
    var bwRate = 1 - Math.exp(-1.5 * dt);
    for (i = 0; i < 4; i++) {
      this._biomeWeights[i] += ((i === activeBiome ? 1 : 0) - this._biomeWeights[i]) * bwRate;
    }
    if (this._bannerTimer > 0) {
      this._bannerTimer = Math.max(0, this._bannerTimer - dt);
    }

    // --- 3. Interactive Grass Spring Physics ---
    var pcx = player.x + player.w * 0.5;
    var pby = player.y + player.h;
    var pushForce = clamp(player.vx * 0.012, -5.5, 5.5);
    if (player.dashTimer > 0) pushForce *= 1.8;

    for (i = 0; i < this._grass.length; i++) {
      var g = this._grass[i];
      var gdx = Math.abs(g.x - pcx);
      var gdy = Math.abs(g.y - pby);
      if (gdx < 24 && gdy < 26 && Math.abs(player.vx) > 25) {
        g.vel += pushForce * dt * 16;
      }
      // Natural gentle cavern breeze around each blade's organic resting curve
      var targetAng = g.baseAngle + Math.sin(this._realTime * 2.1 + g.phase) * 0.13;
      g.vel += (targetAng - g.angle) * 32 * dt;
      g.vel *= Math.max(0, 1 - 6.5 * dt);
      g.angle = clamp(g.angle + g.vel * dt, -1.25, 1.25);
    }

    if (!state.lowEffects && player.onGround && Math.abs(player.vx) > 250 && Math.random() < dt * 16) {
      this._ambientDust.push({
        x: pcx, y: pby - 2, vx: -player.vx * 0.18, vy: -35 - Math.random() * 40,
        size: 3, life: 0, dur: 0.52, color: '#9ddfa7', leaf: true
      });
    }

    // --- 4. Cave Water Drips & Floor Ripples ---
    for (i = 0; i < this._drips.length; i++) {
      var dr = this._drips[i];
      if (!dr.active) {
        dr.delay -= dt;
        if (dr.delay <= 0) {
          dr.active = true;
          dr.y = dr.startY;
          dr.vy = 20;
        }
      } else {
        dr.vy = Math.min(480, dr.vy + 780 * dt);
        dr.y += dr.vy * dt;
        if (dr.y >= dr.maxY) {
          this._ripples.push({ x: dr.x, y: dr.maxY - 2, life: 0, dur: 0.45 });
          dr.active = false;
          dr.delay = 1.6 + Math.random() * 3.8;
        }
      }
    }

    for (j = this._ripples.length - 1; j >= 0; j--) {
      this._ripples[j].life += dt;
      if (this._ripples[j].life >= this._ripples[j].dur) {
        this._ripples.splice(j, 1);
      }
    }

    // Smooth bullet-time visual blend
    var targetBash = player.bashing ? 1 : 0;
    this._bashBlend += (targetBash - this._bashBlend) * Math.min(1, dt * 14);

    // Smooth per-orb interaction focus ring transition
    for (var o = 0; o < state.level.orbs.length; o++) {
      var orb = state.level.orbs[o];
      var focused =
        orb.state === 'ready' &&
        (player.bashOrb === orb || (!player.bashing && player.nearbyOrb === orb));
      var cur = this._orbFocus[orb.id] || 0;
      this._orbFocus[orb.id] = cur + ((focused ? 1 : 0) - cur) * Math.min(1, dt * 10);
    }

    // Wall-slide soft shimmer motes
    if (player.wallSliding && Math.random() < dt * 20) {
      var wx = player.wallDir > 0 ? player.x + player.w : player.x;
      this._ambientDust.push({
        x: wx,
        y: player.y + 8 + Math.random() * (player.h - 14),
        vx: -player.wallDir * (12 + Math.random() * 28),
        vy: -25 - Math.random() * 35,
        size: 1.6 + Math.random() * 1.8,
        life: 0,
        dur: 0.25 + Math.random() * 0.18,
        color: 'rgba(110, 255, 245, 0.72)'
      });
    }

    // Update ambient dust
    for (j = this._ambientDust.length - 1; j >= 0; j--) {
      var d = this._ambientDust[j];
      d.life += dt;
      if (d.life >= d.dur) {
        this._ambientDust.splice(j, 1);
        continue;
      }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vx *= Math.max(0, 1 - 4 * dt);
    }
  };

  Renderer.prototype._drawCaveLayer = function (ctx, img, cam, speedX, speedY, opacity) {
    if (!img.complete || !img.naturalWidth || !this.height) return false;
    var h = Math.ceil(this.height * 1.24);
    var w = Math.ceil(h * img.naturalWidth / img.naturalHeight);
    var margin = (h - this.height) / 2;
    var y = -margin * (1 + Math.tanh((cam.y - 400) * speedY / margin));
    var start = (this.width - w) / 2 - (cam.x - this.width / 2) * speedX;
    var first = Math.floor(-start / w);
    ctx.save();
    ctx.globalAlpha = opacity;
    // Mirror adjacent tiles so both edges share the same source pixels.
    for (var i = first; start + i * w < this.width; i++) {
      var x = Math.round((start + i * w) * this.dpr) / this.dpr;
      var end = Math.round((start + (i + 1) * w) * this.dpr) / this.dpr;
      ctx.save();
      if (i % 2) {
        ctx.translate(end, y);
        ctx.scale(-1, 1);
      } else {
        ctx.translate(x, y);
      }
      ctx.drawImage(img, 0, 0, end - x, h);
      ctx.restore();
    }
    ctx.restore();
    return true;
  };

  Renderer.prototype.render = function (state) {
    var now = performance.now() / 1000;
    var dt = this._lastTime ? Math.min(0.05, Math.max(0.001, now - this._lastTime)) : 0.016;
    this._lastTime = now;
    this._realTime += dt;

    var ctx = this.ctx;
    var cfg = window.Game.Config;
    var colors = cfg.COLORS;
    var cam = state.camera;
    var off = cam.getRenderOffset();

    this._buildPlatformCache(state.level.platforms);
    this._updateVisualState(state, dt);

    // 1. 4-Biome smoothly crossfading atmospheric sky/cavern palette
    var bw = this._biomeWeights;
    function mix4(c0, c1, c2, c3) {
      var r = Math.round(c0[0] * bw[0] + c1[0] * bw[1] + c2[0] * bw[2] + c3[0] * bw[3]);
      var g = Math.round(c0[1] * bw[0] + c1[1] * bw[1] + c2[1] * bw[2] + c3[1] * bw[3]);
      var b = Math.round(c0[2] * bw[0] + c1[2] * bw[1] + c2[2] * bw[2] + c3[2] * bw[3]);
      return 'rgb(' + r + ',' + g + ',' + b + ')';
    }

    var topCol = mix4([4, 9, 20], [10, 8, 28], [20, 9, 10], [16, 18, 26]);
    var midCol = mix4([7, 22, 36], [18, 17, 48], [34, 14, 14], [30, 32, 34]);
    var botCol = mix4([12, 38, 50], [28, 34, 78], [52, 22, 16], [56, 48, 32]);

    var bgGrad = ctx.createLinearGradient(0, 0, 0, this.height);
    bgGrad.addColorStop(0, topCol);
    bgGrad.addColorStop(0.55, midCol);
    bgGrad.addColorStop(1, botCol);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Horizon glow tint smoothly matched to current biome
    var horGlow = ctx.createRadialGradient(
      this.width * 0.52,
      this.height * 0.62,
      40,
      this.width * 0.52,
      this.height * 0.62,
      Math.max(this.width, this.height) * 0.72
    );
    var gr = Math.round(34 * bw[0] + 108 * bw[1] + 225 * bw[2] + 245 * bw[3]);
    var gg = Math.round(158 * bw[0] + 120 * bw[1] + 95 * bw[2] + 205 * bw[3]);
    var gb = Math.round(176 * bw[0] + 235 * bw[1] + 45 * bw[2] + 108 * bw[3]);
    horGlow.addColorStop(0, 'rgba(' + gr + ',' + gg + ',' + gb + ', 0.16)');
    horGlow.addColorStop(0.5, 'rgba(' + gr + ',' + gg + ',' + gb + ', 0.05)');
    horGlow.addColorStop(1, 'rgba(4, 9, 20, 0)');
    ctx.fillStyle = horGlow;
    ctx.fillRect(0, 0, this.width, this.height);

    // 2. Parallax Layer 1: Distant ruined gothic arches & pillars
    if (!this._drawCaveLayer(ctx, this._farCave, cam, 0.15, 0.10, 0.86)) {
      this._drawFarArches(ctx, cam, state.time);
    }

    // 3. Diagonal breathing volumetric god rays (biome-colored)
    this._drawGodRays(ctx, cam, [gr, gg, gb]);

    // Mist and light stay behind the root silhouettes.
    if (!state.lowEffects) this._drawWeather(ctx, state);
    this._drawMistBand(ctx, cam, 0.18, this.height * 0.68, 180, 'rgba(40, 140, 160, 0.08)', 1.0);

    var midReady = this._drawCaveLayer(ctx, this._midCave, cam, 0.38, 0.35, 0.82);
    if (!midReady) {
      this._drawMidRocks(ctx, cam);
      this._drawVines(ctx, cam);
    }
    this._drawSpores(ctx, cam);

    // 7. World space (with gentle camera zoom & pixel-rounded offset to prevent shimmer)
    ctx.save();
    ctx.translate(off.x, off.y);
    if (Math.abs(off.zoom - 1) > 0.0005) {
      ctx.scale(off.zoom, off.zoom);
    }

    if (state.mode !== 'title') {
      this._drawHints(ctx, state.level.hints, state.player, colors);
    }
    this._drawUpdrafts(ctx, state.level.updrafts, this._realTime);
    this._drawCheckpoints(ctx, state.level.checkpoints, this._realTime, colors);
    this._drawGoal(ctx, state.level.goal, this._realTime, state.completed, colors);
    this._drawPlatforms(ctx, state.level.platforms, colors);
    this._drawCrystals(ctx, state.level.crystals, this._realTime);
    this._drawEnemies(ctx, state.level);
    this._drawPogoOrbs(ctx, state.level.pogoOrbs, this._realTime);
    this._drawThorns(ctx, state.level.thorns);
    this._drawBounceSpores(ctx, state.level.spores, this._realTime);
    this._drawGrass(ctx);
    this._drawDrips(ctx);
    this._drawOrbs(ctx, state.level.orbs, state.player, this._realTime, cfg);
    this._drawAmbientDust(ctx);
    this._drawParticles(ctx, state.particles);
    if (state.ghost && state.mode === 'playing') {
      var ghost = state.ghost;
      ctx.save();
      ctx.translate(ghost.x + 12, ghost.y + 18);
      ctx.scale(ghost.facing, 1);
      ctx.globalAlpha = 0.48;
      ctx.fillStyle = '#e1c2ff';
      ctx.shadowColor = '#b783ff';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(-24, 12);
      ctx.quadraticCurveTo(-5, 14, -7, -8);
      ctx.lineTo(-13, -22);
      ctx.lineTo(-2, -14);
      ctx.lineTo(5, -22);
      ctx.bezierCurveTo(18, -6, 10, 3, 4, 4);
      ctx.quadraticCurveTo(0, 20, -24, 12);
      ctx.fill();
      ctx.fillStyle = '#411d6e';
      ctx.fillRect(4, -9, 3, 5);
      ctx.restore();
    }
    if (!state.lowEffects) this._drawSpiritLight(ctx, state.player);
    this._drawPlayer(ctx, state.player, colors);

    ctx.restore();

    // 9. Low-depth mist veil
    this._drawMistBand(ctx, cam, 0.36, this.height * 0.88, 150, 'rgba(32, 118, 138, 0.09)', -0.7);

    // 9b. Hollow Knight / Ori signature Foreground Parallax Framing Silhouettes (1.22x speed)
    if (!midReady) this._drawForegroundParallax(ctx, cam);

    // 10. High-speed motion lines during Dash or Bash launch
    this._drawSpeedLines(ctx, state.player);

    // 11. Subtle dark vignette (deepens & cools smoothly during Bash bullet-time)
    this._drawVignette(ctx);

    // 12. Bash aiming ray drawn crisp above the darkened bullet-time vignette
    if (state.player.bashing && state.player.bashOrb) {
      ctx.save();
      ctx.translate(off.x, off.y);
      if (Math.abs(off.zoom - 1) > 0.0005) {
        ctx.scale(off.zoom, off.zoom);
      }
      this._drawBashAim(ctx, state.player, colors);
      ctx.restore();
    }

    // 13. Minimal crisp HUD + Hollow Knight-style biome banner
    this._drawHud(ctx, state, colors);
    this._drawBiomeBanner(ctx);

    // 14. Respawn fade overlay
    if (state.fadeAlpha > 0.001) {
      ctx.fillStyle = 'rgba(4, 9, 18, ' + Math.min(1, state.fadeAlpha).toFixed(3) + ')';
      ctx.fillRect(0, 0, this.width, this.height);
    }
  };

  Renderer.prototype._drawFarArches = function (ctx, cam) {
    var parallax = 0.1;
    var span = this._farArches.length * 320;
    var offsetX = Math.round(cam.x * parallax);
    var offsetY = Math.round(-cam.y * 0.04);

    ctx.fillStyle = '#071321';
    for (var i = 0; i < this._farArches.length; i++) {
      var a = this._farArches[i];
      var sx = (((a.x - offsetX) % span) + span) % span - 300;
      if (sx > this.width + 260) continue;

      var topY = this.height - a.h + offsetY;
      var pw = a.pillarW;

      // Left weathered broken pillar (beveled/crumbled stone top, not a flat rectangle)
      ctx.beginPath();
      ctx.moveTo(sx, this.height + 160);
      ctx.lineTo(sx, topY + 14);
      ctx.lineTo(sx + pw * 0.35, topY - 4);
      ctx.lineTo(sx + pw * 0.72, topY + 8);
      ctx.lineTo(sx + pw, topY + 20);
      ctx.lineTo(sx + pw, this.height + 160);
      ctx.closePath();
      ctx.fill();

      if (!a.broken) {
        // Right weathered pillar
        var rx = sx + a.w - pw;
        ctx.beginPath();
        ctx.moveTo(rx, this.height + 160);
        ctx.lineTo(rx, topY + 34);
        ctx.lineTo(rx + pw * 0.45, topY + 16);
        ctx.lineTo(rx + pw, topY + 28);
        ctx.lineTo(rx + pw, this.height + 160);
        ctx.closePath();
        ctx.fill();

        // Gothic weathered arch span
        ctx.beginPath();
        ctx.moveTo(sx + 2, topY + 55);
        ctx.quadraticCurveTo(sx + a.w * 0.5, topY - 42, sx + a.w - 2, topY + 70);
        ctx.lineTo(sx + a.w - 2, topY + 94);
        ctx.quadraticCurveTo(sx + a.w * 0.5, topY - 6, sx + 2, topY + 84);
        ctx.closePath();
        ctx.fill();

        // Delicate hanging vine from arch center
        var vx = sx + a.w * 0.5;
        var sw = Math.sin(this._realTime * 0.9 + i) * 7;
        ctx.strokeStyle = 'rgba(11, 28, 40, 0.78)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(vx, topY + 28);
        ctx.quadraticCurveTo(vx + sw * 0.5, topY + 78, vx + sw, topY + 128);
        ctx.stroke();
      }

      if (a.hasGlow) {
        var gx = sx + a.w * 0.5;
        var gy = topY + 70;
        var rad = ctx.createRadialGradient(gx, gy, 4, gx, gy, 72);
        rad.addColorStop(0, 'rgba(72, 210, 220, 0.08)');
        rad.addColorStop(1, 'rgba(72, 210, 220, 0)');
        ctx.fillStyle = rad;
        ctx.beginPath();
        ctx.arc(gx, gy, 72, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#071321';
      }
    }
  };

  Renderer.prototype._drawGodRays = function (ctx, cam, tintRgb) {
    var parallax = 0.14;
    var span = this._godRays.length * 380;
    var offsetX = cam.x * parallax;
    var cr = tintRgb ? tintRgb[0] : 92;
    var cg = tintRgb ? tintRgb[1] : 235;
    var cb = tintRgb ? tintRgb[2] : 240;

    ctx.save();
    ctx.globalCompositeOperation = 'screen';

    for (var i = 0; i < this._godRays.length; i++) {
      var r = this._godRays[i];
      var sx = (((r.x - offsetX) % span) + span) % span - 280;
      if (sx > this.width + 320) continue;

      var breath = 0.65 + 0.35 * Math.sin(this._realTime * r.speed + r.phase);
      var a = r.alpha * breath * (1 + this._biomeWeights[3] * 0.65);

      var grad = ctx.createLinearGradient(sx, 0, sx - r.skew, this.height);
      grad.addColorStop(0, 'rgba(' + cr + ',' + cg + ',' + cb + ',' + (a * 1.15).toFixed(4) + ')');
      grad.addColorStop(0.55, 'rgba(' + cr + ',' + cg + ',' + cb + ',' + (a * 0.4).toFixed(4) + ')');
      grad.addColorStop(1, 'rgba(18, 40, 60, 0)');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(sx, -20);
      ctx.lineTo(sx + r.w, -20);
      ctx.lineTo(sx + r.w - r.skew, this.height + 20);
      ctx.lineTo(sx - r.skew, this.height + 20);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  };

  Renderer.prototype._drawMidRocks = function (ctx, cam) {
    var parallax = 0.24;
    var span = this._midRocks.length * 240;
    var offsetX = Math.round(cam.x * parallax);
    var offsetY = Math.round(-cam.y * 0.08);

    ctx.fillStyle = '#081724';
    for (var i = 0; i < this._midRocks.length; i++) {
      var m = this._midRocks[i];
      var sx = (((m.x - offsetX) % span) + span) % span - 260;
      if (sx > this.width + 260) continue;

      if (m.isCeiling) {
        // Hanging stalactite mass
        ctx.beginPath();
        ctx.moveTo(sx, -20);
        ctx.lineTo(sx + m.w, -20);
        ctx.lineTo(sx + m.w * (m.peakOffset + 0.14), m.h * 0.42 + offsetY * 0.4);
        ctx.lineTo(sx + m.w * m.peakOffset, m.h * 0.72 + offsetY * 0.4);
        ctx.lineTo(sx + m.w * (m.peakOffset - 0.18), m.h * 0.35 + offsetY * 0.4);
        ctx.closePath();
        ctx.fill();
      } else {
        // Rising rock spire
        var baseY = this.height + 60;
        var topY = this.height - m.h + offsetY;
        ctx.beginPath();
        ctx.moveTo(sx, baseY);
        ctx.lineTo(sx + m.w * (m.peakOffset - 0.2), topY + 60);
        ctx.lineTo(sx + m.w * m.peakOffset, topY);
        ctx.lineTo(sx + m.w * (m.peakOffset + 0.22), topY + 45);
        ctx.lineTo(sx + m.w, baseY);
        ctx.closePath();
        ctx.fill();
      }
    }
  };

  Renderer.prototype._drawVines = function (ctx, cam) {
    var parallax = 0.42;
    var span = this._vines.length * 165;
    var offsetX = cam.x * parallax;

    ctx.lineCap = 'round';
    for (var i = 0; i < this._vines.length; i++) {
      var v = this._vines[i];
      var sx = (((v.x - offsetX) % span) + span) % span - 120;
      if (sx > this.width + 120) continue;

      var sway = Math.sin(this._realTime * v.swaySpeed + v.phase) * v.swayAmp;
      var ctrlX = sx + sway * 0.45;
      var ctrlY = v.len * 0.55;
      var tipX = sx + sway;
      var tipY = v.len;

      ctx.strokeStyle = 'rgba(12, 34, 46, 0.85)';
      ctx.lineWidth = v.thickness;
      ctx.beginPath();
      ctx.moveTo(sx, -10);
      ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
      ctx.stroke();

      // Tiny glowing bud/spore at vine tip
      if (v.glowTip) {
        var glow = ctx.createRadialGradient(tipX, tipY, 0.5, tipX, tipY, 10);
        glow.addColorStop(0, 'rgba(115, 255, 245, 0.72)');
        glow.addColorStop(1, 'rgba(45, 210, 220, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(tipX, tipY, 10, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  };

  Renderer.prototype._drawMistBand = function (ctx, cam, parallax, baseY, height, color, driftSpeed) {
    var grad = ctx.createLinearGradient(0, baseY - height * 0.5, 0, baseY + height * 0.5);
    grad.addColorStop(0, 'rgba(20, 90, 110, 0)');
    grad.addColorStop(0.5, color);
    grad.addColorStop(1, 'rgba(10, 40, 58, 0)');
    ctx.fillStyle = grad;

    var waveOffset = (-cam.x * parallax + this._realTime * 18 * driftSpeed) % 420;
    ctx.beginPath();
    ctx.moveTo(-420, this.height + 20);
    for (var x = -420 + waveOffset; x <= this.width + 420; x += 210) {
      var wy = baseY + Math.sin(x * 0.008 + this._realTime * 0.5) * 18;
      ctx.quadraticCurveTo(x + 105, wy - 28, x + 210, wy);
    }
    ctx.lineTo(this.width + 420, this.height + 20);
    ctx.closePath();
    ctx.fill();
  };

  Renderer.prototype._drawPlatforms = function (ctx, platforms, colors) {
    var entries = this._platformCache.entries;
    var i, j, e, p;

    for (i = 0; i < entries.length; i++) {
      e = entries[i];
      p = platforms[i] || e.p;

      // Crumbling ancient stone broken/reforming ghost outline
      if (p.crumble && p.crumbleState === 'broken') {
        var pct = Math.min(1, p.crumbleTimer / window.Game.Config.CRUMBLE_RESPAWN_TIME);
        ctx.save();
        ctx.strokeStyle = 'rgba(155, 210, 255, ' + (0.14 + pct * 0.36).toFixed(3) + ')';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 5]);
        ctx.strokeRect(p.x + 2, p.y + 2, p.w - 4, p.h - 4);
        ctx.setLineDash([]);
        ctx.restore();
        continue;
      }

      ctx.save();
      if (p.crumble && p.crumbleState === 'shaking') {
        ctx.translate(p.shakeX, p.shakeY);
      }

      // 0. Delicate swaying roots hanging from floating rock undersides
      ctx.strokeStyle = 'rgba(11, 24, 34, 0.88)';
      ctx.lineWidth = 1.4;
      for (j = 0; j < e.hangingRoots.length; j++) {
        var hr = e.hangingRoots[j];
        var sw = Math.sin(this._realTime * 1.4 + hr.phase) * hr.sway;
        ctx.beginPath();
        ctx.moveTo(hr.x, hr.y);
        ctx.quadraticCurveTo(hr.x + sw * 0.5, hr.y + hr.len * 0.55, hr.x + sw, hr.y + hr.len);
        ctx.stroke();
      }

      // 1. Hand-crafted organic cavern rock polygon (top-to-bottom natural stone gradient, zero neon box!)
      var rockGrad = ctx.createLinearGradient(p.x, p.y, p.x, p.y + Math.min(p.h, 240));
      rockGrad.addColorStop(0, '#182636');
      rockGrad.addColorStop(0.28, '#0f1926');
      rockGrad.addColorStop(1, '#060b13');
      ctx.fillStyle = rockGrad;

      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + p.w, p.y);
      for (j = 0; j < e.rightEdge.length; j++) {
        ctx.lineTo(e.rightEdge[j].x, e.rightEdge[j].y);
      }
      ctx.lineTo(p.x + p.w, p.y + p.h);
      for (j = e.bottomJags.length - 1; j >= 0; j--) {
        ctx.lineTo(e.bottomJags[j].x, p.y + p.h + e.bottomJags[j].dy);
      }
      for (j = e.leftEdge.length - 1; j >= 0; j--) {
        ctx.lineTo(e.leftEdge[j].x, e.leftEdge[j].y);
      }
      ctx.closePath();
      ctx.fill();

      // The current path and pattern share the world transform, including zoom.
      if (this._stonePattern) {
        ctx.save();
        ctx.strokeStyle = '#040914';
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.fillStyle = this._stonePattern;
        ctx.globalAlpha = 0.84;
        ctx.fill();
        ctx.restore();
      } else if (p.w > 18 && p.h > 18) {
        ctx.fillStyle = 'rgba(26, 42, 58, 0.34)';
        for (j = 0; j < e.innerFacets.length; j++) {
          var f = e.innerFacets[j];
          ctx.beginPath();
          ctx.moveTo(f.x1, f.y1);
          ctx.lineTo(f.x2, f.y2);
          ctx.lineTo(f.x3, f.y3);
          ctx.lineTo(f.x4, f.y4);
          ctx.closePath();
          ctx.fill();
        }

        ctx.strokeStyle = 'rgba(4, 8, 15, 0.65)';
        ctx.lineWidth = 1.25;
        for (j = 0; j < e.strataLines.length; j++) {
          var st = e.strataLines[j];
          ctx.beginPath();
          ctx.moveTo(st.x1, st.y1);
          ctx.lineTo(st.x2, st.y2);
          ctx.stroke();
        }
      }

      // 3. Subtle rock fissure cracks from top lip
      ctx.strokeStyle = 'rgba(5, 9, 17, 0.78)';
      ctx.lineWidth = 1.3;
      for (j = 0; j < e.topCracks.length; j++) {
        var cr = e.topCracks[j];
        ctx.beginPath();
        ctx.moveTo(cr.x, p.y + 3);
        ctx.lineTo(cr.x + cr.dx, p.y + cr.len);
        ctx.stroke();
      }

      // 4. Embedded muted crystal accents
      for (j = 0; j < e.crystals.length; j++) {
        var cry = e.crystals[j];
        var pulse = 0.6 + 0.4 * Math.sin(this._realTime * 2.0 + cry.phase);
        var dir = cry.hanging ? 1 : -1;

        ctx.save();
        ctx.translate(cry.x, cry.y);
        ctx.rotate(cry.tilt);

        var cGlow = ctx.createRadialGradient(0, dir * cry.h * 0.5, 1, 0, dir * cry.h * 0.5, cry.h * 1.35);
        cGlow.addColorStop(0, 'rgba(85, 232, 222, ' + (0.22 * pulse).toFixed(3) + ')');
        cGlow.addColorStop(1, 'rgba(85, 232, 222, 0)');
        ctx.fillStyle = cGlow;
        ctx.beginPath();
        ctx.arc(0, dir * cry.h * 0.5, cry.h * 1.35, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#4ad8cf';
        ctx.globalAlpha = 0.65 + 0.2 * pulse;
        ctx.beginPath();
        ctx.moveTo(-cry.w * 0.5, 0);
        ctx.lineTo(0, dir * cry.h);
        ctx.lineTo(cry.w * 0.5, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // 5. Subtle climbable side stone highlight (only on tall chimney walls, no neon laser!)
      if (e.isTallWall) {
        ctx.strokeStyle = 'rgba(110, 210, 210, 0.34)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(p.x + 1, p.y + 4);
        ctx.lineTo(p.x + 1, p.y + p.h - 4);
        ctx.moveTo(p.x + p.w - 1, p.y + 4);
        ctx.lineTo(p.x + p.w - 1, p.y + p.h - 4);
        ctx.stroke();
      }

      // 6. Organic undulating deep emerald-teal moss cap on walkable top surface
      ctx.fillStyle = '#124144';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + p.w, p.y);
      for (j = e.mossCap.length - 1; j >= 0; j--) {
        ctx.lineTo(e.mossCap[j].x, p.y + e.mossCap[j].drop);
      }
      ctx.closePath();
      ctx.fill();

      // Lighter overlapping moss tufts
      for (j = 0; j < e.mossTufts.length; j++) {
        var mt = e.mossTufts[j];
        ctx.fillStyle = mt.highlight ? '#237572' : '#185457';
        ctx.beginPath();
        ctx.moveTo(mt.x, p.y + 0.5);
        ctx.quadraticCurveTo(mt.x + mt.w * 0.5, p.y + mt.drop + 4, mt.x + mt.w, p.y + 0.5);
        ctx.closePath();
        ctx.fill();
      }

      // Delicate natural rim highlight on walkable top edge (crisp readability without neon look)
      ctx.beginPath();
      ctx.moveTo(p.x + 2, p.y + 0.8);
      ctx.lineTo(p.x + p.w - 2, p.y + 0.8);
      if (p.crumble) {
        ctx.strokeStyle = p.crumbleState === 'shaking'
          ? 'rgba(255, 200, 140, 0.85)'
          : 'rgba(170, 210, 255, 0.6)';
        ctx.lineWidth = 1.8;
      } else {
        ctx.strokeStyle = 'rgba(54, 201, 212, 0.20)';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = '#46E2E8';
        ctx.lineWidth = 1.4;
      }
      ctx.stroke();

      // Crumble fracture warning glow
      if (p.crumble) {
        ctx.strokeStyle =
          p.crumbleState === 'shaking'
            ? 'rgba(255, 195, 130, 0.72)'
            : 'rgba(140, 190, 240, 0.28)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(p.x + p.w * 0.3, p.y + 2);
        ctx.lineTo(p.x + p.w * 0.36, p.y + p.h * 0.55);
        ctx.lineTo(p.x + p.w * 0.28, p.y + p.h - 3);
        ctx.moveTo(p.x + p.w * 0.68, p.y + 2);
        ctx.lineTo(p.x + p.w * 0.62, p.y + p.h * 0.6);
        ctx.lineTo(p.x + p.w * 0.72, p.y + p.h - 3);
        ctx.stroke();
      }

      ctx.restore();
    }
  };

  Renderer.prototype._drawUpdrafts = function (ctx, updrafts, time) {
    if (!updrafts) return;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';

    for (var i = 0; i < updrafts.length; i++) {
      var u = updrafts[i];
      var grad = ctx.createLinearGradient(u.x, u.y + u.h, u.x, u.y);
      grad.addColorStop(0, 'rgba(130, 220, 255, 0.02)');
      grad.addColorStop(0.5, 'rgba(140, 230, 255, 0.11)');
      grad.addColorStop(1, 'rgba(170, 240, 255, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(u.x, u.y, u.w, u.h);

      // Rising translucent wind ribbons
      ctx.lineCap = 'round';
      for (var s = 0; s < 5; s++) {
        var frac = (time * 0.95 + s * 0.21 + i * 0.3) % 1;
        var sx = u.x + ((s + 0.5) / 5) * u.w + Math.sin(frac * Math.PI * 3 + s) * 8;
        var sy = u.y + u.h - frac * u.h;
        var len = 42 + (s % 2) * 26;
        var alpha = Math.sin(frac * Math.PI) * 0.38;
        ctx.strokeStyle = 'rgba(195, 242, 255, ' + alpha.toFixed(3) + ')';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.sin(frac * 5) * 4, Math.max(u.y, sy - len));
        ctx.stroke();
      }
    }
    ctx.restore();
  };

  Renderer.prototype._drawThorns = function (ctx, thorns) {
    if (!thorns) return;
    for (var i = 0; i < thorns.length; i++) {
      var t = thorns[i];
      var baseY = t.y + t.h;
      var count = Math.max(4, Math.floor(t.w / 14));
      var step = t.w / count;

      // Dark jagged bramble thorns with subtle ember-crimson rim highlight
      ctx.fillStyle = '#180c12';
      ctx.strokeStyle = 'rgba(215, 78, 86, 0.55)';
      ctx.lineWidth = 1.25;

      ctx.beginPath();
      ctx.moveTo(t.x, baseY + 2);
      for (var s = 0; s < count; s++) {
        var sx = t.x + s * step;
        var peakH = t.h * (0.78 + ((s * 7) % 3) * 0.14);
        ctx.lineTo(sx + step * 0.48, baseY - peakH);
        ctx.lineTo(sx + step, baseY + 2);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  };

  Renderer.prototype._drawBounceSpores = function (ctx, spores, time) {
    if (!spores) return;
    for (var i = 0; i < spores.length; i++) {
      var sp = spores[i];
      var pulse = 0.8 + 0.2 * Math.sin(time * 3.4 + sp.phase);
      var sq = sp.squash;
      var scaleX = 1 + sq * 0.34;
      var scaleY = 1 - sq * 0.32;

      ctx.save();
      ctx.translate(sp.x, sp.y);
      ctx.scale(scaleX, scaleY);

      // Luminous emerald/mint aura
      var glow = ctx.createRadialGradient(0, -10, 3, 0, -10, 44);
      glow.addColorStop(0, 'rgba(135, 255, 198, ' + (0.42 * pulse).toFixed(3) + ')');
      glow.addColorStop(1, 'rgba(135, 255, 198, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, -10, 44, 0, Math.PI * 2);
      ctx.fill();

      // Organic stalk
      ctx.fillStyle = '#254a46';
      ctx.beginPath();
      ctx.moveTo(-6, 1);
      ctx.quadraticCurveTo(-4, -8, -5, -14);
      ctx.lineTo(5, -14);
      ctx.quadraticCurveTo(4, -8, 6, 1);
      ctx.closePath();
      ctx.fill();

      // Elastic glowing mushroom cap
      ctx.fillStyle = '#7affc2';
      ctx.beginPath();
      ctx.ellipse(0, -14, sp.radius * 0.96, sp.radius * 0.54, 0, Math.PI, Math.PI * 2);
      ctx.quadraticCurveTo(0, -8, -sp.radius * 0.96, -14);
      ctx.closePath();
      ctx.fill();

      // Inner bright highlight rim
      ctx.strokeStyle = '#e8fff4';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(0, -15, sp.radius * 0.72, sp.radius * 0.32, 0, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();

      ctx.restore();
    }
  };

  // Subtle weathered ancient stone rune carvings blended softly into background cave rock
  Renderer.prototype._drawHints = function (ctx, hints, player) {
    var pc = player.getCenter();
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (var i = 0; i < hints.length; i++) {
      var h = hints[i];
      if (h.opacity <= 0) continue;
      ctx.globalAlpha = h.opacity;
      var dist = Math.hypot(pc.x - h.x, pc.y - h.y);
      var glowAlpha = clamp(1 - (dist - 110) / 230, 0.08, 0.92);

      // Softly blended background stone carving (auto-widens for Turkish key hints)
      var tw = Math.max(88, Math.max(h.key.length, h.label.length) * 6.8 + 26);
      var th = 52;
      ctx.fillStyle = 'rgba(9, 19, 30, 0.36)';
      ctx.beginPath();
      ctx.moveTo(h.x - tw * 0.48, h.y + th * 0.48);
      ctx.lineTo(h.x - tw * 0.44, h.y - th * 0.28);
      ctx.lineTo(h.x - tw * 0.14, h.y - th * 0.48);
      ctx.lineTo(h.x + tw * 0.18, h.y - th * 0.44);
      ctx.lineTo(h.x + tw * 0.46, h.y - th * 0.24);
      ctx.lineTo(h.x + tw * 0.48, h.y + th * 0.48);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(120, 175, 190, ' + (0.06 + glowAlpha * 0.14).toFixed(3) + ')';
      ctx.lineWidth = 1;
      ctx.stroke();

      if (glowAlpha > 0.22) {
        var rg = ctx.createRadialGradient(h.x, h.y, 3, h.x, h.y, 48);
        rg.addColorStop(0, 'rgba(135, 245, 238, ' + (glowAlpha * 0.14).toFixed(3) + ')');
        rg.addColorStop(1, 'rgba(135, 245, 238, 0)');
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(h.x, h.y, 48, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.font = '600 11.5px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = 'rgba(205, 245, 248, ' + (0.18 + glowAlpha * 0.65).toFixed(3) + ')';
      ctx.fillText(h.key, h.x, h.y - 6);

      ctx.font = '500 9px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = 'rgba(155, 205, 218, ' + (0.14 + glowAlpha * 0.52).toFixed(3) + ')';
      ctx.fillText(h.label, h.x, h.y + 10);
    }
    ctx.restore();
  };

  // Faceted Thin Spirit Crystals (cyan) & Heavy Seal Doors (violet-gold runic monoliths)
  Renderer.prototype._drawCrystals = function (ctx, crystals, time) {
    if (!crystals || crystals.length === 0) return;

    for (var i = 0; i < crystals.length; i++) {
      var cr = crystals[i];
      if (cr.broken) continue;

      var pulse = 0.5 + 0.5 * Math.sin(time * 3.1 + cr.phase);
      var shakeX = cr.deflectTimer > 0 ? Math.sin(time * 72) * 3.8 * (cr.deflectTimer / 0.30) : 0;
      var x = cr.x + shakeX;
      var y = cr.y;
      var w = cr.w;
      var h = cr.h;
      var cx = x + w * 0.5;
      var cy = y + h * 0.5;

      if (cr.kind === 'thin') {
        // Soft radial cyan aura behind barrier
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        var tg = ctx.createRadialGradient(cx, cy, 4, cx, cy, Math.max(w, h) * 0.72);
        tg.addColorStop(0, 'rgba(92, 250, 244, ' + (0.20 + pulse * 0.10).toFixed(3) + ')');
        tg.addColorStop(1, 'rgba(60, 210, 220, 0)');
        ctx.fillStyle = tg;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(w, h) * 0.72, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Faceted crystalline prism pillar
        var grad = ctx.createLinearGradient(x, y, x + w, y + h);
        grad.addColorStop(0, 'rgba(195, 255, 255, 0.90)');
        grad.addColorStop(0.45, 'rgba(72, 236, 232, 0.76)');
        grad.addColorStop(1, 'rgba(32, 138, 165, 0.84)');

        ctx.beginPath();
        ctx.moveTo(cx, y);
        ctx.lineTo(x + w, y + h * 0.14);
        ctx.lineTo(x + w - 2, y + h * 0.86);
        ctx.lineTo(cx, y + h);
        ctx.lineTo(x + 2, y + h * 0.86);
        ctx.lineTo(x, y + h * 0.14);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        // Crisp internal specular facets
        ctx.fillStyle = 'rgba(235, 255, 255, ' + (0.36 + pulse * 0.16).toFixed(3) + ')';
        ctx.beginPath();
        ctx.moveTo(cx, y + 3);
        ctx.lineTo(x + w * 0.72, y + h * 0.22);
        ctx.lineTo(cx - 1, y + h * 0.72);
        ctx.lineTo(x + w * 0.22, y + h * 0.26);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(220, 255, 255, 0.82)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(cx, y);
        ctx.lineTo(x + w, y + h * 0.14);
        ctx.lineTo(x + w - 2, y + h * 0.86);
        ctx.lineTo(cx, y + h);
        ctx.lineTo(x + 2, y + h * 0.86);
        ctx.lineTo(x, y + h * 0.14);
        ctx.closePath();
        ctx.stroke();
      } else {
        // Heavy Seal Door: imposing dark-violet & gold runic crystal monolith
        var deflectFlash = cr.deflectTimer > 0 ? cr.deflectTimer / 0.30 : 0;

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        var hg = ctx.createRadialGradient(cx, cy, 8, cx, cy, Math.max(w, h) * 0.82);
        hg.addColorStop(0, deflectFlash > 0.05
          ? 'rgba(255, 215, 110, ' + (0.38 + deflectFlash * 0.28).toFixed(3) + ')'
          : 'rgba(176, 92, 255, ' + (0.24 + pulse * 0.10).toFixed(3) + ')');
        hg.addColorStop(0.55, 'rgba(255, 188, 86, ' + (0.10 + pulse * 0.06).toFixed(3) + ')');
        hg.addColorStop(1, 'rgba(85, 30, 145, 0)');
        ctx.fillStyle = hg;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(w, h) * 0.82, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        var hGrad = ctx.createLinearGradient(x, y, x + w, y + h);
        hGrad.addColorStop(0, deflectFlash > 0.1 ? '#b86bff' : '#632a99');
        hGrad.addColorStop(0.5, '#3b1c63');
        hGrad.addColorStop(1, '#23103b');

        ctx.beginPath();
        ctx.moveTo(x + 6, y);
        ctx.lineTo(x + w - 6, y);
        ctx.lineTo(x + w, y + 12);
        ctx.lineTo(x + w, y + h - 12);
        ctx.lineTo(x + w - 6, y + h);
        ctx.lineTo(x + 6, y + h);
        ctx.lineTo(x, y + h - 12);
        ctx.lineTo(x, y + 12);
        ctx.closePath();
        ctx.fillStyle = hGrad;
        ctx.fill();

        // Heavy gold border & horizontal rune bands
        ctx.strokeStyle = deflectFlash > 0.1 ? '#fff2b0' : '#ffd269';
        ctx.lineWidth = 2.4;
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255, 210, 105, ' + (0.55 + pulse * 0.35).toFixed(3) + ')';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x + 5, y + h * 0.22);
        ctx.lineTo(x + w - 5, y + h * 0.22);
        ctx.moveTo(x + 5, y + h * 0.78);
        ctx.lineTo(x + w - 5, y + h * 0.78);
        ctx.stroke();

        // Central glowing golden seal ring + diamond rune glyph
        ctx.strokeStyle = deflectFlash > 0.1 ? '#ffffff' : 'rgba(255, 218, 128, 0.92)';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.arc(cx, cy, 13 + pulse * 1.4, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = deflectFlash > 0.1 ? '#ffffff' : '#ffcf6e';
        ctx.beginPath();
        ctx.moveTo(cx, cy - 8);
        ctx.lineTo(cx + 7, cy);
        ctx.lineTo(cx, cy + 8);
        ctx.lineTo(cx - 7, cy);
        ctx.closePath();
        ctx.fill();
      }
    }
  };

  // Floating bouncy Pogo Spirit Cores (emerald-cyan lotus halo + diamond core + recharge arc)
  Renderer.prototype._drawPogoOrbs = function (ctx, pogoOrbs, time) {
    if (!pogoOrbs || pogoOrbs.length === 0) return;

    for (var i = 0; i < pogoOrbs.length; i++) {
      var po = pogoOrbs[i];
      var bob = Math.sin(time * 2.8 + po.phase) * 4.5;
      var x = po.x;
      var y = po.y + bob;
      var ready = po.state === 'ready';
      var pulse = 0.5 + 0.5 * Math.sin(time * 4.2 + po.phase);

      if (ready) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        var pg = ctx.createRadialGradient(x, y, 3, x, y, 48 + pulse * 8);
        pg.addColorStop(0, 'rgba(220, 255, 245, 0.55)');
        pg.addColorStop(0.45, 'rgba(82, 255, 215, 0.24)');
        pg.addColorStop(1, 'rgba(40, 210, 180, 0)');
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.arc(x, y, 48 + pulse * 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Rotating 4-petal crystal halo
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(time * 1.1 + po.phase);
        ctx.strokeStyle = 'rgba(130, 255, 224, ' + (0.65 + pulse * 0.25).toFixed(3) + ')';
        ctx.lineWidth = 1.6;
        for (var p = 0; p < 4; p++) {
          ctx.rotate(Math.PI * 0.5);
          ctx.beginPath();
          ctx.moveTo(0, -14);
          ctx.quadraticCurveTo(6, -21, 0, -25 - pulse * 2.5);
          ctx.quadraticCurveTo(-6, -21, 0, -14);
          ctx.stroke();
        }
        ctx.restore();

        // Bright diamond spirit core
        ctx.fillStyle = '#e8fff9';
        ctx.beginPath();
        ctx.moveTo(x, y - 12);
        ctx.lineTo(x + 11, y);
        ctx.lineTo(x, y + 12);
        ctx.lineTo(x - 11, y);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = '#68ffde';
        ctx.lineWidth = 2.0;
        ctx.stroke();
      } else {
        // Recharging progress arc (0.55s)
        var pct = clamp(po.timer / 0.55, 0, 1);
        ctx.fillStyle = 'rgba(82, 255, 215, 0.16)';
        ctx.beginPath();
        ctx.arc(x, y, 9, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(130, 255, 224, 0.72)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(x, y, 18, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * pct);
        ctx.stroke();
      }
    }
  };

  Renderer.prototype._drawCheckpoints = function (ctx, checkpoints, time, colors) {
    for (var i = 0; i < checkpoints.length; i++) {
      var cp = checkpoints[i];
      var col = cp.active ? colors.checkpointOn : colors.checkpointOff;

      // Stone altar pedestal
      ctx.fillStyle = '#111b2a';
      ctx.beginPath();
      ctx.moveTo(cp.x - 16, cp.y);
      ctx.lineTo(cp.x - 11, cp.y - 10);
      ctx.lineTo(cp.x + 11, cp.y - 10);
      ctx.lineTo(cp.x + 16, cp.y);
      ctx.closePath();
      ctx.fill();

      // Vertical carved shrine spire
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(cp.x, cp.y - 10);
      ctx.lineTo(cp.x, cp.y - 46);
      ctx.stroke();

      // Side curved rune arms
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cp.x - 9, cp.y - 30);
      ctx.quadraticCurveTo(cp.x, cp.y - 20, cp.x + 9, cp.y - 30);
      ctx.stroke();

      // Floating diamond rune
      var cy = cp.y - 56 + (cp.active ? Math.sin(time * 3.2 + i) * 3 : 0);
      ctx.save();
      ctx.translate(cp.x, cy);
      ctx.rotate(Math.PI * 0.25);
      ctx.fillStyle = cp.active ? '#fff5dc' : 'rgba(130, 165, 195, 0.22)';
      ctx.strokeStyle = cp.active ? colors.checkpointAmber : col;
      ctx.lineWidth = 1.6;
      ctx.fillRect(-5.5, -5.5, 11, 11);
      ctx.strokeRect(-5.5, -5.5, 11, 11);
      ctx.restore();

      if (cp.active) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';

        // Warm amber + turquoise dual aura
        var innerGlow = ctx.createRadialGradient(cp.x, cy, 2, cp.x, cy, 28 + cp.pulse * 22);
        innerGlow.addColorStop(0, 'rgba(255, 212, 130, 0.55)');
        innerGlow.addColorStop(0.55, 'rgba(56, 248, 232, 0.25)');
        innerGlow.addColorStop(1, 'rgba(56, 248, 232, 0)');
        ctx.fillStyle = innerGlow;
        ctx.beginPath();
        ctx.arc(cp.x, cy, 28 + cp.pulse * 22, 0, Math.PI * 2);
        ctx.fill();

        // Rising warm amber / turquoise spirit wisps
        for (var s = 0; s < 5; s++) {
          var life = ((time * 0.72 + s * 0.21 + i * 0.37) % 1);
          var sx = cp.x + Math.sin(life * Math.PI * 3 + s * 1.8) * (7 + life * 10);
          var sy = cp.y - 12 - life * 72;
          var sa = (1 - life) * Math.sin(life * Math.PI);
          ctx.fillStyle =
            s % 2 === 0
              ? 'rgba(255, 207, 122, ' + (sa * 0.85).toFixed(3) + ')'
              : 'rgba(72, 250, 236, ' + (sa * 0.8).toFixed(3) + ')';
          ctx.beginPath();
          ctx.arc(sx, sy, 2.2 - life * 0.9, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      }
    }
  };

  Renderer.prototype._drawGoal = function (ctx, goal, time, completed, colors) {
    var cx = goal.x + goal.w * 0.5;
    var bottomY = goal.y + goal.h;
    var pulse = 0.88 + Math.sin(time * 2.8) * 0.12;

    // Majestic vertical sanctuary light beam
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    var beamGrad = ctx.createLinearGradient(cx, bottomY, cx, goal.y - 240);
    beamGrad.addColorStop(0, completed ? 'rgba(136, 255, 228, 0.5)' : 'rgba(110, 255, 216, 0.32)');
    beamGrad.addColorStop(0.55, 'rgba(92, 235, 240, 0.12)');
    beamGrad.addColorStop(1, 'rgba(92, 235, 240, 0)');
    ctx.fillStyle = beamGrad;
    ctx.fillRect(cx - 58, goal.y - 240, 116, goal.h + 240);
    ctx.restore();

    // Glowing Spirit Tree canopy halo (Ori-inspired layered radial glows)
    var canopyY = goal.y - 12;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var outerTree = ctx.createRadialGradient(cx, canopyY, 10, cx, canopyY, 125 * pulse);
    outerTree.addColorStop(0, 'rgba(215, 255, 248, 0.5)');
    outerTree.addColorStop(0.35, 'rgba(95, 255, 225, 0.28)');
    outerTree.addColorStop(0.7, 'rgba(40, 190, 210, 0.08)');
    outerTree.addColorStop(1, 'rgba(20, 100, 120, 0)');
    ctx.fillStyle = outerTree;
    ctx.beginPath();
    ctx.arc(cx, canopyY, 125 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Graceful Spirit Tree trunk & spreading roots
    ctx.strokeStyle = '#d8fff8';
    ctx.fillStyle = '#0e2833';
    ctx.lineWidth = 2;

    // Dark sculpted inner trunk
    ctx.beginPath();
    ctx.moveTo(cx - 26, bottomY);
    ctx.quadraticCurveTo(cx - 9, bottomY - 36, cx - 10, canopyY + 28);
    ctx.lineTo(cx + 10, canopyY + 28);
    ctx.quadraticCurveTo(cx + 9, bottomY - 36, cx + 26, bottomY);
    ctx.closePath();
    ctx.fill();

    // Luminous bark edges & branches
    ctx.strokeStyle = colors.goal;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 34, bottomY);
    ctx.quadraticCurveTo(cx - 10, bottomY - 34, cx - 9, canopyY + 22);
    ctx.quadraticCurveTo(cx - 32, canopyY - 4, cx - 54, canopyY - 12);
    ctx.moveTo(cx + 34, bottomY);
    ctx.quadraticCurveTo(cx + 10, bottomY - 34, cx + 9, canopyY + 22);
    ctx.quadraticCurveTo(cx + 32, canopyY - 4, cx + 56, canopyY - 10);
    ctx.moveTo(cx, canopyY + 22);
    ctx.lineTo(cx, canopyY - 38);
    ctx.stroke();

    // Luminous canopy clusters
    var puffs = [
      { ox: 0, oy: -28, r: 42 },
      { ox: -38, oy: -6, r: 34 },
      { ox: 38, oy: -8, r: 35 },
      { ox: -18, oy: 12, r: 28 },
      { ox: 20, oy: 10, r: 26 }
    ];
    for (var i = 0; i < puffs.length; i++) {
      var pf = puffs[i];
      var px = cx + pf.ox + Math.sin(time * 1.4 + i) * 2;
      var py = canopyY + pf.oy + Math.cos(time * 1.2 + i) * 2;
      var pg = ctx.createRadialGradient(px, py, 2, px, py, pf.r);
      pg.addColorStop(0, 'rgba(225, 255, 248, 0.72)');
      pg.addColorStop(0.55, 'rgba(110, 255, 218, 0.25)');
      pg.addColorStop(1, 'rgba(110, 255, 218, 0)');
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.arc(px, py, pf.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Sanctuary ground pad & rising pollen motes
    ctx.fillStyle = colors.goal;
    ctx.fillRect(goal.x - 10, bottomY - 3, goal.w + 20, 3);

    for (var m = 0; m < 8; m++) {
      var t = (time * 0.35 + m * 0.13) % 1;
      var mx = cx + Math.sin(t * Math.PI * 2.5 + m * 2) * 38;
      var my = bottomY - t * 185;
      var ma = Math.sin(t * Math.PI) * 0.8;
      ctx.fillStyle = 'rgba(210, 255, 242, ' + ma.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(mx, my, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Gently falling glowing spirit leaves around canopy
    for (var li = 0; li < this._treeLeaves.length; li++) {
      var lf = this._treeLeaves[li];
      var lt = (time * lf.speed + lf.phase) % 1;
      var lx = cx + lf.ox + Math.sin(lt * Math.PI * 2 + lf.phase) * lf.drift;
      var ly = canopyY + lf.oy * 0.45 + lt * 140;
      var la = Math.sin(lt * Math.PI) * 0.72;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(Math.sin(time * 2 + lf.phase) * 0.9);
      ctx.fillStyle =
        lf.hue === 'cyan'
          ? 'rgba(135, 255, 245, ' + la.toFixed(3) + ')'
          : 'rgba(255, 224, 150, ' + (la * 0.85).toFixed(3) + ')';
      ctx.beginPath();
      ctx.ellipse(0, 0, lf.size, lf.size * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  };

  Renderer.prototype._drawGrass = function (ctx) {
    var i;
    ctx.lineCap = 'round';

    // Clustered natural fern/grass blades (dark emerald base -> softly lit teal tips)
    for (i = 0; i < this._grass.length; i++) {
      var g = this._grass[i];
      var tipX = g.x + Math.sin(g.angle) * g.h;
      var tipY = g.y - Math.cos(g.angle) * g.h;
      var ctrlX = g.x + Math.sin(g.angle * 0.35) * g.h * 0.55;
      var ctrlY = g.y - g.h * 0.62;

      var grad = ctx.createLinearGradient(g.x, g.y, tipX, tipY);
      grad.addColorStop(0, '#0d2e33');
      grad.addColorStop(0.6, g.glow ? '#1f7070' : '#164c50');
      grad.addColorStop(1, g.glow ? 'rgba(128, 245, 235, 0.82)' : 'rgba(65, 165, 162, 0.72)');

      ctx.strokeStyle = grad;
      ctx.lineWidth = g.width;
      ctx.beginPath();
      ctx.moveTo(g.x, g.y + 1);
      ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
      ctx.stroke();
    }

    // Tiny bioluminescent cave mushrooms / buds
    for (i = 0; i < this._mushrooms.length; i++) {
      var m = this._mushrooms[i];
      var pulse = 0.68 + 0.32 * Math.sin(this._realTime * 2.4 + m.phase);
      var capX = m.x + m.lean;
      var capY = m.y - m.h;

      // Soft ambient glow around mushroom cap
      var mGlow = ctx.createRadialGradient(capX, capY, 1, capX, capY, m.capW * 2.6);
      if (m.hue === 'teal') {
        mGlow.addColorStop(0, 'rgba(110, 250, 240, ' + (0.28 * pulse).toFixed(3) + ')');
        mGlow.addColorStop(1, 'rgba(110, 250, 240, 0)');
      } else {
        mGlow.addColorStop(0, 'rgba(255, 210, 128, ' + (0.28 * pulse).toFixed(3) + ')');
        mGlow.addColorStop(1, 'rgba(255, 210, 128, 0)');
      }
      ctx.fillStyle = mGlow;
      ctx.beginPath();
      ctx.arc(capX, capY, m.capW * 2.6, 0, Math.PI * 2);
      ctx.fill();

      // Slender curved stem
      ctx.strokeStyle = 'rgba(180, 225, 230, 0.55)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(m.x, m.y + 1);
      ctx.quadraticCurveTo(m.x + m.lean * 0.3, m.y - m.h * 0.5, capX, capY);
      ctx.stroke();

      // Domed luminous cap
      ctx.fillStyle = m.hue === 'teal' ? '#7cf7ee' : '#ffd285';
      ctx.beginPath();
      ctx.ellipse(capX, capY, m.capW * 0.6, m.capW * 0.34, m.lean * 0.05, Math.PI, Math.PI * 2);
      ctx.closePath();
      ctx.fill();
    }
  };

  Renderer.prototype._drawForegroundParallax = function (ctx, cam) {
    var parallax = 1.22;
    var span = this._fgRocks.length * 480;
    var offsetX = Math.round(cam.x * parallax);

    ctx.fillStyle = '#03060d';
    for (var i = 0; i < this._fgRocks.length; i++) {
      var fg = this._fgRocks[i];
      var sx = (((fg.x - offsetX) % span) + span) % span - 240;
      if (sx > this.width + 240) continue;

      if (fg.isTop) {
        // Subtle dark rock overhang at very top edge of screen
        ctx.beginPath();
        ctx.moveTo(sx, -10);
        ctx.lineTo(sx + fg.w, -10);
        ctx.lineTo(sx + fg.w * (fg.peak + 0.2), fg.h * 0.55);
        ctx.lineTo(sx + fg.w * fg.peak, fg.h * 0.9);
        ctx.lineTo(sx + fg.w * (fg.peak - 0.2), fg.h * 0.42);
        ctx.closePath();
        ctx.fill();

        if (fg.hasVine) {
          var vx = sx + fg.w * fg.peak;
          var sw = Math.sin(this._realTime * 1.1 + fg.phase) * 8;
          ctx.strokeStyle = '#03060d';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(vx, fg.h * 0.7);
          ctx.quadraticCurveTo(vx + sw * 0.5, fg.h + fg.vineLen * 0.5, vx + sw, fg.h + fg.vineLen);
          ctx.stroke();
        }
      } else {
        // Subtle dark rock outcrop at very bottom edge of screen (never blocks playfield)
        var by = this.height + 12;
        ctx.beginPath();
        ctx.moveTo(sx, by);
        ctx.lineTo(sx + fg.w * (fg.peak - 0.22), by - fg.h * 0.55);
        ctx.lineTo(sx + fg.w * fg.peak, by - fg.h);
        ctx.lineTo(sx + fg.w * (fg.peak + 0.24), by - fg.h * 0.48);
        ctx.lineTo(sx + fg.w, by);
        ctx.closePath();
        ctx.fill();
      }
    }
  };

  Renderer.prototype._drawDrips = function (ctx) {
    var i;
    for (i = 0; i < this._drips.length; i++) {
      var dr = this._drips[i];
      if (!dr.active) continue;
      ctx.fillStyle = 'rgba(135, 248, 255, 0.72)';
      ctx.beginPath();
      ctx.ellipse(dr.x, dr.y, 1.6, 3.8, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    for (i = 0; i < this._ripples.length; i++) {
      var rp = this._ripples[i];
      var t = rp.life / rp.dur;
      var rx = 4 + t * 18;
      var ry = 1.5 + t * 4;
      ctx.strokeStyle = 'rgba(115, 248, 250, ' + ((1 - t) * 0.55).toFixed(3) + ')';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(rp.x, rp.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  };

  Renderer.prototype._drawOrbs = function (ctx, orbs, player, time, cfg) {
    var colors = cfg.COLORS;

    for (var i = 0; i < orbs.length; i++) {
      var orb = orbs[i];

      if (orb.state === 'cooldown') {
        // Clean 2.5s respawn light ring filling around home position
        var pct = Math.min(1, orb.timer / cfg.BASH_ORB_RESPAWN_TIME);
        ctx.strokeStyle = colors.orbCooldown;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(orb.homeX, orb.homeY, orb.radius + 4, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = colors.orbGlow;
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(
          orb.homeX,
          orb.homeY,
          orb.radius + 4,
          -Math.PI * 0.5,
          -Math.PI * 0.5 + Math.PI * 2 * pct
        );
        ctx.stroke();

        // Moving spark tip on the respawn progress arc
        var tipAngle = -Math.PI * 0.5 + Math.PI * 2 * pct;
        var tx = orb.homeX + Math.cos(tipAngle) * (orb.radius + 4);
        var ty = orb.homeY + Math.sin(tipAngle) * (orb.radius + 4);
        var tipGlow = ctx.createRadialGradient(tx, ty, 0.5, tx, ty, 8);
        tipGlow.addColorStop(0, 'rgba(240, 255, 255, 0.9)');
        tipGlow.addColorStop(1, 'rgba(46, 247, 255, 0)');
        ctx.fillStyle = tipGlow;
        ctx.beginPath();
        ctx.arc(tx, ty, 8, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      var alpha = orb.state === 'recoil' ? Math.max(0, 1 - orb.timer / 0.24) : 1;
      var focus = this._orbFocus[orb.id] || 0;
      var corePulse = 1 + Math.sin(time * 4.5 + orb.phase) * 0.08;

      ctx.save();
      ctx.globalAlpha = alpha;

      // Smoothly appearing delicate target ring when in interaction range
      if (focus > 0.02 && orb.state === 'ready') {
        ctx.save();
        ctx.globalAlpha = alpha * focus;

        // Subtle outer interaction boundary
        ctx.strokeStyle = 'rgba(95, 252, 240, 0.16)';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([7, 7]);
        ctx.beginPath();
        ctx.arc(orb.x, orb.y, cfg.BASH_RADIUS, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Graceful expanding/rotating lock-on ring
        var rSize = orb.radius + 13 + (1 - focus) * 14 + Math.sin(time * 7) * 1.5;
        ctx.strokeStyle = colors.orbRing;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(orb.x, orb.y, rSize, 0, Math.PI * 2);
        ctx.stroke();

        // Tether light thread between player & orb
        var pc = player.getCenter();
        ctx.strokeStyle = 'rgba(130, 255, 250, 0.42)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(pc.x, pc.y);
        ctx.lineTo(orb.x, orb.y);
        ctx.stroke();

        ctx.restore();
      }

      // Soft pulsing radial outer bloom (lighter blend, zero shadowBlur)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      var glowR = orb.radius * 3.1 * corePulse;
      var glow = ctx.createRadialGradient(orb.x, orb.y, 1, orb.x, orb.y, glowR);
      glow.addColorStop(0, 'rgba(242, 255, 255, 0.96)');
      glow.addColorStop(0.28, 'rgba(46, 247, 255, 0.58)');
      glow.addColorStop(0.62, 'rgba(25, 165, 195, 0.16)');
      glow.addColorStop(1, 'rgba(25, 165, 195, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, glowR, 0, Math.PI * 2);
      ctx.fill();

      // Orbiting tiny light motes
      for (var m = 0; m < 4; m++) {
        var ang = time * (2.1 + m * 0.25) + orb.phase + m * (Math.PI * 0.5);
        var dist = orb.radius + 7 + Math.sin(time * 3 + m) * 2.5;
        var mx = orb.x + Math.cos(ang) * dist;
        var my = orb.y + Math.sin(ang) * dist;
        ctx.fillStyle = 'rgba(210, 255, 255, 0.85)';
        ctx.beginPath();
        ctx.arc(mx, my, 1.9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Crisp inner core + thin cyan contour
      ctx.fillStyle = colors.orbCore;
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, orb.radius * 0.56 * corePulse, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(135, 255, 252, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, orb.radius * corePulse, 0, Math.PI * 2);
      ctx.stroke();

      ctx.restore();
    }
  };

  Renderer.prototype._drawBashAim = function (ctx, player, colors) {
    var orb = player.bashOrb;
    var angle = player.bashAngle;
    var dirX = Math.cos(angle);
    var dirY = Math.sin(angle);
    var arrowLen = 112;

    var startX = orb.x + dirX * 20;
    var startY = orb.y + dirY * 20;
    var endX = orb.x + dirX * arrowLen;
    var endY = orb.y + dirY * arrowLen;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Subtle opposite recoil light trail (where orb shoots back)
    ctx.strokeStyle = colors.bashOpposite;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(orb.x - dirX * 20, orb.y - dirY * 20);
    ctx.lineTo(orb.x - dirX * 56, orb.y - dirY * 56);
    ctx.stroke();
    ctx.setLineDash([]);

    // Soft outer lance glow
    ctx.strokeStyle = 'rgba(72, 245, 240, 0.35)';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    // Sleek bright light ray core
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    // Elegant spearhead tip
    var headLen = 18;
    var spread = 0.38;
    ctx.fillStyle = '#e8ffff';
    ctx.beginPath();
    ctx.moveTo(endX + dirX * 12, endY + dirY * 12);
    ctx.lineTo(
      endX - Math.cos(angle - spread) * headLen,
      endY - Math.sin(angle - spread) * headLen
    );
    ctx.lineTo(endX - dirX * 6, endY - dirY * 6);
    ctx.lineTo(
      endX - Math.cos(angle + spread) * headLen,
      endY - Math.sin(angle + spread) * headLen
    );
    ctx.closePath();
    ctx.fill();

    // Tip star radial bloom
    var tipX = endX + dirX * 8;
    var tipY = endY + dirY * 8;
    var tipGlow = ctx.createRadialGradient(tipX, tipY, 1, tipX, tipY, 22);
    tipGlow.addColorStop(0, 'rgba(235, 255, 255, 0.85)');
    tipGlow.addColorStop(1, 'rgba(72, 245, 240, 0)');
    ctx.fillStyle = tipGlow;
    ctx.beginPath();
    ctx.arc(tipX, tipY, 22, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Bullet-time remaining hold arc
    var remaining = Math.max(0, 1 - player.bashHoldRealTime / window.Game.Config.BASH_MAX_HOLD);
    ctx.strokeStyle = 'rgba(235, 255, 255, 0.85)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(
      orb.x,
      orb.y,
      orb.radius + 22,
      -Math.PI * 0.5,
      -Math.PI * 0.5 + Math.PI * 2 * remaining
    );
    ctx.stroke();
  };

  Renderer.prototype._drawAmbientDust = function (ctx) {
    var i;
    // Footstep expanding mini rings
    for (i = 0; i < this._anim.footSparks.length; i++) {
      var fs = this._anim.footSparks[i];
      var ft = fs.life / fs.dur;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - ft) * 0.65;
      ctx.strokeStyle = '#9efffa';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(fs.x, fs.y - 1, 3 + ft * 12, 1.2 + ft * 3, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (i = 0; i < this._ambientDust.length; i++) {
      var d = this._ambientDust[i];
      var alpha = 1 - d.life / d.dur;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.fillStyle = d.color;
      if (d.leaf) {
        ctx.beginPath();
        ctx.ellipse(d.x, d.y, 4, 1.5, d.life * 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        continue;
      }
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.size * (0.4 + 0.6 * alpha), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  };

  Renderer.prototype._drawParticles = function (ctx, particles) {
    var i;

    // Ghost afterimages (shaped like the spirit silhouette)
    for (i = 0; i < particles.afterimages.length; i++) {
      var a = particles.afterimages[i];
      var alpha = 1 - a.life / a.duration;
      var dw = a.w * a.scaleX;
      var dh = a.h * a.scaleY;
      var dx = a.x + (a.w - dw) * 0.5;
      var dy = a.y + (a.h - dh);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha * 0.45;
      ctx.fillStyle = a.color;
      roundRect(ctx, dx + 2, dy + 2, dw - 4, dh - 2, dw * 0.45);
      ctx.fill();
      ctx.restore();
    }

    // Expanding shockwave rings
    for (i = 0; i < particles.rings.length; i++) {
      var r = particles.rings[i];
      var t = r.life / r.duration;
      var easeOut = 1 - Math.pow(1 - t, 3);
      var radius = r.startR + (r.endR - r.startR) * easeOut;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.lineWidth * (1 - t * 0.55);
      ctx.beginPath();
      ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Sparks / dust dots
    for (i = 0; i < particles.dots.length; i++) {
      var d = particles.dots[i];
      var dtPct = 1 - d.life / d.duration;
      ctx.save();
      ctx.globalAlpha = Math.max(0, dtPct);
      ctx.fillStyle = d.color;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.size * 0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  };

  Renderer.prototype._drawPlayer = function (ctx, player) {
    if (USE_PROCEDURAL_SPIRIT) {
      this._drawProceduralSpirit(ctx, player);
      return;
    }

    var cx = player.x + player.w * 0.5;
    var footY = player.y + player.h;
    var sa = this._spriteAnim;
    var jc = this._juice;

    // Compact, grounded ("topak") base proportions without altering physical hitbox
    var baseScaleX = 1.10;
    var baseScaleY = 0.86;
    var targetH = 60;
    // Per-state bottom padding compensation scaled by baseScaleY=0.86 so feet sit dead-flush on platform top
    var footOffsets = { idle: 7, run: 4, jump: 6 };

    var breathWave = Math.sin(this._realTime * 3.2);
    var auraPulse = 1 + breathWave * 0.08 + jc.auraBoost * 0.22;
    var auraCy = footY - 19 + jc.runCrouch * 0.5;
    // Halo follows the character into the rotated wall pose
    var auraCx = cx + (jc.drawAx - cx) * jc.wallBlend;
    auraCy += ((player.y + player.h * 0.5) - auraCy) * jc.wallBlend;

    // 1. Subtle, restrained center halo + Wing & Tail flowing neon spirit energy ribbons (lighter blend)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    var haloR = (player.bashing ? 66 : player.dashAvailable ? 46 : 36) * auraPulse;
    var centerAlpha = Math.min(0.24, (player.bashing ? 0.20 : player.dashAvailable ? 0.13 : 0.08) + jc.auraBoost * 0.08);
    var glow = ctx.createRadialGradient(auraCx, auraCy, 3, auraCx, auraCy, haloR);
    glow.addColorStop(0, 'rgba(220, 252, 255, ' + centerAlpha.toFixed(3) + ')');
    glow.addColorStop(0.45, 'rgba(72, 240, 232, ' + (centerAlpha * 0.42).toFixed(3) + ')');
    glow.addColorStop(1, 'rgba(64, 220, 230, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(auraCx, auraCy, haloR, 0, Math.PI * 2);
    ctx.fill();

    if (player.onGround) {
      var groundBounce = ctx.createRadialGradient(cx, footY, 2, cx, footY, 40);
      groundBounce.addColorStop(0, 'rgba(155, 250, 245, 0.16)');
      groundBounce.addColorStop(1, 'rgba(72, 235, 230, 0)');
      ctx.fillStyle = groundBounce;
      ctx.beginPath();
      ctx.ellipse(cx, footY + 1, 40, 10, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Helper: draw smooth quadratic-curve neon spirit ribbon tapering smoothly to alpha 0
    function drawSpiritRibbon(pts, outerRgb, coreRgb) {
      if (pts.length < 2) return;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (var i = 0; i < pts.length - 1; i++) {
        var p0 = pts[i];
        var p1 = pts[i + 1];
        var dx = p1.x - p0.x;
        var dy = p1.y - p0.y;
        if (dx * dx + dy * dy > 140 * 140) continue;

        var ageFade = Math.max(0, 1 - p0.life / p0.dur);
        var posFade = (i + 1) / pts.length;
        var fade = ageFade * ageFade * posFade;
        var w = p0.width * fade;
        if (w < 0.25 || fade < 0.01) continue;

        var mx = (p0.x + p1.x) * 0.5;
        var my = (p0.y + p1.y) * 0.5;
        var prevX = i > 0 ? (pts[i - 1].x + p0.x) * 0.5 : p0.x;
        var prevY = i > 0 ? (pts[i - 1].y + p0.y) * 0.5 : p0.y;

        // Outer neon turquoise / emerald-cyan spirit glow
        ctx.strokeStyle = 'rgba(' + outerRgb + ',' + (fade * 0.48 * p0.energy).toFixed(3) + ')';
        ctx.lineWidth = w * 2.5;
        ctx.beginPath();
        ctx.moveTo(prevX, prevY);
        ctx.quadraticCurveTo(p0.x, p0.y, mx, my);
        ctx.stroke();

        // Crisp luminous white-cyan inner core
        ctx.strokeStyle = 'rgba(' + coreRgb + ',' + (fade * 0.85 * p0.energy).toFixed(3) + ')';
        ctx.lineWidth = Math.max(0.7, w * 0.72);
        ctx.beginPath();
        ctx.moveTo(prevX, prevY);
        ctx.quadraticCurveTo(p0.x, p0.y, mx, my);
        ctx.stroke();
      }
    }

    drawSpiritRibbon(jc.wingTrail, '56, 248, 226', '238, 255, 252');
    drawSpiritRibbon(jc.tailTrail, '72, 236, 255', '242, 255, 255');

    // 1b. Subtle upward energy sparks (idle) & light motes shedding off trails
    for (var mi = 0; mi < jc.motes.length; mi++) {
      var m = jc.motes[mi];
      var mf = Math.max(0, 1 - m.life / m.dur);
      var mr = m.r * (0.45 + 0.55 * mf);
      var mg = ctx.createRadialGradient(m.x, m.y, 0.2, m.x, m.y, mr * 2.2);
      mg.addColorStop(0, m.cyan ? 'rgba(170, 255, 245, ' + (mf * 0.82).toFixed(3) + ')' : 'rgba(255, 255, 255, ' + (mf * 0.85).toFixed(3) + ')');
      mg.addColorStop(1, 'rgba(64, 240, 228, 0)');
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(m.x, m.y, mr * 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 2. Translucent white/turquoise sprite afterimage trail behind character
    for (var g = 0; g < jc.ghosts.length; g++) {
      var gh = jc.ghosts[g];
      var gImg = this._sprites[gh.state];
      if (!gImg || !gImg.complete || gImg.naturalWidth <= 0) continue;
      var gfW = gImg.width / sa.cols;
      var gfH = gImg.height / sa.rows;
      var gsx = (gh.frame % sa.cols) * gfW;
      var gsy = Math.floor(gh.frame / sa.cols) * gfH;
      var gDrawW = targetH * (gfW / gfH);
      var gFade = Math.max(0, 1 - gh.life / gh.dur);
      var gFootOff = footOffsets[gh.state] || 6;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = gFade * gFade * gh.alpha;
      ctx.translate(gh.ax, gh.ay);
      ctx.rotate(gh.angle);
      ctx.scale(Math.abs(gh.flip) < 0.05 ? 0.05 : gh.flip, 1);
      ctx.translate(0, gFootOff);
      ctx.scale(baseScaleX * gh.sx, baseScaleY * gh.sy);
      ctx.drawImage(gImg, gsx, gsy, gfW, gfH, -gDrawW * 0.5, -targetH, gDrawW, targetH);
      ctx.restore();
    }

    // Helper to draw a specific state/frame cleanly with compact proportions, lean, crouch & breathing
    var breathScaleX = sa.state === 'idle' ? 1 - breathWave * 0.02 : 1;
    var breathScaleY = sa.state === 'idle' ? 1 + breathWave * 0.035 : 1;
    var self = this;

    function drawSpriteFrame(stateName, frameIdx, alpha) {
      var spriteImg = self._sprites[stateName];
      if (!spriteImg || !spriteImg.complete || spriteImg.naturalWidth <= 0) return;

      var fW = spriteImg.width / sa.cols;
      var fH = spriteImg.height / sa.rows;
      var sx = (frameIdx % sa.cols) * fW;
      var sy = Math.floor(frameIdx / sa.cols) * fH;
      var drawW = targetH * (fW / fH);
      var footOff = footOffsets[stateName] || 6;

      // Unified draw transform: anchor (ground feet OR wall-flush paws) -> rotation (run lean OR ~85deg wall pose)
      // -> mirror (continuous so turns/wall-side swaps never pop) -> feet pad -> squash/stretch
      var wallShrink = 1 - 0.12 * jc.wallBlend;
      var flipDraw = Math.abs(jc.flipX) < 0.05 ? (jc.flipX < 0 ? -0.05 : 0.05) : jc.flipX;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(jc.drawAx, jc.drawAy);
      ctx.rotate(jc.drawAngle);
      ctx.scale(flipDraw, 1);
      ctx.translate(0, footOff);
      ctx.scale(
        baseScaleX * jc.sx * breathScaleX * jc.wallSx * wallShrink,
        baseScaleY * jc.sy * breathScaleY * jc.wallSy * wallShrink
      );
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(spriteImg, sx, sy, fW, fH, -drawW * 0.5, -targetH, drawW, targetH);
      ctx.restore();
    }

    // 3. Smooth 80ms crossfade between previous and current animation states
    if (sa.blend > 0.01) {
      drawSpriteFrame(sa.prevState, sa.prevFrame, sa.blend * 0.72);
      drawSpriteFrame(sa.state, sa.frame, 1 - sa.blend * 0.35);
    } else {
      drawSpriteFrame(sa.state, sa.frame, 1);
    }
  };

  Renderer.prototype._drawBiomeBanner = function (ctx) {
    if (this._bannerTimer <= 0 || !this._bannerName) return;
    var elapsed = this._bannerDur - this._bannerTimer;
    var alpha = 1;
    if (elapsed < 0.55) {
      alpha = elapsed / 0.55;
    } else if (this._bannerTimer < 0.8) {
      alpha = this._bannerTimer / 0.8;
    }
    alpha = clamp(alpha, 0, 1);

    var cx = this.width * 0.5;
    var cy = 84;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Delicate Hollow Knight-style decorative filigree rule
    ctx.strokeStyle = 'rgba(225, 245, 250, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 140, cy + 16);
    ctx.lineTo(cx + 140, cy + 16);
    ctx.stroke();

    ctx.fillStyle = 'rgba(235, 250, 255, 0.85)';
    ctx.beginPath();
    ctx.moveTo(cx, cy + 12);
    ctx.lineTo(cx + 4, cy + 16);
    ctx.lineTo(cx, cy + 20);
    ctx.lineTo(cx - 4, cy + 16);
    ctx.closePath();
    ctx.fill();

    ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(190, 228, 240, 0.78)';
    ctx.fillText(this._bannerSub.toUpperCase(), cx, cy - 22);

    ctx.font = '600 22px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#f2fbff';
    ctx.fillText(this._bannerName, cx, cy - 1);

    ctx.restore();
  };

  Renderer.prototype._drawSpores = function (ctx, cam) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var wrapW = this.width + 220;
    var wrapH = this.height + 160;
    var bw = this._biomeWeights;
    // Biome-driven ambient particle color (cyan spores -> sapphire crystal -> hot embers -> golden leaves)
    var pr = Math.round(95 * bw[0] + 150 * bw[1] + 255 * bw[2] + 255 * bw[3]);
    var pg = Math.round(248 * bw[0] + 185 * bw[1] + 135 * bw[2] + 222 * bw[3]);
    var pb = Math.round(240 * bw[0] + 255 * bw[1] + 68 * bw[2] + 128 * bw[3]);

    for (var i = 0; i < this._spores.length; i++) {
      var s = this._spores[i];
      var vertDir = bw[3] > 0.5 ? -s.driftY * 0.8 : s.driftY * (1 + bw[2] * 1.4);
      var sx = (((s.x + this._realTime * s.driftX - cam.x * s.depth * 0.42) % wrapW) + wrapW) % wrapW - 110;
      var sy = (((s.y + this._realTime * vertDir - cam.y * s.depth * 0.25) % wrapH) + wrapH) % wrapH - 80;

      var pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(this._realTime * s.pulseSpeed + s.phase));
      var r = s.size * (2.4 + pulse * 1.4);

      var g = ctx.createRadialGradient(sx, sy, 0.4, sx, sy, r);
      g.addColorStop(0, 'rgba(255, 252, 245, ' + (pulse * 0.75).toFixed(3) + ')');
      g.addColorStop(0.42, 'rgba(' + pr + ',' + pg + ',' + pb + ',' + (pulse * 0.34).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(' + pr + ',' + pg + ',' + pb + ', 0)');

      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  Renderer.prototype._drawSpeedLines = function (ctx, player) {
    var speed = Math.sqrt(player.vx * player.vx + player.vy * player.vy);
    var intensity = clamp((speed - 560) / 360, 0, 1);
    if (player.dashTimer > 0) intensity = Math.max(intensity, 0.8);
    if (intensity <= 0.04) return;

    var angle = Math.atan2(player.vy, player.vx);
    var dx = Math.cos(angle);
    var dy = Math.sin(angle);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (var i = 0; i < this._speedLines.length; i++) {
      var sl = this._speedLines[i];
      var t = (sl.x + this._realTime * sl.speed * 2.2) % 1;
      var sx = t * this.width;
      var sy = sl.y * this.height;
      // Keep center clear so player stays crisp
      var distCenter = Math.hypot((sx - this.width * 0.5) / (this.width * 0.5), (sy - this.height * 0.5) / (this.height * 0.5));
      if (distCenter < 0.42) continue;

      ctx.strokeStyle = 'rgba(170, 255, 252, ' + (sl.alpha * intensity * 0.55).toFixed(3) + ')';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - dx * sl.len * intensity, sy - dy * sl.len * intensity);
      ctx.stroke();
    }
    ctx.restore();
  };

  Renderer.prototype._drawVignette = function (ctx) {
    var maxR = Math.hypot(this.width * 0.5, this.height * 0.5);
    var innerR = maxR * (0.48 - this._bashBlend * 0.14);
    var edgeAlpha = 0.16 + this._bashBlend * 0.60;

    var vGrad = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.5,
      innerR,
      this.width * 0.5,
      this.height * 0.5,
      maxR
    );
    vGrad.addColorStop(0, 'rgba(4, 10, 22, 0)');
    vGrad.addColorStop(
      0.72,
      this._bashBlend > 0.01
        ? 'rgba(5, 18, 34, ' + (0.05 + this._bashBlend * 0.45).toFixed(3) + ')'
        : 'rgba(4, 10, 22, 0.05)'
    );
    vGrad.addColorStop(1, 'rgba(2, 6, 15, ' + edgeAlpha.toFixed(3) + ')');

    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, this.width, this.height);
  };

  Renderer.prototype._drawWeather = function (ctx, state) {
    var zone = state.level.getBiomeIndex(state.player.x);
    var tint = ['#8affc8', '#5acbff', '#ccaaff', '#ff993d', '#ff645d', '#ffe394'][zone];
    var time = this._realTime;
    ctx.save();
    ctx.fillStyle = tint;
    ctx.globalAlpha = 0.045;
    ctx.fillRect(0, 0, this.width, this.height);
    for (var i = 0; i < 54; i++) {
      var speed = [13, 52, 90, -44, -82, 24][zone];
      var x = (i * 173 + Math.sin(time + i) * 25 - state.camera.x * 0.18) % this.width;
      var y = (i * 91 + time * speed - state.camera.y * 0.2) % this.height;
      ctx.save();
      ctx.translate((x + this.width) % this.width, (y + this.height) % this.height);
      ctx.globalAlpha = 0.16 + 0.14 * Math.sin(i + time * 2);
      ctx.rotate(zone === 2 ? 0.14 : time * 0.6 + i);
      if (zone === 2) ctx.fillRect(0, 0, 1, 16);
      else if (zone === 5 || zone === 0) {
        ctx.beginPath();
        ctx.ellipse(0, 0, zone === 5 ? 6 : 3, 1.6, 0, 0, Math.PI * 2);
        ctx.fill();
      } else ctx.fillRect(0, 0, 2, zone === 1 ? 2 : 5);
      ctx.restore();
    }
    ctx.restore();
  };

  // Atlas coordinates. Ground enemies pivot at the feet, ranged ones at the eye.
  var geodeFrames = {
    walker: { x: 58, y: 278, w: 406, h: 310, pivot: 306, width: 46 },
    wing: { x: 580, y: 106, w: 440, h: 478, pivot: 275, width: 54 },
    boss: { x: 1117, y: 98, w: 432, h: 480, pivot: 261, width: 96 }
  };

  function drawGeode(ctx, atlas, enemy, frame) {
    var scale = frame.width / frame.w;
    if (enemy.kind === 'walker') {
      ctx.translate(0, enemy.radius);
      if (Math.cos(enemy.phase * 1.6) > 0) ctx.scale(-1, 1);
      ctx.rotate(Math.sin(enemy.phase * 17) * 0.035);
    } else if (enemy.kind === 'wing') {
      ctx.rotate(Math.cos(enemy.phase * 1.6) * 0.12);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.shadowBlur = enemy.warning ? 15 : 5;
    ctx.shadowColor = enemy.warning ? '#ff973f' : '#80dfff88';
    if (enemy.flash) ctx.filter = 'brightness(2.8)';
    else if (enemy.warning) ctx.filter = 'brightness(' + (1.65 - enemy.warning) + ')';
    ctx.drawImage(atlas, frame.x, frame.y, frame.w, frame.h,
      -frame.width / 2, -frame.pivot * scale, frame.width, frame.h * scale);
  }

  Renderer.prototype._drawEnemies = function (ctx, level) {
    var atlas = this._enemyAtlas;
    ctx.save();
    level.secrets.forEach(function (secret) {
      if (secret.found) return;
      ctx.save();
      ctx.translate(secret.x, secret.y);
      ctx.rotate(Math.PI / 4);
      ctx.shadowBlur = 18;
      ctx.shadowColor = ctx.strokeStyle = '#ffda82';
      ctx.lineWidth = 2;
      ctx.strokeRect(-10, -10, 20, 20);
      ctx.fillStyle = '#fff4ba';
      ctx.fillRect(-4, -4, 8, 8);
      ctx.restore();
    });
    level.enemies.forEach(function (enemy) {
      if (!enemy.hp) return;
      ctx.save();
      ctx.translate(enemy.x, enemy.y);
      var r = enemy.radius;
      if (enemy.kind === 'boss') {
        ctx.strokeStyle = '#ffd08c';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 47, 0, Math.PI * 2);
        ctx.stroke();
        for (var spike = 0; spike < 8; spike++) {
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = enemy.hp <= 3 ? '#ff6558' : '#ffc573';
          ctx.fillRect(-2, -56, 4, 13);
        }
      }
      if (enemy.warning) {
        ctx.save();
        ctx.rotate(enemy.aim);
        ctx.fillStyle = 'rgba(255,103,81,' + (0.78 - enemy.warning) + ')';
        ctx.fillRect(0, -1, 370, 2);
        if (enemy.kind === 'boss' && enemy.hp <= 3) {
          ctx.rotate(-0.35);
          ctx.fillRect(0, -1, 370, 2);
          ctx.rotate(0.7);
          ctx.fillRect(0, -1, 370, 2);
        }
        ctx.restore();
      }
      if (atlas.complete && atlas.naturalWidth && geodeFrames[enemy.kind]) {
        drawGeode(ctx, atlas, enemy, geodeFrames[enemy.kind]);
        ctx.restore();
        return;
      }
      ctx.fillStyle = enemy.flash ? '#fff0dd' : '#281832';
      ctx.strokeStyle = enemy.warning ? '#fff8ab' : '#ff806c';
      ctx.lineWidth = 2;
      for (var side = -1; side <= 1; side += 2) {
        var lift = enemy.kind === 'walker' ? 0.8 : -1.4 + Math.sin(enemy.phase * 12) * 0.5;
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.5);
        ctx.lineTo(side * r * 1.6, lift * r);
        ctx.lineTo(side * r, r * 0.48);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffb375';
      ctx.shadowColor = '#ff5035';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.54, r * (enemy.warning ? 0.42 : 0.23), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#51162a';
      ctx.fillRect(-2, -r * 0.24, 4, r * 0.48);
      ctx.restore();
    });
    ctx.fillStyle = '#ffb583';
    ctx.shadowColor = '#ff513f';
    ctx.shadowBlur = 10;
    level.shots.forEach(function (shot) {
      ctx.beginPath();
      ctx.arc(shot.x, shot.y, 6, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  };

  Renderer.prototype._drawSpiritLight = function (ctx, player) {
    var hit = player.activeAttack;
    var center = player.getCenter();
    var x = hit ? hit.cx : center.x;
    var y = hit ? hit.cy : center.y;
    var radius = hit ? hit.radius * 2.5 : 92 + player.heavyChargeTime * 60;
    radius = Math.min(220, radius);
    var tint = player.chargingHeavy || (hit && hit.type === 'heavy') ? '255,174,81' : '57,238,222';
    var light = ctx.createRadialGradient(x, y, 0, x, y, radius);
    light.addColorStop(0, 'rgba(' + tint + (hit ? ',0.46)' : ',0.21)'));
    light.addColorStop(1, 'rgba(' + tint + ',0)');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = light;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    ctx.restore();
  };

  Renderer.prototype._drawHud = function (ctx, state, colors) {
    // Only show crisp minimal timer + fall counter during active gameplay
    if (state.mode !== 'playing') return;

    ctx.save();
    ctx.textBaseline = 'top';

    // Top-left timer
    ctx.font = '600 20px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = colors.hudText;
    ctx.fillText(formatTime(state.runTime), 24, 20);

    var boss = state.level.boss;
    if (boss.hp && state.player.x > 10400) {
      var middle = this.width / 2;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = 'bold 13px "Segoe UI", sans-serif';
      ctx.fillStyle = '#ffe2a2';
      ctx.fillText('ZİRVE BEKÇİSİ', middle, 78);
      for (var i = 0; i < boss.home.hp; i++) {
        ctx.fillStyle = i < boss.hp ? '#ff9276' : '#493949';
        ctx.fillRect(middle - 90 + i * 30, 100, 26, 5);
      }
      ctx.restore();
    }
    var found = state.level.secrets.filter(function (secret) { return secret.found; }).length;
    if (found) {
      ctx.font = '12px "Segoe UI", sans-serif';
      ctx.fillStyle = '#ffda82';
      ctx.fillText('Gizli töz  ' + found + '/' + state.level.secrets.length, 24, 118);
    }
    if (state.player.chain > 1) {
      ctx.fillStyle = '#ffdc91';
      ctx.font = 'bold 14px "Segoe UI", sans-serif';
      ctx.fillText('ZİNCİR ×' + state.player.chain, 24, 86);
      ctx.fillRect(24, 106, 76 * state.player.chainTime / window.Game.Config.CHAIN_WINDOW, 2);
    }

    // Compact fall & crystal counters beneath timer
    ctx.font = '500 12px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = colors.hudMuted;
    ctx.fillText('Düşme: ' + state.falls, 24, 46);
    if (state.level && state.level.totalCrystals > 0) {
      ctx.fillStyle = 'rgba(130, 248, 242, 0.85)';
      ctx.fillText('Kristal: ' + state.level.crystalsBroken + '/' + state.level.totalCrystals, 24, 64);
    }

    ctx.restore();
  };

  function roundRect(ctx, x, y, w, h, r) {
    var rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  function formatTime(sec) {
    var mins = Math.floor(sec / 60);
    var rem = sec - mins * 60;
    var whole = Math.floor(rem);
    var ms = Math.floor((rem - whole) * 100);
    return (
      (mins < 10 ? '0' : '') +
      mins +
      ':' +
      (whole < 10 ? '0' : '') +
      whole +
      '.' +
      (ms < 10 ? '0' : '') +
      ms
    );
  }

  window.Game.Renderer = Renderer;
})();
