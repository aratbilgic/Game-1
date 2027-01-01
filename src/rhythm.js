(function (Game) {
  'use strict';

  var PERFECT_MS = 95;
  var GOOD_MS = 175;
  var RING_LEAD_SEC = 0.45;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function Rhythm(audio, rhythmAudio) {
    this.audio = audio;
    this.rhythmAudio = rhythmAudio || (Game.RhythmAudio ? new Game.RhythmAudio(audio) : null);
    this.reset();
  }

  Rhythm.prototype.reset = function () {
    this.x = null;
    this.tick = 0;
    this.pulse = 0;
    this.beatFloat = 0;
    this.bpm = 117;
    this.period = (60 / 117) / Game.Config.FIXED_DT;
    this.periodSec = 60 / 117;
    this.palette = 0;
    this.sectionIndex = 0;
    this.sectionTick = 0;
    this._hasAudioClock = false;

    this.totalJudged = 0;
    this.syncPoints = 0;
    this.perfectCount = 0;
    this.goodCount = 0;
    this.offbeatCount = 0;
    this.notesCollected = 0;
    this.judgedEvents = Object.create(null);

    this.popups = [];
    this.waves = [];
    this.layerBanner = null;
    this._lastUpdateTime = null;
    this._bossEnterTime = null;
    this._bossEnterTick = 0;

    if (this.rhythmAudio) this.rhythmAudio.reset();
  };

  Rhythm.prototype.resetForCheckpoint = function (sectionIndex) {
    this.x = null;
    this.popups.length = 0;
    this.waves.length = 0;
    this.layerBanner = null;
    this.judgedEvents = Object.create(null);
    this._lastUpdateTime = null;
    this._bossEnterTime = null;
    this._bossEnterTick = 0;
    if (this.rhythmAudio) this.rhythmAudio.resetForCheckpoint(sectionIndex);
  };

  Rhythm.prototype.setSuspended = function (paused) {
    if (this.rhythmAudio) this.rhythmAudio.setSuspended(paused);
  };

  Rhythm.prototype.deactivate = function () {
    if (this.rhythmAudio) this.rhythmAudio.deactivate();
  };

  Rhythm.prototype.getSyncPercent = function () {
    if (!this.totalJudged) return 100;
    return clamp(Math.round((this.syncPoints / this.totalJudged) * 100), 0, 100);
  };

  Rhythm.prototype.getGrooveLevel = function () {
    return this.rhythmAudio ? this.rhythmAudio.grooveLevel : 0;
  };

  Rhythm.prototype.getMaxGrooveLevel = function () {
    return this.rhythmAudio ? this.rhythmAudio.maxGrooveLevel : 0;
  };

  Rhythm.prototype.getStreak = function () {
    return this.rhythmAudio ? this.rhythmAudio.streak : 0;
  };

  Rhythm.prototype.getBeatInfo = function () {
    return {
      tick: this.tick,
      beatFloat: this.beatFloat,
      period: this.period,
      periodSec: this.periodSec,
      pulse: this.pulse,
      palette: this.palette,
      grooveLevel: this.getGrooveLevel()
    };
  };

  // Inverse of authored running distance: dash distance maps onto its physics steps, not extra music time.
  function position(score, x) {
    var cfg = Game.Config, dt = cfg.FIXED_DT, stride = cfg.RUN_SPEED * dt;
    var tick = (x - score.sections[0].x) / stride;
    var dashSteps = Math.ceil(cfg.DASH_DURATION / dt);
    var fast = cfg.DASH_SPEED * dt, last = cfg.DASH_END_SPEED * dt;
    var length = (dashSteps - 1) * fast + last;
    for (var i = 0; i < score.events.length; i++) {
      var e = score.events[i];
      if (e.x > x) break;
      if (e.kind !== 'dash') continue;
      var d = x - e.x;
      if (d < length) {
        return e.tick + (d < length - last ? d / fast : dashSteps - (length - d) / last);
      }
      tick -= length / stride - dashSteps;
    }
    return Math.max(0, tick);
  }

  // Real timing judge locked directly to the playing track's live hardware audio beat!
  Rhythm.prototype.evaluateHit = function (targetTick, currentTick, period, allowHalfBeat) {
    var dt = Game.Config.FIXED_DT;
    var pSec = this.periodSec || ((period || this.period || 60) * dt);
    var offsetMs = this.rhythmAudio ? this.rhythmAudio.getAudioOffsetMs() : 0;

    // 1. Live hardware audio beat error (primary truth: matches the actual drums you hear right now!)
    var adjBeat = this.beatFloat - (offsetMs / (pSec * 1000));
    var nearestFull = Math.round(adjBeat);
    var signedMs = (adjBeat - nearestFull) * pSec * 1000;
    var deltaMs = Math.abs(signedMs);

    if (allowHalfBeat) {
      var nearestHalf = Math.round(adjBeat * 2) * 0.5;
      var halfSignedMs = (adjBeat - nearestHalf) * pSec * 1000;
      if (Math.abs(halfSignedMs) < deltaMs) {
        signedMs = halfSignedMs;
        deltaMs = Math.abs(halfSignedMs);
      }
    }

    // 2. If explicitly passing a targetTick in unit tests where audio clock isn't advancing yet, also honor tick alignment
    if (targetTick !== undefined && targetTick !== null && currentTick !== undefined && !this._hasAudioClock) {
      var adjustedTick = currentTick - offsetMs / (dt * 1000);
      var tickSignedMs = (adjustedTick - targetTick) * dt * 1000;
      if (Math.abs(tickSignedMs) < deltaMs) {
        signedMs = tickSignedMs;
        deltaMs = Math.abs(tickSignedMs);
      }
    }

    var judgment = deltaMs <= PERFECT_MS ? 'perfect' : deltaMs <= GOOD_MS ? 'good' : 'offbeat';
    return {
      judgment: judgment,
      deltaMs: deltaMs,
      signedMs: signedMs
    };
  };

  Rhythm.prototype._spawnWave = function (x, y, judgment, big) {
    var col = judgment === 'perfect' ? '#ffe27a' : judgment === 'good' ? '#8cf8ff' : '#9aa6b5';
    var inner = judgment === 'perfect' ? '#ffffff' : judgment === 'good' ? '#d8ffff' : '#c6ced8';
    this.waves.push({
      x: x, y: y,
      r0: big ? 14 : 10,
      r1: big ? 84 : judgment === 'perfect' ? 66 : 46,
      life: 0,
      dur: big ? 0.42 : 0.32,
      color: col,
      inner: inner
    });
  };

  Rhythm.prototype._spawnPopup = function (x, y, text, color) {
    this.popups.push({
      x: x,
      y: y,
      text: text,
      color: color,
      life: 0,
      dur: 0.72
    });
    if (this.popups.length > 10) this.popups.shift();
  };

  // Unified interactive hit judge & musical payoff handler
  Rhythm.prototype.onAction = function (kind, state, opts) {
    if (!state || !state.level || !state.level.score) return null;
    opts = opts || {};
    var score = state.level.score;
    var player = state.player;
    var pc = player.getCenter();
    var hitX = opts.x !== undefined ? opts.x : pc.x;
    var hitY = opts.y !== undefined ? opts.y : pc.y - 26;
    var targetTick = opts.targetTick;
    var stepSlot = opts.step;
    var palette = opts.palette !== undefined ? opts.palette : this.palette;

    // For jump/dash, only judge if there is a nearby authored jump/dash cue (free jumps never penalized!)
    if (kind === 'jump' || kind === 'dash') {
      var bestIdx = -1;
      var bestDist = Infinity;
      var maxWindowTicks = Math.round(0.28 / Game.Config.FIXED_DT);
      for (var i = 0; i < score.events.length; i++) {
        var ev = score.events[i];
        if (ev.kind !== kind) continue;
        if (this.judgedEvents[i]) continue;
        var dtick = Math.abs(ev.tick - this.tick);
        if (dtick < bestDist && dtick <= maxWindowTicks) {
          bestDist = dtick;
          bestIdx = i;
        }
      }
      if (bestIdx < 0) return null;
      this.judgedEvents[bestIdx] = true;
      targetTick = score.events[bestIdx].tick;
      stepSlot = score.events[bestIdx].step;
      palette = score.events[bestIdx].palette;
    }

    var allowHalf = kind === 'beatStack' || kind === 'boss' || kind === 'beatTarget' || kind === 'enemy';
    var evalRes = this.evaluateHit(targetTick, this.tick, this.period, allowHalf);
    var judgment = evalRes.judgment;

    // Record sync accuracy
    this.totalJudged++;
    if (judgment === 'perfect') {
      this.perfectCount++;
      this.syncPoints += 1;
    } else if (judgment === 'good') {
      this.goodCount++;
      this.syncPoints += 0.72;
    } else {
      this.offbeatCount++;
    }

    if (stepSlot === undefined) {
      stepSlot = ((Math.round(this.beatFloat) % 16) + 16) % 16;
    }

    var reg = this.rhythmAudio
      ? this.rhythmAudio.registerHit(judgment, stepSlot, kind, this.sectionIndex, opts.noteIdx)
      : { levelChanged: false, grooveLevel: 0, grooveName: '' };

    if (this.rhythmAudio) {
      this.rhythmAudio.playInteractiveHit(kind, judgment, {
        palette: palette,
        noteIdx: opts.noteIdx !== undefined ? opts.noteIdx : stepSlot,
        tier: opts.tier,
        finalTier: opts.finalTier,
        broken: opts.broken
      });
    }

    // Gameplay flow rewards for rhythmic hits
    var isCombatOrInteractive = kind !== 'jump' && kind !== 'dash';
    if (judgment === 'perfect' || judgment === 'good') {
      player.extendChain(kind === 'dash');
      if (judgment === 'perfect' && isCombatOrInteractive) {
        player.dashAvailable = true;
        player.doubleJumpAvailable = true;
      }
    }

    // Clean cel-shaded wave + popup feedback
    var isBig = kind === 'beatSeal' || kind === 'boss' || (kind === 'beatStack' && opts.finalTier) || kind === 'beatDrum';
    if (judgment !== 'offbeat' || isCombatOrInteractive) {
      this._spawnWave(hitX, hitY, judgment, isBig && judgment !== 'offbeat');
    }

    if (judgment === 'perfect') {
      var label = kind === 'boss' ? 'TAM RİTİM · ×2' : 'TAM RİTİM';
      this._spawnPopup(hitX, hitY - 22, label, '#ffe27a');
    } else if (judgment === 'good' && isCombatOrInteractive) {
      this._spawnPopup(hitX, hitY - 20, kind === 'boss' ? 'GÜZEL · ×2' : 'GÜZEL', '#8cf8ff');
    }

    if (reg.levelChanged && reg.grooveLevel > 0) {
      this.layerBanner = {
        text: reg.grooveName,
        level: reg.grooveLevel,
        life: 0,
        dur: 1.15
      };
    }

    return {
      judgment: judgment,
      deltaMs: evalRes.deltaMs,
      grooveLevel: reg.grooveLevel,
      bonusDamage: (kind === 'boss' && judgment !== 'offbeat') ? 1 : 0
    };
  };

  Rhythm.prototype._collectNoteArcs = function (state) {
    var score = state.level.score;
    var arcs = score && score.noteArcs;
    if (!arcs || !arcs.length) return;

    var player = state.player;
    var pc = player.getCenter();
    var dt = Game.Config.FIXED_DT;

    for (var i = 0; i < arcs.length; i++) {
      var arc = arcs[i];
      var notes = arc.notes;
      if (!notes.length) continue;
      // Fast horizontal reject per arc
      if (notes[notes.length - 1].x < pc.x - 120 || notes[0].x > pc.x + 120) continue;

      for (var j = 0; j < notes.length; j++) {
        var n = notes[j];
        if (n.collected) {
          if (n.popTimer > 0) n.popTimer = Math.max(0, n.popTimer - dt);
          continue;
        }
        if (Math.abs(n.x - pc.x) > 36 || Math.abs(n.y - pc.y) > 40) continue;
        if (Math.hypot(n.x - pc.x, n.y - pc.y) <= 36) {
          n.collected = true;
          n.popTimer = 0.34;
          this.notesCollected++;

          if (this.rhythmAudio) {
            this.rhythmAudio.playInteractiveHit('noteArc', 'perfect', {
              palette: n.palette,
              noteIdx: n.noteIdx,
              leader: n.leader
            });
            if (n.leader) {
              var reg = this.rhythmAudio.registerHit('good', Math.round(this.beatFloat) % 16, 'noteArc', n.zone, n.noteIdx);
              if (reg.levelChanged && reg.grooveLevel > 0) {
                this.layerBanner = {
                  text: reg.grooveName,
                  level: reg.grooveLevel,
                  life: 0,
                  dur: 1.15
                };
              }
            }
          }

          if (n.leader) {
            player.extendChain();
            this._spawnWave(n.x, n.y, 'perfect', false);
          } else {
            this.waves.push({
              x: n.x, y: n.y, r0: 6, r1: 30, life: 0, dur: 0.22,
              color: '#8cf8ff', inner: '#fff8d6'
            });
          }
        }
      }
    }
  };

  Rhythm.prototype.update = function (state) {
    var p = state.player, x = p.x + p.w / 2, l = state.level, a = this.audio;
    var score = l.score, dt = Game.Config.FIXED_DT;
    var frameDt = this._lastUpdateTime !== null
      ? clamp(state.time - this._lastUpdateTime, dt, 0.05)
      : dt;
    this._lastUpdateTime = state.time;

    var zone = l.getBiomeIndex(x), section = score.sections[zone];
    var t = position(score, x);
    this.x = x;
    this.tick = t;
    this.period = section.period;
    this.palette = section.palette;
    this.sectionIndex = zone;
    this.sectionTick = section.tick;

    // Keep continuous rhythmic music locked to current palette and preload next palette 5s ahead
    a.followCourse(section.palette, 0, true);
    var next = score.sections[zone + 1];
    if (next && section.palette !== next.palette && (next.tick - t) * dt < 5) {
      a.prepareCourse(next.palette);
    }

    // Drive beatFloat, pulse, shrinking rings, Boss cadence & Groove layers directly from the REAL playing MP3 clock!
    var clock = a.getRhythmClock ? a.getRhythmClock() : null;
    if (clock && clock.beatSec > 0) {
      this._hasAudioClock = true;
      this.bpm = clock.bpm;
      this.periodSec = clock.beatSec;
      this.beatFloat = Math.max(0, clock.beatFloat);
    } else {
      this._hasAudioClock = false;
      this.periodSec = section.periodSec || (section.period * dt);
      this.bpm = section.bpm || Math.round(60 / this.periodSec);
      this.beatFloat = Math.max(0, state.time / this.periodSec);
    }

    var beatPhase = this.beatFloat % 1;
    this.pulse = Math.pow(1 - beatPhase, 3.2);

    // Sample-exact sync of Web Audio Lookahead Scheduler (Groove stems + 16-step live Beat Looper)
    if (this.rhythmAudio) {
      if (clock) {
        this.rhythmAudio.syncToClock(clock, true, zone);
      } else {
        this.rhythmAudio.sync(this.beatFloat * this.periodSec, this.periodSec, section.palette, true, true, zone);
      }
    }

    // Collect melody note arcs smoothly in flight
    this._collectNoteArcs(state);

    // Tick resonance waves, floating feedback popups, and groove layer banner in real time
    var i;
    for (i = this.waves.length - 1; i >= 0; i--) {
      this.waves[i].life += frameDt;
      if (this.waves[i].life >= this.waves[i].dur) this.waves.splice(i, 1);
    }
    for (i = this.popups.length - 1; i >= 0; i--) {
      this.popups[i].life += frameDt;
      if (this.popups[i].life >= this.popups[i].dur) this.popups.splice(i, 1);
    }
    if (this.layerBanner) {
      this.layerBanner.life += frameDt;
      if (this.layerBanner.life >= this.layerBanner.dur) this.layerBanner = null;
    }
  };

  // --- CEL-SHADED DIEGETIC RENDERING HELPERS (ZERO shadowBlur!) ---

  function drawSpark(c, x, y, size) {
    c.beginPath();
    c.moveTo(x, y - size);
    c.quadraticCurveTo(x + 1, y - 1, x + size * 0.78, y);
    c.quadraticCurveTo(x + 1, y + 1, x, y + size);
    c.quadraticCurveTo(x - 1, y + 1, x - size * 0.78, y);
    c.quadraticCurveTo(x - 1, y - 1, x, y - size);
    c.closePath();
    c.fill();
  }

  // Shrinking Beat Ring: closes from 0.45s ahead onto object radius, flashes bright white-gold in ±85ms perfect window!
  function drawShrinkingRing(c, cx, cy, baseRadius, leadSec, lowEffects) {
    if (leadSec > RING_LEAD_SEC || leadSec < -0.14) return;
    var inPerfect = Math.abs(leadSec) * 1000 <= PERFECT_MS;
    var frac = clamp(leadSec / RING_LEAD_SEC, 0, 1);
    var ringR = baseRadius + 3 + frac * 34;
    var alpha = leadSec < 0
      ? clamp(1 + leadSec / 0.14, 0, 1)
      : clamp(1 - frac * 0.72, 0.28, 1);

    c.save();
    c.globalAlpha = alpha;
    // Crisp dark cel-outline for readability over bright backgrounds
    c.strokeStyle = '#07101c';
    c.lineWidth = inPerfect ? 5.2 : 3.6;
    c.beginPath();
    c.arc(cx, cy, ringR, 0, Math.PI * 2);
    c.stroke();

    // Inner bright ring (flashes white-gold inside the ±85ms "HIT NOW!" window)
    c.strokeStyle = inPerfect ? '#ffffff' : '#ffe27a';
    c.lineWidth = inPerfect ? 3.0 : 2.0;
    c.beginPath();
    c.arc(cx, cy, ringR, 0, Math.PI * 2);
    c.stroke();

    if (inPerfect && !lowEffects) {
      c.globalCompositeOperation = 'lighter';
      c.strokeStyle = 'rgba(255, 226, 122, 0.55)';
      c.lineWidth = 6.5;
      c.beginPath();
      c.arc(cx, cy, ringR, 0, Math.PI * 2);
      c.stroke();
    }
    c.restore();
  }

  function drawNoteArcs(c, score, minX, maxX, pulse, lowEffects, time) {
    var arcs = score.noteArcs;
    if (!arcs || !arcs.length) return;

    c.save();
    for (var i = 0; i < arcs.length; i++) {
      var notes = arcs[i].notes;
      if (!notes.length) continue;
      if (notes[notes.length - 1].x < minX - 40 || notes[0].x > maxX + 40) continue;

      // Delicate dotted musical ribbon connecting uncollected notes in the arc
      if (!lowEffects) {
        c.strokeStyle = 'rgba(140, 248, 255, 0.20)';
        c.lineWidth = 1.4;
        c.setLineDash([4, 6]);
        c.beginPath();
        var started = false;
        for (var li = 0; li < notes.length; li++) {
          if (notes[li].collected) continue;
          if (!started) { c.moveTo(notes[li].x, notes[li].y); started = true; }
          else c.lineTo(notes[li].x, notes[li].y);
        }
        if (started) c.stroke();
        c.setLineDash([]);
      }

      for (var j = 0; j < notes.length; j++) {
        var n = notes[j];
        if (n.collected) continue;
        var bob = Math.sin(time * 5.2 + n.noteIdx * 0.9) * 2.4;
        var ny = n.y + bob;
        var sz = (n.leader ? 10.5 : 7.0) + pulse * (n.leader ? 3.2 : 1.8);

        if (!lowEffects) {
          c.save();
          c.globalCompositeOperation = 'lighter';
          c.fillStyle = n.leader ? 'rgba(255, 156, 227, 0.28)' : 'rgba(140, 248, 255, 0.22)';
          c.beginPath();
          c.arc(n.x, ny, sz * 1.9, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }

        // Cel-shaded dark rim
        c.fillStyle = '#09111f';
        drawSpark(c, n.x, ny, sz + 2.2);

        // Luminous jewel fill
        c.fillStyle = n.leader ? '#ff9ce3' : (n.noteIdx % 2 === 0 ? '#8cf8ff' : '#fff0a8');
        drawSpark(c, n.x, ny, sz);

        // Wing accent on magenta-gold leader note
        if (n.leader) {
          var wing = 6 + pulse * 3;
          c.strokeStyle = '#ffe27a';
          c.lineWidth = 1.8;
          c.beginPath();
          c.moveTo(n.x - sz * 0.65, ny - 1);
          c.quadraticCurveTo(n.x - sz - wing, ny - 7, n.x - sz * 0.5, ny + 3);
          c.moveTo(n.x + sz * 0.65, ny - 1);
          c.quadraticCurveTo(n.x + sz + wing, ny - 7, n.x + sz * 0.5, ny + 3);
          c.stroke();
        }

        // Crisp white center glint
        c.fillStyle = '#ffffff';
        drawSpark(c, n.x, ny, sz * 0.42);
      }
    }
    c.restore();
  }

  function drawBeatTargets(c, score, playerX, liveLeadSec, minX, maxX, pulse, lowEffects, time) {
    var targets = score.beatTargets;
    if (!targets || !targets.length) return;

    c.save();
    for (var i = 0; i < targets.length; i++) {
      var bt = targets[i];
      if (bt.broken) continue;
      if (bt.x < minX - 70 || bt.x > maxX + 70) continue;

      var bob = Math.sin(time * 4.2 + bt.phase) * 3.0;
      var cy = bt.y + bob;
      var r = bt.radius * (0.94 + pulse * 0.14);

      if (!lowEffects) {
        c.save();
        c.globalCompositeOperation = 'lighter';
        c.fillStyle = 'rgba(140, 248, 255, ' + (0.18 + pulse * 0.14).toFixed(3) + ')';
        c.beginPath();
        c.arc(bt.x, cy, r * 1.9, 0, Math.PI * 2);
        c.fill();
        c.restore();
      }

      // Cel-shaded resonant Echo Bell crystal octagon
      c.save();
      c.translate(bt.x, cy);
      c.rotate(Math.sin(time * 2.4 + bt.phase) * 0.12);
      c.beginPath();
      c.moveTo(0, -r * 1.08);
      c.lineTo(r * 0.82, -r * 0.32);
      c.lineTo(r * 0.92, r * 0.56);
      c.lineTo(0, r * 0.96);
      c.lineTo(-r * 0.92, r * 0.56);
      c.lineTo(-r * 0.82, -r * 0.32);
      c.closePath();
      c.fillStyle = '#18374d';
      c.fill();
      c.lineWidth = 2.6;
      c.strokeStyle = '#08101c';
      c.stroke();

      // Inner luminous crystal chime facet
      c.beginPath();
      c.moveTo(0, -r * 0.72);
      c.lineTo(r * 0.54, 0);
      c.lineTo(0, r * 0.62);
      c.lineTo(-r * 0.54, 0);
      c.closePath();
      c.fillStyle = '#8cf8ff';
      c.fill();

      c.fillStyle = '#fff5c8';
      drawSpark(c, 0, -2, 5.5 + pulse * 2.5);
      c.restore();

      if (Math.abs(bt.x - playerX) < 420) {
        drawShrinkingRing(c, bt.x, cy, bt.radius + 2, liveLeadSec, lowEffects);
      }
    }
    c.restore();
  }

  function drawBeatStacks(c, score, playerX, liveLeadSec, minX, maxX, pulse, lowEffects) {
    var stacks = score.beatStacks;
    if (!stacks || !stacks.length) return;

    c.save();
    for (var i = 0; i < stacks.length; i++) {
      var st = stacks[i];
      var firstT = st.tiers[0], lastT = st.tiers[st.tiers.length - 1];
      if (!firstT || lastT.x < minX - 80 || firstT.x > maxX + 80) continue;

      var ringDrawn = false;
      for (var ti = 0; ti < st.tiers.length; ti++) {
        var tier = st.tiers[ti];
        if (tier.broken) continue;
        var isFinal = tier.finalTier;
        var w = isFinal ? 36 : 30;
        var h = 28 + ti * 14;
        var topY = st.floorY - h - pulse * (isFinal ? 5 : 3);
        var cx = tier.x;

        if (!lowEffects) {
          c.save();
          c.globalCompositeOperation = 'lighter';
          c.fillStyle = isFinal
            ? 'rgba(255, 226, 122, ' + (0.20 + pulse * 0.16).toFixed(3) + ')'
            : 'rgba(255, 156, 227, ' + (0.16 + pulse * 0.12).toFixed(3) + ')';
          c.beginPath();
          c.arc(cx, topY + h * 0.4, w * 1.1, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }

        // Ascending totem body (cel-shaded)
        c.fillStyle = isFinal ? '#4a2335' : '#242442';
        c.strokeStyle = '#090d18';
        c.lineWidth = 2.8;
        c.beginPath();
        c.rect(cx - w * 0.5, topY, w, st.floorY - topY);
        c.fill();
        c.stroke();

        // Carved glowing drum bands per tier count (1, 2, or 3 stripes!)
        c.fillStyle = isFinal ? '#ffe27a' : '#ff9ce3';
        for (var b = 0; b <= ti; b++) {
          c.fillRect(cx - w * 0.34, topY + 7 + b * 10, w * 0.68, 4);
        }

        // Crowned spire on final tier (BA-BA-BAAA!)
        if (isFinal) {
          c.fillStyle = '#ffe27a';
          c.strokeStyle = '#090d18';
          c.lineWidth = 2;
          c.beginPath();
          c.moveTo(cx - 10, topY);
          c.lineTo(cx, topY - 14 - pulse * 3);
          c.lineTo(cx + 10, topY);
          c.closePath();
          c.fill();
          c.stroke();
        }

        if (!ringDrawn && Math.abs(cx - playerX) < 420) {
          drawShrinkingRing(c, cx, tier.y, tier.radius, liveLeadSec, lowEffects);
          ringDrawn = true;
        }
      }
    }
    c.restore();
  }

  Rhythm.prototype.draw = function (r, state) {
    var c = r.ctx, score = state.level.score, events = score.events;
    var pulse = this.pulse || 0;
    var dt = Game.Config.FIXED_DT;
    var low = !!state.lowEffects;
    var minX = r._viewMinX, maxX = r._viewMaxX;
    var time = r._realTime || state.time || 0;
    var playerX = state.player ? state.player.x + state.player.w * 0.5 : 0;

    // Live audio-clock leadSec to the exact beat you hear right now!
    // Wraps cleanly around beat 0 (-0.11s .. periodSec - 0.11s) so rings close and flash white-gold right on every drum hit!
    var pSec = this.periodSec || 0.5;
    var offsetBeats = this.rhythmAudio ? (this.rhythmAudio.getAudioOffsetMs() / (pSec * 1000)) : 0;
    var phase = (((this.beatFloat - offsetBeats) % 1) + 1) % 1;
    var sinceBeat = phase * pSec;
    var toNextBeat = (1 - phase) * pSec;
    var liveLeadSec = sinceBeat < 0.11 ? -sinceBeat : toNextBeat;

    // 1. Melody Note Arcs, Echo Bells, and Ascending Rhythm Stacks
    drawNoteArcs(c, score, minX, maxX, pulse, low, time);
    drawBeatTargets(c, score, playerX, liveLeadSec, minX, maxX, pulse, low, time);
    drawBeatStacks(c, score, playerX, liveLeadSec, minX, maxX, pulse, low);

    // 2. Trajectory cues & Live Beat-Locked Shrinking Rings for Jumps, Dashes, Drums, Seals, Orbs & Enemies
    c.save();
    c.lineJoin = c.lineCap = 'round';
    c.textAlign = 'center';
    c.font = 'bold 13px Georgia, serif';

    for (var i = 0; i < events.length; i++) {
      var e = events[i];
      if (e.x > maxX + 120) break;
      if (e.x < minX - 360) continue;

      var spatialLead = (e.tick - this.tick) * dt;
      var emphasis = Math.max(0, 1 - Math.abs(spatialLead) * 3.5);
      var opacity = Math.max(0, Math.min(1, (spatialLead + 0.35) * 3.5));
      var nearPlayer = Math.abs((e.targetX || e.x) - playerX) < 420;

      if (e.kind === 'jump' && opacity > 0) {
        var wide = events[i + 1] && events[i + 1].kind === 'dash';
        var period = score.sections[e.zone].period * dt;
        c.save();
        c.translate(e.x, e.y);
        c.globalAlpha = opacity * (0.68 + 0.32 * pulse);
        for (var j = 0; j <= 6; j++) {
          var f = j / 6, jt = f * (wide ? period : 0.56);
          var alt = -Game.Config.JUMP_VELOCITY * jt - 0.5 * Game.Config.GRAVITY * jt * jt;
          var sz = j ? 2.6 + pulse * 1.4 : 7.5 + emphasis * 4.5;
          c.fillStyle = '#09111f';
          drawSpark(c, jt * Game.Config.RUN_SPEED, -19 - alt, sz + 1.8);
          c.fillStyle = '#c2fff1';
          drawSpark(c, jt * Game.Config.RUN_SPEED, -19 - alt, sz);
        }
        if (i < 3) {
          c.fillStyle = '#09111f';
          c.fillText('SPACE', 1, -74);
          c.fillStyle = '#c2fff1';
          c.fillText('SPACE', 0, -75);
        }
        c.restore();
      } else if (e.kind === 'dash' && opacity > 0) {
        var dTime = score.sections[e.zone].period * dt;
        var dAlt = -Game.Config.JUMP_VELOCITY * dTime - 0.5 * Game.Config.GRAVITY * dTime * dTime;
        c.save();
        c.translate(e.x, e.y - 19 - dAlt);
        c.globalAlpha = opacity * (0.72 + 0.28 * pulse);
        for (var k = 0; k < 2; k++) {
          c.strokeStyle = '#09111f';
          c.lineWidth = 4.6;
          c.beginPath();
          c.moveTo(k * 12 - 7, -10); c.lineTo(k * 12 + 3, 0); c.lineTo(k * 12 - 7, 10);
          c.stroke();
          c.strokeStyle = '#c2fff1';
          c.lineWidth = 2.4;
          c.stroke();
        }
        if (i < 10) {
          c.fillStyle = '#c2fff1';
          c.fillText('SHIFT', 0, -24);
        }
        c.restore();
      } else if (e.kind === 'beatDrum' && nearPlayer && state.level.pogoOrbs[e.pogoId]) {
        var po = state.level.pogoOrbs[e.pogoId];
        if (po.state === 'ready') {
          drawShrinkingRing(c, po.x, po.y, po.radius + 3, liveLeadSec, low);
        }
      } else if (e.kind === 'beatSeal' && nearPlayer && state.level.crystals[e.crystalId]) {
        var cr = state.level.crystals[e.crystalId];
        if (!cr.broken) {
          drawShrinkingRing(c, cr.x + cr.w * 0.5, cr.y + cr.h * 0.55, 32, liveLeadSec, low);
        }
      } else if (e.kind === 'beatOrb' && nearPlayer && state.level.orbs[e.orbId]) {
        var orb = state.level.orbs[e.orbId];
        if (orb.state === 'ready') {
          drawShrinkingRing(c, orb.x, orb.y, orb.radius + 6, liveLeadSec, low);
        }
      } else if (e.kind === 'hit' && nearPlayer && state.level.enemies[e.enemy] && state.level.enemies[e.enemy].hp) {
        var enemy = state.level.enemies[e.enemy];
        drawShrinkingRing(c, enemy.x, enemy.y, enemy.radius + 6, liveLeadSec, low);
      }
    }

    // 3. Expanding cel-shaded dual-tone resonance waves
    for (i = 0; i < this.waves.length; i++) {
      var w = this.waves[i];
      var wt = clamp(w.life / w.dur, 0, 1);
      var wEase = 1 - Math.pow(1 - wt, 3);
      var rad = w.r0 + (w.r1 - w.r0) * wEase;
      var wa = 1 - wt;
      c.save();
      c.globalAlpha = wa * 0.88;
      if (!low) c.globalCompositeOperation = 'lighter';
      c.strokeStyle = w.color;
      c.lineWidth = Math.max(1.2, 4.2 * wa);
      c.beginPath();
      c.arc(w.x, w.y, rad, 0, Math.PI * 2);
      c.stroke();

      c.strokeStyle = w.inner;
      c.lineWidth = Math.max(0.8, 1.8 * wa);
      c.beginPath();
      c.arc(w.x, w.y, rad * 0.82, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }

    // 4. Crisp floating judgment labels (TAM RİTİM / GÜZEL)
    c.font = '700 12px "Segoe UI", system-ui, sans-serif';
    for (i = 0; i < this.popups.length; i++) {
      var pop = this.popups[i];
      var pt = clamp(pop.life / pop.dur, 0, 1);
      var py = pop.y - pt * 26;
      var pa = pt < 0.2 ? pt / 0.2 : Math.max(0, 1 - (pt - 0.2) / 0.8);
      c.save();
      c.globalAlpha = pa;
      c.fillStyle = '#070c16';
      c.fillText(pop.text, pop.x + 1, py + 1);
      c.fillStyle = pop.color;
      c.fillText(pop.text, pop.x, py);
      c.restore();
    }

    c.restore();
  };

  Game.Rhythm = Rhythm;
})(window.Game);
