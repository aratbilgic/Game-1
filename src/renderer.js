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

    // 4-Biome smooth visual blend, Fire theme blend & Hollow Knight-style biome banner
    this._biomeWeights = [1, 0, 0, 0];
    this._themeFireBlend = 0;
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
      ghostTimer: 0,
      // Full-charge Heavy (Great Slash) billowing aura motion trail
      heavyAuraTrail: [],
      heavyAuraTrailTimer: 0,
      // Element transformation state (~0.35s smooth morph & burst)
      elementMorph: 0,
      morphFlash: 0,
      morphToFire: false,
      lastElementSeen: 'wind'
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

  // Keep the entire resting flock clear of tutorial text and seal doors.
  function perchOffset(p, hints, seals) {
    var best = null, score = Infinity;
    for (var x = 96; x <= p.w - 100; x += 12) {
      var center = p.x + x + 40;
      var blocked = hints.some(function (hint) {
        var width = Math.max(88, Math.max(hint.key.length, hint.label.length) * 6.8 + 26);
        return Math.abs(hint.y - (p.y - 73)) < 50 && Math.abs(hint.x - center) < width / 2 + 65;
      }) || seals.some(function (seal) {
        return Math.abs(center - seal.x - seal.w / 2) < 80 + seal.w / 2 &&
          p.y - 73 >= seal.y && p.y - 73 <= seal.y + seal.h;
      });
      var distance = Math.abs(x - p.w * 0.55);
      if (!blocked && distance < score) {
        best = x;
        score = distance;
      }
    }
    return best;
  }

  Renderer.prototype._buildPlatformCache = function (platforms, hints, seals) {
    if (this._platformCache && this._platformCache.count === platforms.length) {
      if (this._platformCache.source !== platforms) {
        this._platformCache.source = platforms;
        this._grass.forEach(function (g) { g.regrow = g.vel = 0; g.angle = g.baseAngle; });
        this._birds.forEach(function (b) { b.age = -1; });
        this._ambientDust.length = 0;
      }
      return;
    }

    var entries = [];
    for (var i = 0; i < platforms.length; i++) {
      var p = platforms[i];
      var rand = mulberry32(104729 + i * 7919 + Math.round(p.x) * 13);

      // Subtle organic stone notches along sides/bottom (never shifts walkable top edge)
      var topCracks = [];
      var mossTufts = [];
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
    this._birds = [];
    var birdRand = mulberry32(71821), flockCount = 0;
    var gRand = mulberry32(881231);
    for (i = 0; i < platforms.length; i++) {
      var gp = platforms[i];
      if (gp.crumble || gp.w < 80) continue;
      var perch = gp.w >= 200 ? perchOffset(gp, hints, seals) : null;
      entries[i].perch = perch;
      if (perch !== null) {
        var species = flockCount++ % 3;
        for (var k = 0; k < 3 + (i % 2); k++) {
          this._birds.push({
            x: gp.x + perch + k * 24 + birdRand() * 8, y: gp.y - 73,
            phase: birdRand() * 6, speed: 118 + birdRand() * 102, age: -1,
            size: 0.96 + birdRand() * 0.28, dir: k % 2 ? 1 : -1, type: species, index: k
          });
        }
      }
      for (var gx = gp.x + 8; gx < gp.x + gp.w - 8; gx += 10 + gRand() * 14) {
        if (gRand() > 0.12) {
          // Cluster of varied curved blades radiating from one natural root
          var blades = 4 + Math.floor(gRand() * 3);
          var height = 12 + 15 * (0.5 + 0.5 * Math.sin(gx * 0.053)) + gRand() * 12;
          for (var b = 0; b < blades; b++) {
            var spread = ((b / (blades - 1)) - 0.5) * 0.65 + (gRand() - 0.5) * 0.16;
            this._grass.push({
              x: gx + (gRand() - 0.5) * 5,
              y: gp.y,
              h: height * (0.55 + gRand() * 0.55), regrow: 0,
              baseAngle: spread,
              angle: spread,
              vel: 0,
              glow: gRand() > 0.62,
              phase: gRand() * Math.PI * 2,
              width: 2 + gRand() * 2.8
            });
          }
        }
        // Occasional tiny glowing mushroom pair
        if (gRand() > 0.91) {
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
      source: platforms,
      count: platforms.length,
      entries: entries
    };
  };

  // Sharp neon claw sparks spraying off the paws at wall contact height
  Renderer.prototype._spawnClawSparks = function (player, count, power) {
    var sd = player.wallDir || this._juice.wallSide || 1;
    var wallX = sd > 0 ? player.x + player.w + 1 : player.x - 1;
    var isFire = player.element === 'fire';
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
        color: isFire
          ? (r < 0.38 ? 'rgba(255, 244, 185, 0.96)' : r < 0.76 ? 'rgba(255, 142, 36, 0.95)' : 'rgba(235, 68, 18, 0.92)')
          : (r < 0.4 ? 'rgba(255, 255, 255, 0.95)' : r < 0.75 ? 'rgba(150, 255, 250, 0.95)' : 'rgba(80, 245, 230, 0.9)')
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
    var isFire = player.element === 'fire';

    // 0. Smooth ~0.35s Element Transformation Morph & Ember/Wind Ignition Burst
    var curEl = player.element || 'wind';
    if (curEl !== sp.lastElementSeen) {
      sp.lastElementSeen = curEl;
      sp.morphFlash = 1.0;
      sp.morphToFire = isFire;
      jc.auraBoost = 1.0;
      var mcx = player.x + player.w * 0.5;
      var mcy = player.y + player.h * 0.5;
      var burstCount = state.lowEffects ? 8 : 16;
      for (i = 0; i < burstCount; i++) {
        var mAng = (i / burstCount) * Math.PI * 2 + Math.random() * 0.35;
        var mSpd = 65 + Math.random() * 115;
        this._ambientDust.push({
          x: mcx + Math.cos(mAng) * 6,
          y: mcy + Math.sin(mAng) * 6,
          vx: Math.cos(mAng) * mSpd,
          vy: Math.sin(mAng) * mSpd - 22,
          size: 1.8 + Math.random() * 2.0,
          life: 0,
          dur: 0.28 + Math.random() * 0.18,
          color: isFire
            ? (i % 3 === 0 ? 'rgba(255, 244, 182, 0.96)' : i % 2 ? 'rgba(255, 138, 34, 0.94)' : 'rgba(235, 62, 16, 0.90)')
            : (i % 2 === 0 ? 'rgba(235, 255, 255, 0.95)' : 'rgba(92, 250, 242, 0.90)')
        });
      }
    }
    var targetMorph = isFire ? 1 : 0;
    var morphStep = dt / 0.35;
    if (sp.elementMorph < targetMorph) sp.elementMorph = Math.min(targetMorph, sp.elementMorph + morphStep);
    else if (sp.elementMorph > targetMorph) sp.elementMorph = Math.max(targetMorph, sp.elementMorph - morphStep);
    if (sp.morphFlash > 0) sp.morphFlash = Math.max(0, sp.morphFlash - dt / 0.38);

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

    var pogo = sp.pogoPending || (player.lastPogoBounceId > 0 && player.lastPogoBounceId !== sp.lastPogoSeen);
    sp.pogoPending = false;
    sp.lastPogoSeen = player.lastPogoBounceId || 0;
    if (pogo || wallJumpTriggered || airJumpTriggered) {
      sp.pogoFlipId = pogo ? player.attackId : null;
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
          color: isFire
            ? (i % 2 === 0 ? 'rgba(255, 242, 180, 0.94)' : 'rgba(255, 128, 30, 0.90)')
            : (i % 2 === 0 ? 'rgba(235, 255, 255, 0.92)' : 'rgba(92, 250, 242, 0.88)')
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
          color: isFire
            ? (i % 2 === 0 ? 'rgba(255, 236, 175, 0.88)' : 'rgba(255, 122, 28, 0.80)')
            : (i % 2 === 0 ? 'rgba(220, 253, 255, 0.86)' : 'rgba(110, 248, 240, 0.76)')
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
            color: isFire
              ? (j === 0 ? 'rgba(255, 234, 172, 0.88)' : 'rgba(255, 114, 24, 0.76)')
              : (j === 0 ? 'rgba(225, 252, 255, 0.86)' : 'rgba(110, 245, 238, 0.72)')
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

    // The swing that caused a pogo must not cancel its own flip.
    var interruptsFlip = player.attackActive && sp.pogoFlipId !== player.attackId;
    // Advance / cancel 360° somersault
    if (
      player.onGround ||
      clinging ||
      player.dashTimer > 0 ||
      player.bashing ||
      player.bashMomentumTimer > 0.03 ||
      interruptsFlip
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

    // One impulse per swing. Pose and blade are sampled from the same physics clock.
    if (player.activeAttack && player.attackId !== sp.lastAttackId) {
      sp.lastAttackId = player.attackId;
      var atkKind = player.attackKind;
      var atkDir = player.attackDir;
      // Opposite-direction Verlet whip impulse on ears & tail for full-body momentum!
      var whipPower = atkKind === 'heavy' ? 6.8 : atkKind === 'combo3' || atkKind === 'spin' ? 3.6 : 2.5;
      // Verlet stores the prior step's displacement, not a per-second velocity.
      var impulseScale = 60 * (sp.earFront.lastDt || dt);
      var wxImp = -atkDir * whipPower * impulseScale * (atkKind === 'heavy' ? (player.attackAimY ? 0.25 : 0.72) : 0.58);
      var wyImp = (atkKind === 'pogo' ? -whipPower * 0.65 : atkKind === 'uppercut' ? whipPower * 0.55 : atkKind === 'heavy' ? (player.attackAimY ? -player.attackAimY * whipPower * 0.85 : -1.45) : -0.6) * impulseScale;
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

    }
    if (interruptsFlip) {
      sp.flipActive = false;
      sp.flipAngle = 0;
      sp.flipRing = null;
      sp.flipArc.length = 0;
    }
    if (player.attackActive && player.attackKind === 'spin') {
      var spinU = clamp(player.attackTimer / player.attackDuration, 0, 1);
      sp.wheelTurn = 10 * Math.PI * spinU * (1.25 - spinU * 0.25);
      sp.flipAngle = player.attackDir * sp.wheelTurn;
    }

    if (sp.flipRing) {
      sp.flipRing.life += dt;
      if (sp.flipRing.life >= sp.flipRing.dur) sp.flipRing = null;
    }

    // 3. Determine Primary Animation State
    if (player.bashing) {
      sp.state = 'bashAim';
    } else if (interruptsFlip) {
      sp.state = 'attack';
    } else if (player.bashMomentumTimer > 0.03) {
      sp.state = 'bashLaunch';
    } else if (player.dashTimer > 0) {
      sp.state = 'dash';
    } else if (clinging) {
      sp.state = sp.wallClimbing ? 'wallClimb' : 'wallSlide';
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
    var quadRate = player.attackActive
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
    sp.anchorX = groundAx + (wallAx - groundAx) * wb;
    sp.anchorY = groundAy + (wallAy - groundAy) * wb;

    var freeAngle = 0;
    var heavySlash = 0;
    var heavyFollow = 0;
    var heavyAimY = 0;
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
      var kind = player.attackKind;
      var phase = player.attackTimer / player.attackDuration;
      var rise = kind === 'combo2' || kind === 'uppercut';
      var plunge = kind === 'pogo';
      var thrust = kind === 'dashStrike';
      var wide = kind === 'heavy' || kind === 'combo3';
      var cyclone = kind === 'spin';
      var coil = kind === 'heavy' || thrust ? 0 : clamp(1 - phase / 0.16, 0, 1);
      var cut = 1 - Math.pow(1 - clamp((phase + (player.attackStartup ? -0.09 : 0.08)) / 0.38, 0, 1), 3);
      var settle = 1 - Math.pow(clamp((phase - 0.49) / 0.51, 0, 1), 2);
      var swing = cut * settle;
      var twist = Math.sin(phase * Math.PI * 6);
      var rising = kind === 'heavy';
      var thrustBeat = Math.sin(Math.PI * phase);
      if (rising) {
        heavyAimY = player.attackAimY || 0;
        // Fluid 4-stage curve: brief explosive coil -> 45-deg depth slash -> shoulder follow-through -> recovery
        coil = Math.sin(Math.PI * clamp(phase / 0.12, 0, 1)) * 0.55;
        var slashU = clamp((phase - 0.04) / 0.36, 0, 1);
        heavySlash = 1 - Math.pow(1 - slashU, 3);
        heavyFollow = Math.sin(Math.PI * clamp((phase - 0.24) / 0.62, 0, 1));
        var recover = 1 - Math.pow(clamp((phase - 0.60) / 0.40, 0, 1), 2);
        swing = heavySlash * recover;
      }
      // Render-only lunge leaves the simulation anchor and platform collision untouched.
      sp.anchorX += player.attackDir * (rising ? (heavyAimY ? swing * 3 : swing * 11 - coil * 3.5) : cyclone ? 0 : swing * 5);
      sp.anchorY += rising ? (heavyAimY < 0 ? -swing * 5 : heavyAimY > 0 ? swing * 4 : coil * 2.5 - swing * 1.5) : 0;
      var lean = rise ? -0.24 : plunge ? 0.63 : thrust ? 0.54 : wide ? 0.35 : 0.25;
      freeAngle = player.attackDir * (rising ? (heavyAimY < 0 ? -swing * 0.22 : heavyAimY > 0 ? swing * 0.48 : swing * 0.34 - coil * 0.16) : cyclone ? 0 : lean * (swing - coil * 0.72));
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

    if (sp.state === 'attack') {
      // Coil until the first active frame, then release and settle.
      // Opposing shoulders and a planted rear foot keep the blade's direction readable.
      var reachX = (wide ? 8 : thrust ? 10 : 5) * swing - 4 * coil;
      var lift = rise ? 4 * swing - 3 * coil : -2.5 * swing;
      var stroke = (rise ? 1 : -1) * (1 - 2 * cut) * settle;
      var stride = player.onGround ? Math.sin(sp.runPhase) * clamp(absVx / 300, 0, 1) : 0;
      sp.runPhase += dt * 15;
      tHipX = reachX * 0.45 - 1;
      tHipY = -14 - lift * 0.45 + 2 * coil;
      tChestX = 1 + reachX;
      tChestY = -23 - lift + 2 * coil;
      tHeadX = 3 + reachX * 1.22;
      tHeadY = tChestY - 8;
      tHeadTilt = stroke * 0.19;
      tArch = 3 * (swing - coil);
      tBlX = -8 - swing * 4 + stride * 6;
      tBrX = 7 + swing * 3 - stride * 6;
      tBlY = player.onGround ? Math.min(0, stride * 5) : -7;
      tBrY = player.onGround ? Math.min(0, -stride * 5) : -3;
      tFlX = tChestX + 6 + swing * 10 - coil * 14;
      tFlY = tChestY + 15 * stroke;
      tFrX = tChestX - 5 - swing * 9 + coil * 12;
      tFrY = tChestY - 7 * stroke;
      if (rising) {
        if (heavyAimY < 0) {
          tHipX = -1.5;
          tHipY = -15.5;
          tChestX = 1.5 * swing;
          tChestY = -25.0 - 2.0 * swing;
          tHeadX = 2.0 * swing;
          tHeadY = -33.5 - 2.0 * swing;
          tArch = -3.0 * swing;
          tHeadTilt = -0.35 * swing;
          var upAng = lerp(0.55, -1.78, heavySlash) - heavyFollow * 0.20;
          tFlX = tChestX + Math.cos(upAng) * 20;
          tFlY = tChestY + Math.sin(upAng) * 19;
          tFrX = tChestX - 9 * swing;
          tFrY = tChestY + 10 * swing;
          tBlX = -6;
          tBrX = 6;
        } else if (heavyAimY > 0) {
          tHipX = -1.5;
          tHipY = -14.5;
          tChestX = 4.0 * swing;
          tChestY = -21.5 + 2.0 * swing;
          tHeadX = 6.0 * swing;
          tHeadY = -29.0 + 2.0 * swing;
          tArch = 4.0 * swing;
          tHeadTilt = 0.34 * swing;
          var dnAng = lerp(-0.55, 1.78, heavySlash) + heavyFollow * 0.20;
          tFlX = tChestX + Math.cos(dnAng) * 20;
          tFlY = tChestY + Math.sin(dnAng) * 19;
          tFrX = tChestX - 10 * swing;
          tFrY = tChestY - 9 * swing;
          tBlX = -6;
          tBrX = 6;
        } else {
          tHipX = 2.8 * swing - 2.5 * coil - 1.5;
          tHipY = -14.2 + coil * 1.6;
          tChestX = 2.0 + 10.0 * swing - 4.0 * coil;
          tChestY = -22.2 + coil * 1.8 - 1.4 * heavyFollow;
          tHeadX = 4.2 + 12.0 * swing - 3.5 * coil;
          tHeadY = -30.2 + coil * 1.4 - 1.0 * heavyFollow;
          tArch = 4.6 * swing - 2.5 * coil;
          tHeadTilt = coil * 0.22 - swing * 0.18;
          var armAng = lerp(2.35, -0.78, heavySlash) - heavyFollow * 0.28;
          tFlX = tChestX + Math.cos(armAng) * 20;
          tFlY = tChestY + Math.sin(armAng) * 18;
          tFrX = tChestX - 15.5 * swing - 3.5 * heavyFollow + 4 * coil;
          tFrY = tChestY - 6.5 * heavyFollow + 3 * coil;
          tBlX = -12.5 * swing - 4;
          tBrX = 10.5 * swing + 4;
        }
      } else if (cyclone) {
        tHipX = -4.5;
        tHipY = -14.5;
        tChestX = 2.5;
        tChestY = -19.5;
        tHeadX = 5.5;
        tHeadY = -24.5;
        tArch = 6.2;
        tHeadTilt = 0.38;
        tFlX = 6.5;  tFlY = -14.0;
        tFrX = 3.5;  tFrY = -15.5;
        tBlX = -4.5; tBlY = -10.5;
        tBrX = -1.0; tBrY = -11.5;
      } else if (plunge || kind === 'uppercut') {
        var vertical = plunge ? 1 : -1;
        tFlX = 6 + 10 * (1 - cut);
        tFlY = tChestY + vertical * (17 * swing - 9 * coil);
        tFrY = tChestY - vertical * 8;
        tBrY = plunge ? -10 : tBrY;
      } else if (thrust) {
        tFlY = -22; tFlX = 27; tFrX = -13;
        tBlX = -17; tBrX = -8;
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
        anim.footSparks.push({ x: fsx, y: fsy, life: 0, dur: 0.24, r: 2, fire: isFire });
        this._ambientDust.push({
          x: fsx,
          y: fsy - 1,
          vx: -player.facing * (35 + Math.random() * 45),
          vy: -14 - Math.random() * 24,
          size: 1.9 + Math.random() * 1.6,
          life: 0,
          dur: 0.24,
          color: isFire
            ? (Math.random() > 0.4 ? 'rgba(255, 138, 34, 0.82)' : 'rgba(255, 238, 178, 0.76)')
            : (Math.random() > 0.4 ? 'rgba(130, 255, 248, 0.78)' : 'rgba(228, 252, 255, 0.72)')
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
          color: isFire
            ? (Math.random() > 0.45 ? 'rgba(255, 148, 38, 0.90)' : 'rgba(255, 242, 188, 0.86)')
            : (Math.random() > 0.45 ? 'rgba(145, 255, 248, 0.88)' : 'rgba(240, 255, 255, 0.84)')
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

    var heavyCharging = player.chargeSource === 'heavy' && !player.attackActive;
    var heavyTension = 0;
    if (heavyCharging) {
      var rawT = player.chargeProgress();
      heavyTension = rawT * rawT * (3 - 2 * rawT);
      var vib = player.chargeReady ? Math.sin(this._realTime * 58) * 0.75 : 0;
      // Blend upper-body energy-gathering coil without disturbing walking/jumping leg strides
      tHipX -= heavyTension * 2.2;
      tHipY += heavyTension * 2.4;
      tChestX -= heavyTension * 5.2 + vib * 0.5;
      tChestY += heavyTension * 2.2;
      tHeadX -= heavyTension * 4.2 - vib * 0.4;
      tHeadY += heavyTension * 1.6;
      tArch -= heavyTension * 2.6;
      tHeadTilt += heavyTension * 0.18;
      tFlX = lerp(tFlX, tChestX + 10.5 + vib, 0.45 + heavyTension * 0.5);
      tFlY = lerp(tFlY, tChestY + 6.5, 0.45 + heavyTension * 0.5);
      tFrX = lerp(tFrX, tChestX + 5.5, heavyTension * 0.65);
      tFrY = lerp(tFrY, tChestY + 6.5, heavyTension * 0.65);
    } else if (player.chargeSource && !player.attackActive) {
      var gather = player.chargeProgress();
      tHipY += gather * 2.4;
      tChestY += gather * 2.8;
      tHeadY += gather * 3.2;
      tArch += gather * 2.6;
      tHeadTilt += gather * 0.14;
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
      if (sp.impact.age > (sp.impact.type === 'heavy' ? 0.18 : 0.14)) sp.impact = null;
    }
    var recoil = sp.recoil || 0;
    tChestX -= recoil * 3.8;
    tHeadX -= recoil * 5.4;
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

    // Smooth Flame Wings animation state (used when player.element === 'fire')
    var targetWingOpen = player.element === 'fire' ? (player.flying ? 1.0 : !player.onGround ? 0.56 : 0.34) : 0;
    sp.wingOpen = lerp(sp.wingOpen || 0, targetWingOpen, 1 - Math.exp(-dt * (player.flying ? 16 : 9)));
    if (sp.wingOpen < 0.005) sp.wingOpen = 0;
    sp.wingPhase = (sp.wingPhase || 0) + dt * (player.flying ? 16.5 : 4.2);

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
            color: isFire
              ? (fr > 0.5 ? 'rgba(255, 224, 162, 0.82)' : 'rgba(255, 134, 32, 0.90)')
              : (fr > 0.5 ? 'rgba(205, 236, 248, 0.78)' : 'rgba(120, 255, 240, 0.88)')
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
      sp.heavyAuraTrail.length = 0;
      sp.heavyAuraTrailTimer = 0;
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
    if (player.attackActive && (cyclone || rising)) {
      if (cyclone) {
        earDirX = -Math.sin(sp.flipAngle) * facingSign;
        earDirY = Math.cos(sp.flipAngle);
        earStiff = 1500;
      } else {
        earDirX = heavyAimY ? -facingSign * 0.35 : -facingSign * 0.97;
        earDirY = heavyAimY ? -heavyAimY * 0.92 : -0.18 - 0.18 * heavyFollow;
        earStiff = 1620;
      }
      earGrav = 0;
    } else if (heavyCharging) {
      earDirX = -facingSign * (0.85 + 0.12 * heavyTension);
      earDirY = -0.35 + 0.15 * heavyTension;
      earStiff = 680 + 420 * heavyTension;
      earGrav = 20;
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

    // During left-click charge, keep tail extending behind the body; spin uses outward orbital tail.
    var rolling = player.attackActive && player.attackKind === 'spin';
    var windingTail = player.chargeSource && player.chargeSource !== 'heavy' && !player.attackActive;
    sp.coil = 0;
    if (!rolling) sp.wheelTurn = 0;

    // Tail desired world direction (7 Verlet nodes)
    var tailDirX, tailDirY, tailStiff, tailGrav;
    var tailSegLen = 5.4;
    if (windingTail) {
      var chargeP = player.chargeProgress();
      tailSegLen = 5.4 + 2.1 * chargeP;
      tailDirX = -facingSign * 0.96;
      tailDirY = -0.26 + Math.sin(this._realTime * 15) * 0.09 * chargeP;
      tailStiff = 680 + 380 * chargeP;
      tailGrav = 12;
    } else if (heavyCharging) {
      tailDirX = -facingSign * 0.97;
      tailDirY = -0.18 + Math.sin(this._realTime * 18) * 0.08 * heavyTension;
      tailStiff = 620 + 420 * heavyTension;
      tailGrav = 18;
    } else if (player.attackActive && (cyclone || rising)) {
      tailDirX = facingSign * (cyclone ? -Math.cos(phase * Math.PI * 6) : heavyAimY ? -0.32 : -0.98);
      tailDirY = cyclone ? -0.4 + twist * 0.55 : heavyAimY ? -heavyAimY * 0.94 : -0.10 + 0.16 * heavyFollow;
      tailStiff = 1480;
      tailGrav = 0;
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
    this._stepVerletChain(sp.tail, tailRoot.x, tailRoot.y, tailSegLen, tailGrav, tailWindX, tailWindY, tailDirX, tailDirY, tailStiff, 0.85, dt);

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
    // Clear ribbons on teleport / respawn so no long streak stretches across the screen
    if (jc.wingTrail.length > 0) {
      var lastWt = jc.wingTrail[jc.wingTrail.length - 1];
      if ((wingX - lastWt.x) * (wingX - lastWt.x) + (wingY - lastWt.y) * (wingY - lastWt.y) > 140 * 140) {
        jc.wingTrail.length = 0;
        jc.tailTrail.length = 0;
      }
    }
    jc.trailTimer -= dt;
    if (moving && jc.trailTimer <= 0) {
      jc.trailTimer = highEnergy ? 0.010 : 0.015;
      var energyLvl = highEnergy ? 1.0 : sp.flipActive ? 0.95 : clamp(speedTotal / 410, 0.42, 0.90);
      var fastDrop = !highEnergy && !sp.flipActive && player.vy > 420;
      var trailDur = highEnergy ? 0.46 : sp.flipActive ? 0.36 : fastDrop ? 0.16 : 0.28;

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
        cyan: Math.random() > 0.3,
        fire: isFire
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

    // 12b. Full-charge Heavy (Great Slash) billowing wave aura motion trail (~25ms sampling, max 6-7)
    if (player.chargeSource === 'heavy' && player.chargeReady && !player.attackActive) {
      sp.heavyAuraTrailTimer -= dt;
      var maxAuraSamples = state.lowEffects ? 3 : 6;
      if (sp.heavyAuraTrailTimer <= 0) {
        sp.heavyAuraTrailTimer = 0.025;
        var auraSamplePos = this._spiritToWorld((sp.chestX + sp.hipX) * 0.5, (sp.chestY + sp.hipY) * 0.5);
        sp.heavyAuraTrail.push({
          x: auraSamplePos.x,
          y: auraSamplePos.y,
          life: 0,
          dur: 0.22,
          phase: this._realTime
        });
        while (sp.heavyAuraTrail.length > maxAuraSamples) sp.heavyAuraTrail.shift();
      }
      for (j = sp.heavyAuraTrail.length - 1; j >= 0; j--) {
        sp.heavyAuraTrail[j].life += dt;
        if (sp.heavyAuraTrail[j].life >= sp.heavyAuraTrail[j].dur) sp.heavyAuraTrail.splice(j, 1);
      }
    } else if (sp.heavyAuraTrail.length > 0 || sp.heavyAuraTrailTimer !== 0) {
      sp.heavyAuraTrail.length = 0;
      sp.heavyAuraTrailTimer = 0;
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

  Renderer.prototype.showImpact = function (x, y, type, dx, dy) {
    if (type === 'pogo') this._spirit.pogoPending = true;
    var ang = (dx || dy) ? Math.atan2(dy || 0, dx || 0) : -0.65;
    this._spirit.impact = {
      x: x,
      y: y,
      age: 0,
      type: type,
      angle: ang,
      size: type === 'heavy' ? 44 : type === 'spin' ? 32 : 28
    };
    this._spirit.recoil = type === 'heavy' ? 1.35 : type === 'pogo' ? 0.35 : 0.85;
  };

  // Pre-allocated buffers for Fire Spirit Phoenix Tail & Fire Ears (zero per-frame allocations)
  var ftLeftX = new Float32Array(10);
  var ftLeftY = new Float32Array(10);
  var ftRightX = new Float32Array(10);
  var ftRightY = new Float32Array(10);
  var ftNormX = new Float32Array(10);
  var ftNormY = new Float32Array(10);

  // Reusable local-space chain buffers so the 256x256 offscreen spirit canvas NEVER receives
  // large world coordinates (avoids Chromium/Skia GPU scanline smear at x > 4000).
  function shiftChainToLocal(src, out, ox, oy) {
    out.length = src.length;
    for (var i = 0; i < src.length; i++) {
      if (!out[i]) out[i] = { x: 0, y: 0 };
      out[i].x = src[i].x - ox;
      out[i].y = src[i].y - oy;
    }
    return out;
  }
  var localEarBack = [];
  var localEarFront = [];
  var localTail = [];

  // Sharp volcanic obsidian claws with incandescent molten gold-orange tips
  function drawObsidianClaws(bctx, joint, paw, wPaw, fm, isFar) {
    if (fm <= 0.04) return;
    var dx = paw.x - joint.x;
    var dy = paw.y - joint.y;
    var dl = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= dl;
    dy /= dl;
    var nx = -dy;
    var ny = dx;
    var clawLen = (isFar ? 3.8 : 4.6) * fm;

    bctx.save();
    bctx.globalAlpha = fm;
    // Glowing molten ankle/wrist ember band
    bctx.strokeStyle = isFar ? 'rgba(215, 78, 22, 0.72)' : 'rgba(255, 148, 36, 0.90)';
    bctx.lineWidth = isFar ? 1.15 : 1.35;
    bctx.lineCap = 'round';
    bctx.beginPath();
    bctx.moveTo(paw.x - dx * 2.2 + nx * (wPaw * 0.92), paw.y - dy * 2.2 + ny * (wPaw * 0.92));
    bctx.lineTo(paw.x - dx * 1.4 - nx * (wPaw * 0.92), paw.y - dy * 1.4 - ny * (wPaw * 0.92));
    bctx.stroke();

    // Two razor-sharp tapered obsidian-molten claws per paw
    for (var c = -1; c <= 1; c += 2) {
      var off = c * wPaw * 0.56;
      var bx = paw.x + nx * off + dx * 0.3;
      var by = paw.y + ny * off + dy * 0.3;
      var tx = bx + dx * clawLen + nx * (c * 0.75 * fm);
      var ty = by + dy * clawLen + ny * (c * 0.75 * fm);
      // Obsidian base + crimson-orange claw body
      bctx.fillStyle = isFar ? '#c43e14' : '#ff6e1a';
      bctx.beginPath();
      bctx.moveTo(bx + nx * 0.85, by + ny * 0.85);
      bctx.quadraticCurveTo((bx + tx) * 0.55 + nx * (c * 0.4), (by + ty) * 0.55 + ny * (c * 0.4), tx, ty);
      bctx.lineTo(bx - nx * 0.85, by - ny * 0.85);
      bctx.closePath();
      bctx.fill();

      // White-hot incandescent claw tip
      if (!isFar) {
        bctx.fillStyle = '#fff2a8';
        bctx.beginPath();
        bctx.moveTo(lerp(bx, tx, 0.48) + nx * 0.38, lerp(by, ty, 0.48) + ny * 0.38);
        bctx.lineTo(tx, ty);
        bctx.lineTo(lerp(bx, tx, 0.48) - nx * 0.38, lerp(by, ty, 0.48) - ny * 0.38);
        bctx.closePath();
        bctx.fill();
      }
    }
    bctx.restore();
  }

  // Sharp flame-sculpted ear splitting into flickering flame tongues at the outer half
  function drawFireEar(bctx, nodes, baseW, fm, time, isFar, lowEffects) {
    var n = nodes.length;
    if (n < 2) return;
    var i, p, prev, next, tx, ty, tl, nx, ny, u, w;
    for (i = 0; i < n; i++) {
      p = nodes[i];
      prev = nodes[i > 0 ? i - 1 : i];
      next = nodes[i < n - 1 ? i + 1 : i];
      tx = next.x - prev.x;
      ty = next.y - prev.y;
      tl = Math.sqrt(tx * tx + ty * ty) || 1;
      nx = -ty / tl;
      ny = tx / tl;
      ftNormX[i] = nx;
      ftNormY[i] = ny;
      u = i / (n - 1);
      var flutter = Math.sin(time * 14 + i * 1.4 + (isFar ? 1.8 : 0)) * 0.35 * u * fm;
      w = (baseW * (1 - u * 0.88)) * (1 + Math.sin(u * Math.PI) * 0.30) + flutter;
      ftLeftX[i] = p.x + nx * w;
      ftLeftY[i] = p.y + ny * w;
      ftRightX[i] = p.x - nx * w;
      ftRightY[i] = p.y - ny * w;
    }

    var root = nodes[0];
    var tip = nodes[n - 1];
    var eGrad = bctx.createLinearGradient(root.x, root.y, tip.x, tip.y);
    if (isFar) {
      eGrad.addColorStop(0, '#180b0f');
      eGrad.addColorStop(0.42, '#9e260e');
      eGrad.addColorStop(0.82, '#ff781c');
      eGrad.addColorStop(1, '#ffd978');
    } else {
      eGrad.addColorStop(0, '#221014');
      eGrad.addColorStop(0.32, '#c83210');
      eGrad.addColorStop(0.72, '#ff8c20');
      eGrad.addColorStop(1, '#fff3ab');
    }

    bctx.save();
    bctx.globalAlpha = fm;
    bctx.beginPath();
    bctx.moveTo(ftLeftX[0], ftLeftY[0]);
    for (i = 1; i < n - 1; i++) {
      bctx.quadraticCurveTo(ftLeftX[i], ftLeftY[i], (ftLeftX[i] + ftLeftX[i + 1]) * 0.5, (ftLeftY[i] + ftLeftY[i + 1]) * 0.5);
    }
    var tipWave = Math.sin(time * 17 + (isFar ? 2.1 : 0.4)) * 2.2;
    var tipX = tip.x + ftNormX[n - 1] * tipWave;
    var tipY = tip.y + ftNormY[n - 1] * tipWave;
    bctx.lineTo(tipX, tipY);
    for (i = n - 2; i >= 1; i--) {
      bctx.quadraticCurveTo(ftRightX[i], ftRightY[i], (ftRightX[i] + ftRightX[i - 1]) * 0.5, (ftRightY[i] + ftRightY[i - 1]) * 0.5);
    }
    bctx.lineTo(ftRightX[0], ftRightY[0]);
    bctx.closePath();
    bctx.fillStyle = eGrad;
    bctx.fill();

    // Secondary forked flame tongues splitting off outer ear segments
    if (!lowEffects || !isFar) {
      var forkIdx = n - 3;
      var fp = nodes[forkIdx];
      var fn = nodes[n - 1];
      var fdx = fn.x - fp.x;
      var fdy = fn.y - fp.y;
      for (var s = -1; s <= 1; s += 2) {
        if (isFar && s < 0) continue;
        var flk = Math.sin(time * 16 + s * 1.9 + (isFar ? 1.1 : 0)) * 1.8;
        var sx = fp.x + ftNormX[forkIdx] * s * 1.8;
        var sy = fp.y + ftNormY[forkIdx] * s * 1.8;
        var ex = fp.x + fdx * 0.92 + ftNormX[n - 1] * (s * 4.6 + flk);
        var ey = fp.y + fdy * 0.92 + ftNormY[n - 1] * (s * 4.6 + flk);
        bctx.fillStyle = s > 0 ? '#ff9824' : '#ff6418';
        bctx.beginPath();
        bctx.moveTo(sx, sy);
        bctx.quadraticCurveTo((sx + ex) * 0.5 + ftNormX[forkIdx] * s * 2.4, (sy + ey) * 0.5 + ftNormY[forkIdx] * s * 2.4, ex, ey);
        bctx.quadraticCurveTo((sx + ex) * 0.55, (sy + ey) * 0.55, sx - fdx * 0.15, sy - fdy * 0.15);
        bctx.closePath();
        bctx.fill();
      }
    }

    // Incandescent inner flame filament
    if (!isFar) {
      bctx.strokeStyle = 'rgba(255, 244, 182, 0.85)';
      bctx.lineWidth = 1.25;
      bctx.lineCap = 'round';
      bctx.beginPath();
      bctx.moveTo(nodes[1].x, nodes[1].y);
      for (i = 2; i < n; i++) {
        bctx.lineTo(nodes[i].x, nodes[i].y);
      }
      bctx.stroke();
    }
    bctx.restore();
  }

  // Voluminous multi-tongued Phoenix / Fox Fire Tail splitting into 2-3 living flame tongues
  function drawFireTail(bctx, nodes, fm, time, lowEffects) {
    var n = nodes.length;
    if (n < 3) return;
    var i, p, prev, next, tx, ty, tl, nx, ny, u, swell, w;
    for (i = 0; i < n; i++) {
      p = nodes[i];
      prev = nodes[i > 0 ? i - 1 : i];
      next = nodes[i < n - 1 ? i + 1 : i];
      tx = next.x - prev.x;
      ty = next.y - prev.y;
      tl = Math.sqrt(tx * tx + ty * ty) || 1;
      nx = -ty / tl;
      ny = tx / tl;
      ftNormX[i] = nx;
      ftNormY[i] = ny;
      u = i / (n - 1);
      // Lush fox-phoenix tail swell peaking around 42% along the tail
      swell = Math.sin(Math.pow(u, 0.78) * Math.PI);
      var wave = Math.sin(time * 13 - i * 1.15) * 1.1 * u;
      w = (4.1 * (1 - u * 0.75) + 3.9 * swell);
      ftLeftX[i] = p.x + nx * (w + wave);
      ftLeftY[i] = p.y + ny * (w + wave);
      ftRightX[i] = p.x - nx * (w - wave);
      ftRightY[i] = p.y - ny * (w - wave);
    }

    var root = nodes[0];
    var tip = nodes[n - 1];
    var preTip = nodes[n - 2];
    var tdx = tip.x - preTip.x;
    var tdy = tip.y - preTip.y;
    var tdl = Math.sqrt(tdx * tdx + tdy * tdy) || 1;
    tdx /= tdl;
    tdy /= tdl;

    bctx.save();
    bctx.globalAlpha = fm;

    // 1. Main lush crimson -> blazing orange -> gold Phoenix tail plume
    var mainTipWave = Math.sin(time * 14.5) * 2.8;
    var mainTipX = tip.x + tdx * 7.5 + ftNormX[n - 1] * mainTipWave;
    var mainTipY = tip.y + tdy * 7.5 + ftNormY[n - 1] * mainTipWave;
    var tGrad = bctx.createLinearGradient(root.x, root.y, mainTipX, mainTipY);
    tGrad.addColorStop(0, '#1d0d11');
    tGrad.addColorStop(0.22, '#b8280c');
    tGrad.addColorStop(0.58, '#ff7218');
    tGrad.addColorStop(0.86, '#ffb636');
    tGrad.addColorStop(1, '#fff4b8');

    bctx.beginPath();
    bctx.moveTo(ftLeftX[0], ftLeftY[0]);
    for (i = 1; i < n - 1; i++) {
      bctx.quadraticCurveTo(ftLeftX[i], ftLeftY[i], (ftLeftX[i] + ftLeftX[i + 1]) * 0.5, (ftLeftY[i] + ftLeftY[i + 1]) * 0.5);
    }
    bctx.quadraticCurveTo(ftLeftX[n - 1], ftLeftY[n - 1], mainTipX, mainTipY);
    bctx.quadraticCurveTo(ftRightX[n - 1], ftRightY[n - 1], (ftRightX[n - 1] + ftRightX[n - 2]) * 0.5, (ftRightY[n - 1] + ftRightY[n - 2]) * 0.5);
    for (i = n - 2; i >= 1; i--) {
      bctx.quadraticCurveTo(ftRightX[i], ftRightY[i], (ftRightX[i] + ftRightX[i - 1]) * 0.5, (ftRightY[i] + ftRightY[i - 1]) * 0.5);
    }
    bctx.lineTo(ftRightX[0], ftRightY[0]);
    bctx.closePath();
    bctx.fillStyle = tGrad;
    bctx.fill();

    // 2. Split upper & lower living flame tongues branching from mid-outer tail
    var tongueCount = lowEffects ? 1 : 2;
    for (var tg = 0; tg < tongueCount; tg++) {
      var side = tg === 0 ? 1 : -1;
      var bIdx = tg === 0 ? n - 3 : n - 4;
      var bp = nodes[bIdx];
      var bnX = ftNormX[bIdx] * side;
      var bnY = ftNormY[bIdx] * side;
      var flick = Math.sin(time * (15.5 + tg * 2.3) + side * 1.7) * 3.0;
      var forkTipX = tip.x + tdx * (4.2 - tg * 1.5) + ftNormX[n - 1] * (side * (7.8 + tg * 1.6) + flick);
      var forkTipY = tip.y + tdy * (4.2 - tg * 1.5) + ftNormY[n - 1] * (side * (7.8 + tg * 1.6) + flick);
      var ctrlX = (bp.x + forkTipX) * 0.52 + bnX * 5.4;
      var ctrlY = (bp.y + forkTipY) * 0.52 + bnY * 5.4;

      var fGrad = bctx.createLinearGradient(bp.x, bp.y, forkTipX, forkTipY);
      fGrad.addColorStop(0, '#e03c10');
      fGrad.addColorStop(0.55, '#ff9422');
      fGrad.addColorStop(1, '#fff2ad');
      bctx.fillStyle = fGrad;
      bctx.beginPath();
      bctx.moveTo(bp.x + bnX * 2.4, bp.y + bnY * 2.4);
      bctx.quadraticCurveTo(ctrlX, ctrlY, forkTipX, forkTipY);
      bctx.quadraticCurveTo((bp.x + forkTipX) * 0.55 + bnX * 1.0, (bp.y + forkTipY) * 0.55 + bnY * 1.0,
        nodes[bIdx + 1].x + bnX * 0.8, nodes[bIdx + 1].y + bnY * 0.8);
      bctx.closePath();
      bctx.fill();
    }

    // 3. Hot molten white-gold inner core tongue running down the center of the Phoenix tail
    bctx.beginPath();
    bctx.moveTo(nodes[1].x + ftNormX[1] * 1.6, nodes[1].y + ftNormY[1] * 1.6);
    for (i = 2; i < n - 1; i++) {
      var cw = 2.2 * Math.sin((i / n) * Math.PI);
      bctx.lineTo(nodes[i].x + ftNormX[i] * cw, nodes[i].y + ftNormY[i] * cw);
    }
    bctx.lineTo(tip.x + tdx * 3.5 + ftNormX[n - 1] * (mainTipWave * 0.5), tip.y + tdy * 3.5 + ftNormY[n - 1] * (mainTipWave * 0.5));
    for (i = n - 2; i >= 2; i--) {
      var cw2 = 2.2 * Math.sin((i / n) * Math.PI);
      bctx.lineTo(nodes[i].x - ftNormX[i] * cw2, nodes[i].y - ftNormY[i] * cw2);
    }
    bctx.lineTo(nodes[1].x - ftNormX[1] * 1.6, nodes[1].y - ftNormY[1] * 1.6);
    bctx.closePath();
    bctx.fillStyle = 'rgba(255, 244, 186, 0.86)';
    bctx.fill();
    bctx.restore();
  }

  Renderer.prototype._drawProceduralSpirit = function (ctx, player) {
    var sp = this._spirit;
    var jc = this._juice;
    if (!sp.initialized) return;

    var highEnergy = !player.attackActive && (sp.state === 'dash' || sp.state === 'bashLaunch');
    var rawMorph = clamp(sp.elementMorph || 0, 0, 1);
    var fm = rawMorph * rawMorph * (3 - 2 * rawMorph); // Smoothstep 0 (Wind) <-> 1 (Fire Ifrit/Phoenix-Fox)
    var isFireMode = fm > 0.5;
    var time = this._realTime;

    // Smoothly morphing Wind <-> Volcanic Obsidian Fire palette
    var windFarRgb = player.dashAvailable ? [131, 201, 239] : [102, 154, 200];
    var windCoreRgb = player.dashAvailable ? [244, 255, 255] : [210, 236, 250];
    var windSoftRgb = player.dashAvailable ? [218, 248, 255] : [168, 211, 232];
    var fireFarRgb = player.dashAvailable ? [26, 13, 17] : [18, 10, 14];
    var fireCoreRgb = player.dashAvailable ? [36, 17, 21] : [25, 13, 17];
    var fireSoftRgb = player.dashAvailable ? [20, 10, 13] : [15, 8, 11];

    var farFill = fm <= 0.004 ? (player.dashAvailable ? '#83c9ef' : '#669ac8')
      : fm >= 0.996 ? (player.dashAvailable ? '#1a0d11' : '#120a0e')
      : lerpRgb(windFarRgb, fireFarRgb, fm);
    var coreFill = fm <= 0.004 ? (player.dashAvailable ? '#f4ffff' : '#d2ecfa')
      : fm >= 0.996 ? (player.dashAvailable ? '#241115' : '#190d11')
      : lerpRgb(windCoreRgb, fireCoreRgb, fm);
    var coreSoft = fm <= 0.004 ? (player.dashAvailable ? '#daf8ff' : '#a8d3e8')
      : fm >= 0.996 ? (player.dashAvailable ? '#140a0d' : '#0f080b')
      : lerpRgb(windSoftRgb, fireSoftRgb, fm);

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

    // --- 1. AMBIENT HALO, TRANSFORMATION FLARE & ALL MOVEMENT TRAILS (100% Element-Driven, ZERO Turquoise in Fire!) ---
    var trOut1 = fm <= 0.01 ? '56, 248, 226' : fm >= 0.99 ? '255, 102, 22'
      : Math.round(lerp(56, 255, fm)) + ',' + Math.round(lerp(248, 102, fm)) + ',' + Math.round(lerp(226, 22, fm));
    var trCore1 = fm <= 0.01 ? '238, 255, 252' : fm >= 0.99 ? '255, 242, 185'
      : Math.round(lerp(238, 255, fm)) + ',' + Math.round(lerp(255, 242, fm)) + ',' + Math.round(lerp(252, 185, fm));
    var trOut2 = fm <= 0.01 ? '72, 236, 255' : fm >= 0.99 ? '255, 138, 30'
      : Math.round(lerp(72, 255, fm)) + ',' + Math.round(lerp(236, 138, fm)) + ',' + Math.round(lerp(255, 30, fm));
    var trCore2 = fm <= 0.01 ? '242, 255, 255' : fm >= 0.99 ? '255, 246, 202'
      : Math.round(lerp(242, 255, fm)) + ',' + Math.round(lerp(255, 246, fm)) + ',' + Math.round(lerp(255, 202, fm));

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    if (!player.attackActive) {
      var breathWave = Math.sin(time * 3.1);
      var auraPulse = 1 + breathWave * 0.08 + jc.auraBoost * 0.25 + (player.flying ? 0.16 : 0);
      var haloR = (player.bashing ? 68 : highEnergy ? 58 : player.flying ? 62 : player.dashAvailable ? 50 : 38) * auraPulse;
      var centerAlpha = Math.min(0.34, (player.bashing ? 0.24 : highEnergy ? 0.22 : player.flying ? 0.25 : player.dashAvailable ? 0.15 : 0.09) + jc.auraBoost * 0.08);

      var glow = ctx.createRadialGradient(auraCx, auraCy, 3, auraCx, auraCy, haloR);
      var g0r = Math.round(lerp(225, 255, fm)), g0g = Math.round(lerp(254, 242, fm)), g0b = Math.round(lerp(255, 195, fm));
      var g1r = Math.round(lerp(72, 255, fm)), g1g = Math.round(lerp(175, 122, fm)), g1b = Math.round(lerp(255, 28, fm));
      var g2r = Math.round(lerp(64, 255, fm)), g2g = Math.round(lerp(220, 52, fm)), g2b = Math.round(lerp(230, 12, fm));
      glow.addColorStop(0, 'rgba(' + g0r + ',' + g0g + ',' + g0b + ',' + centerAlpha.toFixed(3) + ')');
      glow.addColorStop(0.38, 'rgba(' + g1r + ',' + g1g + ',' + g1b + ',' + (centerAlpha * 0.78).toFixed(3) + ')');
      glow.addColorStop(1, 'rgba(' + g2r + ',' + g2g + ',' + g2b + ', 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(auraCx, auraCy, haloR, 0, Math.PI * 2);
      ctx.fill();

      if (player.onGround) {
        var groundBounce = ctx.createRadialGradient(sp.anchorX, sp.anchorY, 2, sp.anchorX, sp.anchorY, 42);
        var gbr = Math.round(lerp(155, 255, fm)), gbg = Math.round(lerp(250, 145, fm)), gbb = Math.round(lerp(245, 38, fm));
        var gb2r = Math.round(lerp(72, 255, fm)), gb2g = Math.round(lerp(235, 68, fm)), gb2b = Math.round(lerp(230, 16, fm));
        groundBounce.addColorStop(0, 'rgba(' + gbr + ',' + gbg + ',' + gbb + ',' + (0.16 + 0.06 * fm).toFixed(3) + ')');
        groundBounce.addColorStop(1, 'rgba(' + gb2r + ',' + gb2g + ',' + gb2b + ', 0)');
        ctx.fillStyle = groundBounce;
        ctx.beginPath();
        ctx.ellipse(sp.anchorX, sp.anchorY + 1, 42, 9.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Twin energy ribbons streaming from Verlet ear & tail tips (cyan in wind, ember-gold in fire)
      this._drawSpiritRibbon(ctx, jc.wingTrail, trOut1, trCore1);
      if (!sp.coil) this._drawSpiritRibbon(ctx, jc.tailTrail, trOut2, trCore2);
    }

    // ~0.35s Element Transformation Ignition Burst (molten ring + core flare on absorb)
    if (sp.morphFlash > 0.01) {
      var mfProg = 1 - sp.morphFlash;
      var mfEase = 1 - Math.pow(1 - mfProg, 3);
      var mfFire = !!sp.morphToFire;
      var mfRad = 12 + mfEase * 58;
      ctx.strokeStyle = mfFire
        ? 'rgba(255, 162, 42, ' + (sp.morphFlash * 0.92).toFixed(3) + ')'
        : 'rgba(120, 252, 246, ' + (sp.morphFlash * 0.90).toFixed(3) + ')';
      ctx.lineWidth = Math.max(1.0, 4.2 * sp.morphFlash);
      ctx.beginPath();
      ctx.arc(auraCx, auraCy, mfRad, 0, Math.PI * 2);
      ctx.stroke();

      var mfGlow = ctx.createRadialGradient(auraCx, auraCy, 2, auraCx, auraCy, 36 * sp.morphFlash + 10);
      mfGlow.addColorStop(0, mfFire
        ? 'rgba(255, 246, 198, ' + (sp.morphFlash * 0.68).toFixed(3) + ')'
        : 'rgba(235, 255, 255, ' + (sp.morphFlash * 0.65).toFixed(3) + ')');
      mfGlow.addColorStop(0.55, mfFire
        ? 'rgba(255, 108, 24, ' + (sp.morphFlash * 0.42).toFixed(3) + ')'
        : 'rgba(75, 238, 248, ' + (sp.morphFlash * 0.38).toFixed(3) + ')');
      mfGlow.addColorStop(1, 'rgba(255, 60, 12, 0)');
      ctx.fillStyle = mfGlow;
      ctx.beginPath();
      ctx.arc(auraCx, auraCy, 36 * sp.morphFlash + 10, 0, Math.PI * 2);
      ctx.fill();
    }

    // 360° Somersault glowing ring & crescent arc
    if (sp.flipRing) {
      var frt = sp.flipRing.life / sp.flipRing.dur;
      var frEase = 1 - Math.pow(1 - frt, 3);
      var frRad = sp.flipRing.r0 + (sp.flipRing.r1 - sp.flipRing.r0) * frEase;
      ctx.strokeStyle = isFireMode
        ? 'rgba(255, 158, 42, ' + ((1 - frt) * 0.80).toFixed(3) + ')'
        : 'rgba(130, 255, 248, ' + ((1 - frt) * 0.72).toFixed(3) + ')';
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
        ctx.strokeStyle = isFireMode
          ? 'rgba(255, 108, 24, ' + (ff * 0.62).toFixed(3) + ')'
          : 'rgba(110, 252, 246, ' + (ff * 0.55).toFixed(3) + ')';
        ctx.lineWidth = 6.5 * ff;
        ctx.beginPath();
        ctx.moveTo(fa0.x, fa0.y);
        ctx.lineTo(fa1.x, fa1.y);
        ctx.stroke();
        ctx.strokeStyle = isFireMode
          ? 'rgba(255, 244, 192, ' + (ff * 0.92).toFixed(3) + ')'
          : 'rgba(245, 255, 255, ' + (ff * 0.88).toFixed(3) + ')';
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
      ctx.strokeStyle = isFireMode
        ? 'rgba(255, 118, 26, ' + (ga * 0.92).toFixed(3) + ')'
        : 'rgba(120, 252, 248, ' + (ga * 0.85).toFixed(3) + ')';
      ctx.lineWidth = 7 * gFade;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(gh.ttx, gh.tty);
      ctx.quadraticCurveTo(gh.px, gh.py, gh.cx, gh.cy);
      ctx.lineTo(gh.hx, gh.hy);
      ctx.stroke();

      ctx.fillStyle = isFireMode
        ? 'rgba(255, 236, 172, ' + ga.toFixed(3) + ')'
        : 'rgba(215, 255, 255, ' + ga.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(gh.hx, gh.hy, 6.2 * (0.6 + 0.4 * gFade), 0, Math.PI * 2);
      ctx.fill();
    }

    // Shedding energy / ember motes
    for (var mi = 0; mi < jc.motes.length; mi++) {
      var m = jc.motes[mi];
      var mf = Math.max(0, 1 - m.life / m.dur);
      var mr = m.r * (0.45 + 0.55 * mf);
      var mFire = m.fire !== undefined ? m.fire : isFireMode;
      var mg = ctx.createRadialGradient(m.x, m.y, 0.2, m.x, m.y, mr * 2.2);
      if (mFire) {
        mg.addColorStop(0, m.cyan ? 'rgba(255, 168, 48, ' + (mf * 0.90).toFixed(3) + ')' : 'rgba(255, 246, 196, ' + (mf * 0.92).toFixed(3) + ')');
        mg.addColorStop(1, 'rgba(255, 68, 16, 0)');
      } else {
        mg.addColorStop(0, m.cyan ? 'rgba(170, 255, 245, ' + (mf * 0.82).toFixed(3) + ')' : 'rgba(255, 255, 255, ' + (mf * 0.85).toFixed(3) + ')');
        mg.addColorStop(1, 'rgba(64, 240, 228, 0)');
      }
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(m.x, m.y, mr * 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Dash / Bash blazing energy lance
    if (!player.attackActive && (player.dashTimer > 0 || player.bashMomentumTimer > 0.03)) {
      var tailEnd = sp.tail[sp.tail.length - 1];
      var lanceGrad = ctx.createLinearGradient(headW.x, headW.y, tailEnd.x, tailEnd.y);
      if (isFireMode) {
        lanceGrad.addColorStop(0, 'rgba(255, 244, 196, 0.65)');
        lanceGrad.addColorStop(0.5, 'rgba(255, 122, 26, 0.42)');
        lanceGrad.addColorStop(1, 'rgba(255, 52, 12, 0)');
      } else {
        lanceGrad.addColorStop(0, 'rgba(240, 255, 255, 0.55)');
        lanceGrad.addColorStop(0.5, 'rgba(85, 250, 245, 0.32)');
        lanceGrad.addColorStop(1, 'rgba(72, 235, 245, 0)');
      }
      ctx.strokeStyle = lanceGrad;
      ctx.lineWidth = 11;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(headW.x, headW.y);
      ctx.lineTo(tailEnd.x, tailEnd.y);
      ctx.stroke();
    }
    ctx.restore();

    // --- 2. UNIFIED SEAMLESS ORGANIC SILHOUETTE (2x Offscreen Buffer, 256x256, local-space coords) ---
    var bctx = this._spiritCtx;
    var bufCx = auraCx;
    var bufCy = auraCy;
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.clearRect(0, 0, 256, 256);
    bctx.setTransform(2, 0, 0, 2, 128, 128);

    // Compute unit direction vectors from world points, then shift all draw points to buffer-local [-64..+64]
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

    var wingAnchorX = chestW.x;
    var wingAnchorY = chestW.y;
    hipW = { x: hipW.x - bufCx, y: hipW.y - bufCy };
    chestW = { x: chestW.x - bufCx, y: chestW.y - bufCy };
    midSpineW = { x: midSpineW.x - bufCx, y: midSpineW.y - bufCy };
    headW = { x: headW.x - bufCx, y: headW.y - bufCy };
    flRoot = { x: flRoot.x - bufCx, y: flRoot.y - bufCy };
    flJoint = { x: flJoint.x - bufCx, y: flJoint.y - bufCy };
    flPaw = { x: flPaw.x - bufCx, y: flPaw.y - bufCy };
    frRoot = { x: frRoot.x - bufCx, y: frRoot.y - bufCy };
    frJoint = { x: frJoint.x - bufCx, y: frJoint.y - bufCy };
    frPaw = { x: frPaw.x - bufCx, y: frPaw.y - bufCy };
    blRoot = { x: blRoot.x - bufCx, y: blRoot.y - bufCy };
    blJoint = { x: blJoint.x - bufCx, y: blJoint.y - bufCy };
    blPaw = { x: blPaw.x - bufCx, y: blPaw.y - bufCy };
    brRoot = { x: brRoot.x - bufCx, y: brRoot.y - bufCy };
    brJoint = { x: brJoint.x - bufCx, y: brJoint.y - bufCy };
    brPaw = { x: brPaw.x - bufCx, y: brPaw.y - bufCy };
    var earBackL = shiftChainToLocal(sp.earBack, localEarBack, bufCx, bufCy);
    var earFrontL = shiftChainToLocal(sp.earFront, localEarFront, bufCx, bufCy);
    var tailL = shiftChainToLocal(sp.tail, localTail, bufCx, bufCy);

    // Pass A: Far Depth Layer (far ear, far curved horn in Fire Form, far limbs & obsidian claws)
    if (fm < 0.995) {
      bctx.save();
      bctx.globalAlpha = 1 - fm;
      this._drawVerletChain(bctx, earBackL, 3.2, 0.72, farFill, null, null);
      bctx.restore();
    }
    if (fm > 0.005) {
      drawFireEar(bctx, earBackL, 3.4, fm, time, true, this._lowEffects);
      // Far curved obsidian horn sweeping back-up from far brow
      var fHornBase = { x: headW.x + fvx * 3.8 + uvx * 6.8, y: headW.y + fvy * 3.8 + uvy * 6.8 };
      var fHornTip = {
        x: headW.x - fvx * (9.5 * fm) + uvx * (17.5 * fm),
        y: headW.y - fvy * (9.5 * fm) + uvy * (17.5 * fm)
      };
      var fHornCtrl = { x: headW.x + fvx * 0.4 + uvx * (14.5 * fm), y: headW.y + fvy * 0.4 + uvy * (14.5 * fm) };
      var fhGrad = bctx.createLinearGradient(fHornBase.x, fHornBase.y, fHornTip.x, fHornTip.y);
      fhGrad.addColorStop(0, '#12080b');
      fhGrad.addColorStop(0.55, '#8a220c');
      fhGrad.addColorStop(0.85, '#ff861e');
      fhGrad.addColorStop(1, '#ffe694');
      bctx.save();
      bctx.globalAlpha = fm;
      bctx.fillStyle = fhGrad;
      bctx.beginPath();
      bctx.moveTo(fHornBase.x + fvx * 1.9, fHornBase.y + fvy * 1.9);
      bctx.quadraticCurveTo(fHornCtrl.x + uvx * 1.2, fHornCtrl.y + uvy * 1.2, fHornTip.x, fHornTip.y);
      bctx.quadraticCurveTo(fHornCtrl.x - fvx * 2.2 - uvx * 1.0, fHornCtrl.y - fvy * 2.2 - uvy * 1.0,
        fHornBase.x - fvx * 2.1, fHornBase.y - fvy * 2.1);
      bctx.closePath();
      bctx.fill();
      bctx.restore();
    }
    this._drawSeamlessLimb(bctx, brRoot, brJoint, brPaw, 3.5, 2.35, 1.7, farFill);
    this._drawSeamlessLimb(bctx, frRoot, frJoint, frPaw, 3.1, 2.1, 1.55, farFill);
    if (fm > 0.04) {
      drawObsidianClaws(bctx, brJoint, brPaw, 1.7, fm, true);
      drawObsidianClaws(bctx, frJoint, frPaw, 1.55, fm, true);
    }

    // Pass B: Continuous Unified Spine-Waist-Chest-Neck-Head-Snout Envelope
    var chestExpand = 0.6 * fm;
    var snoutExtend = 1.4 * fm;
    var hipBack = { x: hipW.x + bnx * 5.4, y: hipW.y + bny * 5.4 };
    var hipTail = { x: hipW.x - fvx * 5.2, y: hipW.y - fvy * 5.2 };
    var hipBelly = { x: hipW.x - bnx * 4.8, y: hipW.y - bny * 4.8 };
    var waistBack = { x: midSpineW.x + bnx * 4.8, y: midSpineW.y + bny * 4.8 };
    var waistBelly = { x: midSpineW.x - bnx * (4.1 - 0.35 * fm), y: midSpineW.y - bny * (4.1 - 0.35 * fm) };
    var chestBack = { x: chestW.x + bnx * (5.8 + chestExpand), y: chestW.y + bny * (5.8 + chestExpand) };
    var chestBelly = { x: chestW.x - bnx * (5.2 + chestExpand * 0.7), y: chestW.y - bny * (5.2 + chestExpand * 0.7) };

    var nape = { x: headW.x - fvx * 6.5 + uvx * 2.5, y: headW.y - fvy * 6.5 + uvy * 2.5 };
    var crown = { x: headW.x - fvx * 1.2 + uvx * 8.4, y: headW.y - fvy * 1.2 + uvy * 8.4 };
    var tuftTip = {
      x: headW.x + fvx * lerp(4.2, 2.0, fm) + uvx * lerp(11.4, 9.6, fm),
      y: headW.y + fvy * lerp(4.2, 2.0, fm) + uvy * lerp(11.4, 9.6, fm)
    };
    var brow = { x: headW.x + fvx * (5.8 + 0.7 * fm) + uvx * (5.8 + 0.4 * fm), y: headW.y + fvy * (5.8 + 0.7 * fm) + uvy * (5.8 + 0.4 * fm) };
    var snout = {
      x: headW.x + fvx * (9.8 + snoutExtend) - uvx * (0.4 - 0.35 * fm),
      y: headW.y + fvy * (9.8 + snoutExtend) - uvy * (0.4 - 0.35 * fm)
    };
    var chin = { x: headW.x + fvx * (4.2 + 0.6 * fm) - uvx * 5.8, y: headW.y + fvy * (4.2 + 0.6 * fm) - uvy * 5.8 };
    var throat = { x: (headW.x + chestW.x) * 0.5 + fvx * 2.2 - uvx * 3.0, y: (headW.y + chestW.y) * 0.5 + fvy * 2.2 - uvy * 3.0 };

    var coreGrad = bctx.createLinearGradient(crown.x, crown.y, hipBelly.x, hipBelly.y);
    if (fm <= 0.004) {
      coreGrad.addColorStop(0, '#ffffff');
      coreGrad.addColorStop(0.55, coreFill);
      coreGrad.addColorStop(1, coreSoft);
    } else if (fm >= 0.996) {
      coreGrad.addColorStop(0, '#30161a');
      coreGrad.addColorStop(0.48, coreFill);
      coreGrad.addColorStop(1, coreSoft);
    } else {
      coreGrad.addColorStop(0, lerpRgb([255, 255, 255], [48, 22, 26], fm));
      coreGrad.addColorStop(0.52, coreFill);
      coreGrad.addColorStop(1, coreSoft);
    }

    bctx.beginPath();
    bctx.moveTo(hipTail.x, hipTail.y);
    bctx.quadraticCurveTo(hipBack.x, hipBack.y, waistBack.x, waistBack.y);
    bctx.quadraticCurveTo(chestBack.x, chestBack.y, nape.x, nape.y);
    bctx.quadraticCurveTo(headW.x - fvx * 6.8 + uvx * 8.2, headW.y - fvy * 6.8 + uvy * 8.2, crown.x, crown.y);
    bctx.quadraticCurveTo(headW.x + fvx * 1.4 + uvx * 10.6, headW.y + fvy * 1.4 + uvy * 10.6, tuftTip.x, tuftTip.y);
    bctx.quadraticCurveTo(headW.x + fvx * 3.0 + uvx * 7.8, headW.y + fvy * 3.0 + uvy * 7.8, brow.x, brow.y);
    bctx.quadraticCurveTo(headW.x + fvx * (10.2 + snoutExtend) + uvx * 2.4, headW.y + fvy * (10.2 + snoutExtend) + uvy * 2.4, snout.x, snout.y);
    bctx.quadraticCurveTo(headW.x + fvx * (9.0 + snoutExtend * 0.7) - uvx * 4.5, headW.y + fvy * (9.0 + snoutExtend * 0.7) - uvy * 4.5, chin.x, chin.y);
    bctx.quadraticCurveTo(throat.x, throat.y, chestBelly.x, chestBelly.y);
    bctx.quadraticCurveTo(waistBelly.x, waistBelly.y, hipBelly.x, hipBelly.y);
    bctx.quadraticCurveTo(hipW.x - fvx * 4.8 - bnx * 3.8, hipW.y - fvy * 4.8 - bny * 3.8, hipTail.x, hipTail.y);
    bctx.closePath();
    bctx.fillStyle = coreGrad;
    bctx.fill();

    // Fire Form Torso Details: Warm ember rim, glowing molten furnace chest core, magma veins & billowing shoulder flame collar
    if (fm > 0.02) {
      bctx.save();
      bctx.globalAlpha = fm;

      // Subtle warm volcanic rim along dorsal spine & chest front
      bctx.strokeStyle = 'rgba(255, 118, 28, 0.52)';
      bctx.lineWidth = 1.15;
      bctx.lineCap = 'round';
      bctx.beginPath();
      bctx.moveTo(hipBack.x, hipBack.y);
      bctx.quadraticCurveTo(waistBack.x, waistBack.y, chestBack.x, chestBack.y);
      bctx.moveTo(throat.x, throat.y);
      bctx.quadraticCurveTo(chestBelly.x, chestBelly.y, waistBelly.x, waistBelly.y);
      bctx.stroke();

      // Incandescent molten furnace chest/shoulder core
      var heartPulse = 1 + Math.sin(time * 7.2) * 0.10 + (player.flying ? 0.14 : 0);
      var heartX = chestW.x + fvx * 0.8 - bnx * 0.6;
      var heartY = chestW.y + fvy * 0.8 - bny * 0.6;
      var heartR = 5.8 * heartPulse;
      var heartGrad = bctx.createRadialGradient(heartX, heartY, 0.6, heartX, heartY, heartR);
      heartGrad.addColorStop(0, '#fff7c8');
      heartGrad.addColorStop(0.42, '#ff9420');
      heartGrad.addColorStop(0.78, 'rgba(218, 48, 12, 0.65)');
      heartGrad.addColorStop(1, 'rgba(180, 28, 8, 0)');
      bctx.fillStyle = heartGrad;
      bctx.beginPath();
      bctx.arc(heartX, heartY, heartR, 0, Math.PI * 2);
      bctx.fill();

      // Glowing magma / ember crack veins coursing through chest, spine & hips
      bctx.strokeStyle = 'rgba(255, 124, 24, 0.86)';
      bctx.lineWidth = 1.5;
      bctx.beginPath();
      bctx.moveTo(throat.x - fvx * 0.8, throat.y - fvy * 0.8);
      bctx.quadraticCurveTo(heartX, heartY, midSpineW.x + bnx * 0.8, midSpineW.y + bny * 0.8);
      bctx.quadraticCurveTo(hipW.x + bnx * 1.4, hipW.y + bny * 1.4, hipTail.x, hipTail.y);
      bctx.moveTo(heartX, heartY);
      bctx.lineTo(chestBack.x - bnx * 1.4, chestBack.y - bny * 1.4);
      bctx.moveTo(midSpineW.x + bnx * 0.8, midSpineW.y + bny * 0.8);
      bctx.lineTo(waistBelly.x + bnx * 1.2, waistBelly.y + bny * 1.2);
      bctx.stroke();

      bctx.strokeStyle = 'rgba(255, 242, 178, 0.88)';
      bctx.lineWidth = 0.72;
      bctx.beginPath();
      bctx.moveTo(heartX + fvx * 1.2, heartY + fvy * 1.2);
      bctx.quadraticCurveTo(midSpineW.x + bnx * 0.7, midSpineW.y + bny * 0.7, hipW.x + bnx * 1.0, hipW.y + bny * 1.0);
      bctx.stroke();

      // Layered billowing shoulder/neck flame collar (flame mane fusing seamlessly into Flame Wings!)
      var maneCount = this._lowEffects ? 3 : 5;
      for (var mc = 0; mc < maneCount; mc++) {
        var mu = maneCount > 1 ? mc / (maneCount - 1) : 0.5;
        var mRootX = lerp(nape.x, chestBelly.x, mu * 0.82) - fvx * 1.0;
        var mRootY = lerp(nape.y, chestBelly.y, mu * 0.82) - fvy * 1.0;
        var mWave = Math.sin(time * 13.5 + mc * 1.4) * 2.1;
        var mLen = (11.5 + Math.sin(mu * Math.PI) * 4.8) * fm;
        var mSweepX = -fvx * mLen + bnx * ((0.55 - mu) * 7.5 + mWave);
        var mSweepY = -fvy * mLen + bny * ((0.55 - mu) * 7.5 + mWave);
        var mTipX = mRootX + mSweepX;
        var mTipY = mRootY + mSweepY;
        var mW = 2.6 - Math.abs(mu - 0.45) * 1.1;

        var mGrad = bctx.createLinearGradient(mRootX, mRootY, mTipX, mTipY);
        mGrad.addColorStop(0, '#2b1114');
        mGrad.addColorStop(0.35, '#d6340e');
        mGrad.addColorStop(0.75, '#ff9422');
        mGrad.addColorStop(1, '#fff3b2');
        bctx.fillStyle = mGrad;
        bctx.beginPath();
        bctx.moveTo(mRootX + bnx * mW, mRootY + bny * mW);
        bctx.quadraticCurveTo((mRootX + mTipX) * 0.52 + bnx * (mW + 1.6), (mRootY + mTipY) * 0.52 + bny * (mW + 1.6), mTipX, mTipY);
        bctx.quadraticCurveTo((mRootX + mTipX) * 0.55 - bnx * (mW * 0.6), (mRootY + mTipY) * 0.55 - bny * (mW * 0.6),
          mRootX - bnx * mW, mRootY - bny * mW);
        bctx.closePath();
        bctx.fill();
      }
      bctx.restore();
    }

    // Flowing Tail: pure Wind spirit tail (fm < 1) vs Multi-Tongued Phoenix Fire Tail (fm > 0)
    var spinning = player.attackActive && player.attackKind === 'spin';
    if (!spinning) {
      if (fm < 0.995) {
        bctx.save();
        bctx.globalAlpha = 1 - fm;
        var tailGrad = bctx.createLinearGradient(tailL[0].x, tailL[0].y, tailL[tailL.length - 1].x, tailL[tailL.length - 1].y);
        tailGrad.addColorStop(0, coreFill);
        tailGrad.addColorStop(0.65, '#a1dcff');
        tailGrad.addColorStop(1, '#59f4ef');
        this._drawVerletChain(bctx, tailL, 4.0, 0.85, tailGrad, null, 'rgba(130, 252, 248, 0.34)');
        bctx.restore();
      }
      if (fm > 0.005) {
        drawFireTail(bctx, tailL, fm, time, this._lowEffects);
      }
    }

    // Near Limbs + Magma Limb Filaments & Molten-Tipped Obsidian Claws
    this._drawSeamlessLimb(bctx, blRoot, blJoint, blPaw, 3.85, 2.55, 1.8, coreFill);
    this._drawSeamlessLimb(bctx, flRoot, flJoint, flPaw, 3.35, 2.2, 1.7, coreFill);
    if (fm > 0.04) {
      bctx.save();
      bctx.globalAlpha = fm * 0.82;
      bctx.strokeStyle = '#ff881e';
      bctx.lineWidth = 1.05;
      bctx.lineCap = 'round';
      bctx.beginPath();
      bctx.moveTo(lerp(blRoot.x, blJoint.x, 0.3), lerp(blRoot.y, blJoint.y, 0.3));
      bctx.quadraticCurveTo(blJoint.x, blJoint.y, lerp(blJoint.x, blPaw.x, 0.65), lerp(blJoint.y, blPaw.y, 0.65));
      bctx.moveTo(lerp(flRoot.x, flJoint.x, 0.3), lerp(flRoot.y, flJoint.y, 0.3));
      bctx.quadraticCurveTo(flJoint.x, flJoint.y, lerp(flJoint.x, flPaw.x, 0.65), lerp(flJoint.y, flPaw.y, 0.65));
      bctx.stroke();
      bctx.restore();

      drawObsidianClaws(bctx, blJoint, blPaw, 1.8, fm, false);
      drawObsidianClaws(bctx, flJoint, flPaw, 1.7, fm, false);
    }

    // Living Crown Flame Mane between the horns (Fire Form)
    if (fm > 0.02) {
      bctx.save();
      bctx.globalAlpha = fm;
      var crownTongues = this._lowEffects ? 2 : 3;
      for (var ct = 0; ct < crownTongues; ct++) {
        var cFrac = crownTongues > 1 ? ct / (crownTongues - 1) : 0.5;
        var cBaseX = headW.x + fvx * lerp(3.4, -2.2, cFrac) + uvx * lerp(7.2, 7.6, cFrac);
        var cBaseY = headW.y + fvy * lerp(3.4, -2.2, cFrac) + uvy * lerp(7.2, 7.6, cFrac);
        var cFlk = Math.sin(time * 16 + ct * 1.8) * 1.9;
        var cReach = (10.5 + (1 - Math.abs(cFrac - 0.35)) * 4.5) * fm;
        var cTipX = cBaseX - fvx * (cReach * 0.92) + uvx * (cReach * 0.72 + cFlk);
        var cTipY = cBaseY - fvy * (cReach * 0.92) + uvy * (cReach * 0.72 + cFlk);
        var cGrad = bctx.createLinearGradient(cBaseX, cBaseY, cTipX, cTipY);
        cGrad.addColorStop(0, '#dc340e');
        cGrad.addColorStop(0.55, '#ff9822');
        cGrad.addColorStop(1, '#fff6c2');
        bctx.fillStyle = cGrad;
        bctx.beginPath();
        bctx.moveTo(cBaseX + fvx * 2.0, cBaseY + fvy * 2.0);
        bctx.quadraticCurveTo((cBaseX + cTipX) * 0.5 + uvx * 3.4, (cBaseY + cTipY) * 0.5 + uvy * 3.4, cTipX, cTipY);
        bctx.quadraticCurveTo((cBaseX + cTipX) * 0.55 - uvx * 0.8, (cBaseY + cTipY) * 0.55 - uvy * 0.8,
          cBaseX - fvx * 1.8, cBaseY - fvy * 1.8);
        bctx.closePath();
        bctx.fill();
      }
      bctx.restore();
    }

    // Near Ear: Wind long cyan ear vs Fire flickering split-tongue flame ear
    if (fm < 0.995) {
      bctx.save();
      bctx.globalAlpha = 1 - fm;
      var earGrad = bctx.createLinearGradient(earFrontL[0].x, earFrontL[0].y, earFrontL[earFrontL.length - 1].x, earFrontL[earFrontL.length - 1].y);
      earGrad.addColorStop(0, coreFill);
      earGrad.addColorStop(0.7, '#d6f6ff');
      earGrad.addColorStop(1, '#78d6ff');
      this._drawVerletChain(bctx, earFrontL, 3.6, 0.78, earGrad, null, 'rgba(116, 248, 244, 0.36)');
      bctx.restore();
    }
    if (fm > 0.005) {
      drawFireEar(bctx, earFrontL, 3.8, fm, time, false, this._lowEffects);
    }

    // Near Curved Obsidian Horn (sweeping back from forehead with incandescent golden-orange tip)
    if (fm > 0.02) {
      var nHornBase = { x: headW.x + fvx * 1.8 + uvx * 6.8, y: headW.y + fvy * 1.8 + uvy * 6.8 };
      var nHornTip = {
        x: headW.x - fvx * (13.2 * fm) + uvx * (16.4 * fm),
        y: headW.y - fvy * (13.2 * fm) + uvy * (16.4 * fm)
      };
      var nHornCtrlUpper = { x: headW.x - fvx * (2.6 * fm) + uvx * (15.4 * fm), y: headW.y - fvy * (2.6 * fm) + uvy * (15.4 * fm) };
      var nHornCtrlLower = { x: headW.x - fvx * (5.2 * fm) + uvx * (11.2 * fm), y: headW.y - fvy * (5.2 * fm) + uvy * (11.2 * fm) };
      var nhGrad = bctx.createLinearGradient(nHornBase.x, nHornBase.y, nHornTip.x, nHornTip.y);
      nhGrad.addColorStop(0, '#14090c');
      nhGrad.addColorStop(0.38, '#381210');
      nhGrad.addColorStop(0.68, '#d94812');
      nhGrad.addColorStop(0.88, '#ffa428');
      nhGrad.addColorStop(1, '#fff6c4');

      bctx.save();
      bctx.globalAlpha = fm;
      bctx.fillStyle = nhGrad;
      bctx.beginPath();
      bctx.moveTo(nHornBase.x + fvx * 2.4, nHornBase.y + fvy * 2.4);
      bctx.quadraticCurveTo(nHornCtrlUpper.x, nHornCtrlUpper.y, nHornTip.x, nHornTip.y);
      bctx.quadraticCurveTo(nHornCtrlLower.x, nHornCtrlLower.y, nHornBase.x - fvx * 2.3 - uvx * 0.8, nHornBase.y - fvy * 2.3 - uvy * 0.8);
      bctx.closePath();
      bctx.fill();

      // Glowing magma ring ridges etched into the obsidian horn base
      bctx.strokeStyle = 'rgba(255, 138, 32, 0.78)';
      bctx.lineWidth = 0.85;
      bctx.lineCap = 'round';
      for (var hr = 1; hr <= 2; hr++) {
        var hrt = hr * 0.22;
        var rxH = lerp(nHornBase.x, nHornTip.x, hrt) + uvx * (1.8 * hrt);
        var ryH = lerp(nHornBase.y, nHornTip.y, hrt) + uvy * (1.8 * hrt);
        bctx.beginPath();
        bctx.moveTo(rxH + fvx * (1.6 - hr * 0.35) + uvx * 0.8, ryH + fvy * (1.6 - hr * 0.35) + uvy * 0.8);
        bctx.lineTo(rxH - fvx * (1.4 - hr * 0.3) - uvx * 0.8, ryH - fvy * (1.4 - hr * 0.3) - uvy * 0.8);
        bctx.stroke();
      }
      bctx.restore();
    }

    // Pass C: Facial Mask, Nose & Eyes (Wind round blue eye <-> Fire obsidian mask + slit golden-ember eye & light streak)
    var headAng = Math.atan2(fvy, fvx);
    var cross = fvx * uvy - fvy * uvx;
    var headMirrorY = cross > 0 ? -1 : 1;

    bctx.save();
    bctx.translate(headW.x, headW.y);
    bctx.rotate(headAng);
    bctx.scale(1, headMirrorY);

    var eyeX = 3.0 + sp.lookX * 1.1;
    var eyeY = -1.8 + sp.lookY * 1.3;
    var blinkScale = sp.blinkClosed > 0 ? Math.max(0.12, 1 - Math.sin((sp.blinkClosed / 0.12) * Math.PI) * 0.92) : 1;

    if (fm < 0.995) {
      bctx.save();
      bctx.globalAlpha = 1 - fm;
      // Subtle dark-cyan nose dot at snout tip
      bctx.fillStyle = '#1d4163';
      bctx.beginPath();
      bctx.ellipse(9.1, -0.3, 1.15, 0.85, 0.18, 0, Math.PI * 2);
      bctx.fill();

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

        bctx.fillStyle = player.bashing ? '#96fffc' : '#185681';
        bctx.beginPath();
        bctx.ellipse(eyeX + 0.2, eyeY + 1.05 * blinkScale, 1.35, 0.95 * blinkScale, 0, 0, Math.PI * 2);
        bctx.fill();

        bctx.fillStyle = '#ffffff';
        bctx.beginPath();
        bctx.arc(eyeX + 0.75, eyeY - 0.95 * blinkScale, 0.92, 0, Math.PI * 2);
        bctx.fill();
      }
      bctx.restore();
    }

    if (fm > 0.005) {
      bctx.save();
      bctx.globalAlpha = fm;

      // Angular dark obsidian/ash facial mask sweeping across brow, bridge of snout & sharp cheek crest
      bctx.fillStyle = '#0c0508';
      bctx.beginPath();
      bctx.moveTo(9.8 + snoutExtend, -0.6);
      bctx.quadraticCurveTo(6.2, -5.2, -3.6, -5.4);
      bctx.lineTo(-6.2, -2.0);
      bctx.quadraticCurveTo(-2.4, 2.4, 2.2, 2.6);
      bctx.quadraticCurveTo(6.6, 1.6, 9.8 + snoutExtend, -0.6);
      bctx.closePath();
      bctx.fill();

      // Warm ember brow & cheek mask filigree accent
      bctx.strokeStyle = 'rgba(255, 126, 30, 0.85)';
      bctx.lineWidth = 0.95;
      bctx.lineCap = 'round';
      bctx.beginPath();
      bctx.moveTo(7.4, -2.4);
      bctx.quadraticCurveTo(3.2, -4.8, -2.8, -4.6);
      bctx.moveTo(4.2, 1.9);
      bctx.quadraticCurveTo(0.2, 2.1, -3.8, -0.2);
      bctx.stroke();

      // Glowing ember nose tip
      bctx.fillStyle = '#ff9828';
      bctx.beginPath();
      bctx.ellipse(9.6 + snoutExtend, -0.45, 1.25, 0.85, 0.16, 0, Math.PI * 2);
      bctx.fill();

      // Narrowed, razor-sharp golden-ember fire eyes + trailing ember light streak from outer corner
      var fEyeX = eyeX + 0.35;
      var fEyeY = eyeY - 0.15;
      var streakWave = Math.sin(time * 15) * 0.65;
      var streakLen = 8.2 + clamp(Math.hypot(player.vx, player.vy) / 90, 0, 4.5);

      // Trailing ember light ribbon sweeping backward from outer eye corner
      var stGrad = bctx.createLinearGradient(fEyeX - 1.6, fEyeY - 0.4, fEyeX - 1.6 - streakLen, fEyeY - 2.6 + streakWave);
      stGrad.addColorStop(0, 'rgba(255, 242, 168, 0.95)');
      stGrad.addColorStop(0.45, 'rgba(255, 138, 28, 0.82)');
      stGrad.addColorStop(1, 'rgba(255, 58, 14, 0)');
      bctx.strokeStyle = stGrad;
      bctx.lineWidth = 1.65;
      bctx.beginPath();
      bctx.moveTo(fEyeX - 1.5, fEyeY - 0.35);
      bctx.quadraticCurveTo(fEyeX - 1.5 - streakLen * 0.48, fEyeY - 1.9 - streakWave * 0.4,
        fEyeX - 1.5 - streakLen, fEyeY - 2.6 + streakWave);
      bctx.stroke();

      if (blinkScale <= 0.22) {
        bctx.strokeStyle = '#ffb838';
        bctx.lineWidth = 1.4;
        bctx.beginPath();
        bctx.moveTo(fEyeX - 2.7, fEyeY - 0.5);
        bctx.quadraticCurveTo(fEyeX, fEyeY + 0.7, fEyeX + 2.5, fEyeY + 0.2);
        bctx.stroke();
      } else {
        var slitH = 1.75 * blinkScale;
        // Outer fiery amber-crimson eye glow
        bctx.fillStyle = '#ff6e14';
        bctx.beginPath();
        bctx.moveTo(fEyeX - 3.3, fEyeY - 0.85);
        bctx.quadraticCurveTo(fEyeX - 0.2, fEyeY - slitH * 1.38, fEyeX + 2.9, fEyeY + 0.45);
        bctx.quadraticCurveTo(fEyeX + 0.1, fEyeY + slitH * 1.18, fEyeX - 3.3, fEyeY - 0.85);
        bctx.closePath();
        bctx.fill();

        // Bright molten gold iris
        bctx.fillStyle = '#ffa41f';
        bctx.beginPath();
        bctx.moveTo(fEyeX - 2.7, fEyeY - 0.7);
        bctx.quadraticCurveTo(fEyeX - 0.1, fEyeY - slitH * 1.05, fEyeX + 2.5, fEyeY + 0.38);
        bctx.quadraticCurveTo(fEyeX + 0.1, fEyeY + slitH * 0.90, fEyeX - 2.7, fEyeY - 0.7);
        bctx.closePath();
        bctx.fill();

        // Searing #FFF2A8 incandescent slit core
        bctx.fillStyle = '#fff2a8';
        bctx.beginPath();
        bctx.moveTo(fEyeX - 2.1, fEyeY - 0.52);
        bctx.quadraticCurveTo(fEyeX, fEyeY - slitH * 0.68, fEyeX + 2.0, fEyeY + 0.28);
        bctx.quadraticCurveTo(fEyeX, fEyeY + slitH * 0.55, fEyeX - 2.1, fEyeY - 0.52);
        bctx.closePath();
        bctx.fill();
      }
      bctx.restore();
    }
    bctx.restore();

    // --- 3. Composite Procedural Flame Wings (behind spirit), Heavy Charge Back Aura & Offscreen Buffer ---
    if (sp.wingOpen > 0.01) {
      drawFlameWings(ctx, wingAnchorX, wingAnchorY, sp, player, this._realTime, this._lowEffects);
    }

    if (player.chargeSource === 'heavy' && !player.attackActive) {
      drawHeavyChargeBack(ctx, sp, player, bufCx, bufCy, this._realTime, this._lowEffects);
    }

    if (spinning && window.Game.SlashVfx && window.Game.SlashVfx.drawSpinWake) {
      var spinTime = (player.attackTimer - player.attackStartup) / (player.attackDuration - player.attackStartup);
      var wakeScale = player.element === 'fire' ? 1.16 : 1;
      ctx.save();
      ctx.translate(player.x + player.w / 2, player.y + player.h / 2);
      ctx.scale(player.attackDir * wakeScale, wakeScale);
      window.Game.SlashVfx.drawSpinWake(ctx, spinTime, spinTailAngle(sp), this._lowEffects);
      ctx.restore();
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = highEnergy ? 0.24 : 0.16;
    ctx.drawImage(this._spiritBuf, bufCx - 67.2, bufCy - 67.2, 134.4, 134.4);
    ctx.restore();

    if (player.attackActive && player.attackKind === 'spin') {
      ctx.save();
      ctx.translate(bufCx, bufCy);
      for (var blur = 1; blur <= 2; blur++) {
        ctx.globalAlpha = (0.26 / blur) * Math.sin(Math.PI * player.attackTimer / player.attackDuration);
        ctx.rotate(-player.attackDir * 0.45);
        ctx.drawImage(this._spiritBuf, -64 - blur * 7 * player.attackDir, -64, 128, 128);
      }
      ctx.restore();
    }
    ctx.drawImage(this._spiritBuf, bufCx - 64, bufCy - 64, 128, 128);
    if (spinning) drawSpinThornTail(ctx, sp, player, this._lowEffects);

    if (player.chargeSource === 'heavy' && !player.attackActive) {
      drawHeavyChargeFront(ctx, sp, player, bufCx, bufCy, this._realTime, this._lowEffects);
    } else if (player.chargeSource && player.chargeTime >= 0.09) {
      drawSpinCharge(ctx, player, this._lowEffects);
    }
    if (player.attackActive) drawWindCut(ctx, player, this._lowEffects, this._dashCut);
    if (sp.impact) {
      var hit = sp.impact;
      var style = window.Game.Config.attackStyle;
      var isHeavyHit = hit.type === 'heavy';
      var dur = isHeavyHit ? 0.18 : 0.14;
      var fade = clamp(hit.age / dur, 0, 1);
      var inv = 1 - fade;
      var expand = 0.55 + 0.55 * Math.sin(Math.min(1, fade * 1.6) * Math.PI * 0.5);
      var sliceLen = hit.size * (isHeavyHit ? 2.75 : 1.85) * expand;
      var sliceW = (isHeavyHit ? 5.6 : 3.6) * inv * inv;
      ctx.save();
      ctx.translate(hit.x, hit.y);
      // Short central impact flash
      if (fade < 0.55) {
        var fA = 1 - fade / 0.55;
        ctx.globalAlpha = fA * 0.85;
        ctx.fillStyle = style.edge;
        ctx.beginPath();
        ctx.arc(0, 0, hit.size * (isHeavyHit ? 0.44 : 0.32) * (0.6 + 0.6 * fade), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = style.core;
        ctx.beginPath();
        ctx.arc(0, 0, hit.size * (isHeavyHit ? 0.24 : 0.17) * fA, 0, Math.PI * 2);
        ctx.fill();
      }
      // Sharp directional hit-slice aligned with the strike axis
      ctx.rotate(hit.angle || -0.65);
      ctx.globalAlpha = inv * (isHeavyHit ? 1 : 0.92);
      ctx.beginPath();
      ctx.moveTo(-sliceLen, 0);
      ctx.lineTo(0, -sliceW * 1.55);
      ctx.lineTo(sliceLen, 0);
      ctx.lineTo(0, sliceW * 1.55);
      ctx.closePath();
      ctx.strokeStyle = style.outline;
      ctx.lineWidth = isHeavyHit ? 2.2 : 1.6;
      ctx.stroke();
      ctx.fillStyle = style.edge;
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(-sliceLen * 0.94, 0);
      ctx.lineTo(0, -sliceW * 0.72);
      ctx.lineTo(sliceLen * 0.94, 0);
      ctx.lineTo(0, sliceW * 0.72);
      ctx.closePath();
      ctx.fillStyle = style.core;
      ctx.fill();

      // Secondary crisp perpendicular cross-glint
      var crossLen = sliceLen * (isHeavyHit ? 0.38 : 0.32);
      var crossW = sliceW * 0.75;
      ctx.beginPath();
      ctx.moveTo(0, -crossLen);
      ctx.lineTo(crossW, 0);
      ctx.lineTo(0, crossLen);
      ctx.lineTo(-crossW, 0);
      ctx.closePath();
      ctx.fillStyle = style.core;
      ctx.fill();

      // Flanking directional glint shards
      ctx.globalAlpha = inv * inv;
      for (var ray = 0; ray < 4; ray++) {
        var angOff = (ray < 2 ? 0.34 : -0.34) + (ray % 2 ? Math.PI : 0);
        ctx.save();
        ctx.rotate(angOff);
        var reach = hit.size * (isHeavyHit ? 1.35 : 0.95);
        windShard(ctx, reach * (0.25 + 0.55 * fade), 0, reach * 0.75 * inv, 0, (isHeavyHit ? 2.6 : 1.9) * inv);
        ctx.restore();
      }
      ctx.restore();
    }
  };

  function windShard(ctx, x, y, length, slope, width) {
    var style = window.Game.Config.attackStyle;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + length * 0.28, y + slope * 0.28 - width);
    ctx.lineTo(x + length, y + slope);
    ctx.lineTo(x + length * 0.32, y + slope * 0.32 + width * 0.5);
    ctx.closePath();
    ctx.fillStyle = style.core;
    ctx.fill();
  }

  // Reuse pre-allocated typed arrays for all left-click luminous arcs & spin tail (zero allocations).
  var LS_STEPS = 22;
  var lsSpineX = new Float32Array(LS_STEPS + 1);
  var lsSpineY = new Float32Array(LS_STEPS + 1);
  var lsNormX = new Float32Array(LS_STEPS + 1);
  var lsNormY = new Float32Array(LS_STEPS + 1);
  var lsEnv = new Float32Array(LS_STEPS + 1);

  var SPIN_STEPS = 32;
  var spinSpineX = new Float32Array(SPIN_STEPS + 1);
  var spinSpineY = new Float32Array(SPIN_STEPS + 1);
  var spinNormX = new Float32Array(SPIN_STEPS + 1);
  var spinNormY = new Float32Array(SPIN_STEPS + 1);
  var spinEnv = new Float32Array(SPIN_STEPS + 1);

  function fillLuminousBand(ctx, steps, spX, spY, nX, nY, envArr, outOff, inOff, thin) {
    var i, e;
    ctx.beginPath();
    for (i = 0; i <= steps; i++) {
      e = envArr[i] * thin;
      var ox = spX[i] + nX[i] * outOff * e;
      var oy = spY[i] + nY[i] * outOff * e;
      if (i === 0) ctx.moveTo(ox, oy);
      else ctx.lineTo(ox, oy);
    }
    for (i = steps; i >= 0; i--) {
      e = envArr[i] * thin;
      ctx.lineTo(spX[i] - nX[i] * inOff * e, spY[i] - nY[i] * inOff * e);
    }
    ctx.closePath();
    ctx.fill();
  }

  function strokeLuminousFiber(ctx, startIdx, endIdx, spX, spY, nX, nY, envArr, radOff, thin) {
    var i, e;
    ctx.beginPath();
    for (i = startIdx; i <= endIdx; i++) {
      e = envArr[i] * thin;
      var x = spX[i] + nX[i] * radOff * e;
      var y = spY[i] + nY[i] * radOff * e;
      if (i === startIdx) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function sweepAngle(p, time) {
    var k = p.attackKind;
    if (k === 'spin') return time * 24;
    var u = Math.min(1, time / (p.attackDuration * 0.62));
    var angle = -1.13 + 2.32 * u * (2 - u);
    if (k === 'uppercut') return -Math.PI / 2 - angle;
    if (k === 'pogo') return Math.PI / 2 + angle;
    return k === 'combo2' ? -angle : angle;
  }

  // Procedural animated multi-layered Flame Wings fused into obsidian-ember shoulder crests
  function drawFlameWings(ctx, anchorX, anchorY, sp, p, time, lowEffects) {
    var open = sp.wingOpen || 0;
    if (open <= 0.01) return;
    var flap = Math.sin(sp.wingPhase || 0);
    var dir = sp.flipX >= 0 ? 1 : -1;
    var flying = !!p.flying;
    var plumeCount = lowEffects ? 3 : 5;

    ctx.save();
    ctx.translate(anchorX, anchorY);
    ctx.scale(dir, 1);

    // Sculpted obsidian-magma shoulder wing crest anchoring the wings organically into the shoulder mane
    ctx.save();
    ctx.globalAlpha = Math.min(1, open * 1.6);
    ctx.fillStyle = '#1b0c10';
    ctx.beginPath();
    ctx.moveTo(1.5, -4.5);
    ctx.quadraticCurveTo(-5.8, -6.5, -8.5, -1.8);
    ctx.quadraticCurveTo(-5.2, 2.2, 0.5, 1.4);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 134, 30, 0.88)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();

    ctx.globalCompositeOperation = 'lighter';

    // Draw far wing first (dimmer, angled back-up), then near wing (brighter, sweeping wide)
    for (var side = 0; side < 2; side++) {
      var isFar = side === 0;
      var baseX = isFar ? 1 : -3.5;
      var baseY = isFar ? -3 : -1.2;
      var sideScale = isFar ? 0.84 : 1.0;
      var sideAlpha = isFar ? 0.62 : 0.92;
      var sweepDir = isFar ? -0.45 : -1.0;

      // Incandescent molten wing socket glow
      ctx.globalAlpha = sideAlpha * 0.52 * open;
      ctx.fillStyle = '#FFB238';
      ctx.beginPath();
      ctx.arc(baseX - 1.5, baseY - 0.5, isFar ? 3.4 : 4.6, 0, Math.PI * 2);
      ctx.fill();

      for (var i = 0; i < plumeCount; i++) {
        var frac = plumeCount > 1 ? i / (plumeCount - 1) : 0.5;
        var flutter = Math.sin(time * (flying ? 20 : 9) + i * 1.45 + side * 2.1);
        var spreadAng = lerp(-1.15, 0.32, frac) * (0.45 + 0.55 * open) +
          (flying ? flap * (0.42 - 0.18 * frac) : flutter * 0.06);
        var length = (22 + 30 * open) * (1.08 - 0.34 * frac) * sideScale + flutter * 2.8;
        var width = (5.2 + 4.8 * open) * (1.05 - 0.28 * frac) * sideScale;

        var tipX = baseX + sweepDir * Math.cos(spreadAng) * length;
        var tipY = baseY + Math.sin(spreadAng) * length - (flying ? 6 : 2);
        var ctrlX = (baseX + tipX) * 0.5 + sweepDir * 5;
        var ctrlY = (baseY + tipY) * 0.5 - width * 1.35 + flutter * 2.0;
        var nx = -(tipY - baseY);
        var ny = tipX - baseX;
        var nl = Math.hypot(nx, ny) || 1;
        nx /= nl;
        ny /= nl;

        // Outer crimson-orange flame plume
        ctx.globalAlpha = sideAlpha * 0.34;
        ctx.fillStyle = 'rgba(255, 62, 16, 0.95)';
        ctx.beginPath();
        ctx.moveTo(baseX, baseY);
        ctx.quadraticCurveTo(ctrlX + nx * width * 0.95, ctrlY + ny * width * 0.95, tipX, tipY);
        ctx.quadraticCurveTo(ctrlX - nx * width * 0.65, ctrlY - ny * width * 0.65, baseX, baseY);
        ctx.closePath();
        ctx.fill();

        // Mid bright orange-gold flame feather
        ctx.globalAlpha = sideAlpha * 0.56;
        ctx.fillStyle = '#FF8A2B';
        ctx.beginPath();
        ctx.moveTo(baseX, baseY);
        ctx.quadraticCurveTo(ctrlX + nx * width * 0.55, ctrlY + ny * width * 0.55,
          lerp(baseX, tipX, 0.88), lerp(baseY, tipY, 0.88));
        ctx.quadraticCurveTo(ctrlX - nx * width * 0.36, ctrlY - ny * width * 0.36, baseX, baseY);
        ctx.closePath();
        ctx.fill();

        // Inner white-gold molten feather quill
        ctx.globalAlpha = sideAlpha * 0.78;
        ctx.fillStyle = '#FFF6D6';
        ctx.beginPath();
        ctx.moveTo(baseX, baseY);
        ctx.quadraticCurveTo(ctrlX + nx * width * 0.22, ctrlY + ny * width * 0.22,
          lerp(baseX, tipX, 0.68), lerp(baseY, tipY, 0.68));
        ctx.quadraticCurveTo(ctrlX - nx * width * 0.14, ctrlY - ny * width * 0.14, baseX, baseY);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // Outward orbital luminous thorny tail band drawn cleanly OUTSIDE the spinning spirit body (zero dark outline).
  function spinTailAngle(sp) {
    return (sp.wheelTurn || 0) * 1.12;
  }

  function drawSpinThornTail(ctx, sp, p, lowEffects) {
    var style = window.Game.Config.attackStyle;
    var isFire = p.element === 'fire';
    var rScale = isFire ? 1.16 : 1.0;
    var age = Math.max(0, p.attackTimer - p.attackStartup);
    var duration = Math.max(0.01, p.attackDuration - p.attackStartup);
    var uAge = clamp(age / duration, 0, 1);
    var fade = 1 - Math.pow(uAge, 3.0);
    var entry = Math.min(1, age / 0.028);
    if (fade <= 0.01) return;
    var dir = p.attackDir;
    var cx = p.x + p.w * 0.5;
    var cy = p.y + p.h * 0.5;
    var headAng = spinTailAngle(sp);
    var arcSpan = 4.65;
    var i, u, angle, r, px, py, rx, ry, rl;

    // Single-pass orbital spine & outward normal computation
    for (i = 0; i <= SPIN_STEPS; i++) {
      u = i / SPIN_STEPS;
      angle = headAng - (1 - u) * arcSpan;
      r = (35 + 11 * Math.sin(u * Math.PI * 0.85) + 2.2 * Math.sin(u * 9 + headAng)) * (0.86 + 0.14 * entry) * rScale;
      px = cx + dir * Math.cos(angle) * r;
      py = cy + Math.sin(angle) * r;
      rx = px - cx;
      ry = py - cy;
      rl = Math.hypot(rx, ry) || 1;
      spinSpineX[i] = px;
      spinSpineY[i] = py;
      spinNormX[i] = rx / rl;
      spinNormY[i] = ry / rl;
      spinEnv[i] = Math.pow(Math.sin(u * Math.PI), 0.72) * entry;
    }

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Outer misty energy aura (element-driven: turquoise for wind, crimson-orange for fire)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = style.auraOuter;
    ctx.globalAlpha = fade;
    fillLuminousBand(ctx, SPIN_STEPS, spinSpineX, spinSpineY, spinNormX, spinNormY, spinEnv, 8.5, 13.5, fade);
    ctx.fillStyle = style.auraInner;
    ctx.globalAlpha = fade;
    fillLuminousBand(ctx, SPIN_STEPS, spinSpineX, spinSpineY, spinNormX, spinNormY, spinEnv, 4.5, 9.2, fade);
    ctx.restore();

    // 2. Soft melting tail belt
    ctx.fillStyle = style.edge;
    ctx.globalAlpha = fade * 0.62;
    fillLuminousBand(ctx, SPIN_STEPS, spinSpineX, spinSpineY, spinNormX, spinNormY, spinEnv, 3.0, 6.8, fade);

    // 3. Blazing inner core
    ctx.fillStyle = style.core;
    ctx.globalAlpha = fade * 0.96;
    fillLuminousBand(ctx, SPIN_STEPS, spinSpineX, spinSpineY, spinNormX, spinNormY, spinEnv, 1.5, 3.4, fade);

    // 4. Silky rotational motion fibers along the thorny tail belt
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var fCount = lowEffects ? 2 : 4;
    for (var f = 0; f < fCount; f++) {
      var ft = fCount > 1 ? f / (fCount - 1) : 0.5;
      var rOff = lerp(4.2, -7.2, ft);
      ctx.strokeStyle = f % 2 === 0 ? style.core : style.fiberTint;
      ctx.lineWidth = Math.max(0.7, (f % 2 === 0 ? 1.75 : 1.15) * fade);
      ctx.globalAlpha = fade * (f % 2 === 0 ? 0.68 : 0.48);
      strokeLuminousFiber(ctx, 2, SPIN_STEPS - 1, spinSpineX, spinSpineY, spinNormX, spinNormY, spinEnv, rOff, fade);
    }
    ctx.restore();

    // 5. Outward-pointing glowing razor thorns (zero dark outline)
    var thornStep = lowEffects ? 4 : 2;
    for (var t = 4; t <= SPIN_STEPS - 2; t += thornStep) {
      var env = spinEnv[t];
      if (env < 0.22) continue;
      px = spinSpineX[t];
      py = spinSpineY[t];
      var nx = spinNormX[t], ny = spinNormY[t];
      var tx = spinSpineX[t - 1] - spinSpineX[t + 1];
      var ty = spinSpineY[t - 1] - spinSpineY[t + 1];
      var tl = Math.hypot(tx, ty) || 1;
      tx /= tl;
      ty /= tl;
      var thornLen = (t % 4 ? 15.5 : 10.8) * env * rScale;
      var tipX = px + nx * thornLen + tx * 4.8 * env;
      var tipY = py + ny * thornLen + ty * 4.8 * env;
      var bx1 = spinSpineX[t - 1], by1 = spinSpineY[t - 1];
      var bx2 = spinSpineX[t + 1], by2 = spinSpineY[t + 1];

      // Luminous thorn halo (lighter)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade * 0.48;
      ctx.fillStyle = style.auraInner;
      ctx.beginPath();
      ctx.moveTo(bx1 - nx * 1.5, by1 - ny * 1.5);
      ctx.lineTo(tipX + nx * 3.5 + tx * 1.2, tipY + ny * 3.5 + ty * 1.2);
      ctx.lineTo(bx2 - nx * 1.5, by2 - ny * 1.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Razor thorn spine
      ctx.globalAlpha = fade * 0.96;
      ctx.fillStyle = t % 4 ? style.core : style.sparkTint;
      ctx.beginPath();
      ctx.moveTo(bx1, by1);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(bx2, by2);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // Element-matched palettes for Hollow Knight Nail Art (Great Slash) charging & full-charge aura
  var HEAVY_PALETTE_WIND = {
    halo: 'rgba(115, 220, 255, 0.24)',
    coreSoft: 'rgba(181, 236, 255, 0.26)',
    coreInner: 'rgba(232, 248, 255, 0.42)',
    bubbleFill: 'rgba(198, 243, 255, 0.30)',
    bubbleRim: '#EBFBFF',
    bubbleRimTint: '#B5ECFF',
    spec: '#FFFFFF',
    cloudOuter: 'rgba(181, 236, 255, 0.22)',
    cloudMid: 'rgba(232, 248, 255, 0.30)',
    cloudInner: 'rgba(255, 255, 255, 0.32)',
    rimArc: '#FFFFFF',
    rimTint: '#BCEEFF',
    ringOuter: '#6FD3F8',
    flashCore: 'rgba(255, 255, 255, 0.65)',
    flashMid: 'rgba(188, 238, 255, 0.34)'
  };
  var HEAVY_PALETTE_FIRE = {
    halo: 'rgba(255, 118, 36, 0.26)',
    coreSoft: 'rgba(255, 141, 50, 0.28)',
    coreInner: 'rgba(255, 247, 224, 0.44)',
    bubbleFill: 'rgba(255, 210, 117, 0.32)',
    bubbleRim: '#FFF7E0',
    bubbleRimTint: '#FFD275',
    spec: '#FFFFFF',
    cloudOuter: 'rgba(255, 77, 26, 0.22)',
    cloudMid: 'rgba(255, 168, 58, 0.29)',
    cloudInner: 'rgba(255, 247, 224, 0.34)',
    rimArc: '#FFF7E0',
    rimTint: '#FFD275',
    ringOuter: '#FF8D32',
    flashCore: 'rgba(255, 247, 224, 0.68)',
    flashMid: 'rgba(255, 168, 58, 0.36)'
  };

  // 3-layer luminous energy bubble / light orb (zero shadowBlur, lighter blend)
  function drawHeavyEnergyBubble(ctx, x, y, r, alpha, pal, useTintRim) {
    if (r <= 0.35 || alpha <= 0.01) return;
    ctx.globalAlpha = alpha;
    // 1. Soft outer ice-blue / ember halo
    ctx.fillStyle = pal.halo;
    ctx.beginPath();
    ctx.arc(x, y, r * 2.15, 0, Math.PI * 2);
    ctx.fill();

    // 2. Translucent glowing sphere body + crisp bright rim ring
    ctx.fillStyle = pal.bubbleFill;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = useTintRim ? pal.bubbleRimTint : pal.bubbleRim;
    ctx.lineWidth = Math.max(0.85, Math.min(1.5, r * 0.22));
    ctx.stroke();

    // 3. Off-center bright white specular highlight dot (glassy orb / bubble sheen)
    ctx.fillStyle = pal.spec;
    ctx.beginPath();
    ctx.arc(x - r * 0.30, y - r * 0.32, Math.max(0.65, r * 0.34), 0, Math.PI * 2);
    ctx.fill();
  }

  // Hollow Knight-style billowing layered cloud/wave aura dome with crisp white rim crescent arcs
  function drawHeavyAuraDome(ctx, x, y, scale, alpha, time, seed, pal, lowEffects, isPrimary) {
    if (alpha <= 0.01 || scale <= 0.1) return;
    var lobeCount = lowEffects ? 3 : 5;
    var baseR = 26.5 * scale;
    var breath = 1 + Math.sin(time * 9.5 + seed * 3.1) * 0.055;

    ctx.save();
    ctx.translate(x, y);

    // 1. Soft radial outer atmospheric veil
    if (isPrimary) {
      var veilR = baseR * 1.75 * breath;
      var veil = ctx.createRadialGradient(0, -2, baseR * 0.2, 0, -2, veilR);
      veil.addColorStop(0, pal.cloudInner);
      veil.addColorStop(0.55, pal.cloudOuter);
      veil.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.globalAlpha = alpha * 0.85;
      ctx.fillStyle = veil;
      ctx.beginPath();
      ctx.arc(0, -2, veilR, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Overlapping organic puffy cloud/wave lobes (hollow-knight hand-drawn energy cloud)
    var lobeAngles = lowEffects
      ? [-Math.PI * 0.5, -Math.PI * 0.08, Math.PI * 1.08]
      : [-Math.PI * 0.5, -Math.PI * 0.15, Math.PI * 0.26, Math.PI * 0.74, -Math.PI * 0.85];
    var lobeDist = lowEffects ? [9, 10, 10] : [10.5, 11.5, 9.5, 9.5, 11.5];
    var lobeRad = lowEffects ? [18.5, 16.5, 16.5] : [19.5, 17.0, 15.2, 15.2, 17.0];

    for (var i = 0; i < lobeCount; i++) {
      var ang = lobeAngles[i] + Math.sin(time * 7.2 + seed + i * 1.7) * 0.11;
      var wave = 1 + Math.sin(time * 11.5 + seed * 2.3 + i * 2.1) * 0.085;
      var lx = Math.cos(ang) * lobeDist[i] * scale * breath;
      var ly = Math.sin(ang) * lobeDist[i] * scale * breath - 2.5 * scale;
      var lr = lobeRad[i] * scale * wave;

      // Outer misty silver-blue lobe fill
      ctx.globalAlpha = alpha * (isPrimary ? 0.82 : 0.65);
      ctx.fillStyle = pal.cloudOuter;
      ctx.beginPath();
      ctx.ellipse(lx, ly, lr * 1.08, lr * 0.96, ang * 0.35, 0, Math.PI * 2);
      ctx.fill();

      // Inner brighter silver-white cloud swell
      ctx.globalAlpha = alpha * (isPrimary ? 0.76 : 0.52);
      ctx.fillStyle = pal.cloudMid;
      ctx.beginPath();
      ctx.ellipse(lx * 0.78, ly * 0.78, lr * 0.76, lr * 0.70, ang * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }

    // Central soft translucent body cloud linking all lobes seamlessly
    ctx.globalAlpha = alpha * (isPrimary ? 0.72 : 0.45);
    ctx.fillStyle = pal.cloudInner;
    ctx.beginPath();
    ctx.ellipse(0, -2 * scale, baseR * 0.78 * breath, baseR * 0.84 * breath, 0, 0, Math.PI * 2);
    ctx.fill();

    // 3. Signature sharp bright white crescent rim arcs along upper & side cloud domes (tapered ends)
    ctx.lineCap = 'round';
    var rimCount = lowEffects ? 3 : 4;
    for (var rIdx = 0; rIdx < rimCount; rIdx++) {
      var rAng = lobeAngles[rIdx] + Math.sin(time * 7.2 + seed + rIdx * 1.7) * 0.11;
      var rWave = 1 + Math.sin(time * 11.5 + seed * 2.3 + rIdx * 2.1) * 0.085;
      var rx = Math.cos(rAng) * lobeDist[rIdx] * scale * breath;
      var ry = Math.sin(rAng) * lobeDist[rIdx] * scale * breath - 2.5 * scale;
      var rr = lobeRad[rIdx] * scale * rWave * 1.02;
      var span = 0.85 + 0.25 * Math.sin(time * 6.5 + rIdx + seed);
      var aStart = rAng - span * 0.55;
      var aEnd = rAng + span * 0.55;

      // Tapered crescent highlight: soft tinted halo arc + razor white inner crest
      ctx.globalAlpha = alpha * (isPrimary ? 0.62 : 0.45);
      ctx.strokeStyle = pal.rimTint;
      ctx.lineWidth = (isPrimary ? 3.4 : 2.6) * scale;
      ctx.beginPath();
      ctx.arc(rx, ry, rr, aStart + 0.08, aEnd - 0.08);
      ctx.stroke();

      ctx.globalAlpha = alpha * (isPrimary ? 0.94 : 0.72);
      ctx.strokeStyle = pal.rimArc;
      ctx.lineWidth = (isPrimary ? 2.2 : 1.7) * scale;
      ctx.beginPath();
      ctx.arc(rx, ry, rr, aStart + 0.16, aEnd - 0.16);
      ctx.stroke();
    }

    ctx.restore();
  }

  // Heavy Charge BACK layer (drawn immediately BEFORE _spiritBuf so spirit body & dark eyes stay 100% crisp)
  function drawHeavyChargeBack(ctx, sp, p, bufCx, bufCy, time, lowEffects) {
    var power = p.chargeProgress();
    var isFire = p.element === 'fire';
    var pal = isFire ? HEAVY_PALETTE_FIRE : HEAVY_PALETTE_WIND;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    if (!p.chargeReady) {
      // Stage 1: Gradually intensifying soft bluish-white (or ember-gold) core glow behind the spirit
      var coreR = (22 + 18 * power) * (1 + Math.sin(time * 10) * 0.04);
      var coreGrad = ctx.createRadialGradient(bufCx, bufCy - 2, 2, bufCx, bufCy - 2, coreR);
      coreGrad.addColorStop(0, pal.coreInner);
      coreGrad.addColorStop(0.5, pal.coreSoft);
      coreGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.globalAlpha = 0.22 + 0.62 * power * power;
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(bufCx, bufCy - 2, coreR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    // Stage 2: Full Max Charge — Trailing layered wave domes behind moving player + Primary billowing aura
    var age = Math.max(0, p.chargeTime - window.Game.Config.HEAVY_CHARGE_TIME);
    var trail = sp.heavyAuraTrail;
    if (trail && trail.length > 0) {
      for (var ti = 0; ti < trail.length; ti++) {
        var sample = trail[ti];
        var dxT = sample.x - bufCx;
        var dyT = sample.y - bufCy;
        if (dxT * dxT + dyT * dyT < 9) continue; // skip overlapping idle samples
        var k = Math.max(0, 1 - sample.life / sample.dur);
        var tScale = 0.50 + 0.44 * k;
        var tAlpha = k * k * 0.78;
        drawHeavyAuraDome(ctx, sample.x, sample.y, tScale, tAlpha, time, sample.phase * 2.1 + ti, pal, lowEffects, false);
      }
    }

    // Primary billowing cloud/wave aura with subtle high-energy vibration (~1-1.6px)
    var vibX = Math.sin(time * 54) * 1.35;
    var vibY = Math.cos(time * 47) * 1.15;
    var settle = Math.min(1, age / 0.14);
    var domeScale = 0.94 + 0.10 * Math.sin(settle * Math.PI * 0.5);
    drawHeavyAuraDome(ctx, bufCx + vibX, bufCy + vibY, domeScale, 0.96, time, 0.7, pal, lowEffects, true);

    // Stage 2A: Brief 0.12s full-charge ready body flash behind spirit
    if (age < 0.12) {
      var fProg = 1 - age / 0.12;
      var fRad = 32 + 26 * (1 - fProg);
      var fGrad = ctx.createRadialGradient(bufCx, bufCy - 2, 4, bufCx, bufCy - 2, fRad);
      fGrad.addColorStop(0, pal.flashCore);
      fGrad.addColorStop(0.5, pal.flashMid);
      fGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.globalAlpha = fProg;
      ctx.fillStyle = fGrad;
      ctx.beginPath();
      ctx.arc(bufCx, bufCy - 2, fRad, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  // Heavy Charge FRONT layer (drawn immediately AFTER _spiritBuf: inward bubbles, burst ring, crisp front sparks)
  function drawHeavyChargeFront(ctx, sp, p, bufCx, bufCy, time, lowEffects) {
    var power = p.chargeProgress();
    var isFire = p.element === 'fire';
    var pal = isFire ? HEAVY_PALETTE_FIRE : HEAVY_PALETTE_WIND;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    if (!p.chargeReady) {
      // Stage 1: Wide 360° field (54..96px) of bluish-white energy bubbles curving & accelerating into the spirit
      var count = lowEffects ? 9 : 18;
      var speedBase = 1.12 + 1.05 * power;
      for (var i = 0; i < count; i++) {
        // Deterministic golden-ratio spread for smooth continuous looping (zero allocations)
        var h1 = (i * 0.6180339887) % 1;
        var h2 = ((i * 0.3819660113) + 0.17) % 1;
        var speedMult = 0.78 + h2 * 0.46;
        var u = (p.chargeTime * speedBase * speedMult + h1) % 1;
        var inward = u * u * (0.42 + 0.58 * u); // smooth ease-in acceleration toward center
        var rStart = 54 + h2 * 42; // 54px -> 96px
        var dist = lerp(rStart, 4, inward);

        var baseAng = i * 2.3999632 + p.chargeTime * 0.42;
        var curveSign = (i % 2 === 0) ? 1 : -1;
        var curveAmt = (0.42 + h1 * 0.34) * (1 - u) * Math.sin(u * Math.PI * 0.85);
        var ang = baseAng + curveSign * curveAmt + Math.sin(time * 2.4 + i) * 0.07;

        var bx = bufCx + Math.cos(ang) * dist;
        var by = (bufCy - 2) + Math.sin(ang) * dist;

        // Varied bubble radii (2.2px -> 7.5px), gently shrinking as absorbed at center
        var baseR = 2.2 + ((i * 7 + 3) % 11) / 10 * 5.3;
        var appear = Math.min(1, u / 0.16);
        var shrink = 1 - 0.56 * u * u;
        var br = baseR * (0.55 + 0.45 * appear) * shrink * (0.74 + 0.26 * power);
        var bAlpha = Math.sin(u * Math.PI) * (0.46 + 0.54 * power);

        drawHeavyEnergyBubble(ctx, bx, by, br, bAlpha, pal, i % 3 === 0);
      }

      ctx.restore();
      return;
    }

    // Stage 2: Full Max Charge — Ready burst ring (0..0.22s), light front veil, & floating rim bubbles/sparks
    var age = Math.max(0, p.chargeTime - window.Game.Config.HEAVY_CHARGE_TIME);

    // A) Crisp Hollow Knight full-charge burst ring (r: 16 -> 64px over 0.22s)
    if (age < 0.22) {
      var rt = age / 0.22;
      var ease = 1 - Math.pow(1 - rt, 3);
      var ringR = 16 + ease * 48;
      var ringInv = 1 - rt;

      ctx.globalAlpha = ringInv * 0.72;
      ctx.strokeStyle = pal.ringOuter;
      ctx.lineWidth = Math.max(0.9, 4.6 * ringInv);
      ctx.beginPath();
      ctx.arc(bufCx, bufCy - 2, ringR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.globalAlpha = ringInv * 0.96;
      ctx.strokeStyle = pal.rimArc;
      ctx.lineWidth = Math.max(0.8, 2.4 * ringInv);
      ctx.beginPath();
      ctx.arc(bufCx, bufCy - 2, ringR, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Very faint translucent front sheen (never obscures spirit silhouette or eyes)
    ctx.globalAlpha = 0.11 + Math.sin(time * 12) * 0.025;
    ctx.fillStyle = pal.cloudInner;
    ctx.beginPath();
    ctx.arc(bufCx, bufCy - 2, 22, 0, Math.PI * 2);
    ctx.fill();

    // Small glowing energy bubbles / sparks detaching from the aura rim and drifting upward/outward
    var sparkCount = lowEffects ? 4 : 8;
    for (var s = 0; s < sparkCount; s++) {
      var sh = (s * 0.6180339887) % 1;
      var su = (time * (0.95 + (s % 3) * 0.22) + sh) % 1;
      var sAng = s * 2.3999632 + Math.sin(time * 1.8 + s) * 0.28;
      var sDist = 20 + su * 24;
      var sx = bufCx + Math.cos(sAng) * sDist - (p.vx || 0) * su * 0.045;
      var sy = (bufCy - 2) + Math.sin(sAng) * sDist - su * 14;
      var sr = (1.6 + (s % 4) * 0.85) * (1 - su * 0.65);
      var sAlpha = Math.sin(su * Math.PI) * 0.82;

      drawHeavyEnergyBubble(ctx, sx, sy, sr, sAlpha, pal, s % 2 === 0);
    }

    ctx.restore();
  }

  function drawSpinCharge(ctx, p, lowEffects) {
    var time = p.chargeTime;
    var power = p.chargeProgress();
    var style = window.Game.Config.attackStyle;
    var isFire = p.element === 'fire';
    var outerGlow = isFire ? 'rgba(255, 68, 18, 0.9)' : 'rgba(75, 225, 240, 0.9)';
    var innerGlow = isFire ? 'rgba(255, 168, 48, 0.95)' : 'rgba(150, 245, 255, 0.95)';
    var ringAccent = isFire ? 'rgba(255, 148, 42, 0.95)' : 'rgba(110, 240, 255, 0.95)';
    ctx.save();
    ctx.translate(p.x + p.w / 2, p.y + p.h / 2);
    ctx.scale(p.facing, 1);
    // Swirling cyclonic wind/fire vortex around the spirit (left-click spin charge)
    var vortexCount = lowEffects ? 4 : 7;
    var vMoteCount = lowEffects ? 4 : 9;
    var spinSpeed = 5.5 + 7.5 * power;
    ctx.lineCap = 'round';

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.scale(1, 0.62);
    ctx.globalAlpha = 0.16 + 0.24 * power;
    ctx.strokeStyle = outerGlow;
    ctx.lineWidth = 4.5 + 3.0 * power;
    ctx.beginPath();
    ctx.arc(0, 0, lerp(36, 26, power), 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.24 + 0.34 * power;
    ctx.strokeStyle = innerGlow;
    ctx.lineWidth = 2.0 + 1.4 * power;
    ctx.beginPath();
    ctx.arc(0, 0, lerp(32, 23, power), time * spinSpeed, time * spinSpeed + Math.PI * 1.4);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (var v = 0; v < vortexCount; v++) {
      var vu = (time * (2.2 + 1.6 * power) + v / vortexCount) % 1;
      var vEnv = Math.sin(Math.PI * vu);
      var orbitR = lerp(42, 24, power * 0.65 + vu * 0.35) + (v % 3 - 1) * 4;
      var vAng = time * spinSpeed + v * (Math.PI * 2 / vortexCount);
      var arcLen = 0.85 + 0.75 * power;
      var aStart = vAng - arcLen;
      var aMid = vAng - arcLen * 0.45;
      var sxV = Math.cos(aStart) * orbitR;
      var syV = Math.sin(aStart) * orbitR * 0.62;
      var mxV = Math.cos(aMid) * (orbitR * 1.06);
      var myV = Math.sin(aMid) * (orbitR * 1.06) * 0.62;
      var exV = Math.cos(vAng) * (orbitR * 0.92);
      var eyV = Math.sin(vAng) * (orbitR * 0.92) * 0.62;

      ctx.globalAlpha = vEnv * (0.35 + 0.55 * power);
      ctx.strokeStyle = v % 2 ? ringAccent : style.edge;
      ctx.lineWidth = (1.6 + 1.3 * power) * vEnv;
      ctx.beginPath();
      ctx.moveTo(sxV, syV);
      ctx.quadraticCurveTo(mxV, myV, exV, eyV);
      ctx.stroke();

      ctx.globalAlpha = vEnv * (0.48 + 0.48 * power);
      ctx.strokeStyle = style.core;
      ctx.lineWidth = Math.max(0.65, (0.8 + 0.6 * power) * vEnv);
      ctx.beginPath();
      ctx.moveTo(mxV, myV);
      ctx.lineTo(exV, eyV);
      ctx.stroke();
    }

    for (var vm = 0; vm < vMoteCount; vm++) {
      var vmu = (time * (2.4 + 1.2 * power) + vm * 0.31) % 1;
      var vmInv = 1 - vmu;
      var vmR = 46 * vmInv + 14;
      var vmA = time * (spinSpeed * 1.15) + vm * 2.39996;
      ctx.globalAlpha = Math.sin(Math.PI * vmu) * (0.42 + 0.52 * power);
      ctx.fillStyle = vm % 3 === 0 ? style.sparkTint : style.core;
      ctx.beginPath();
      ctx.arc(Math.cos(vmA) * vmR, Math.sin(vmA) * vmR * 0.64,
        (0.95 + (vm % 3) * 0.42) * (0.55 + 0.45 * power), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    if (p.chargeReady) {
      var spinReadyAge = Math.max(0, time - 0.64);
      var rxC = 0;
      var ryC = 0;
      if (spinReadyAge < 0.25) {
        var rt = spinReadyAge / 0.25;
        var ease = 1 - Math.pow(1 - rt, 3);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        if (spinReadyAge < 0.11) {
          var fProg = 1 - spinReadyAge / 0.11;
          ctx.globalAlpha = fProg * 0.78;
          ctx.fillStyle = style.core;
          ctx.beginPath();
          ctx.arc(rxC, ryC, 20 * fProg + 6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = (1 - rt) * 0.96;
        ctx.strokeStyle = style.core;
        ctx.lineWidth = (1 - rt) * 3;
        ctx.beginPath();
        ctx.arc(rxC, ryC, 12 + ease * 46, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = (1 - rt) * 0.78;
        ctx.strokeStyle = ringAccent;
        ctx.lineWidth = (1 - rt) * 2.2;
        ctx.beginPath();
        ctx.arc(rxC, ryC, 9 + ease * 36, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      var pulse = Math.sin(spinReadyAge * 15);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.48 + 0.22 * pulse;
      ctx.strokeStyle = style.core;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(rxC, ryC, 22 + pulse * 2.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.34 - 0.12 * pulse;
      ctx.strokeStyle = ringAccent;
      ctx.lineWidth = 1.85;
      ctx.beginPath();
      ctx.arc(rxC, ryC, 27 - pulse * 1.6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.translate(rxC, -24);
      var flash = 1 + 2.3 * Math.max(0, 1 - spinReadyAge / 0.13);
      ctx.scale(flash, flash);
      ctx.globalAlpha = Math.max(0.55, 1 - spinReadyAge * 1.8);
      for (var j = 0; j < 4; j++) {
        ctx.rotate(Math.PI / 2);
        windShard(ctx, -2, 0, 11, 0, 1.7);
      }
    }
    ctx.restore();
  }

  // Pre-allocated tilted 3D C-crescent Great Slash buffers (zero per-frame allocations)
  var GS_STEPS = 28;
  var GS_FOCAL = 270;
  var gsSpineX = new Float32Array(GS_STEPS + 1);
  var gsSpineY = new Float32Array(GS_STEPS + 1);
  var gsNormX = new Float32Array(GS_STEPS + 1);
  var gsNormY = new Float32Array(GS_STEPS + 1);
  var gsEnv = new Float32Array(GS_STEPS + 1);
  var gsPersp = new Float32Array(GS_STEPS + 1);
  var gsShockX = new Float32Array(GS_STEPS + 1);
  var gsShockY = new Float32Array(GS_STEPS + 1);

  function fillGreatBand(ctx, outOff, inOff, thin) {
    var i, e;
    ctx.beginPath();
    for (i = 0; i <= GS_STEPS; i++) {
      e = gsEnv[i] * thin;
      var ox = gsSpineX[i] + gsNormX[i] * outOff * e;
      var oy = gsSpineY[i] + gsNormY[i] * outOff * e;
      if (i === 0) ctx.moveTo(ox, oy);
      else ctx.lineTo(ox, oy);
    }
    for (i = GS_STEPS; i >= 0; i--) {
      e = gsEnv[i] * thin;
      ctx.lineTo(gsSpineX[i] - gsNormX[i] * inOff * e, gsSpineY[i] - gsNormY[i] * inOff * e);
    }
    ctx.closePath();
    ctx.fill();
  }

  function strokeGreatFiber(ctx, startIdx, endIdx, radOff, thin) {
    var i, e;
    ctx.beginPath();
    for (i = startIdx; i <= endIdx; i++) {
      e = gsEnv[i] * thin;
      var x = gsSpineX[i] + gsNormX[i] * radOff * e;
      var y = gsSpineY[i] + gsNormY[i] * radOff * e;
      if (i === startIdx) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Hollow Knight Great Slash reference: luminous glowing white-turquoise 3D tilted C/boomerang crescent
  // wrapping around the spirit inside its hollow center (NO dark outline, NO shadowBlur, zero allocations).
  function drawGreatSlash(ctx, p, age, duration, lowEffects) {
    var style = window.Game.Config.attackStyle;
    var u = clamp(age / duration, 0, 1);
    var open = clamp(age / 0.035, 0, 1);
    var snap = 1 - Math.pow(1 - open, 3);
    var fade = Math.max(0, 1 - Math.pow(u, 2.2));
    var thin = Math.pow(Math.max(0, 1 - u), 1.18);
    if (fade <= 0.01) return;

    var rx = (88 + 10 * u) * (0.82 + 0.18 * snap);
    var ry = (38 + 4 * u) * (0.82 + 0.18 * snap);
    var cx0 = 18 + 6 * u;
    var cy0 = -12;
    // Sweep from lower-back tail (+2.22 rad, behind feet) -> front nose (0) -> upper-back tail (-2.20 rad, over head)
    var startAng = 2.22;
    var endAng = -2.20;
    var angSpan = endAng - startAng; // negative
    var i, frac, ang, ca, sa, lx, ly, x3, y3, z3, persp;

    ctx.save();
    if (p.attackAimY < 0) ctx.rotate(-Math.PI * 0.5);
    else if (p.attackAimY > 0) ctx.rotate(Math.PI * 0.5);

    // 1. Release detonation flash + tilted 3D shockwave ring (age < 0.08s)
    if (age < 0.08) {
      var bt = age / 0.08;
      var bEase = 1 - Math.pow(1 - bt, 3);
      var bInv = 1 - bt;
      var sRx = 14 + bEase * 72;
      var sRy = 10 + bEase * 36;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = bInv * bInv * 0.85;
      ctx.fillStyle = style.auraInner;
      ctx.beginPath();
      ctx.arc(0, -4, 18 + bEase * 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = style.core;
      ctx.beginPath();
      ctx.arc(0, -4, 12 * bInv + 4, 0, Math.PI * 2);
      ctx.fill();

      // Tilted 3D plane shockwave ellipse matching the Great Slash plane
      for (i = 0; i <= GS_STEPS; i++) {
        ang = (i / GS_STEPS) * Math.PI * 2;
        lx = Math.cos(ang) * sRx;
        ly = Math.sin(ang) * sRy;
        x3 = 6 + lx - ly * 0.16;
        y3 = -10 + ly - lx * 0.16;
        z3 = -lx * 0.26 - ly * 0.58;
        persp = GS_FOCAL / (GS_FOCAL + z3);
        gsShockX[i] = x3 * persp;
        gsShockY[i] = y3 * persp;
      }
      ctx.beginPath();
      ctx.moveTo(gsShockX[0], gsShockY[0]);
      for (i = 1; i <= GS_STEPS; i++) ctx.lineTo(gsShockX[i], gsShockY[i]);
      ctx.closePath();
      ctx.globalAlpha = bInv * 0.55;
      ctx.strokeStyle = style.fiberTint;
      ctx.lineWidth = Math.max(1.2, 5.2 * bInv);
      ctx.stroke();
      ctx.globalAlpha = bInv * 0.94;
      ctx.strokeStyle = style.core;
      ctx.lineWidth = Math.max(0.9, 2.4 * bInv);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Single-pass 3D tilted boomerang spine & outward normal computation (shared by all layers)
    var tx, ty, tl, env, noseBoost;
    for (i = 0; i <= GS_STEPS; i++) {
      frac = i / GS_STEPS;
      ang = startAng + frac * angSpan;
      ca = Math.cos(ang);
      sa = Math.sin(ang);
      lx = rx * ca;
      ly = ry * sa;
      // ~26-30 deg upward-forward tilted 3D plane; front nose & lower arm closer (z<0), upper-back deeper (z>0)
      x3 = cx0 + lx - ly * 0.16;
      y3 = cy0 + ly - lx * 0.16;
      z3 = -lx * 0.26 - ly * 0.58;
      persp = GS_FOCAL / (GS_FOCAL + z3);
      gsSpineX[i] = x3 * persp;
      gsSpineY[i] = y3 * persp;
      gsPersp[i] = persp;
      // Needle-thin tails -> full voluminous front nose (~26-30px)
      env = Math.pow(Math.sin(Math.PI * frac), 1.32);
      noseBoost = 0.84 + 0.28 * (ca > 0 ? ca : 0);
      gsEnv[i] = env * noseBoost * persp;
    }
    // Derive smooth outward screen normals directly from cached spine points (zero extra trig)
    for (i = 0; i <= GS_STEPS; i++) {
      var prev = i > 0 ? i - 1 : 0;
      var next = i < GS_STEPS ? i + 1 : GS_STEPS;
      tx = gsSpineX[next] - gsSpineX[prev];
      ty = gsSpineY[next] - gsSpineY[prev];
      tl = Math.hypot(tx, ty) || 1;
      gsNormX[i] = -ty / tl;
      gsNormY[i] = tx / tl;
    }

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 3. Outer misty energy aura (element-driven: turquoise for wind, crimson-orange for fire)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = style.auraOuter;
    ctx.globalAlpha = fade;
    fillGreatBand(ctx, 11.5, 36.0, thin);

    ctx.fillStyle = style.auraInner;
    ctx.globalAlpha = fade;
    fillGreatBand(ctx, 5.2, 27.5, thin);
    ctx.restore();

    // 4. Soft translucent inner fade skirt melting cleanly into the hollow space around the spirit
    ctx.fillStyle = style.edge;
    ctx.globalAlpha = fade * 0.28;
    fillGreatBand(ctx, 1.8, 33.0, thin);

    ctx.fillStyle = style.edge;
    ctx.globalAlpha = fade * 0.68;
    fillGreatBand(ctx, 1.0, 24.5, thin);

    // 5. Voluminous pure blazing core crescent body
    ctx.fillStyle = style.core;
    ctx.globalAlpha = fade * 0.96;
    fillGreatBand(ctx, 0.4, 16.5, thin);

    // Extra hot leading highlight right along the outer crescent lip
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = style.core;
    ctx.globalAlpha = fade * 0.48;
    fillGreatBand(ctx, 1.2, 7.5, thin);
    ctx.restore();

    // 6. Silky parallel motion / brushstroke fibers following bottom tail -> front nose -> upper tail
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var fiberCount = lowEffects ? 4 : 7;
    for (var f = 0; f < fiberCount; f++) {
      var ft = f / (fiberCount - 1); // 0..1 across radial band
      var radOff = lerp(5.5, -26.0, ft) + Math.sin(f * 2.1 + u * 5) * 1.4;
      var trim = Math.floor((f % 3) + u * 3);
      var sIdx = Math.min(GS_STEPS - 4, trim);
      var eIdx = Math.max(sIdx + 2, GS_STEPS - Math.floor(((f + 1) % 3) + u * 2));
      ctx.strokeStyle = f % 2 === 0 ? style.core : style.fiberTint;
      ctx.lineWidth = Math.max(0.65, (f % 3 === 0 ? 2.0 : 1.15) * thin);
      ctx.globalAlpha = fade * (f % 2 === 0 ? 0.68 : 0.48);
      strokeGreatFiber(ctx, sIdx, eIdx, radOff, thin);
    }
    ctx.restore();

    // 7. Delicate dissolving sparks & fine streaks peeling off the arc
    var sparkStep = lowEffects ? 7 : 4;
    for (i = 2; i <= GS_STEPS - 2; i += sparkStep) {
      var run = clamp((u - (i % 3) * 0.04) * 1.65, 0, 1);
      var pS = gsPersp[i];
      var sx = gsSpineX[i] + gsNormX[i] * (4 + 14 * run) * pS;
      var sy = gsSpineY[i] + gsNormY[i] * (4 + 14 * run) * pS;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(Math.atan2(gsNormX[i], -gsNormY[i]));
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade * (1 - run * 0.5) * 0.85;
      ctx.fillStyle = i % 2 ? style.core : style.sparkTint;
      var sl = (16 + (i % 4) * 6) * pS * (1 - run * 0.45);
      var sw = 1.2 * thin * pS;
      ctx.beginPath();
      ctx.moveTo(-sl * 0.4, 0);
      ctx.lineTo(0, -sw);
      ctx.lineTo(sl * 0.6, 0);
      ctx.lineTo(0, sw);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
    ctx.restore();
  }

  // Luminous white-turquoise energy slash helper for all compact left-click attacks (zero dark outline, zero alloc).
  function drawLuminousSlash(ctx, p, age, duration, lowEffects) {
    var k = p.attackKind;
    var style = window.Game.Config.attackStyle;
    var u = clamp(age / duration, 0, 1);
    var open = clamp(age / 0.028, 0, 1);
    var snap = 1 - Math.pow(1 - open, 3);
    var fade = Math.max(0, 1 - Math.pow(u, 2.35));
    var thin = Math.pow(Math.max(0, 1 - u), 1.15);
    if (fade <= 0.01) return;

    var isFinisher = k === 'combo3';
    var isVertical = k === 'uppercut' || k === 'pogo';
    var rx = isFinisher ? 74 : isVertical ? 54 : k === 'combo2' ? 62 : 60;
    var ry = isFinisher ? 32 : isVertical ? 30 : k === 'combo2' ? 25 : 24;
    rx *= (0.84 + 0.16 * snap);
    ry *= (0.84 + 0.16 * snap);
    var wScale = isFinisher ? 1.18 : isVertical ? 0.88 : 0.86;
    var ox = isFinisher ? 10 : isVertical ? 4 : 8;
    var oy = isFinisher ? -4 : k === 'combo2' ? -2 : k === 'air' ? 2 : 0;

    ctx.save();
    if (k === 'uppercut') ctx.rotate(-Math.PI * 0.5);
    else if (k === 'pogo') ctx.rotate(Math.PI * 0.5);
    else if (k === 'combo2') ctx.rotate(-0.22);
    else if (k === 'combo1') ctx.rotate(0.16);
    else if (k === 'air') ctx.rotate(0.14);

    // Compute arc spine & outward normals in one pass into pre-allocated ls* buffers
    var span = Math.min(age, duration * (isFinisher ? 0.68 : 0.64));
    var tailT = Math.max(0, age - span);
    var i, frac, a, ca, sa, lx, ly, z3, persp, tx, ty, tl;
    for (i = 0; i <= LS_STEPS; i++) {
      frac = i / LS_STEPS;
      if (isFinisher) {
        // Slightly 3D-tilted finisher crescent sweeping broadly around front
        a = lerp(-1.62, 1.48, frac);
        ca = Math.cos(a);
        sa = Math.sin(a);
        lx = rx * ca;
        ly = ry * sa;
        z3 = -lx * 0.22 - ly * 0.45;
        persp = GS_FOCAL / (GS_FOCAL + z3);
        lsSpineX[i] = (ox + lx - ly * 0.10) * persp;
        lsSpineY[i] = (oy + ly - lx * 0.12) * persp;
        lsEnv[i] = Math.pow(Math.sin(Math.PI * frac), 1.15) * (0.85 + 0.26 * (ca > 0 ? ca : 0)) * persp;
      } else {
        // Fast whipping arc from trailing tail to advancing blade head
        var tSample = tailT + span * frac;
        var uu = Math.min(1, tSample / (duration * 0.62));
        var rawA = -1.24 + 2.48 * uu * (2 - uu);
        a = (k === 'combo2' || k === 'uppercut') ? -rawA : rawA;
        var grow = 0.80 + 0.20 * snap - 0.18 * (1 - frac) * (1 - frac);
        ca = Math.cos(a);
        sa = Math.sin(a);
        lsSpineX[i] = ox + ca * rx * grow;
        lsSpineY[i] = oy + sa * ry * grow;
        lsEnv[i] = Math.pow(frac, 0.72) * Math.sqrt(Math.max(0, 1 - frac)) * 2.15;
      }
    }
    var flipNorm = (k === 'combo2' || k === 'uppercut') ? -1 : 1;
    for (i = 0; i <= LS_STEPS; i++) {
      var prev = i > 0 ? i - 1 : 0;
      var next = i < LS_STEPS ? i + 1 : LS_STEPS;
      tx = lsSpineX[next] - lsSpineX[prev];
      ty = lsSpineY[next] - lsSpineY[prev];
      tl = Math.hypot(tx, ty) || 1;
      lsNormX[i] = (ty / tl) * flipNorm;
      lsNormY[i] = (-tx / tl) * flipNorm;
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Outer misty energy halo (element-driven: turquoise for wind, crimson-orange for fire)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = style.auraOuter;
    ctx.globalAlpha = fade;
    fillLuminousBand(ctx, LS_STEPS, lsSpineX, lsSpineY, lsNormX, lsNormY, lsEnv, 6.8 * wScale, 22.0 * wScale, thin);
    ctx.fillStyle = style.auraInner;
    ctx.globalAlpha = fade;
    fillLuminousBand(ctx, LS_STEPS, lsSpineX, lsSpineY, lsNormX, lsNormY, lsEnv, 3.2 * wScale, 16.5 * wScale, thin);
    ctx.restore();

    // 2. Soft melting inner skirt
    ctx.fillStyle = style.edge;
    ctx.globalAlpha = fade * 0.28;
    fillLuminousBand(ctx, LS_STEPS, lsSpineX, lsSpineY, lsNormX, lsNormY, lsEnv, 1.2 * wScale, 20.0 * wScale, thin);
    ctx.fillStyle = style.edge;
    ctx.globalAlpha = fade * 0.68;
    fillLuminousBand(ctx, LS_STEPS, lsSpineX, lsSpineY, lsNormX, lsNormY, lsEnv, 0.8 * wScale, 14.2 * wScale, thin);

    // 3. Razor-sharp pure blazing core + hot leading lip
    ctx.fillStyle = style.core;
    ctx.globalAlpha = fade * 0.96;
    fillLuminousBand(ctx, LS_STEPS, lsSpineX, lsSpineY, lsNormX, lsNormY, lsEnv, 0.4 * wScale, 9.2 * wScale, thin);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = style.core;
    ctx.globalAlpha = fade * (isFinisher ? 0.56 : 0.44);
    fillLuminousBand(ctx, LS_STEPS, lsSpineX, lsSpineY, lsNormX, lsNormY, lsEnv, 1.0 * wScale, 4.2 * wScale, thin);

    // 4. Silky parallel brushstroke / motion fibers flowing along the arc
    var fiberCount = lowEffects ? 3 : isFinisher ? 5 : 4;
    for (var f = 0; f < fiberCount; f++) {
      var ft = fiberCount > 1 ? f / (fiberCount - 1) : 0.5;
      var radOff = lerp(3.4, -15.5, ft) * wScale + Math.sin(f * 2.1 + u * 5) * 0.9;
      var sIdx = Math.min(LS_STEPS - 4, (f % 3) + Math.floor(u * 2));
      var eIdx = Math.max(sIdx + 2, LS_STEPS - ((f + 1) % 2));
      ctx.strokeStyle = f % 2 === 0 ? style.core : style.fiberTint;
      ctx.lineWidth = Math.max(0.6, (f % 2 === 0 ? 1.65 : 1.05) * thin);
      ctx.globalAlpha = fade * (f % 2 === 0 ? 0.68 : 0.48);
      strokeLuminousFiber(ctx, sIdx, eIdx, lsSpineX, lsSpineY, lsNormX, lsNormY, lsEnv, radOff, thin);
    }

    // 5. Fine sparks peeling off the tip and arc
    var sparkCount = lowEffects ? 3 : isFinisher ? 8 : 5;
    for (var s = 0; s < sparkCount; s++) {
      var idx = Math.min(LS_STEPS - 1, Math.max(2, Math.floor(((s + 1) / (sparkCount + 1)) * LS_STEPS)));
      var run = clamp((u - (s % 3) * 0.04) * 1.75, 0, 1);
      var sx = lsSpineX[idx] + lsNormX[idx] * (3 + 13 * run);
      var sy = lsSpineY[idx] + lsNormY[idx] * (3 + 13 * run);
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(Math.atan2(lsNormX[idx], -lsNormY[idx]) * flipNorm);
      ctx.globalAlpha = fade * (1 - run * 0.45) * 0.88;
      ctx.fillStyle = s % 2 ? style.core : style.sparkTint;
      var sl = (isFinisher ? 18 : 13) * (1 - run * 0.42) + (s % 3) * 4;
      var sw = (isFinisher ? 1.35 : 1.05) * thin;
      ctx.beginPath();
      ctx.moveTo(-sl * 0.35, 0);
      ctx.lineTo(0, -sw);
      ctx.lineTo(sl * 0.65, 0);
      ctx.lineTo(0, sw);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
    ctx.restore();
  }

  // Luminous white-turquoise outer vortex crescent for spin (zero dark outline, zero alloc).
  function drawSpinLuminousArc(ctx, radius, startAng, arcLen, maxWidth, fade, lowEffects) {
    var style = window.Game.Config.attackStyle;
    var i, u, a, r, ca, sa;
    for (i = 0; i <= LS_STEPS; i++) {
      u = i / LS_STEPS;
      a = startAng - arcLen * (1 - u);
      r = radius + Math.sin(u * Math.PI) * 2.5;
      ca = Math.cos(a);
      sa = Math.sin(a);
      lsSpineX[i] = ca * r;
      lsSpineY[i] = sa * r;
      lsNormX[i] = ca;
      lsNormY[i] = sa;
      lsEnv[i] = u * Math.sqrt(Math.max(0, 1 - u)) * 2.35 * (maxWidth / 7.2);
    }

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = style.auraOuter;
    ctx.globalAlpha = fade;
    fillLuminousBand(ctx, LS_STEPS, lsSpineX, lsSpineY, lsNormX, lsNormY, lsEnv, 5.2, 10.5, fade);
    ctx.fillStyle = style.auraInner;
    ctx.globalAlpha = fade;
    fillLuminousBand(ctx, LS_STEPS, lsSpineX, lsSpineY, lsNormX, lsNormY, lsEnv, 2.8, 7.6, fade);
    ctx.restore();

    ctx.fillStyle = style.edge;
    ctx.globalAlpha = fade * 0.62;
    fillLuminousBand(ctx, LS_STEPS, lsSpineX, lsSpineY, lsNormX, lsNormY, lsEnv, 1.6, 5.4, fade);

    ctx.fillStyle = style.core;
    ctx.globalAlpha = fade * 0.96;
    fillLuminousBand(ctx, LS_STEPS, lsSpineX, lsSpineY, lsNormX, lsNormY, lsEnv, 0.8, 2.8, fade);

    if (!lowEffects) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = style.fiberTint;
      ctx.lineWidth = Math.max(0.7, 1.2 * fade);
      ctx.globalAlpha = fade * 0.65;
      strokeLuminousFiber(ctx, 2, LS_STEPS - 1, lsSpineX, lsSpineY, lsNormX, lsNormY, lsEnv, 2.2, fade);
      ctx.restore();
    }
  }

  Renderer.prototype.beginDashCut = function (player) {
    // Capture the strike before the dash advances the player on this physics step.
    var origin = player.getCenter();
    origin.duration = Math.min(0.14, player.dashTimer + 0.04);
    this._dashCut = origin;
  };

  function drawWindCut(ctx, p, lowEffects, dashCut) {
    var k = p.attackKind;
    var age = p.attackTimer - p.attackStartup;
    var duration = p.attackDuration - p.attackStartup;
    var style = window.Game.Config.attackStyle;
    var heavy = k === 'heavy', spin = k === 'spin';
    var origin = k === 'dashStrike' && dashCut;
    if (origin) {
      duration = origin.duration;
      if (age >= duration) return;
    }
    ctx.save();
    ctx.translate(origin ? origin.x : p.x + p.w * 0.5, origin ? origin.y : p.y + p.h * 0.5);
    ctx.scale(p.attackDir, 1);
    if (p.element === 'fire') ctx.scale(1.20, 1.20);
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineJoin = 'round';
    if (age < 0) {
      ctx.restore();
      return;
    }
    var u = age / duration;
    var fade = 1 - Math.pow(u, 3);
    if (heavy) {
      var slash = window.Game.SlashVfx;
      ctx.save();
      if (p.attackAimY) ctx.rotate(p.attackAimY * Math.PI / 2);
      // 28 px forward + 86 px blade radius matches the 114 px heavy reach.
      ctx.translate(28, p.attackAimY ? 0 : -10);
      var drawn = slash && slash.drawWater && slash.drawWater(ctx, u, 86 / 64, 1.18);
      ctx.restore();
      if (!drawn) drawGreatSlash(ctx, p, age, duration, lowEffects);
      ctx.restore();
      return;
    }
    if (window.Game.SlashVfx && !spin && k !== 'dashStrike') {
      ctx.restore();
      return;
    }
    if (k === 'dashStrike') {
      var waterVfx = window.Game.SlashVfx;
      if (waterVfx && waterVfx.drawWaterLance && waterVfx.drawWaterLance(ctx, u, lowEffects)) {
        ctx.restore();
        return;
      }
      // High-speed luminous energy lance + parallel speed fibers (zero dark outline)
      var tip = 128 * Math.min(1, age / 0.04);
      var tailX = -42 + 86 * u;
      var halfH = 12.5 * fade;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade;
      ctx.fillStyle = style.auraOuter;
      ctx.beginPath();
      ctx.moveTo(tailX - 16, -halfH * 1.9);
      ctx.lineTo(tip + 10, 0);
      ctx.lineTo(tailX - 16, halfH * 1.9);
      ctx.lineTo(tailX + 26, 0);
      ctx.closePath();
      ctx.fill();

      ctx.globalAlpha = fade;
      ctx.fillStyle = style.auraInner;
      ctx.beginPath();
      ctx.moveTo(tailX - 6, -halfH * 1.25);
      ctx.lineTo(tip + 5, 0);
      ctx.lineTo(tailX - 6, halfH * 1.25);
      ctx.lineTo(tailX + 22, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Soft lance body
      ctx.globalAlpha = fade * 0.78;
      ctx.fillStyle = style.edge;
      ctx.beginPath();
      ctx.moveTo(tailX, -halfH * 0.85);
      ctx.lineTo(tip, 0);
      ctx.lineTo(tailX, halfH * 0.85);
      ctx.lineTo(tailX + 28, 0);
      ctx.closePath();
      ctx.fill();

      // Blazing inner energy lance core
      ctx.globalAlpha = fade;
      ctx.fillStyle = style.core;
      ctx.beginPath();
      ctx.moveTo(tailX + 8, -halfH * 0.38);
      ctx.lineTo(tip, 0);
      ctx.lineTo(tailX + 8, halfH * 0.38);
      ctx.lineTo(tailX + 32, 0);
      ctx.closePath();
      ctx.fill();

      // Parallel luminous speed-lines streaming alongside the lance
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      var lineCount = lowEffects ? 3 : 6;
      for (var dl = 0; dl < lineCount; dl++) {
        var fracL = lineCount > 1 ? dl / (lineCount - 1) - 0.5 : 0;
        var lyD = fracL * 34;
        var lxStart = tailX - 24 + (dl % 3) * 14 + u * 26;
        var lxEnd = tip - 10 - Math.abs(fracL) * 44;
        if (lxEnd <= lxStart) continue;
        ctx.strokeStyle = dl % 2 === 0 ? style.core : style.fiberTint;
        ctx.lineWidth = Math.max(0.7, (dl % 2 === 0 ? 1.8 : 1.15) * fade);
        ctx.globalAlpha = fade * (0.72 - Math.abs(fracL) * 0.45);
        ctx.beginPath();
        ctx.moveTo(lxStart, lyD);
        ctx.lineTo(lxEnd, lyD * 0.55);
        ctx.stroke();
      }
      ctx.restore();
      ctx.restore();
      return;
    }

    if (spin) {
      var baseSpin = age * 40;
      var spinVfx = window.Game.SlashVfx;
      var armCount = spinVfx && spinVfx.waterReady && spinVfx.waterReady() ? 0 : (lowEffects ? 2 : 3);
      // Luminous outer vortex arcs hugging the 40-48px thorny tail orbit
      for (var arm = 0; arm < armCount; arm++) {
        var headAng = baseSpin + arm * (Math.PI * 2 / armCount);
        var arcRadius = 41 + (arm % 2) * 6 + Math.sin(baseSpin * 0.5 + arm) * 2;
        drawSpinLuminousArc(ctx, arcRadius, headAng, 1.72, 7.2, fade, lowEffects);
      }
      // Forward-rush luminous slipstream streaks trailing behind the cyclone
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      var slipCount = lowEffects ? 3 : 6;
      for (var s = 0; s < slipCount; s++) {
        var slip = (u * 1.9 + s * 0.19) % 1;
        var sy = (s - (slipCount - 1) * 0.5) * 12;
        var sLen = 28 + (s % 3) * 10;
        ctx.globalAlpha = Math.sin(slip * Math.PI) * fade * 0.85;
        ctx.fillStyle = s % 2 ? style.core : style.sparkTint;
        ctx.beginPath();
        ctx.moveTo(-18 - slip * 54, sy);
        ctx.lineTo(-18 - slip * 54 + sLen * 0.3, sy - 1.7 * fade);
        ctx.lineTo(-18 - slip * 54 + sLen, sy);
        ctx.lineTo(-18 - slip * 54 + sLen * 0.3, sy + 1.1 * fade);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      ctx.restore();
      return;
    }

    // All compact left-click slashes (combo1, combo2, combo3, air, uppercut, pogo)
    drawLuminousSlash(ctx, p, age, duration, lowEffects);
    ctx.restore();
  }

  Renderer.prototype._updateVisualState = function (state, dt, off) {
    var player = state.player;
    var anim = this._anim;
    var isFire = player.element === 'fire';
    var i, j;

    // Smoothly blend global Fire Visual Theme (0 = cool Wind cavern, 1 = smoldering Fire cavern)
    var targetFireTheme = isFire ? 1 : 0;
    this._themeFireBlend += (targetFireTheme - this._themeFireBlend) * (1 - Math.exp(-5.2 * dt));
    if (this._themeFireBlend < 0.002) this._themeFireBlend = 0;
    if (this._themeFireBlend > 0.998) this._themeFireBlend = 1;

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
            color: isFire
              ? (fr > 0.5 ? 'rgba(255, 224, 162, 0.82)' : 'rgba(255, 134, 32, 0.90)')
              : (fr > 0.5 ? 'rgba(205, 236, 248, 0.78)' : 'rgba(120, 255, 240, 0.88)')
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

    // Shared wind waves, foot pressure and cuts follow the actual attack volume.
    var pcx = player.x + player.w * 0.5;
    var pby = player.y + player.h;
    var playing = state.mode === 'playing';
    var attack = playing && player.activeAttack;
    var pushForce = clamp(player.vx * 0.012, -5.5, 5.5);
    if (player.dashTimer > 0) pushForce *= 1.8;
    var left = -off.x / off.zoom - 90, right = (this.width - off.x) / off.zoom + 90;
    var leafBudget = state.lowEffects ? 3 : 14;
    for (i = 0; i < this._grass.length; i++) {
      var g = this._grass[i];
      if (g.x < left || g.x > right) continue;
      var gdx = Math.abs(g.x - pcx);
      var gdy = Math.abs(g.y - pby);
      if (attack && g.regrow < this._realTime && gdx < 300 && gdy < 240 &&
          state.level.cutHitsCircle(attack, g.x, g.y - g.h * 0.58, g.h * 0.38)) {
        g.regrow = this._realTime + 6 + g.phase * 0.3;
        g.vel = 9 * attack.dir;
        if (leafBudget > 0 && this._ambientDust.length < 96) {
          leafBudget--;
          this._ambientDust.push({
            x: g.x, y: g.y - g.h * 0.65, vx: attack.dir * (55 + Math.random() * 205),
            vy: -70 - Math.random() * 148, life: 0, dur: 0.66 + Math.random() * 0.33,
            color: isFire ? '#ffac54' : g.glow ? '#a3ffcf' : '#53c7a3',
            leaf: true, clipping: true, size: g.h * 0.26
          });
        }
      }
      if (gdx < 24 && gdy < 26 && Math.abs(player.vx) > 25) g.vel += pushForce * dt * 16;
      var targetAngle = g.baseAngle + Math.sin(this._realTime * 2.1 + g.x * 0.027 + g.phase * 0.13) * 0.17;
      g.vel += (targetAngle - g.angle) * 44 * dt;
      g.vel *= Math.max(0, 1 - 7 * dt);
      g.angle = clamp(g.angle + g.vel * dt, -1.35, 1.35);
    }

    for (i = 0; i < this._birds.length; i++) {
      var bird = this._birds[i];
      var distance = Math.abs(pcx - bird.x);
      if (bird.age >= 0) {
        bird.age += dt;
        if (bird.age > 4 && (bird.x < left || bird.x > right ||
            bird.y * off.zoom + off.y < -100 || bird.y * off.zoom + off.y > this.height + 100)) {
          bird.age = -1;
        }
      } else if (playing && Math.abs(pby - bird.y) < 196 &&
          distance < (attack ? 295 : player.dashTimer > 0 ? 255 : 145) + bird.phase * 7) {
        bird.dir = bird.x >= pcx ? 1 : -1;
        bird.age = 0;
      }
    }

    if (!state.lowEffects && player.onGround && Math.abs(player.vx) > 250 && Math.random() < dt * 16) {
      this._ambientDust.push({
        x: pcx, y: pby - 2, vx: -player.vx * 0.18, vy: -35 - Math.random() * 40,
        size: 3, life: 0, dur: 0.52, color: isFire ? '#ff9838' : '#9ddfa7', leaf: !isFire
      });
    }

    // --- 4. Cave Water Drips & Floor Ripples (culled to active camera neighborhood) ---
    for (i = 0; i < this._drips.length; i++) {
      var dr = this._drips[i];
      if (dr.x < left - 180 || dr.x > right + 180) continue;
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
        color: isFire ? 'rgba(255, 146, 36, 0.82)' : 'rgba(110, 255, 245, 0.72)'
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
      if (d.clipping) d.vy += 430 * dt;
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

    this._buildPlatformCache(state.level.platforms, state.level.hints, state.level.crystals);
    this._updateVisualState(state, dt, off);

    // 1. 4-Biome smoothly crossfading atmospheric sky/cavern palette + Fire Theme shift
    var bw = this._biomeWeights;
    var fb = this._themeFireBlend || 0;
    function mix4WithFire(c0, c1, c2, c3, fCol, fWeight) {
      var r = c0[0] * bw[0] + c1[0] * bw[1] + c2[0] * bw[2] + c3[0] * bw[3];
      var g = c0[1] * bw[0] + c1[1] * bw[1] + c2[1] * bw[2] + c3[1] * bw[3];
      var b = c0[2] * bw[0] + c1[2] * bw[1] + c2[2] * bw[2] + c3[2] * bw[3];
      return 'rgb(' +
        Math.round(lerp(r, fCol[0], fWeight)) + ',' +
        Math.round(lerp(g, fCol[1], fWeight)) + ',' +
        Math.round(lerp(b, fCol[2], fWeight)) + ')';
    }

    var topCol = mix4WithFire([4, 9, 20], [10, 8, 28], [20, 9, 10], [16, 18, 26], [26, 9, 8], fb * 0.85);
    var midCol = mix4WithFire([7, 22, 36], [18, 17, 48], [34, 14, 14], [30, 32, 34], [46, 15, 11], fb * 0.85);
    var botCol = mix4WithFire([12, 38, 50], [28, 34, 78], [52, 22, 16], [56, 48, 32], [78, 26, 13], fb * 0.88);

    var bgGrad = ctx.createLinearGradient(0, 0, 0, this.height);
    bgGrad.addColorStop(0, topCol);
    bgGrad.addColorStop(0.55, midCol);
    bgGrad.addColorStop(1, botCol);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Horizon glow tint smoothly matched to current biome & Fire Theme
    var horGlow = ctx.createRadialGradient(
      this.width * 0.52,
      this.height * 0.62,
      40,
      this.width * 0.52,
      this.height * 0.62,
      Math.max(this.width, this.height) * 0.72
    );
    var baseGr = 34 * bw[0] + 108 * bw[1] + 225 * bw[2] + 245 * bw[3];
    var baseGg = 158 * bw[0] + 120 * bw[1] + 95 * bw[2] + 205 * bw[3];
    var baseGb = 176 * bw[0] + 235 * bw[1] + 45 * bw[2] + 108 * bw[3];
    var gr = Math.round(lerp(baseGr, 255, fb * 0.90));
    var gg = Math.round(lerp(baseGg, 112, fb * 0.90));
    var gb = Math.round(lerp(baseGb, 32, fb * 0.90));
    horGlow.addColorStop(0, 'rgba(' + gr + ',' + gg + ',' + gb + ',' + (0.16 + fb * 0.08).toFixed(3) + ')');
    horGlow.addColorStop(0.5, 'rgba(' + gr + ',' + gg + ',' + gb + ',' + (0.05 + fb * 0.04).toFixed(3) + ')');
    horGlow.addColorStop(1, 'rgba(4, 9, 20, 0)');
    ctx.fillStyle = horGlow;
    ctx.fillRect(0, 0, this.width, this.height);

    // 2. Parallax Layer 1: Distant ruined gothic arches & pillars
    if (!this._drawCaveLayer(ctx, this._farCave, cam, 0.15, 0.10, 0.86 - fb * 0.14)) {
      this._drawFarArches(ctx, cam, state.time);
    }
    if (fb > 0.01) {
      // Warm smoky-ember atmospheric glaze over cool blue far cavern PNG
      ctx.fillStyle = 'rgba(72, 22, 10, ' + (fb * 0.28).toFixed(3) + ')';
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // 3. Diagonal breathing volumetric god rays (biome & fire-theme colored)
    this._drawGodRays(ctx, cam, [gr, gg, gb]);

    // Mist and light stay behind the root silhouettes.
    if (!state.lowEffects) this._drawWeather(ctx, state);
    var mist1R = Math.round(lerp(40, 205, fb)), mist1G = Math.round(lerp(140, 78, fb)), mist1B = Math.round(lerp(160, 24, fb));
    this._drawMistBand(ctx, cam, 0.18, this.height * 0.68, 180,
      'rgba(' + mist1R + ',' + mist1G + ',' + mist1B + ',' + (0.08 + fb * 0.04).toFixed(3) + ')', 1.0);

    var midReady = this._drawCaveLayer(ctx, this._midCave, cam, 0.38, 0.35, 0.82 - fb * 0.10);
    if (!midReady) {
      this._drawMidRocks(ctx, cam);
      this._drawVines(ctx, cam);
    } else if (fb > 0.01) {
      var midWarm = ctx.createLinearGradient(0, this.height * 0.25, 0, this.height);
      midWarm.addColorStop(0, 'rgba(42, 12, 8, 0)');
      midWarm.addColorStop(1, 'rgba(135, 42, 14, ' + (fb * 0.22).toFixed(3) + ')');
      ctx.fillStyle = midWarm;
      ctx.fillRect(0, 0, this.width, this.height);
    }
    if (!state.lowEffects) this._drawCanopy(ctx, off, fb);
    this._drawSpores(ctx, cam);

    // 7. World space (with gentle camera zoom, pixel-rounded offset & horizontal frustum bounds)
    this._viewMinX = -off.x / off.zoom - 260;
    this._viewMaxX = (this.width - off.x) / off.zoom + 260;
    this._camWorldX = cam.x;
    ctx.save();
    ctx.translate(off.x, off.y);
    if (Math.abs(off.zoom - 1) > 0.0005) {
      ctx.scale(off.zoom, off.zoom);
    }

    this._drawUnderstory(ctx, state.level.platforms, off);
    this._drawBirds(ctx, off, state.lowEffects);
    if (state.mode !== 'title') {
      this._drawHints(ctx, state.level.hints, state.player, colors);
    }
    this._drawUpdrafts(ctx, state.level.updrafts, this._realTime);
    this._drawCheckpoints(ctx, state.level.checkpoints, this._realTime, colors);
    this._drawGoal(ctx, state.level.goal, this._realTime, state.completed, colors);
    this._drawPlatforms(ctx, state.level.platforms, off);
    this._drawCrystals(ctx, state.level.crystals, this._realTime);
    this._drawPlayerShots(ctx, state.level.playerShots, this._realTime, state.lowEffects);
    this._drawPogoOrbs(ctx, state.level.pogoOrbs, this._realTime);
    this._drawElementCores(ctx, state.level.elementCores, state.player, this._realTime, state.lowEffects);
    this._drawBounceSpores(ctx, state.level.spores, this._realTime);
    this._drawGrass(ctx, off);
    this._drawEnemies(ctx, state.level);
    this._drawThorns(ctx, state.level.thorns, this._realTime, state.lowEffects);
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
    this._lowEffects = !!state.lowEffects;
    if (!state.lowEffects) this._drawSpiritLight(ctx, state.player);
    this._drawPlayer(ctx, state.player, colors);
    if (state.slashVfx) state.slashVfx.draw(ctx);

    ctx.restore();

    // 9. Low-depth mist veil (cool teal mist in Wind, warm smoldering ember mist in Fire)
    var mist2R = Math.round(lerp(32, 185, fb)), mist2G = Math.round(lerp(118, 64, fb)), mist2B = Math.round(lerp(138, 20, fb));
    this._drawMistBand(ctx, cam, 0.36, this.height * 0.88, 150,
      'rgba(' + mist2R + ',' + mist2G + ',' + mist2B + ',' + (0.09 + fb * 0.045).toFixed(3) + ')', -0.7);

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
    if (state.mode === 'playing') this._drawBiomeBanner(ctx);

    // 14. Respawn fade overlay
    if (state.fadeAlpha > 0.001) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, state.fadeAlpha * 1.65);
      ctx.fillStyle = '#060404';
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.font = '18px Georgia, serif';
      ctx.fillStyle = '#b97867';
      ctx.textAlign = 'center';
      ctx.fillText('D Ü Ş Ü Ş', this.width / 2, this.height / 2);
      ctx.restore();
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
    var fb = this._themeFireBlend || 0;
    var edgeR = Math.round(lerp(20, 140, fb)), edgeG = Math.round(lerp(90, 46, fb)), edgeB = Math.round(lerp(110, 16, fb));
    var grad = ctx.createLinearGradient(0, baseY - height * 0.5, 0, baseY + height * 0.5);
    grad.addColorStop(0, 'rgba(' + edgeR + ',' + edgeG + ',' + edgeB + ', 0)');
    grad.addColorStop(0.5, color);
    grad.addColorStop(1, 'rgba(' + edgeR + ',' + edgeG + ',' + edgeB + ', 0)');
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

  function traceLedge(ctx, p, e, margin) {
    var j;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    if (margin) {
      ctx.lineTo(p.x, p.y - margin);
      ctx.lineTo(p.x + p.w, p.y - margin);
    }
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
  }

  // Bake the relief once per visible ledge and palette, independently of camera zoom.
  function paintLedge(p, fire) {
    var tile = document.createElement('canvas');
    var w = p.w, h = p.h;
    tile.width = w;
    tile.height = h + 42;
    var c = tile.getContext('2d');
    c.translate(0, 42);
    var rand = mulberry32(3917 + p.x * 23 + p.y * 73);
    var ink = '#060c19', stone = fire ? '#534049' : '#2a4559';
    var moss = fire ? '#793622' : '#145151', leaf = fire ? '#cf6631' : '#37998b';
    var light = fire ? '#ffe8a1' : '#bcffec';
    function wash(x, y, r) {
      var glow = c.createRadialGradient(x, y, 0, x, y, r);
      glow.addColorStop(0, fire ? '#ff903784' : '#51fadb80');
      glow.addColorStop(1, fire ? '#ff632000' : '#27babd00');
      c.fillStyle = glow;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    function blade(x, y, dx, dy, size, color) {
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo(x + dx * 0.78 + size, y + dy * 0.25, x + dx, y + dy);
      c.quadraticCurveTo(x + dx * 0.42 - size, y + dy * 0.88, x, y);
      c.fill();
    }
    var x, y, i, j;
    c.save();
    c.beginPath();
    c.rect(0, 0, w, h);
    c.clip();
    // Recessed lancets and their stone mullions.
    if (h > 106) {
      for (x = 70 + rand() * 66; x < w - 60; x += 186 + rand() * 152) {
        c.save();
        c.translate(x, 28 + rand() * 25);
        var scale = 0.76 + rand() * 0.48;
        c.scale(scale, scale);
        c.beginPath();
        c.moveTo(-43, h);
        c.lineTo(-43, 74);
        c.bezierCurveTo(-43, 37, -18, 31, 0, 0);
        c.bezierCurveTo(18, 31, 43, 37, 43, 74);
        c.lineTo(43, h);
        c.fillStyle = '#040b18ed';
        c.fill();
        c.strokeStyle = ink;
        c.lineWidth = 18;
        c.stroke();
        c.strokeStyle = stone;
        c.lineWidth = 11;
        c.stroke();
        c.strokeStyle = '#101a2c';
        c.lineWidth = 7;
        c.stroke();
        c.beginPath();
        c.arc(0, 47, 12, 0, Math.PI * 2);
        for (i = -1; i <= 1; i += 2) {
          c.moveTo(0, h);
          c.lineTo(0, 89);
          c.quadraticCurveTo(0, 70, i * 20, 56);
          c.quadraticCurveTo(i * 38, 69, i * 38, 89);
        }
        c.lineWidth = 3;
        c.strokeStyle = stone;
        c.stroke();
        wash(0, 47, 31);
        blade(0, 54, 0, -14, 4, light);
        c.restore();
      }
    }
    // Sweeping buttress roots with thin reflected edges.
    for (x = -38; x < w; x += 82 + rand() * 143) {
      c.save();
      c.translate(x, 2);
      c.scale(rand() > 0.5 ? 1 : -1, 0.68 + rand() * 0.65);
      for (i = 0; i < 3; i++) {
        c.translate(12, -3);
        c.rotate(rand() * 0.65 - 0.28);
        c.beginPath();
        c.moveTo(-23, 0);
        c.bezierCurveTo(48, 31, -11, 72, 114, 137);
        c.bezierCurveTo(14, 68, 61, 29, 16, 0);
        c.fillStyle = ink;
        c.fill();
        c.beginPath();
        c.moveTo(8, 2);
        c.bezierCurveTo(42, 36, 18, 65, 78, 109);
        c.bezierCurveTo(26, 64, 46, 29, 19, 2);
        c.fillStyle = stone;
        c.fill();
      }
      c.restore();
    }
    var shade = c.createLinearGradient(0, 0, 0, Math.min(360, h));
    shade.addColorStop(0, '#030918c9');
    shade.addColorStop(0.23, '#070c1a22');
    shade.addColorStop(1, '#030614ed');
    c.fillStyle = shade;
    c.fillRect(0, 0, w, h);
    c.restore();
    // Moss in clustered patches, trailing vines and luminous bell flowers.
    for (x = 0; x < w; x += 3 + rand() * 6) {
      var patch = 0.5 + 0.5 * Math.sin(x * 0.056 + p.x);
      var depth = 5 + patch * (6 + rand() * 13);
      blade(x, 1, rand() * 16 - 8, depth, 7, rand() < 0.5 ? moss : '#091d29');
      blade(x, 2, rand() * 12 - 6, depth * 0.63, 5, rand() < 0.5 ? leaf : moss);
      blade(x, 1, rand() * 15 - 7, -2 - rand() * 11 * patch, 3, moss);
    }
    for (x = 17; x < w - 8; x += 36 + rand() * 84) {
      var len = Math.min(h - 8, 24 + rand() * 83);
      var bend = rand() * 25 - 12;
      c.beginPath();
      c.moveTo(x, 2);
      c.quadraticCurveTo(x + bend, len * 0.5, x, len);
      c.strokeStyle = moss;
      c.lineWidth = 1.7;
      c.stroke();
      for (j = 0, y = 7; y < len - 5; j++, y += 5 + rand() * 5) {
        var t = y / len;
        blade(x + 2 * bend * t * (1 - t), y, (j % 2 ? 1 : -1) * (11 - t * 7),
          12 - t * 6, 4 - t * 2, rand() < 0.32 ? leaf : moss);
      }
      if (len > 32 && rand() < 0.65) {
        wash(x, len, 22);
        blade(x, len - 4, 0, 10, 5, light);
      }
      if (rand() < 0.48) {
        wash(x, -7, 27);
        for (i = -3; i <= 3; i++) {
          var height = 10 + rand() * 22;
          blade(x, 1, i * 6, -height, 4, i % 2 ? leaf : moss);
          blade(x + i * 5, -height * 0.8, i, -height * 0.2, 1.6, light);
        }
      }
    }
    return tile;
  }

  Renderer.prototype._drawPlatforms = function (ctx, platforms, off) {
    var entries = this._platformCache.entries;
    var i, j, e, p;

    for (i = 0; i < entries.length; i++) {
      e = entries[i];
      p = platforms[i] || e.p;
      if ((p.x + p.w + 96) * off.zoom + off.x < 0 || (p.x - 96) * off.zoom + off.x > this.width ||
          (p.y + p.h + 160) * off.zoom + off.y < 0 || (p.y - 96) * off.zoom + off.y > this.height) {
        // Evict distant offscreen ledge caches so 170+ platforms stay memory-light
        if ((e.grove || e.ember) && Math.abs(p.x + p.w * 0.5 - (this._camWorldX || 0)) > 4200) {
          e.grove = null;
          e.ember = null;
        }
        continue;
      }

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

      traceLedge(ctx, p, e, 0);
      ctx.fill();

      // The current path and pattern share the world transform, including zoom.
      if (this._stonePattern) {
        ctx.save();
        ctx.strokeStyle = '#040914';
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.fillStyle = this._stonePattern;
        ctx.globalAlpha = 0.68;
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

      var fbPlat = this._themeFireBlend || 0;

      // 5. Subtle climbable side stone highlight (only on tall chimney walls, no neon laser!)
      if (e.isTallWall) {
        var twR = Math.round(lerp(110, 255, fbPlat)), twG = Math.round(lerp(210, 148, fbPlat)), twB = Math.round(lerp(210, 58, fbPlat));
        ctx.strokeStyle = 'rgba(' + twR + ',' + twG + ',' + twB + ', 0.36)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(p.x + 1, p.y + 4);
        ctx.lineTo(p.x + 1, p.y + p.h - 4);
        ctx.moveTo(p.x + p.w - 1, p.y + 4);
        ctx.lineTo(p.x + p.w - 1, p.y + p.h - 4);
        ctx.stroke();
      }

      // 6. Organic undulating moss/ember-turf cap on walkable top surface
      ctx.fillStyle = fbPlat <= 0.01 ? '#124144' : fbPlat >= 0.99 ? '#361c14' : lerpRgb([18, 65, 68], [54, 28, 20], fbPlat);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + p.w, p.y);
      for (j = e.mossCap.length - 1; j >= 0; j--) {
        ctx.lineTo(e.mossCap[j].x, p.y + e.mossCap[j].drop);
      }
      ctx.closePath();
      ctx.fill();

      // Lighter overlapping moss / ember-ash tufts
      var tuftHi = fbPlat <= 0.01 ? '#237572' : fbPlat >= 0.99 ? '#6b351c' : lerpRgb([35, 117, 114], [107, 53, 28], fbPlat);
      var tuftLo = fbPlat <= 0.01 ? '#185457' : fbPlat >= 0.99 ? '#4a2416' : lerpRgb([24, 84, 87], [74, 36, 22], fbPlat);
      for (j = 0; j < e.mossTufts.length; j++) {
        var mt = e.mossTufts[j];
        ctx.fillStyle = mt.highlight ? tuftHi : tuftLo;
        ctx.beginPath();
        ctx.moveTo(mt.x, p.y + 0.5);
        ctx.quadraticCurveTo(mt.x + mt.w * 0.5, p.y + mt.drop + 4, mt.x + mt.w, p.y + 0.5);
        ctx.closePath();
        ctx.fill();
      }

      if (!p.crumble) {
        ctx.save();
        traceLedge(ctx, p, e, 42);
        ctx.clip();
        if (fbPlat < 1) {
          if (!e.grove) e.grove = paintLedge(p, false);
          ctx.globalAlpha = 1 - fbPlat;
          ctx.drawImage(e.grove, p.x, p.y - 42);
        }
        if (fbPlat > 0) {
          if (!e.ember) e.ember = paintLedge(p, true);
          ctx.globalAlpha = fbPlat;
          ctx.drawImage(e.ember, p.x, p.y - 42);
        }
        ctx.restore();
      }

      // Delicate natural rim highlight on walkable top edge (cool cyan in Wind -> warm molten gold-amber in Fire)
      ctx.beginPath();
      ctx.moveTo(p.x + 2, p.y + 0.8);
      ctx.lineTo(p.x + p.w - 2, p.y + 0.8);
      if (p.crumble) {
        ctx.strokeStyle = p.crumbleState === 'shaking'
          ? 'rgba(255, 200, 140, 0.85)'
          : (fbPlat > 0.5 ? 'rgba(255, 185, 120, 0.65)' : 'rgba(170, 210, 255, 0.6)');
        ctx.lineWidth = 1.8;
      } else {
        var rimGlowR = Math.round(lerp(54, 255, fbPlat)), rimGlowG = Math.round(lerp(201, 122, fbPlat)), rimGlowB = Math.round(lerp(212, 28, fbPlat));
        ctx.strokeStyle = 'rgba(' + rimGlowR + ',' + rimGlowG + ',' + rimGlowB + ',' + (0.20 + fbPlat * 0.06).toFixed(3) + ')';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = fbPlat <= 0.01 ? '#46E2E8' : fbPlat >= 0.99 ? '#FFA23A' : lerpRgb([70, 226, 232], [255, 162, 58], fbPlat);
        ctx.lineWidth = 1.45;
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
      if (u.x + u.w < this._viewMinX || u.x > this._viewMaxX) continue;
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

  // Static contours, animated at the root. The thorn tips stay above the hazard.
  var briar = new Path2D('M-8 1 Q-3 -4 -4 -13 Q-4 -23 6 -30 Q1 -19 4 -13 Q8 -5 6 1Z');
  var barb = new Path2D('M-3 -9 Q-8 -12 -9 -18 Q-5 -15 -2 -16 L2 -11Z M2 -5 Q9 -9 9 -14 Q6 -11 2 -12Z');
  var briarEdge = new Path2D('M-4 -11 Q-5 -22 6 -30 Q-1 -22 -2 -12 L-3 -5Z');
  var briarBud = new Path2D('M0 0 Q-4 -9 -8 -9 Q-8 -3 0 0 M0 0 Q3 -10 10 -11 Q8 -4 0 0');
  var thornLeaf = new Path2D('M0 0 Q-7 -12 -18 -10 L-13 -7 L-17 -7 Q-10 2 0 0Z');
  var leafVein = new Path2D('M0 0 Q-7 -7 -15 -9 L-7 -4Z');
  function paintPart(ctx, path, fill, edge, width) {
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = width;
      ctx.stroke(path);
    }
    ctx.fillStyle = fill;
    ctx.fill(path);
  }

  Renderer.prototype._drawThorns = function (ctx, thorns, time, lowEffects) {
    if (!thorns) return;
    var t = lowEffects ? 0 : time;
    ctx.save();
    ctx.lineJoin = 'round';
    for (var i = 0; i < thorns.length; i++) {
      var bed = thorns[i];
      if (bed.x + bed.w < this._viewMinX - 24 || bed.x > this._viewMaxX + 24) continue;
      ctx.save();
      ctx.translate(bed.x, bed.y + bed.h);
      var w = bed.w, phase = t * 2.3 + i * 1.7;
      var halo = ctx.createLinearGradient(0, -46, 0, 2);
      halo.addColorStop(0, '#ff435000');
      halo.addColorStop(1, '#ff354969');
      ctx.fillStyle = halo;
      ctx.fillRect(0, -46, w, 46);
      var bark = ctx.createLinearGradient(0, 0, 0, -29);
      bark.addColorStop(0, '#241129');
      bark.addColorStop(0.45, '#a32948');
      bark.addColorStop(0.76, '#ff5559');
      bark.addColorStop(1, '#ffdb94');
      for (var side = -1; side <= 1; side += 2) {
        ctx.save();
        ctx.translate(side < 0 ? w - 6 : 6, -2);
        ctx.scale(side, 1);
        ctx.rotate(0.25 + Math.sin(phase) * 0.08);
        paintPart(ctx, thornLeaf, '#24605a', '#081621', 2.5);
        paintPart(ctx, leafVein, '#75a686');
        ctx.restore();
      }
      for (var k = 0; k < 5; k++) {
        ctx.save();
        ctx.translate(w * (k + 0.5) / 5, 0);
        ctx.scale(k % 2 ? -1 : 1, bed.h / 25 * (k === 2 ? 1.19 : k % 2 ? 0.94 : 1.04));
        ctx.rotate(Math.sin(phase + k * 1.3) * 0.045 - 0.13);
        paintPart(ctx, barb, '#e95854', '#210e20', 2.6);
        paintPart(ctx, briar, bark, '#160d1e', 3);
        paintPart(ctx, briarEdge, '#ffe1b2');
        if (k % 2) paintPart(ctx, briarBud, '#529277', '#12192a', 1.5);
        ctx.restore();
      }
      // Two crossing runners join the roots without hiding the pointed silhouettes.
      for (var j = 0; j < 2; j++) {
        ctx.beginPath();
        ctx.moveTo(-4, -2);
        for (var x = 0; x <= w + 4; x += 2) {
          ctx.lineTo(x, -3 + Math.sin(x * 0.19 + j * Math.PI) * 2.6);
        }
        ctx.strokeStyle = '#191327';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = j ? '#934054' : '#517864';
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  };

  Renderer.prototype._drawBounceSpores = function (ctx, spores, time) {
    if (!spores) return;
    for (var i = 0; i < spores.length; i++) {
      var sp = spores[i];
      if (sp.x < this._viewMinX || sp.x > this._viewMaxX) continue;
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
      if (h.opacity <= 0 || h.x < this._viewMinX || h.x > this._viewMaxX) continue;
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
      if (cr.broken || cr.x + cr.w < this._viewMinX || cr.x > this._viewMaxX) continue;

      var pulse = 0.5 + 0.5 * Math.sin(time * 3.1 + cr.phase);
      var shakeX = cr.deflectTimer > 0 ? Math.sin(time * 72) * 3.8 * (cr.deflectTimer / 0.30) : 0;
      var x = cr.x + shakeX;
      var y = cr.y;
      var w = cr.w;
      var h = cr.h;
      var cx = x + w * 0.5;
      var cy = y + h * 0.5;

      if (cr.kind === 'ash') {
        // Ash/Ember Seal: charred volcanic monolith with glowing ember cracks (melts ONLY with Fire!)
        var ashFlash = cr.deflectTimer > 0 ? cr.deflectTimer / 0.30 : 0;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        var ag = ctx.createRadialGradient(cx, cy, 6, cx, cy, Math.max(w, h) * 0.78);
        ag.addColorStop(0, ashFlash > 0.05
          ? 'rgba(255, 225, 160, ' + (0.34 + ashFlash * 0.28).toFixed(3) + ')'
          : 'rgba(255, 92, 24, ' + (0.26 + pulse * 0.12).toFixed(3) + ')');
        ag.addColorStop(0.6, 'rgba(255, 150, 40, ' + (0.10 + pulse * 0.06).toFixed(3) + ')');
        ag.addColorStop(1, 'rgba(120, 28, 8, 0)');
        ctx.fillStyle = ag;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(w, h) * 0.78, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        var aGrad = ctx.createLinearGradient(x, y, x + w, y + h);
        aGrad.addColorStop(0, ashFlash > 0.1 ? '#704538' : '#3d221c');
        aGrad.addColorStop(0.5, '#241414');
        aGrad.addColorStop(1, '#140b0c');
        ctx.beginPath();
        ctx.moveTo(x + 5, y);
        ctx.lineTo(x + w - 5, y);
        ctx.lineTo(x + w, y + 10);
        ctx.lineTo(x + w, y + h - 10);
        ctx.lineTo(x + w - 5, y + h);
        ctx.lineTo(x + 5, y + h);
        ctx.lineTo(x, y + h - 10);
        ctx.lineTo(x, y + 10);
        ctx.closePath();
        ctx.fillStyle = aGrad;
        ctx.fill();

        ctx.strokeStyle = ashFlash > 0.1 ? '#fff2c2' : '#ff7b24';
        ctx.lineWidth = 2.2;
        ctx.stroke();

        // Glowing molten ember crack veins
        ctx.strokeStyle = 'rgba(255, 165, 58, ' + (0.62 + pulse * 0.34).toFixed(3) + ')';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cx, y + 14);
        ctx.lineTo(cx - 6, cy - 16);
        ctx.lineTo(cx + 5, cy + 16);
        ctx.lineTo(cx - 2, y + h - 14);
        ctx.stroke();

        // Central flame glyph
        ctx.fillStyle = ashFlash > 0.1 ? '#ffffff' : '#ffcf5c';
        ctx.beginPath();
        ctx.moveTo(cx, cy - 11);
        ctx.quadraticCurveTo(cx + 9, cy - 1, cx, cy + 10);
        ctx.quadraticCurveTo(cx - 9, cy - 1, cx, cy - 11);
        ctx.closePath();
        ctx.fill();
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
      if (po.x < this._viewMinX || po.x > this._viewMaxX) continue;
      var bob = Math.sin(time * 2.8 + po.phase) * 4.5;
      var x = po.x;
      var y = po.y + bob;
      if (po.pulse > 0) {
        var age = 1 - po.pulse;
        var spread = 1 - Math.pow(po.pulse, 3);
        ctx.save();
        ctx.translate(po.x, po.y);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = po.pulse * po.pulse;
        ctx.strokeStyle = '#67ffda';
        ctx.lineWidth = 4 * po.pulse;
        ctx.beginPath();
        ctx.arc(0, 0, 8 + spread * 57, 0, Math.PI * 2);
        ctx.stroke();
        ctx.rotate(age * 0.38);
        for (var ray = 0; ray < 12; ray++) {
          var reach = ray % 3 === 0 ? 74 : ray % 2 ? 46 : 32;
          windShard(ctx, 3 + reach * spread * 0.64, 0, reach * po.pulse, 0, 5 * po.pulse);
          ctx.rotate(Math.PI / 6);
        }
        ctx.restore();
      }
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
      if (cp.x < this._viewMinX || cp.x > this._viewMaxX) continue;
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

  // World-space silhouettes stay behind the signs and never form solid ledges.
  function paintUnderstory(p, perch) {
    var tile = document.createElement('canvas');
    tile.width = p.w;
    tile.height = 155;
    var c = tile.getContext('2d');
    c.translate(0, tile.height);
    var rand = mulberry32(257 + p.x * 41 + p.y * 59);
    function leaf(x, y, dx, dy, w, color) {
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo(x + dx * 0.3 - w, y + dy * 0.76, x + dx, y + dy);
      c.quadraticCurveTo(x + dx * 0.9 + w, y + dy * 0.38, x, y);
      c.fill();
    }
    for (var x = 10; x < p.w; x += 57 + rand() * 118) {
      var h = 19 + rand() * 62;
      for (var i = -4; i <= 4; i++) {
        leaf(x, 0, i * 13, -h * (1 - Math.abs(i) * 0.14) * (0.4 + rand() * 0.7),
          4 + rand() * 8, i % 2 ? '#0e2131' : '#182e3c');
      }
      // Fern pinnae taper along a bowed spine.
      c.save();
      c.translate(x, 0);
      c.scale(rand() < 0.5 ? -1 : 1, 1);
      c.strokeStyle = '#0a1929';
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(0, 0);
      c.quadraticCurveTo(0, -h, 40, -h);
      c.stroke();
      for (i = 1; i < 12; i++) {
        var t = i / 12;
        var sx = 40 * t * t, sy = -h * t * (2 - t);
        leaf(sx, sy, -19 + 33 * t, -15, 3, '#0a1929');
        leaf(sx, sy, 17, 15 * t - 9, 2.8, '#0a1929');
      }
      c.restore();
    }
    // A swept, forked branch for each flock, with trailing seed pods.
    if (perch != null) {
      c.translate(perch, 0);
      c.fillStyle = '#091524';
      c.beginPath();
      c.moveTo(-92, 0);
      c.bezierCurveTo(-26, -12, -83, -65, -116, -105);
      c.quadraticCurveTo(-72, -82, -58, -49);
      c.quadraticCurveTo(-17, -83, 108, -67);
      c.bezierCurveTo(-2, -67, -55, -56, -48, 0);
      c.fill();
      for (i = 0; i < 34; i++) {
        var u = rand(), side = i % 2 ? 1 : -1;
        leaf(-109 + 47 * u, -99 + 55 * u, side * (13 + rand() * 20),
          -10 - rand() * 26, 7, i % 3 ? '#0c1d2d' : '#1c3743');
      }
      for (i = 0; i < 6; i++) {
        var px = 6 + i * 15, length = 7 + rand() * 23;
        leaf(px, -67, -2, length, 1.7, '#0b192a');
        leaf(px - 2, -67 + length, 1, 7, 3.5, '#79b4ac');
      }
    }
    return tile;
  }

  Renderer.prototype._drawUnderstory = function (ctx, platforms, off) {
    ctx.save();
    ctx.globalAlpha = 0.82;
    for (var i = 0; i < platforms.length; i++) {
      var p = platforms[i];
      if (p.crumble || p.w < 100 || (p.x + p.w) * off.zoom + off.x < 0 ||
          p.x * off.zoom + off.x > this.width || p.y * off.zoom + off.y < 0 ||
          (p.y - 155) * off.zoom + off.y > this.height) {
        var ev = this._platformCache.entries[i];
        if (ev && ev.understory && Math.abs(p.x + p.w * 0.5 - (this._camWorldX || 0)) > 4200) ev.understory = null;
        continue;
      }
      var e = this._platformCache.entries[i];
      if (!e.understory) e.understory = paintUnderstory(p, e.perch);
      ctx.drawImage(e.understory, p.x, p.y - e.understory.height);
    }
    ctx.restore();
  };

  // Silky strands in the intermediate parallax plane sway independently.
  Renderer.prototype._drawCanopy = function (ctx, off, fire) {
    var step = 304, offset = off.x * 0.46;
    ctx.save();
    for (var i = Math.floor(-offset / step); i * step + offset < this.width + step; i++) {
      var phase = i * 17.13;
      var x = i * step + offset + 55 * Math.sin(phase);
      var length = Math.min(310, this.height * 0.37) * (0.67 + 0.3 * Math.cos(phase)) +
        Math.sin(off.y * 0.002 + phase) * 28;
      for (var k = 0; k < 3; k++) {
        var h = length * (1 - k * 0.23);
        var sway = Math.sin(this._realTime * 0.76 + phase + k) * 8;
        ctx.save();
        ctx.translate(x + k * 19, 0);
        ctx.strokeStyle = '#0a1624b5';
        ctx.lineWidth = 2.2 - k * 0.5;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(-20, h * 0.5, sway, h);
        ctx.stroke();
        for (var j = 1; j < 13; j++) {
          var t = j / 13;
          var px = -40 * t * (1 - t) + sway * t * t, y = h * t;
          var dx = (j % 2 ? 1 : -1) * (17 - t * 11);
          ctx.fillStyle = j % 3 ? '#0b1929cc' : '#183443bb';
          ctx.beginPath();
          ctx.moveTo(px, y);
          ctx.quadraticCurveTo(px + dx, y, px + dx, y + 22 - 11 * t);
          ctx.quadraticCurveTo(px, y + 12, px, y);
          ctx.fill();
        }
        ctx.fillStyle = fire > 0.5 ? '#ffc18699' : '#8cefd699';
        ctx.beginPath();
        ctx.ellipse(sway, h, 1.7, 3.6, -0.18, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  };

  // Three silhouettes: fork-tailed swallows, crested songbirds and pale longwings.
  Renderer.prototype._drawBirds = function (ctx, off, lowEffects) {
    var time = this._realTime;
    ctx.save();
    for (var i = 0; i < this._birds.length; i++) {
      var b = this._birds[i];
      if (b.age > 3.5 || (lowEffects && b.index > 1)) continue;
      var t = Math.max(0, b.age - b.index * 0.082);
      var lift = 1 - Math.exp(-t * 5);
      var x = b.x + b.dir * (t * b.speed + lift * 34);
      var y = b.y - lift * (76 + b.phase * 9) - t * (62 + b.index * 18) +
        lift * 13 * Math.sin(4 * t + b.phase);
      var sx = x * off.zoom + off.x, sy = y * off.zoom + off.y;
      if (sx < -48 || sx > this.width + 48 || sy < -50 || sy > this.height + 50) continue;
      var flap = Math.sin(t * (b.type === 2 ? 19 : 27) + b.phase);
      var size = b.size * (1 - 0.36 * lift);
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(b.dir * size, size);
      ctx.rotate(t ? -0.85 + lift * 0.71 : 0.055 * Math.sin(time * 3 + b.phase));
      ctx.globalAlpha = 1 - Math.min(1, t / 3.5);
      ctx.fillStyle = b.type === 2 ? '#b3cbd3' : '#0a1325';
      ctx.beginPath();
      ctx.ellipse(0, 0, 8, t ? 3.8 : 5.7, -0.24, 0, Math.PI * 2);
      ctx.moveTo(10, -5);
      ctx.arc(5, -5, 4.4, 0, Math.PI * 2);
      ctx.moveTo(8, -6); ctx.lineTo(14, -4); ctx.lineTo(7, -3);
      if (b.type === 1) {
        ctx.moveTo(8, -8); ctx.lineTo(-2, -14); ctx.lineTo(3, -6);
      }
      ctx.moveTo(-4, -2); ctx.lineTo(-19, 1);
      ctx.lineTo(b.type === 0 ? -9 : -18, 4);
      ctx.lineTo(-20, b.type === 0 ? 10 : 6); ctx.lineTo(-3, 3);
      ctx.fill();
      for (var side = 0; side < 2; side++) {
        var wing = t ? -(b.type === 2 ? 29 : 21) * (flap + 0.22 - side * 0.22) : 3;
        var tip = t ? -13 - side * 8 : -10;
        ctx.fillStyle = b.type === 2 ? (side ? '#7692aa' : '#d2e7ed') : (side ? '#233951' : '#0a1429');
        ctx.beginPath();
        ctx.moveTo(4, -2);
        ctx.quadraticCurveTo(-1, wing * 0.82 - 5, tip, wing);
        ctx.lineTo(tip + 6, wing * 0.55);
        ctx.lineTo(tip + 1, wing * 0.73 + 2);
        ctx.quadraticCurveTo(-6, 5, 4, 1);
        ctx.fill();
      }
      ctx.fillStyle = b.type === 2 ? '#152238' : '#c2fff4';
      ctx.fillRect(6, -6, 1.6, 1.6);
      ctx.restore();
    }
    ctx.restore();
  };

  Renderer.prototype._drawGrass = function (ctx, off) {
    var left = -off.x / off.zoom - 45, right = (this.width - off.x) / off.zoom + 45;
    var i;
    var fbG = this._themeFireBlend || 0;
    ctx.lineCap = 'round';

    var gBaseCol = fbG <= 0.01 ? '#0d2e33' : fbG >= 0.99 ? '#2c1510' : lerpRgb([13, 46, 51], [44, 21, 16], fbG);
    var gMidGlow = fbG <= 0.01 ? '#1f7070' : fbG >= 0.99 ? '#8a3e18' : lerpRgb([31, 112, 112], [138, 62, 24], fbG);
    var gMidSoft = fbG <= 0.01 ? '#164c50' : fbG >= 0.99 ? '#582814' : lerpRgb([22, 76, 80], [88, 40, 20], fbG);
    var gTipGlow = fbG <= 0.01 ? 'rgba(128, 245, 235, 0.82)'
      : 'rgba(' + Math.round(lerp(128, 255, fbG)) + ',' + Math.round(lerp(245, 184, fbG)) + ',' + Math.round(lerp(235, 82, fbG)) + ', 0.84)';
    var gTipSoft = fbG <= 0.01 ? 'rgba(65, 165, 162, 0.72)'
      : 'rgba(' + Math.round(lerp(65, 196, fbG)) + ',' + Math.round(lerp(165, 96, fbG)) + ',' + Math.round(lerp(162, 42, fbG)) + ', 0.74)';

    // Clustered natural fern/grass blades (teal in Wind -> warm sun-scorched amber tips in Fire)
    for (i = 0; i < this._grass.length; i++) {
      var g = this._grass[i];
      if (g.x < left || g.x > right) continue;
      var grow = 1 - clamp((g.regrow - this._realTime) / 1.5, 0, 1);
      var h = 3 + (g.h - 3) * grow;
      var tipX = g.x + Math.sin(g.angle) * h;
      var tipY = g.y - Math.cos(g.angle) * h;
      var mid = g.x + Math.sin(g.angle * 0.45) * h * 0.55;
      ctx.fillStyle = grow < 0.1 ? gBaseCol : g.glow ? gMidGlow : gMidSoft;
      ctx.beginPath();
      ctx.moveTo(g.x - g.width * 0.5, g.y + 1);
      ctx.quadraticCurveTo(mid - g.width, g.y - h * 0.67, tipX, tipY);
      ctx.quadraticCurveTo(mid + g.width, g.y - h * 0.46, g.x + g.width * 0.5, g.y + 1);
      ctx.fill();
      if (grow > 0.3 && g.phase > 3.5) {
        ctx.strokeStyle = g.glow ? gTipGlow : gTipSoft;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(lerp(tipX, mid, 0.42), lerp(tipY, g.y, 0.21));
        ctx.stroke();
      }
    }

    // Tiny bioluminescent cave mushrooms / buds
    for (i = 0; i < this._mushrooms.length; i++) {
      var m = this._mushrooms[i];
      if (m.x < left || m.x > right) continue;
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
    var fbD = this._themeFireBlend || 0;
    var drR = Math.round(lerp(135, 255, fbD)), drG = Math.round(lerp(248, 166, fbD)), drB = Math.round(lerp(255, 64, fbD));
    var dripCol = 'rgba(' + drR + ',' + drG + ',' + drB + ', 0.74)';
    for (i = 0; i < this._drips.length; i++) {
      var dr = this._drips[i];
      if (!dr.active || dr.x < this._viewMinX || dr.x > this._viewMaxX) continue;
      ctx.fillStyle = dripCol;
      ctx.beginPath();
      ctx.ellipse(dr.x, dr.y, 1.6, 3.8, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    var rpR = Math.round(lerp(115, 255, fbD)), rpG = Math.round(lerp(248, 148, fbD)), rpB = Math.round(lerp(250, 48, fbD));
    for (i = 0; i < this._ripples.length; i++) {
      var rp = this._ripples[i];
      var t = rp.life / rp.dur;
      var rx = 4 + t * 18;
      var ry = 1.5 + t * 4;
      ctx.strokeStyle = 'rgba(' + rpR + ',' + rpG + ',' + rpB + ',' + ((1 - t) * 0.56).toFixed(3) + ')';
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
      if (orb.homeX < this._viewMinX - 120 || orb.homeX > this._viewMaxX + 120) continue;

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
    var fbDust = this._themeFireBlend || 0;
    for (i = 0; i < this._anim.footSparks.length; i++) {
      var fs = this._anim.footSparks[i];
      var ft = fs.life / fs.dur;
      var fsFire = fs.fire !== undefined ? fs.fire : fbDust > 0.5;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - ft) * 0.68;
      ctx.strokeStyle = fsFire ? '#ffab3c' : '#9efffa';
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
        ctx.ellipse(d.x, d.y, d.clipping ? d.size : 4, 1.5, d.life * 11, 0, Math.PI * 2);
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

    // Sparks / dust dots / translucent bubbles
    for (i = 0; i < particles.dots.length; i++) {
      var d = particles.dots[i];
      var dtPct = 1 - d.life / d.duration;
      ctx.save();
      if (d.bubble) {
        var prog = d.life / d.duration;
        var br = d.size * (0.72 + prog * (0.45 + (d.grow || 0.25)));
        var bAlpha = prog < 0.72 ? 0.88 : Math.max(0, (1 - prog) / 0.28) * 0.88;
        ctx.globalAlpha = bAlpha;
        ctx.fillStyle = 'rgba(180, 252, 255, 0.14)';
        ctx.beginPath();
        ctx.arc(d.x, d.y, br, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = d.color || '#7cfaff';
        ctx.lineWidth = Math.max(0.85, 1.35 * (1 - prog * 0.35));
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.arc(d.x, d.y, br * 0.76, -Math.PI * 0.85, -Math.PI * 0.42);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.beginPath();
        ctx.arc(d.x - br * 0.32, d.y - br * 0.32, Math.max(0.7, br * 0.2), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        continue;
      }
      ctx.globalAlpha = Math.max(0, dtPct);
      ctx.fillStyle = d.color;
      ctx.beginPath();
      if (d.streak) {
        ctx.translate(d.x, d.y);
        ctx.rotate(Math.atan2(d.vy, d.vx));
        ctx.moveTo(3, 0);
        ctx.lineTo(0, -d.size);
        ctx.lineTo(-Math.hypot(d.vx, d.vy) * 0.058, 0);
        ctx.lineTo(0, d.size * 0.5);
      } else {
        ctx.arc(d.x, d.y, d.size * 0.6, 0, Math.PI * 2);
      }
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
    var cy = this.width < 600 ? 177 : 74;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = '#000';
    ctx.shadowBlur = 6;
    ctx.fillStyle = '#c5b8aa';
    ctx.font = '12px "Courier New", monospace';
    ctx.fillText(this._bannerSub.toLocaleUpperCase('tr'), cx, cy - 23);
    ctx.fillStyle = '#d8d4cc';
    ctx.font = '22px Georgia, serif';
    ctx.fillText(this._bannerName, cx, cy - 1);

    ctx.restore();
  };

  Renderer.prototype._drawSpores = function (ctx, cam) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var wrapW = this.width + 220;
    var wrapH = this.height + 160;
    var bw = this._biomeWeights;
    var fb = this._themeFireBlend || 0;
    // Biome-driven ambient particle color -> transitions into rising glowing embers & warm ash flakes in Fire Theme!
    var basePr = 95 * bw[0] + 150 * bw[1] + 255 * bw[2] + 255 * bw[3];
    var basePg = 248 * bw[0] + 185 * bw[1] + 135 * bw[2] + 222 * bw[3];
    var basePb = 240 * bw[0] + 255 * bw[1] + 68 * bw[2] + 128 * bw[3];
    var pr = Math.round(lerp(basePr, 255, fb));
    var pg = Math.round(lerp(basePg, 118, fb));
    var pb = Math.round(lerp(basePb, 26, fb));

    for (var i = 0; i < this._spores.length; i++) {
      var s = this._spores[i];
      var windVert = bw[3] > 0.5 ? -s.driftY * 0.8 : s.driftY * (1 + bw[2] * 1.4);
      var fireVert = s.driftY * (2.6 + (i % 3) * 0.55); // s.driftY is negative (-6..-20), so embers rise upward!
      var vertDir = lerp(windVert, fireVert, fb);
      var swayX = fb * Math.sin(this._realTime * 2.2 + s.phase) * 14;
      var sx = (((s.x + this._realTime * s.driftX + swayX - cam.x * s.depth * 0.42) % wrapW) + wrapW) % wrapW - 110;
      var sy = (((s.y + this._realTime * vertDir - cam.y * s.depth * 0.25) % wrapH) + wrapH) % wrapH - 80;

      var pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(this._realTime * (s.pulseSpeed + fb * 2.4) + s.phase));
      var isAshFlake = fb > 0.35 && (i % 4 === 0);
      var r = s.size * (isAshFlake ? (1.6 + pulse * 0.8) : (2.4 + pulse * 1.4));

      var g = ctx.createRadialGradient(sx, sy, 0.3, sx, sy, r);
      if (isAshFlake) {
        // Warm glowing ash cinder flake
        g.addColorStop(0, 'rgba(255, 208, 142, ' + (pulse * 0.65 * fb).toFixed(3) + ')');
        g.addColorStop(0.55, 'rgba(195, 86, 36, ' + (pulse * 0.32 * fb).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(120, 38, 14, 0)');
      } else {
        g.addColorStop(0, fb > 0.5
          ? 'rgba(255, 246, 195, ' + (pulse * 0.88).toFixed(3) + ')'
          : 'rgba(255, 252, 245, ' + (pulse * 0.75).toFixed(3) + ')');
        g.addColorStop(0.42, 'rgba(' + pr + ',' + pg + ',' + pb + ',' + (pulse * (0.34 + fb * 0.16)).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(' + pr + ',' + pg + ',' + pb + ', 0)');
      }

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
    var fb = this._themeFireBlend || 0;
    var slR = Math.round(lerp(170, 255, fb)), slG = Math.round(lerp(255, 176, fb)), slB = Math.round(lerp(252, 72, fb));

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

      ctx.strokeStyle = 'rgba(' + slR + ',' + slG + ',' + slB + ',' + (sl.alpha * intensity * 0.58).toFixed(3) + ')';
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
    var fb = (this._themeFireBlend || 0) * (1 - this._bashBlend);
    var edgeAlpha = 0.16 + fb * 0.06 + this._bashBlend * 0.60;
    var vr = Math.round(lerp(2, 26, fb)), vg = Math.round(lerp(6, 7, fb)), vb = Math.round(lerp(15, 5, fb));
    var mr = Math.round(lerp(4, 38, fb)), mg = Math.round(lerp(10, 12, fb)), mb = Math.round(lerp(22, 7, fb));

    var vGrad = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.5,
      innerR,
      this.width * 0.5,
      this.height * 0.5,
      maxR
    );
    vGrad.addColorStop(0, 'rgba(' + mr + ',' + mg + ',' + mb + ', 0)');
    vGrad.addColorStop(
      0.72,
      this._bashBlend > 0.01
        ? 'rgba(5, 18, 34, ' + (0.05 + this._bashBlend * 0.45).toFixed(3) + ')'
        : 'rgba(' + mr + ',' + mg + ',' + mb + ',' + (0.05 + fb * 0.035).toFixed(3) + ')'
    );
    vGrad.addColorStop(1, 'rgba(' + vr + ',' + vg + ',' + vb + ',' + edgeAlpha.toFixed(3) + ')');

    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, this.width, this.height);
  };

  Renderer.prototype._drawElementCores = function (ctx, cores, player, time, lowEffects) {
    if (!cores || !cores.length) return;
    for (var i = 0; i < cores.length; i++) {
      var core = cores[i];
      var isFire = core.element === 'fire';
      var bob = Math.sin(time * 3.0 + core.phase) * 5;
      var cx = core.x;
      var cy = core.y + bob;
      var ready = core.state === 'ready';
      var alreadyActive = player && player.element === core.element;
      var alpha = !ready ? 0.25 : alreadyActive ? 0.55 : 1.0;

      ctx.save();
      ctx.globalAlpha = alpha;
      // Outer glowing aura (lighter, zero shadowBlur)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      var gR = isFire ? 48 : 42;
      var grad = ctx.createRadialGradient(cx, cy, 3, cx, cy, gR);
      if (isFire) {
        grad.addColorStop(0, 'rgba(255, 246, 210, 0.72)');
        grad.addColorStop(0.42, 'rgba(255, 118, 28, 0.42)');
        grad.addColorStop(1, 'rgba(255, 50, 12, 0)');
      } else {
        grad.addColorStop(0, 'rgba(235, 255, 255, 0.68)');
        grad.addColorStop(0.42, 'rgba(85, 238, 250, 0.36)');
        grad.addColorStop(1, 'rgba(50, 210, 235, 0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, gR, 0, Math.PI * 2);
      ctx.fill();

      // Dual tilted spinning orbital energy rings
      for (var r = 0; r < 2; r++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(time * (r === 0 ? 1.8 : -2.3) + core.phase + r * 1.1);
        ctx.scale(1, 0.45);
        ctx.strokeStyle = isFire ? (r === 0 ? '#ff9d3b' : '#fff0b8') : (r === 0 ? '#7cfaff' : '#ffffff');
        ctx.lineWidth = 1.9;
        ctx.beginPath();
        ctx.arc(0, 0, 22 + r * 4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();

      // Central flame / wind core jewel
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = isFire ? '#ff6a1a' : '#58e8f5';
      ctx.beginPath();
      if (isFire) {
        ctx.moveTo(0, -16);
        ctx.quadraticCurveTo(14, -2, 0, 14);
        ctx.quadraticCurveTo(-14, -2, 0, -16);
      } else {
        ctx.moveTo(0, -14);
        ctx.lineTo(12, 0);
        ctx.lineTo(0, 14);
        ctx.lineTo(-12, 0);
      }
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = isFire ? '#fff6d6' : '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 1, 6.2 + Math.sin(time * 6 + core.phase) * 0.8, 0, Math.PI * 2);
      ctx.fill();

      // Orbiting ember / wind sparks
      if (ready && !lowEffects) {
        for (var s = 0; s < 4; s++) {
          var sa = time * 3.4 + s * (Math.PI * 0.5) + core.phase;
          var sr = 18 + Math.sin(time * 5 + s) * 4;
          ctx.fillStyle = isFire ? '#ffd166' : '#c2ffff';
          ctx.beginPath();
          ctx.arc(Math.cos(sa) * sr, Math.sin(sa) * sr, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
      ctx.restore();
    }
  };

  // Naruto Katon: Gokakyu rotating giant fireball (zero shadowBlur, lighter flame layers)
  Renderer.prototype._drawPlayerShots = function (ctx, shots, time, lowEffects) {
    if (!shots || !shots.length) return;
    for (var i = 0; i < shots.length; i++) {
      var fb = shots[i];
      var r = fb.radius;
      var fadeIn = Math.min(1, fb.life / 0.045);
      var scale = 0.65 + 0.35 * fadeIn + Math.sin(time * 28 + i) * 0.04;
      var rr = r * scale;

      ctx.save();
      ctx.translate(fb.x, fb.y);
      ctx.rotate(fb.angle);
      ctx.globalCompositeOperation = 'lighter';

      // 1. Streaming tapered Katon flame tail behind the fireball
      var tailLen = 78 * scale;
      ctx.fillStyle = 'rgba(255, 62, 16, 0.34)';
      ctx.beginPath();
      ctx.moveTo(rr * 0.3, -rr * 0.95);
      ctx.quadraticCurveTo(-tailLen * 0.45, -rr * 0.45, -tailLen, 0);
      ctx.quadraticCurveTo(-tailLen * 0.45, rr * 0.45, rr * 0.3, rr * 0.95);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 168, 42, 0.50)';
      ctx.beginPath();
      ctx.moveTo(rr * 0.2, -rr * 0.58);
      ctx.quadraticCurveTo(-tailLen * 0.36, -rr * 0.24, -tailLen * 0.72, 0);
      ctx.quadraticCurveTo(-tailLen * 0.36, rr * 0.24, rr * 0.2, rr * 0.58);
      ctx.closePath();
      ctx.fill();

      // 2. Outer crimson-orange corona halo
      var corona = ctx.createRadialGradient(0, 0, rr * 0.25, 0, 0, rr * 1.95);
      corona.addColorStop(0, 'rgba(255, 240, 185, 0.78)');
      corona.addColorStop(0.45, 'rgba(255, 118, 22, 0.52)');
      corona.addColorStop(1, 'rgba(255, 42, 8, 0)');
      ctx.fillStyle = corona;
      ctx.beginPath();
      ctx.arc(0, 0, rr * 1.95, 0, Math.PI * 2);
      ctx.fill();

      // 3. Swirling multi-lobed flame shell rotating rapidly
      var lobes = lowEffects ? 6 : 10;
      ctx.save();
      ctx.rotate(fb.spin);
      ctx.fillStyle = '#FF5C18';
      ctx.beginPath();
      for (var l = 0; l < lobes; l++) {
        var a0 = (l / lobes) * Math.PI * 2;
        var aMid = ((l + 0.5) / lobes) * Math.PI * 2;
        var rOut = rr * (1.16 + 0.14 * Math.sin(l * 2.3 + fb.spin * 1.7));
        var rIn = rr * 0.84;
        if (l === 0) ctx.moveTo(Math.cos(a0) * rIn, Math.sin(a0) * rIn);
        else ctx.lineTo(Math.cos(a0) * rIn, Math.sin(a0) * rIn);
        ctx.quadraticCurveTo(
          Math.cos(aMid) * rOut, Math.sin(aMid) * rOut,
          Math.cos(((l + 1) / lobes) * Math.PI * 2) * rIn,
          Math.sin(((l + 1) / lobes) * Math.PI * 2) * rIn
        );
      }
      ctx.closePath();
      ctx.fill();

      // Mid molten-orange rotating shell
      ctx.rotate(-fb.spin * 1.4);
      ctx.fillStyle = '#FF9C2A';
      ctx.beginPath();
      ctx.arc(0, 0, rr * 0.82, 0, Math.PI * 2);
      ctx.fill();

      // Blazing white-gold searing core
      ctx.fillStyle = '#FFF6D6';
      ctx.beginPath();
      ctx.arc(rr * 0.08, 0, rr * 0.50, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.restore();
    }
  };

  Renderer.prototype._drawWeather = function (ctx, state) {
    var zone = state.level.getBiomeIndex(state.player.x);
    var pal = state.level.getPaletteIndex ? state.level.getPaletteIndex(state.player.x) : (zone % 4);
    var isFire = state.player.element === 'fire';
    var tint = isFire ? '#ff7c24' : (['#8affc8', '#5acbff', '#ccaaff', '#ffe394'][pal] || '#8affc8');
    var time = this._realTime;
    ctx.save();
    ctx.fillStyle = tint;
    ctx.globalAlpha = isFire ? 0.055 : 0.045;
    ctx.fillRect(0, 0, this.width, this.height);
    for (var i = 0; i < 54; i++) {
      var speed = isFire ? -68 : ([15, 58, -48, 24][pal] || 20);
      var x = (i * 173 + Math.sin(time + i) * 25 - state.camera.x * 0.18) % this.width;
      var y = (i * 91 + time * speed - state.camera.y * 0.2) % this.height;
      ctx.save();
      ctx.translate((x + this.width) % this.width, (y + this.height) % this.height);
      ctx.globalAlpha = (isFire ? 0.24 : 0.16) + 0.16 * Math.sin(i + time * 2.5);
      ctx.rotate(pal === 1 && !isFire ? 0.14 : time * 0.6 + i);
      if (isFire || pal === 2) {
        ctx.fillStyle = i % 3 === 0 ? '#fff2b0' : i % 2 ? '#ff8a2b' : '#ff4818';
        ctx.beginPath();
        ctx.arc(0, 0, 1.4 + (i % 3) * 0.7, 0, Math.PI * 2);
        ctx.fill();
      } else if (pal === 1) ctx.fillRect(0, 0, 1, 14);
      else if (pal === 3 || pal === 0) {
        ctx.beginPath();
        ctx.ellipse(0, 0, pal === 3 ? 6 : 3, 1.6, 0, 0, Math.PI * 2);
        ctx.fill();
      } else ctx.fillRect(0, 0, 2, 4);
      ctx.restore();
    }
    ctx.restore();
  };

  // Local silhouettes face right. Only visual joints move relative to the collision body.
  var shell = new Path2D('M-21 5 Q-14 1 -16 -11 L-11 -8 Q-5 -18 7 -10 Q14 -6 14 5 Q-4 12 -21 5Z');
  var carapace = new Path2D('M-19 3 Q-11 -2 -12 -12 Q-6 -7 1 -11 Q-4 -6 -3 3 Q-12 1 -19 3Z');
  var facePlate = new Path2D('M2 4 Q1 -5 9 -10 L12 -15 L13 -8 Q21 -6 18 4 L14 10 L12 5 L8 9Z');
  var feeler = new Path2D('M8 -7 Q14 -21 23 -16 Q14 -19 10 -6Z');
  var mothWing = new Path2D('M3 0 C9 -15 22 -13 29 -21 Q28 -7 22 -3 L26 -3 Q20 7 7 5Z');
  var wingMark = new Path2D('M6 1 Q15 -10 25 -15 Q20 -6 6 1 M9 2 Q18 -4 22 -3 Q17 1 9 2');
  var mantle = new Path2D('M2 0 Q19 -4 21 12 L15 8 Q17 18 22 22 Q8 20 5 12 L5 22 Q-1 13 2 0Z');
  var mask = new Path2D('M-11 -13 Q-3 -6 0 -11 Q3 -6 11 -13 L9 -1 Q9 5 4 6 L0 13 L-4 6 Q-9 5 -9 -1Z');
  var horn = new Path2D('M5 -5 C15 -13 10 -19 20 -27 Q16 -19 18 -16 L24 -19 Q22 -12 16 -11 L9 -2Z');
  var crown = new Path2D('M0 -9 L-5 -17 L-2 -16 L0 -26 L2 -16 L5 -17Z');
  var visor = new Path2D('M-9 -5 Q-5 -1 0 -2 Q5 -1 9 -5 L6 2 L0 5 L-6 2Z');
  var emberEye = new Path2D('M1 1 Q3 -2 7 -2 Q6 2 1 1Z');
  var hornRidge = new Path2D('M7 -6 Q14 -10 15 -18 L14 -12 L19 -15Z');
  var fold = new Path2D('M5 3 Q10 5 16 16 L10 11 L10 16 Q7 11 5 3Z');
  var brow = new Path2D('M-3 -9 L0 -5 L3 -9 L0 -12Z');
  var wingVein = new Path2D('M-15 1 Q-10 -1 -8 -7 Q-8 -2 -15 1 M-9 0 L-5 -7 L-6 -1Z');

  function drawCavernEnemy(ctx, e, flash) {
    var t = e.phase, walker = e.kind === 'walker', wing = e.kind === 'wing';
    var king = e.kind === 'boss', guard = king || e.kind === 'miniboss';
    var charge = e.warning ? 1 - e.warning / 0.65 : 0;
    var rage = guard && e.hp <= Math.ceil(e.maxHp / 2);
    var breath = Math.sin(t * 3.9);
    var ink = '#09101e', rim = rage ? '#ff936b' : '#7caaa8';
    var bone = ctx.createLinearGradient(-7, -11, 7, 10);
    bone.addColorStop(0, king ? '#fff5ca' : '#e8f9e9');
    bone.addColorStop(0.54, king ? '#ffcb82' : wing ? '#a1d7d8' : '#a1bcb4');
    bone.addColorStop(1, king ? '#a85a45' : '#476279');
    var hot = e.warning ? '#fff9ad' : rage ? '#ff553a' : '#ff914d';
    ctx.save();
    ctx.lineJoin = ctx.lineCap = 'round';
    if (flash) ctx.filter = 'brightness(0) invert(1)';
    if (walker) {
      var stride = Math.cos(t * 1.6);
      var step = e.x * 0.23;
      ctx.scale(stride < 0 ? -1 : 1, 1);
      for (var leg = 0; leg < 4; leg++) {
        var hip = leg * 6 - 11, cycle = step + leg * Math.PI;
        var foot = hip + Math.sin(cycle) * 4;
        ctx.beginPath();
        ctx.moveTo(hip, 2);
        ctx.lineTo(hip - 5, 9);
        ctx.lineTo(foot, 16 - Math.max(0, Math.cos(cycle) * stride) * 4);
        ctx.strokeStyle = ink;
        ctx.lineWidth = 4.5;
        ctx.stroke();
        ctx.strokeStyle = '#809c91';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.translate(0, 0.9 * Math.sin(step * 2) + 0.6 * breath);
      paintPart(ctx, shell, '#233548', rim, 1.6);
      paintPart(ctx, carapace, '#487367', ink, 1.5);
      paintPart(ctx, wingVein, '#96c3a5');
      ctx.save();
      ctx.translate(-3, -7);
      ctx.rotate(Math.sin(4 * t) * 0.14);
      paintPart(ctx, thornLeaf, '#407b67', ink, 2);
      paintPart(ctx, leafVein, '#9cb789');
      ctx.restore();
      paintPart(ctx, feeler, '#9ac2bd');
      paintPart(ctx, facePlate, bone, ink, 2.6);
      ctx.translate(8, 0);
      ctx.scale(1.35, 1.55);
    } else {
      var beat = Math.sin(t * 18);
      var lift = Math.cos(t * 3) * 0.13;
      if (guard) ctx.scale(e.radius / 17, e.radius / 17);
      if (wing) ctx.rotate(lift);
      for (var side = -1; side <= 1; side += 2) {
        ctx.save();
        ctx.scale(side, 1);
        ctx.rotate(0.08 * breath - charge * 0.32);
        ctx.scale(wing ? 0.63 : 1, wing ? 0.83 : 1);
        paintPart(ctx, mantle, king ? '#533047' : '#253452', rim, 1.3);
        paintPart(ctx, fold, king ? '#9c5161' : '#395c71');
        if (wing) {
          ctx.scale(1.58, 1.2);
          ctx.rotate(0.38 * beat - 0.32 * charge);
          ctx.scale(1, 0.74 + 0.48 * beat);
          paintPart(ctx, mothWing, '#3c6980', '#a0ddd3', 1.8);
          paintPart(ctx, wingMark, '#94dad1');
          ctx.translate(19, -6);
          paintPart(ctx, emberEye, hot, ink, 2);
        } else {
          paintPart(ctx, horn, king ? '#ba814e' : '#577574', ink, 2.3);
          paintPart(ctx, hornRidge, king ? '#ffcf87' : '#a1d2c2');
        }
        ctx.restore();
      }
      if (king) paintPart(ctx, crown, hot, ink, 2);
      ctx.translate(0, breath * 1.1 - charge * 2);
      ctx.scale(wing ? 0.86 : 1, 1);
      paintPart(ctx, mask, bone, ink, 2.8);
      if (guard) paintPart(ctx, brow, hot, ink, 1.4);
      paintPart(ctx, visor, '#18132a');
    }
    var blink = (t + e.home.x * 0.013) % 3.6;
    ctx.scale(1, !e.warning && blink < 0.12 ? 0.18 + Math.abs(blink - 0.06) * 13 : 1 + charge);
    ctx.shadowColor = '#ff481e';
    ctx.shadowBlur = e.warning ? 10 : 4;
    paintPart(ctx, emberEye, hot, '#54202a', 1.3);
    if (!walker) {
      ctx.scale(-1, 1);
      paintPart(ctx, emberEye, hot, '#54202a', 1.3);
    }
    ctx.restore();
  }

  Renderer.prototype._drawEnemies = function (ctx, level) {
    var minX = this._viewMinX;
    var maxX = this._viewMaxX;
    ctx.save();
    level.secrets.forEach(function (secret) {
      if (secret.found || secret.x < minX || secret.x > maxX) return;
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
    var now = performance.now();
    level.enemies.forEach(function (enemy) {
      // Real time keeps the flash short even while simulation is in hitstop.
      var age = enemy.struckAt === undefined ? Infinity : now - enemy.struckAt;
      var flash = age < 33;
      if ((!enemy.hp && !flash) || enemy.x < minX - 120 || enemy.x > maxX + 120) return;
      var kick = Math.max(0, 1 - age / 120);
      kick *= kick * (enemy.kind === 'boss' || enemy.kind === 'miniboss' ? 6 : 10);
      ctx.save();
      ctx.translate(enemy.x + (enemy.kickX || 0) * kick, enemy.y + (enemy.kickY || 0) * kick);
      var r = enemy.radius;
      if (enemy.warning) {
        var warnHalf = Math.ceil((enemy.maxHp || 12) * 0.5);
        ctx.save();
        ctx.rotate(enemy.aim);
        ctx.fillStyle = 'rgba(255,103,81,' + (0.78 - enemy.warning) + ')';
        ctx.fillRect(0, -1, 370, 2);
        if ((enemy.kind === 'boss' || enemy.kind === 'miniboss') && enemy.hp <= warnHalf) {
          ctx.rotate(-0.35);
          ctx.fillRect(0, -1, 370, 2);
          ctx.rotate(0.7);
          ctx.fillRect(0, -1, 370, 2);
        }
        ctx.restore();
      }
      if (enemy.kind === 'emberDummy') {
        // Armored volcanic Ember Training Dummy with clear floating HP bar
        ctx.fillStyle = flash ? '#ffffff' : '#321a1a';
        ctx.strokeStyle = flash ? '#fff6d6' : '#ff8a2b';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = flash ? '#ffffff' : '#ff6b1a';
        ctx.beginPath();
        ctx.moveTo(0, -10);
        ctx.lineTo(8, 0);
        ctx.lineTo(0, 10);
        ctx.lineTo(-8, 0);
        ctx.closePath();
        ctx.fill();

        // Floating HP bar + exact HP readout for testing fire vs wind damage
        var barW = 54;
        var ratio = Math.max(0, enemy.hp / (enemy.maxHp || 10));
        ctx.fillStyle = 'rgba(15, 10, 16, 0.8)';
        ctx.fillRect(-barW * 0.5, -r - 18, barW, 6);
        ctx.fillStyle = '#ff8a2b';
        ctx.fillRect(-barW * 0.5 + 1, -r - 17, (barW - 2) * ratio, 4);
        ctx.font = '600 10px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffe5b0';
        ctx.fillText(enemy.hp + '/' + (enemy.maxHp || 10), 0, -r - 22);
        ctx.restore();
        return;
      }
      drawCavernEnemy(ctx, enemy, flash);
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
    if (player.attackActive) return;
    var fb = this._themeFireBlend || 0;
    var center = player.getCenter();
    var pulse = 1 + Math.sin(this._realTime * 5.2) * 0.05 * fb;
    var x = center.x, y = center.y, radius = lerp(92, 118, fb) * pulse;
    var light = ctx.createRadialGradient(x, y, 0, x, y, radius);
    var c0r = Math.round(lerp(57, 255, fb)), c0g = Math.round(lerp(238, 192, fb)), c0b = Math.round(lerp(222, 86, fb));
    var c1r = Math.round(lerp(57, 255, fb)), c1g = Math.round(lerp(238, 96, fb)), c1b = Math.round(lerp(222, 22, fb));
    light.addColorStop(0, 'rgba(' + c0r + ',' + c0g + ',' + c0b + ',' + lerp(0.21, 0.29, fb).toFixed(3) + ')');
    light.addColorStop(0.52, 'rgba(' + c1r + ',' + c1g + ',' + c1b + ',' + lerp(0.09, 0.14, fb).toFixed(3) + ')');
    light.addColorStop(1, 'rgba(' + c1r + ',' + c1g + ',' + c1b + ',0)');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = light;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    ctx.restore();
  };

  Renderer.prototype._drawHud = function (ctx, state) {
    if (state.mode !== 'playing') return;
    var p = state.player;
    var fire = p.element === 'fire';
    var cfg = window.Game.Config;
    // No persistent HP. Read the active movement resource without changing simulation.
    var spirit = fire ? p.flightFuel / cfg.FIRE_FLIGHT_MAX :
      p.dashAvailable ? 1 - p.dashCooldown / cfg.DASH_COOLDOWN : 0;
    spirit = clamp(spirit, 0, 1);
    var danger = spirit < 0.25;
    var pulse = state.lowEffects ? 0 : Math.pow(Math.max(0, Math.sin(state.time * 8)), 6);
    ctx.save();
    if (danger) {
      var radius = Math.hypot(this.width, this.height) / 2;
      var edge = ctx.createRadialGradient(this.width/2, this.height/2, radius * .46,
        this.width/2, this.height/2, radius);
      edge.addColorStop(0, 'transparent');
      edge.addColorStop(1, 'rgba(91,13,10,' + (.24 + pulse * .19) + ')');
      ctx.fillStyle = edge;
      ctx.fillRect(0, 0, this.width, this.height);
    }
    ctx.textBaseline = 'top';
    ctx.shadowColor = '#000';
    ctx.shadowBlur = 4;
    ctx.font = '16px "Courier New", monospace';
    ctx.fillStyle = '#d8d4cc';
    ctx.fillText(formatTime(state.runTime) + (state.fireTrial ? ' · DENEME' : ''), 18, 17);
    ctx.font = '13px "Courier New", monospace';
    ctx.fillText(fire ? 'ALEV · UÇUŞ' : 'RUH · ATILMA', 18, 43);
    ctx.strokeStyle = danger ? '#b35040' : '#a9a8a0';
    ctx.strokeRect(18.5, 61.5, 126, 7);
    ctx.fillStyle = danger ? '#ca6751' : fire ? '#c09177' : '#acbfc1';
    ctx.fillRect(20, 63, 123 * spirit, 4);
    ctx.fillRect(15, 62, 7, 1);
    ctx.fillRect(141, 67, 7, 1);
    ctx.fillStyle = '#d8d4cce0';
    ctx.fillText('Düşme   ' + state.falls, 18, 79);
    ctx.fillText('Mühür   ' + state.level.crystalsBroken + '/' + state.level.totalCrystals, 18, 96);
    var found = state.level.secrets.filter(function (secret) { return secret.found; }).length;
    if (found) ctx.fillText('Töz     ' + found + '/' + state.level.secrets.length, 18, 113);
    if (p.chain > 1) {
      ctx.fillText('ZİNCİR ×' + p.chain, 18, 132);
      ctx.fillRect(18, 148, 76 * clamp(p.chainTime / cfg.CHAIN_WINDOW, 0, 1), 1);
    }
    var boss = state.level.boss;
    var hudGuardian = null;
    if (boss && boss.hp && p.x > (state.level.bossArenaX || 12020)) {
      hudGuardian = boss;
    } else if (state.level.enemies) {
      for (var mi = 0; mi < state.level.enemies.length; mi++) {
        var me = state.level.enemies[mi];
        if (me.kind === 'miniboss' && me.hp > 0 && Math.abs(p.x - me.home.x) < 580) {
          hudGuardian = me;
          break;
        }
      }
    }
    if (hudGuardian) {
      var mid = this.width / 2;
      var y = this.width < 600 ? 205 : 119;
      ctx.textAlign = 'center';
      ctx.fillText(hudGuardian.name || 'ZİRVE BEKÇİSİ', mid, y);
      var total = hudGuardian.home.hp || 12;
      var barW = hudGuardian.kind === 'boss' ? 240 : 196;
      var segW = barW / total;
      for (var i = 0; i < total; i++) {
        ctx.fillStyle = i < hudGuardian.hp ? '#ba6753' : '#423739';
        ctx.fillRect(mid - barW * 0.5 + i * segW, y + 18, Math.max(2, segW - 2), 4);
      }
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
