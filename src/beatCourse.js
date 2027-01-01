(function (Game) {
  'use strict';

  // Four 16-pulse phrases per section (Kishotenketsu: Intro -> Development -> Syncopation/Twist -> Climax).
  // Note tokens:
  //   n = flat sprint melody arc (noteArc)
  //   j = jump over chasm + parabolic noteArc
  //   d = jump then dash on next pulse + aerial noteArc
  //   t = Echo Bell rhythm crystal (beatTarget)
  //   h = rhythmic walker contact
  //   k = 2-tier Rhythm Stack (BA-BAAA!)
  //   K = 3-tier Rhythm Stack (BA-BA-BAAA!)
  //   p = Rhythm Pogo Drum chasm (beatDrum)
  //   o = Syncopated Rhythm Bash Orb chasm (beatOrb)
  //   s = Grand Chord Seal Gate (beatSeal)
  var parts = [
    // 1. İlk Adım (Palette 0 · 120 BPM) — Gentle intro: notes, jump arcs, echo bells, first 2-tier stack & seal
    ['2n 6j 10t 13t', '3t 6j 10d 14t', '2j 5k 9j 13t', '2d 6k 10s'],
    // 2. Yankı Vadisi (Palette 0 · 120 BPM) — Echo bells, first Pogo Drums & 3-tier stack
    ['2t 5j 9p 14t', '2d 6t 9k 13h', '2n 5p 10d 14t', '2j 5K 10s'],
    // 3. Yükselen Taşlar (Palette 1 · 160 BPM) — Ascending jumps, Bash Orb debut & brisk targets
    ['2n 5j 8j 12t', '2t 5p 10k 14j', '2o 6t 9d 13k', '2d 6p 11s'],
    // 4. Kırık Köprü (Palette 1 · 160 BPM) — Dash + Pogo Drum combos + stacked totems
    ['2k 6j 9p 14t', '2j 5o 9k 13j', '2d 6t 9d 13h', '2t 5K 10s'],
    // 5. Kılıç Korosu (Palette 2 · 150 BPM) — Blade chorus: rapid stacks & walkers
    ['2t 5k 9j 13t', '2j 5K 10d 14t', '2d 6k 10p 14h', '2k 6d 10s'],
    // 6. Kor Geçidi (Palette 2 · 150 BPM) — Dash-drum-orb flow
    ['2d 6p 10o 14t', '2k 6j 9d 13t', '2j 5p 10K 14h', '2d 6k 10s'],
    // 7. Kül Kanyonu (Palette 2 · 150 BPM) — Wide acid chasms with Pogo Drums & Bash Orbs
    ['2p 6d 10p 14t', '2d 6K 10j 13t', '2o 6p 10d 14h', '2d 6d 10s'],
    // 8. Alev Merdiveni (Palette 3 · 144 BPM) — Heroic ascent with Orbs, Drums & 3-tier Stacks
    ['2n 5j 8p 12k', '2t 5o 9d 13t', '2d 6p 10K 14j', '2j 5d 9s'],
    // 9. Fırtına (Palette 3 · 144 BPM) — Full synthesis storm
    ['2k 6p 10d 14t', '2d 6K 10o 14j', '2j 5p 9k 13d', '2d 6K 11s'],
    // 10. Son Vuruş (Palette 3 · 144 BPM) — Grand finale gauntlet into beat-locked SON VURUŞ Boss!
    ['2j 5d 9K 13t', '2d 6p 10o 14t', '2j 5k 9d 13t', '2d 6K 11h']
  ];

  var titles = [
    'İlk Adım', 'Yankı Vadisi', 'Yükselen Taşlar', 'Kırık Köprü',
    'Kılıç Korosu', 'Kor Geçidi', 'Kül Kanyonu', 'Alev Merdiveni', 'Fırtına', 'Son Vuruş'
  ];
  // Verified 0.0ms-drift BPMs matching AudioEngine.TRACKS (Who Likes to Party, Voxel Revolution, 8bit Dungeon Boss, Neon Laser Horizon)
  var defaultBpms = [117, 122, 134, 160];
  var heights = [
    [-28, 28, -22, 22], [-42, 20, -16, 36], [-38, -26, -30, 10], [32, 18, -28, 30],
    [0, -24, 24, 0], [-36, 28, 10, 0], [36, 14, -24, 18], [-34, -28, 12, -20],
    [28, 18, -14, 8], [-20, 20, -22, 16]
  ];

  function jumpAltitude(cfg, t) {
    var h = -cfg.JUMP_VELOCITY * t - 0.5 * cfg.GRAVITY * t * t;
    return h > 0 ? h : 0;
  }

  function build(l) {
    var cfg = Game.Config;
    var dt = cfg.FIXED_DT;
    var tracks = (Game.AudioEngine && Game.AudioEngine.TRACKS) || null;
    var bpms = [0, 1, 2, 3].map(function (idx) {
      return (tracks && tracks[idx] && tracks[idx].bpm) ? tracks[idx].bpm : defaultBpms[idx];
    });
    // Exact floating-point physics ticks per beat so obstacles stay 100% locked to the real track BPM
    var pulses = bpms.map(function (bpm) { return (60 / bpm) / dt; });
    var stride = cfg.RUN_SPEED * dt;
    var frames = Math.ceil(cfg.DASH_DURATION / dt);
    var boost = ((frames - 1) * cfg.DASH_SPEED + cfg.DASH_END_SPEED - frames * cfg.RUN_SPEED) * dt;
    var x = l.spawn.x + cfg.PLAYER_W / 2;
    var floor = l.spawn.y + cfg.PLAYER_H;
    var edge = -40;
    var tick = 0;
    var trackStart = 0;
    var previous = -1;
    var gaps = 0;

    var score = l.score = {
      events: [],
      sections: [],
      pools: [],
      noteArcDefs: [],
      beatTargetDefs: [],
      beatStackDefs: [],
      noteArcs: [],
      beatTargets: [],
      beatStacks: []
    };

    l.platformDefs = [];
    l.checkpointDefs = [];
    l.thorns = [];
    l.enemyDefs = [];
    l.orbDefs = [];
    l.pogoOrbDefs = [];
    l.sporeDefs = [];
    l.updrafts = [];
    l.crystalDefs = [];
    l.secretDefs = [];
    l.elementCoreDefs = [];
    l.hints = [
      { x: 255, y: floor - 126, key: 'D  →', label: 'BASILI TUT · RİTMİ YAKALA' },
      { x: 560, y: floor - 126, key: 'SOL TIK / J', label: 'RİTİMDE VUR · MÜZİĞİ BÜYÜT' }
    ];

    function land(end) {
      if (end > edge) {
        l.platformDefs.push({ x: edge, y: floor, w: end - edge, h: 375 });
      }
    }

    function advance(n) {
      if (n > tick) {
        x += (n - tick) * stride;
        tick = n;
      }
    }

    function addArc(arcNotes, zone, palette, startTick, period) {
      score.noteArcDefs.push({
        zone: zone,
        palette: palette,
        startTick: startTick,
        period: period,
        notes: arcNotes
      });
    }

    parts.forEach(function (phrases, zone) {
      var info = l.biomes[zone];
      var palette = info.palette;
      var bpm = bpms[palette] || 120;
      var period = pulses[palette];
      var periodSec = 60 / bpm;
      var trackTitle = tracks && tracks[palette] && tracks[palette].title ? tracks[palette].title : '';

      if (palette !== previous) {
        trackStart = tick;
        previous = palette;
      }

      info.name = titles[zone].toLocaleUpperCase('tr');
      info.sub = 'Bölüm ' + (zone + 1) + ' · ' + bpm + ' BPM' + (trackTitle ? ' · ' + trackTitle : '');
      info.startX = x;
      score.sections.push({
        x: x,
        tick: tick,
        trackStart: trackStart,
        period: period,
        periodSec: periodSec,
        bpm: bpm,
        palette: palette,
        zone: zone
      });

      var jumps = 0;
      phrases.forEach(function (phrase, pIdx) {
        var start = tick;
        l.checkpointDefs.push({
          id: l.checkpointDefs.length,
          x: x,
          y: floor,
          tick: tick,
          zone: zone,
          active: !start
        });

        var tokens = phrase.split(' ');
        tokens.forEach(function (token, tokIdx) {
          var beatNum = parseInt(token, 10);
          var code = token.slice(String(beatNum).length);
          advance(start + beatNum * period);
          var stepSlot = beatNum % 16;

          // 1. Flat sprint melody ribbon (noteArc)
          if (code === 'n') {
            var flatNotes = [];
            var count = 5;
            for (var fi = 0; fi < count; fi++) {
              var fTick = tick + Math.round(fi * period * 0.5);
              var fx = x + (fTick - tick) * stride;
              var fy = floor - 28 - Math.sin((fi / (count - 1)) * Math.PI) * 26;
              flatNotes.push({
                x: fx, y: fy, tick: fTick, noteIdx: fi,
                leader: fi === 0, zone: zone, palette: palette
              });
            }
            addArc(flatNotes, zone, palette, tick, period);
            score.events.push({
              tick: tick, kind: 'noteArc', x: x, y: floor,
              zone: zone, step: stepSlot, palette: palette
            });
            return;
          }

          // 2. Echo Bell rhythm crystal (beatTarget)
          if (code === 't') {
            var btIdx = score.beatTargetDefs.length;
            var tx = x + 66;
            var ty = floor - 32;
            score.beatTargetDefs.push({
              id: btIdx, x: tx, y: ty, radius: 22,
              tick: tick, zone: zone, palette: palette,
              step: stepSlot, noteIdx: (zone + stepSlot) % 7
            });
            score.events.push({
              tick: tick, kind: 'beatTarget', x: x, y: floor,
              targetX: tx, targetY: ty, targetId: btIdx,
              zone: zone, step: stepSlot, palette: palette
            });
            return;
          }

          // 3. 2-tier or 3-tier Rayman Rhythm Stack (beatStack: BA-BA-BAAA!)
          if (code === 'k' || code === 'K') {
            var tiers = code === 'K' ? 3 : 2;
            var stackId = score.beatStackDefs.length;
            var halfPeriod = Math.round(period * 0.5);
            var tierDefs = [];
            for (var ti = 0; ti < tiers; ti++) {
              var tierTick = tick + ti * halfPeriod;
              var tierX = x + 64 + ti * halfPeriod * stride;
              // Hit center stays cleanly in standing slash height while totem rises higher visually!
              var tierY = floor - 28 - ti * 9;
              tierDefs.push({
                tier: ti,
                totalTiers: tiers,
                x: tierX,
                y: tierY,
                radius: 24,
                tick: tierTick,
                step: (beatNum + Math.floor(ti * 0.5)) % 16,
                finalTier: ti === tiers - 1
              });
              score.events.push({
                tick: tierTick,
                kind: 'beatStack',
                x: x + ti * halfPeriod * stride,
                y: floor,
                targetX: tierX,
                targetY: tierY,
                stackId: stackId,
                tier: ti,
                totalTiers: tiers,
                zone: zone,
                step: (beatNum + Math.floor(ti * 0.5)) % 16,
                palette: palette
              });
            }
            score.beatStackDefs.push({
              id: stackId,
              zone: zone,
              palette: palette,
              floorY: floor,
              tiers: tierDefs
            });
            advance(tick + (tiers - 1) * halfPeriod);
            return;
          }

          // 4. Grand Chord Seal Gate (beatSeal)
          if (code === 's') {
            var sx = x + 68;
            var sy = floor - 144;
            var crIdx = l.crystalDefs.length;
            l.crystalDefs.push({
              x: sx, y: sy, w: 38, h: 144,
              kind: 'beatSeal',
              hp: 2,
              beatTick: tick,
              zone: zone,
              palette: palette,
              step: stepSlot
            });
            score.events.push({
              tick: tick, kind: 'beatSeal', x: x, y: floor,
              targetX: sx + 19, targetY: floor - 52, crystalId: crIdx,
              zone: zone, step: stepSlot, palette: palette
            });
            return;
          }

          // 5. Rhythmic walker (or Zone 10 Final Boss!)
          if (code === 'h') {
            var isFinalBoss = zone === parts.length - 1 && pIdx === phrases.length - 1 && tokIdx === tokens.length - 1;
            var enemyIdx = l.enemyDefs.length;
            if (isFinalBoss) {
              var bossX = x + 150;
              l.enemyDefs.push({
                kind: 'boss',
                name: 'SON VURUŞ',
                x: bossX,
                y: floor - 34,
                range: 36,
                hp: 8,
                beatPeriod: period,
                beatLock: true
              });
              l.bossArenaX = bossX - 420;
              score.events.push({
                tick: tick, kind: 'hit', enemy: enemyIdx, x: x, y: floor,
                targetX: bossX, targetY: floor - 34,
                zone: zone, step: stepSlot, palette: palette, isBoss: true
              });
            } else {
              l.enemyDefs.push({ kind: 'walker', x: x + 67, y: floor - 18, range: 0, hp: 1 });
              score.events.push({
                tick: tick, kind: 'hit', enemy: enemyIdx, x: x, y: floor,
                targetX: x + 67, targetY: floor - 18,
                zone: zone, step: stepSlot, palette: palette
              });
            }
            return;
          }

          // 6. Rhythm Pogo Drum chasm (beatDrum)
          if (code === 'p') {
            var pDelta = heights[zone][jumps++ % 4];
            var pLip = x + 48;
            land(pLip);

            var drumTick = tick + period;
            var drumX = x + period * stride;
            var drumY = floor - 54;
            var pEdge = drumX + 114;

            if (++gaps % 2 === 0 || zone >= 5) {
              score.pools.push({ left: pLip, right: pEdge, y: floor + 175 });
            } else {
              var pBed = floor + 82;
              l.thorns.push({ x: pLip, y: pBed - 42, w: pEdge - pLip, h: 42 });
              l.platformDefs.push({ x: pLip, y: pBed, w: pEdge - pLip, h: 305 });
            }

            // Takeoff jump event
            score.events.push({
              tick: tick, kind: 'jump', x: x, y: floor,
              zone: zone, step: stepSlot, palette: palette, intoDrum: true
            });

            // Pogo Drum at exact next beat
            var pogoIdx = l.pogoOrbDefs.length;
            l.pogoOrbDefs.push({
              x: drumX,
              y: drumY,
              beatTick: drumTick,
              zone: zone,
              palette: palette,
              step: (beatNum + 1) % 16,
              isBeatDrum: true
            });

            advance(drumTick);
            score.events.push({
              tick: drumTick, kind: 'beatDrum', x: drumX, y: drumY,
              targetX: drumX, targetY: drumY, pogoId: pogoIdx,
              zone: zone, step: (beatNum + 1) % 16, palette: palette
            });

            // Sparkling melody arc soaring off the Pogo Drum bounce onto the next platform
            var drumArc = [];
            for (var di = 0; di < 4; di++) {
              var df = (di + 1) / 5;
              var dtArc = df * Math.min(0.56, periodSec * 1.15);
              var dAlt = jumpAltitude(cfg, dtArc) * 0.85;
              drumArc.push({
                x: drumX + dtArc * cfg.RUN_SPEED,
                y: drumY - 12 - dAlt * 0.65,
                tick: drumTick + Math.round(dtArc / dt),
                noteIdx: di + 1,
                leader: di === 0,
                zone: zone,
                palette: palette
              });
            }
            addArc(drumArc, zone, palette, drumTick, period);

            edge = pEdge;
            floor += Math.round(pDelta * 0.7);
            return;
          }

          // 7. Syncopated Rhythm Bash Orb chasm (beatOrb)
          if (code === 'o') {
            var oDelta = heights[zone][jumps++ % 4];
            var oLip = x + 48;
            land(oLip);

            var oEdge = x + 232;
            var orbOffsetTicks = Math.round(period * 0.75);
            var orbTick = tick + orbOffsetTicks;
            var orbX = x + orbOffsetTicks * stride;
            var orbY = floor - 94;

            score.pools.push({ left: oLip, right: oEdge, y: floor + 175 });

            score.events.push({
              tick: tick, kind: 'jump', x: x, y: floor,
              zone: zone, step: stepSlot, palette: palette
            });

            var orbIdx = l.orbDefs.length;
            l.orbDefs.push({
              x: orbX, y: orbY,
              beatTick: orbTick,
              zone: zone,
              palette: palette,
              step: (beatNum + 1) % 16,
              isBeatOrb: true
            });

            score.events.push({
              tick: orbTick, kind: 'beatOrb', x: orbX, y: orbY,
              targetX: orbX, targetY: orbY, orbId: orbIdx,
              zone: zone, step: (beatNum + 1) % 16, palette: palette
            });

            // High bonus melody arc rewarding the Bash launch
            var orbArc = [];
            for (var oi = 0; oi < 5; oi++) {
              var ot = (oi + 1) * 0.085;
              orbArc.push({
                x: orbX + 34 + oi * 38,
                y: orbY - 26 - Math.sin((oi / 4) * Math.PI) * 34,
                tick: orbTick + Math.round(ot / dt),
                noteIdx: oi,
                leader: oi === 0,
                zone: zone,
                palette: palette
              });
            }
            addArc(orbArc, zone, palette, orbTick, period);

            edge = oEdge;
            floor += Math.round(oDelta * 0.5);
            return;
          }

          // 8. Jump (j) or Jump + Dash (d) chasm with parabolic Note Arc
          var dash = code === 'd';
          var delta = heights[zone][jumps++ % 4];
          var lip = x + 48;
          land(lip);
          edge = x + (dash ? 317 : 170);

          if (++gaps % 3 === 0 || zone === 6) {
            score.pools.push({ left: lip, right: edge, y: floor + 170 });
          } else {
            var bed = floor + 75;
            l.thorns.push({ x: lip, y: bed - 42, w: edge - lip, h: 42 });
            l.platformDefs.push({ x: lip, y: bed, w: edge - lip, h: 305 });
          }

          score.events.push({
            tick: tick, kind: 'jump', x: x, y: floor,
            zone: zone, step: stepSlot, palette: palette
          });

          // Parabolic jump noteArc (placed along exact player jump trajectory!)
          var arcDur = dash ? periodSec : 0.56;
          var jumpNotes = [];
          var jCount = dash ? 4 : 5;
          for (var ji = 0; ji < jCount; ji++) {
            var jf = (ji + 0.5) / jCount;
            var jt = jf * arcDur;
            var jAlt = jumpAltitude(cfg, jt);
            jumpNotes.push({
              x: x + jt * cfg.RUN_SPEED,
              y: floor - 22 - jAlt,
              tick: tick + Math.round(jt / dt),
              noteIdx: ji,
              leader: ji === 0,
              zone: zone,
              palette: palette
            });
          }
          addArc(jumpNotes, zone, palette, tick, period);

          if (dash) {
            var dashFloor = floor;
            advance(tick + period);
            var dashAlt = jumpAltitude(cfg, periodSec);
            score.events.push({
              tick: tick, kind: 'dash', x: x, y: dashFloor,
              zone: zone, step: (beatNum + 1) % 16, palette: palette
            });
            // Horizontal note streak along dash flight
            var dashNotes = [];
            for (var dni = 0; dni < 4; dni++) {
              dashNotes.push({
                x: x + 28 + dni * 38,
                y: dashFloor - 20 - dashAlt,
                tick: tick + Math.round((dni + 1) * 4),
                noteIdx: dni + 2,
                leader: dni === 0,
                zone: zone,
                palette: palette
              });
            }
            addArc(dashNotes, zone, palette, tick, period);
            x += boost;
          }
          floor += delta;
        });

        advance(start + 16 * period);
      });

      info.endX = x;
    });

    // Guarantee generous flat boss arena & Spirit Tree sanctuary
    l.goal = { x: x + 160, y: floor - 120, w: 62, h: 120 };
    land(x + 920);
    l.bounds = {
      minX: -40,
      maxX: x + 830,
      minY: Math.min.apply(null, l.platformDefs.map(function (p) { return p.y; })) - 950,
      maxY: 1100
    };
    score.pools.unshift({ left: -Infinity, right: -40, y: 720 });
    score.pools.push({ left: x + 920, right: Infinity, y: floor + 200 });

    resetEntities(l);
  }

  function resetEntities(l, fromX) {
    if (!l || !l.score) return;
    var score = l.score;
    var partial = typeof fromX === 'number' && isFinite(fromX);
    var i, j;

    if (!partial || !score.noteArcs || score.noteArcs.length !== score.noteArcDefs.length) {
      score.noteArcs = score.noteArcDefs.map(function (def) {
        return {
          zone: def.zone,
          palette: def.palette,
          startTick: def.startTick,
          period: def.period,
          notes: def.notes.map(function (n) {
            return {
              x: n.x, y: n.y, tick: n.tick, noteIdx: n.noteIdx,
              leader: n.leader, zone: n.zone, palette: n.palette,
              collected: false, popTimer: 0
            };
          })
        };
      });
    } else {
      for (i = 0; i < score.noteArcs.length; i++) {
        var arc = score.noteArcs[i];
        for (j = 0; j < arc.notes.length; j++) {
          if (arc.notes[j].x >= fromX) {
            arc.notes[j].collected = false;
            arc.notes[j].popTimer = 0;
          }
        }
      }
    }

    if (!partial || !score.beatTargets || score.beatTargets.length !== score.beatTargetDefs.length) {
      score.beatTargets = score.beatTargetDefs.map(function (def) {
        return {
          id: def.id, x: def.x, y: def.y, radius: def.radius,
          tick: def.tick, zone: def.zone, palette: def.palette,
          step: def.step, noteIdx: def.noteIdx,
          broken: false, lastHitAttackId: -1, lastHitPulse: -1,
          phase: def.id * 1.1
        };
      });
    } else {
      for (i = 0; i < score.beatTargets.length; i++) {
        if (score.beatTargets[i].x >= fromX) {
          score.beatTargets[i].broken = false;
          score.beatTargets[i].lastHitAttackId = -1;
          score.beatTargets[i].lastHitPulse = -1;
        }
      }
    }

    if (!partial || !score.beatStacks || score.beatStacks.length !== score.beatStackDefs.length) {
      score.beatStacks = score.beatStackDefs.map(function (def) {
        return {
          id: def.id, zone: def.zone, palette: def.palette, floorY: def.floorY,
          tiers: def.tiers.map(function (t) {
            return {
              tier: t.tier, totalTiers: t.totalTiers,
              x: t.x, y: t.y, radius: t.radius,
              tick: t.tick, step: t.step, finalTier: t.finalTier,
              broken: false, lastHitAttackId: -1, lastHitPulse: -1
            };
          })
        };
      });
    } else {
      for (i = 0; i < score.beatStacks.length; i++) {
        var st = score.beatStacks[i];
        for (j = 0; j < st.tiers.length; j++) {
          if (st.tiers[j].x >= fromX) {
            st.tiers[j].broken = false;
            st.tiers[j].lastHitAttackId = -1;
            st.tiers[j].lastHitPulse = -1;
          }
        }
      }
    }

    // Also restore beatSeal crystals from checkpoint onward on partial respawn
    if (partial && l.crystals) {
      for (i = 0; i < l.crystals.length; i++) {
        var cr = l.crystals[i];
        if (cr.kind === 'beatSeal' && cr.x >= fromX) {
          cr.broken = false;
          cr.solid = true;
          cr.hp = cr.maxHp || 2;
          cr.deflectTimer = 0;
          cr.lastHitAttackId = -1;
          cr.lastHitPulse = -1;
        }
      }
    }
  }

  Game.BeatCourse = { build: build, resetEntities: resetEntities };
})(window.Game);
