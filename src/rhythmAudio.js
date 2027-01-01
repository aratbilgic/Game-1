(function (Game) {
  'use strict';

  var OFFSET_STORAGE_KEY = 'aether_leap_audio_offset_ms';
  var GUIDE_STORAGE_KEY = 'aether_leap_rhythm_guide';
  var LOOKAHEAD_SEC = 0.12;
  var SCHEDULER_MS = 25;

  var GROOVE_NAMES = [
    'TEMEL AKIŞ',
    'KATMAN I · PERKÜSYON',
    'KATMAN II · YAYLI & ARP',
    'KATMAN III · KORNO & SENKOP',
    'KATMAN IV · AETHER SENFONİSİ'
  ];

  // Palette-specific groove patterns (4 sub-steps per beat = 16th-note grid)
  var ARP_ORDERS = [
    [0, 2, 3, 5, 4, 3, 2, 1],
    [0, 1, 3, 4, 6, 4, 3, 2],
    [0, 2, 4, 3, 5, 4, 2, 1],
    [0, 2, 4, 6, 7, 5, 4, 2]
  ];

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function safeFreq(f) {
    return isFinite(f) && f > 24 && f < 16000 ? f : 220;
  }

  function loadOffsetMs() {
    try {
      var raw = localStorage.getItem(OFFSET_STORAGE_KEY);
      if (raw !== null) {
        var v = parseInt(raw, 10);
        if (isFinite(v)) return clamp(Math.round(v / 10) * 10, -80, 80);
      }
    } catch (e) {}
    return 0;
  }

  function loadGuideEnabled() {
    try {
      return localStorage.getItem(GUIDE_STORAGE_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function RhythmAudio(audio) {
    this.audio = audio;
    this.audioOffsetMs = loadOffsetMs();
    this.metronomeEnabled = loadGuideEnabled();

    this._timer = null;
    this._active = false;
    this._moving = false;
    this._suspended = false;

    this._palette = 0;
    this._periodSec = 0.5;
    this._clockOrigin = 0;
    this._lastCourseSec = 0;
    this._nextSubIdx = -1;
    this._lastBeatScheduled = -1;

    this.grooveLevel = 0;
    this.maxGrooveLevel = 0;
    this.grooveHits = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.beatsSinceHit = 0;
    this.addedSteps = new Array(16);
    this._layerGain = [1, 0, 0, 0, 0];
    this._lastSectionKey = -1;

    this.reset();
  }

  RhythmAudio.GROOVE_NAMES = GROOVE_NAMES;

  RhythmAudio.prototype.getAudioOffsetMs = function () {
    return this.audioOffsetMs;
  };

  RhythmAudio.prototype.setAudioOffsetMs = function (ms) {
    this.audioOffsetMs = clamp(Math.round(Number(ms) / 10) * 10, -80, 80);
    try {
      localStorage.setItem(OFFSET_STORAGE_KEY, String(this.audioOffsetMs));
    } catch (e) {}
    return this.audioOffsetMs;
  };

  RhythmAudio.prototype.isMetronomeEnabled = function () {
    return this.metronomeEnabled;
  };

  RhythmAudio.prototype.setMetronomeEnabled = function (enabled) {
    this.metronomeEnabled = !!enabled;
    try {
      localStorage.setItem(GUIDE_STORAGE_KEY, this.metronomeEnabled ? '1' : '0');
    } catch (e) {}
    return this.metronomeEnabled;
  };

  RhythmAudio.prototype.getScales = function () {
    var AE = Game.AudioEngine;
    return (AE && AE.BIOME_SCALES) || [
      [293.66, 329.63, 369.99, 392.00, 440.00, 493.88, 554.37, 587.33],
      [277.18, 311.13, 329.63, 369.99, 415.30, 440.00, 493.88, 554.37],
      [261.63, 293.66, 311.13, 349.23, 392.00, 415.30, 466.16, 523.25],
      [277.18, 311.13, 349.23, 369.99, 415.30, 466.16, 523.25, 554.37]
    ];
  };

  RhythmAudio.prototype.getChords = function () {
    var AE = Game.AudioEngine;
    return (AE && AE.BIOME_STRINGS) || [
      [146.83, 220.00, 293.66, 369.99, 440.00],
      [138.59, 207.65, 277.18, 329.63, 415.30],
      [130.81, 196.00, 261.63, 311.13, 392.00],
      [138.59, 207.65, 277.18, 349.23, 415.30]
    ];
  };

  RhythmAudio.prototype.reset = function () {
    this._stopScheduler();
    this._active = false;
    this._moving = false;
    this._nextSubIdx = -1;
    this._lastBeatScheduled = -1;
    this._lastCourseSec = 0;
    this.grooveLevel = 0;
    this.maxGrooveLevel = 0;
    this.grooveHits = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.beatsSinceHit = 0;
    this._lastSectionKey = -1;
    for (var i = 0; i < 16; i++) this.addedSteps[i] = null;
    this._layerGain = [1, 0, 0, 0, 0];
  };

  RhythmAudio.prototype.resetForCheckpoint = function (sectionIndex) {
    this._stopScheduler();
    this._moving = false;
    this._nextSubIdx = -1;
    this._lastBeatScheduled = -1;
    this.streak = 0;
    this.beatsSinceHit = 0;
    // Softly drop groove to 0/1 on checkpoint respawn; clear current section's looper steps
    this.grooveLevel = this.grooveLevel > 1 ? 1 : 0;
    this.grooveHits = this.grooveLevel === 1 ? 1 : 0;
    for (var i = 0; i < 16; i++) {
      if (this.addedSteps[i] && (sectionIndex === undefined || this.addedSteps[i].section === sectionIndex)) {
        this.addedSteps[i] = null;
      }
    }
    this._syncLayerTargets();
  };

  RhythmAudio.prototype.setSuspended = function (paused) {
    this._suspended = !!paused;
    if (this._suspended) {
      this._stopScheduler();
      this._nextSubIdx = -1;
    } else if (this._active && this._moving) {
      this._resyncClock();
      this._startScheduler();
    }
  };

  RhythmAudio.prototype.deactivate = function () {
    this._active = false;
    this._moving = false;
    this._stopScheduler();
    this._nextSubIdx = -1;
  };

  RhythmAudio.prototype._computeGrooveLevel = function (hits) {
    if (hits >= 10) return 4;
    if (hits >= 6) return 3;
    if (hits >= 3) return 2;
    if (hits >= 1) return 1;
    return 0;
  };

  RhythmAudio.prototype._syncLayerTargets = function () {
    for (var lv = 1; lv <= 4; lv++) {
      if (lv > this.grooveLevel && this._layerGain[lv] > 0.35) {
        this._layerGain[lv] = 0.35;
      }
    }
  };

  RhythmAudio.prototype.registerHit = function (judgment, stepIndex, kind, sectionIndex, noteIdx) {
    var prevLevel = this.grooveLevel;
    if (judgment === 'perfect' || judgment === 'good') {
      this.beatsSinceHit = 0;
      this.streak++;
      if (this.streak > this.bestStreak) this.bestStreak = this.streak;
      this.grooveHits += judgment === 'perfect' ? 2 : 1;
      var nextLevel = this._computeGrooveLevel(this.grooveHits);
      if (nextLevel > this.grooveLevel) {
        this.grooveLevel = nextLevel;
        if (this.grooveLevel > this.maxGrooveLevel) this.maxGrooveLevel = this.grooveLevel;
      }
      // Sound Shapes / Live Beat Looper: lock this beat step into the 16-beat phrase loop
      if (typeof stepIndex === 'number' && isFinite(stepIndex) &&
          (judgment === 'perfect' || kind === 'beatTarget' || kind === 'beatDrum' || kind === 'beatStack' || kind === 'beatSeal')) {
        var slot = ((Math.round(stepIndex) % 16) + 16) % 16;
        this.addedSteps[slot] = {
          kind: kind || 'beatTarget',
          noteIdx: typeof noteIdx === 'number' ? noteIdx : slot,
          palette: this._palette,
          section: sectionIndex !== undefined ? sectionIndex : this._lastSectionKey,
          energy: judgment === 'perfect' ? 1.0 : 0.72,
          phrasesLeft: 4
        };
      }
    } else {
      // Flow-first: offbeat resets streak but does not drop groove violently or silence music
      this.streak = 0;
      this.beatsSinceHit += 2;
    }
    return {
      levelChanged: this.grooveLevel > prevLevel,
      grooveLevel: this.grooveLevel,
      grooveName: GROOVE_NAMES[this.grooveLevel] || ''
    };
  };

  RhythmAudio.prototype.getActiveStepCount = function () {
    var c = 0;
    for (var i = 0; i < 16; i++) if (this.addedSteps[i]) c++;
    return c;
  };

  RhythmAudio.prototype._resyncClock = function () {
    var a = this.audio;
    if (!a || !a.ctx) return;
    var clk = a.getRhythmClock ? a.getRhythmClock() : null;
    if (clk && isFinite(clk.trackStartTime)) {
      this._clockOrigin = clk.trackStartTime;
      this._periodSec = clk.beatSec;
      var subDurC = this._periodSec * 0.25;
      this._nextSubIdx = Math.floor(Math.max(0, a.ctx.currentTime - this._clockOrigin) / subDurC) + 1;
      return;
    }
    this._clockOrigin = a.ctx.currentTime - this._lastCourseSec;
    var subDur = this._periodSec * 0.25;
    this._nextSubIdx = Math.floor(this._lastCourseSec / subDur) + 1;
  };

  // Sample-exact lock directly onto AudioEngine's playing MP3 BufferSource.start hardware clock!
  RhythmAudio.prototype.syncToClock = function (clock, active, sectionKey) {
    this._active = !!active;
    if (!this._active || this._suspended || !clock) {
      this._moving = false;
      this._stopScheduler();
      return;
    }

    var a = this.audio;
    if (!a || !a.initialized || !a.ctx) return;

    var pSec = isFinite(clock.beatSec) && clock.beatSec > 0.15 ? clock.beatSec : 0.5;
    var origin = isFinite(clock.trackStartTime) ? clock.trackStartTime : a.ctx.currentTime;
    var pal = clock.palette || 0;
    var sectionChanged = sectionKey !== undefined && sectionKey !== this._lastSectionKey;

    if (sectionChanged) {
      this._lastSectionKey = sectionKey;
      for (var s = 0; s < 16; s++) {
        if (this.addedSteps[s] && this.addedSteps[s].section !== sectionKey) {
          this.addedSteps[s] = null;
        }
      }
    }

    var originChanged = Math.abs(origin - this._clockOrigin) > 0.008;
    var tempoChanged = Math.abs(pSec - this._periodSec) > 0.001 || pal !== this._palette;
    this._palette = pal;
    this._periodSec = pSec;
    this._lastCourseSec = Math.max(0, a.ctx.currentTime - origin);

    if (!this._moving || tempoChanged || originChanged || this._nextSubIdx < 0) {
      this._moving = true;
      this._clockOrigin = origin;
      var subDur = this._periodSec * 0.25;
      this._nextSubIdx = Math.floor(Math.max(0, a.ctx.currentTime - origin) / subDur) + 1;
    }

    this._startScheduler();
  };

  RhythmAudio.prototype.sync = function (courseSec, periodSec, palette, moving, active, sectionKey) {
    this._active = !!active;
    if (!this._active || this._suspended) {
      this._moving = false;
      this._stopScheduler();
      return;
    }

    var a = this.audio;
    if (!a || !a.initialized || !a.ctx) return;

    var pSec = isFinite(periodSec) && periodSec > 0.15 ? periodSec : 0.5;
    var cSec = Math.max(0, isFinite(courseSec) ? courseSec : 0);
    var sectionChanged = sectionKey !== undefined && sectionKey !== this._lastSectionKey;

    if (sectionChanged) {
      this._lastSectionKey = sectionKey;
      // Clear stale section looper steps so each new section builds fresh musical layers
      for (var s = 0; s < 16; s++) {
        if (this.addedSteps[s] && this.addedSteps[s].section !== sectionKey) {
          this.addedSteps[s] = null;
        }
      }
    }

    var tempoChanged = Math.abs(pSec - this._periodSec) > 0.002 || palette !== this._palette;
    this._palette = palette || 0;
    this._periodSec = pSec;
    this._lastCourseSec = cSec;

    if (!moving) {
      if (this._moving) {
        this._moving = false;
        this._stopScheduler();
        this._nextSubIdx = -1;
      }
      return;
    }

    var now = a.ctx.currentTime;
    var expectedCourse = now - this._clockOrigin;
    var drift = Math.abs(expectedCourse - cSec);

    if (!this._moving || tempoChanged || this._nextSubIdx < 0 || drift > 0.075) {
      this._moving = true;
      this._clockOrigin = now - cSec;
      var subDur = this._periodSec * 0.25;
      this._nextSubIdx = Math.floor(cSec / subDur) + 1;
    } else {
      // Gentle phase lock without jarring jumps
      this._clockOrigin += ((now - cSec) - this._clockOrigin) * 0.18;
    }

    this._startScheduler();
  };

  RhythmAudio.prototype._startScheduler = function () {
    if (this._timer || this._suspended || !this._active) return;
    var self = this;
    this._timer = setInterval(function () {
      self._scheduleWindow();
    }, SCHEDULER_MS);
    this._scheduleWindow();
  };

  RhythmAudio.prototype._stopScheduler = function () {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  };

  RhythmAudio.prototype._scheduleWindow = function () {
    var a = this.audio;
    if (!this._active || !this._moving || this._suspended || !a || !a.initialized || !a.ctx || a.ctx.state !== 'running') {
      return;
    }

    var now = a.ctx.currentTime;
    var subDur = this._periodSec * 0.25;
    if (subDur <= 0.04) return;

    // Smoothly ramp groove layer gains (~0.32s entry, gentle decay)
    for (var lv = 1; lv <= 4; lv++) {
      var target = lv <= this.grooveLevel ? 1 : 0;
      this._layerGain[lv] += (target - this._layerGain[lv]) * (target > this._layerGain[lv] ? 0.14 : 0.08);
    }

    // Safety guard: never dump a burst of notes if tab lagged
    var currentSub = Math.floor((now - this._clockOrigin) / subDur);
    if (this._nextSubIdx < currentSub - 1) {
      this._nextSubIdx = currentSub;
    }

    var scheduled = 0;
    while (scheduled < 4) {
      var when = this._clockOrigin + this._nextSubIdx * subDur;
      if (when > now + LOOKAHEAD_SEC) break;
      if (when >= now - 0.015) {
        this._triggerSubStep(this._nextSubIdx, Math.max(now + 0.002, when));
      }
      this._nextSubIdx++;
      scheduled++;
    }
  };

  RhythmAudio.prototype._triggerSubStep = function (subIdx, when) {
    var a = this.audio;
    if (!a || a.muted || !a.ctx) return;

    var beatIdx = Math.floor(subIdx / 4);
    var sub = ((subIdx % 4) + 4) % 4;
    var beatInBar = ((beatIdx % 4) + 4) % 4;
    var phraseStep = ((beatIdx % 16) + 16) % 16;

    // Track quiet beats without hits -> softly step down 1 groove level after 8 missed beats
    if (sub === 0 && beatIdx !== this._lastBeatScheduled) {
      this._lastBeatScheduled = beatIdx;
      this.beatsSinceHit++;
      if (this.beatsSinceHit >= 8 && this.grooveLevel > 0) {
        this.grooveLevel--;
        this.grooveHits = [0, 1, 3, 6, 10][this.grooveLevel];
        this.beatsSinceHit = 3;
      }
    }

    var pal = this._palette % 4;
    var chords = this.getChords();
    var scales = this.getScales();
    var chord = chords[pal] || chords[0];
    var scale = scales[pal] || scales[0];

    // Optional gentle metronome pulse guide (off by default; configurable in Settings)
    if (this.metronomeEnabled && sub === 0) {
      this._playPulseGuide(when, beatInBar === 0);
    }

    // --- LAYER 1: Percussion / Groove Pulse (Taiko/Kick + Rimshot/Clap + 16th Shaker) ---
    var g1 = this._layerGain[1];
    if (g1 > 0.04) {
      if (sub === 0 && (beatInBar === 0 || beatInBar === 2)) {
        this._playGrooveKick(when, 0.24 * g1);
      } else if (sub === 2 && beatInBar === 2 && (pal >= 1 || this.grooveLevel >= 3)) {
        this._playGrooveKick(when, 0.16 * g1);
      }
      if (sub === 0 && (beatInBar === 1 || beatInBar === 3)) {
        this._playRimClap(when, 0.19 * g1);
      }
      // Subtle 16th shaker groove
      if (sub === 2 || (this.grooveLevel >= 2 && (sub === 1 || sub === 3))) {
        this._playShaker(when, (sub === 2 ? 0.068 : 0.036) * g1, sub === 2);
      }
    }

    // --- LAYER 2: Rhythmic Spiccato Strings & Harp Arpeggio ---
    var g2 = this._layerGain[2];
    if (g2 > 0.04 && (sub === 0 || sub === 2)) {
      var order = ARP_ORDERS[pal] || ARP_ORDERS[0];
      var arpPos = (beatIdx * 2 + (sub === 2 ? 1 : 0)) % order.length;
      var noteF = scale[order[arpPos] % scale.length];
      this._playNotePluck(noteF, when, 0.062 * g2, false);
      if (sub === 0 && (beatInBar === 0 || beatInBar === 2)) {
        this._playChordStab([chord[0], chord[2], chord[3]], when, 0.075 * g2, 'strings');
      }
    }

    // --- LAYER 3: Heroic Brass Horn Riffs & Syncopated Cymbal Fills ---
    var g3 = this._layerGain[3];
    if (g3 > 0.04) {
      if (sub === 0 && (phraseStep === 0 || phraseStep === 6 || phraseStep === 8 || phraseStep === 12)) {
        var hornNote = chord[(phraseStep === 6 ? 3 : phraseStep === 12 ? 2 : 1) % chord.length];
        a._playBrassHorn(hornNote, when, 0.064 * g3, this._periodSec * 1.35, 0.24);
      }
      if (sub === 2 && beatInBar === 3) {
        this._playRimClap(when, 0.13 * g3);
        this._playShaker(when, 0.085 * g3, true);
      }
      if (sub === 0 && phraseStep === 14) {
        a._playCymbalSwell(when, this._periodSec * 1.8, 0.055 * g3);
      }
    }

    // --- LAYER 4: Aether Symphony (Ethereal Choir + Double Percussion Peak) ---
    var g4 = this._layerGain[4];
    if (g4 > 0.04) {
      if (sub === 0 && (phraseStep === 0 || phraseStep === 8)) {
        a._playChoirChord([chord[2], chord[3], chord[4]], when, 0.056 * g4, this._periodSec * 3.8);
      }
      if (sub === 2 && (beatInBar === 1 || beatInBar === 3)) {
        this._playGrooveKick(when, 0.14 * g4);
      }
      if (sub === 0 && beatInBar === 0) {
        a._playTimpani(chord[0] * 0.5, when, 0.15 * g4);
      }
    }

    // --- LIVE 16-STEP BEAT LOOPER (Player-added accents play back in the groove!) ---
    if (sub === 0) {
      var step = this.addedSteps[phraseStep];
      if (step) {
        var sChord = chords[step.palette % 4] || chord;
        var sScale = scales[step.palette % 4] || scale;
        var e = step.energy || 0.8;
        if (step.kind === 'beatDrum') {
          a._playTimpani(sChord[0] * 0.5, when, 0.14 * e);
          this._playGrooveKick(when, 0.16 * e);
        } else if (step.kind === 'beatStack' || step.kind === 'beatSeal') {
          this._playRimClap(when, 0.16 * e);
          this._playChordStab([sChord[1], sChord[2], sChord[4]], when, 0.068 * e, 'strings');
        } else {
          this._playRimClap(when, 0.13 * e);
          this._playNotePluck(sScale[step.noteIdx % sScale.length] * 2, when, 0.048 * e, false);
        }
        step.phrasesLeft--;
        if (step.phrasesLeft <= 0) {
          this.addedSteps[phraseStep] = null;
        }
      }
    }
  };

  // Micro-quantize musical payoff to nearest 16th-note if within <= 40 ms; otherwise instant.
  RhythmAudio.prototype._quantizedTime = function (instant) {
    var a = this.audio;
    if (!a || !a.ctx) return 0;
    var now = a.ctx.currentTime;
    if (instant || !this._active || !this._moving || this._periodSec <= 0.15) {
      return now + 0.003;
    }
    var subDur = this._periodSec * 0.25;
    var curSub = (now - this._clockOrigin) / subDur;
    var nextSubTime = this._clockOrigin + Math.ceil(curSub) * subDur;
    var delta = nextSubTime - now;
    if (delta >= 0 && delta <= 0.04) {
      return nextSubTime;
    }
    return now + 0.003;
  };

  // Per-Hit Musical Payoff triggered directly by player interactions
  RhythmAudio.prototype.playInteractiveHit = function (kind, judgment, opts) {
    var a = this.audio;
    if (!a || !a.initialized || !a.ctx || a.muted) return;

    opts = opts || {};
    var now = a.ctx.currentTime;
    if (judgment === 'offbeat') {
      this._playOffbeatThud(now + 0.002);
      return;
    }

    var when = this._quantizedTime(kind === 'noteArc');
    var pal = (opts.palette !== undefined ? opts.palette : this._palette) % 4;
    var chords = this.getChords();
    var scales = this.getScales();
    var chord = chords[pal] || chords[0];
    var scale = scales[pal] || scales[0];
    var isPerf = judgment === 'perfect';
    var boost = isPerf ? 1.0 : 0.78;

    if (kind === 'noteArc') {
      var nIdx = (opts.noteIdx || 0) % scale.length;
      var oct = opts.noteIdx >= scale.length ? 2 : 1;
      var freq = scale[nIdx] * oct;
      this._playNotePluck(freq, when, 0.115 * boost, !!opts.leader);
      if (opts.leader) {
        this._playChordStab([chord[1], chord[2], chord[4]], when, 0.085 * boost, 'strings');
      }
      return;
    }

    if (kind === 'beatDrum') {
      a._playTimpani(chord[0] * 0.5, when, 0.28 * boost);
      this._playGrooveKick(when, 0.30 * boost);
      this._playNotePluck(scale[(opts.noteIdx || 3) % scale.length] * 2, when + 0.01, 0.095 * boost, true);
      return;
    }

    if (kind === 'beatStack') {
      var tier = opts.tier || 0;
      var isFinal = !!opts.finalTier;
      var riseMult = tier === 0 ? 1.0 : tier === 1 ? 1.25 : 1.5;
      this._playRimClap(when, 0.24 * boost);
      this._playGrooveKick(when, 0.20 * boost);
      this._playChordStab(
        [chord[1] * riseMult, chord[2] * riseMult, chord[3] * riseMult],
        when,
        (isFinal ? 0.15 : 0.11) * boost,
        isFinal ? 'brass' : 'strings'
      );
      if (isFinal) {
        a._playBrassHorn(chord[2], when + 0.01, 0.12 * boost, 0.65, 0.15);
        a._playTimpani(chord[0] * 0.5, when, 0.26 * boost);
        a._playCymbalSwell(when, 0.42, 0.09 * boost);
      }
      return;
    }

    if (kind === 'beatSeal') {
      if (opts.broken) {
        // Grand orchestral sforzando on seal shatter
        a._playTimpani(chord[0] * 0.5, when, 0.32 * boost);
        this._playGrooveKick(when, 0.28 * boost);
        this._playRimClap(when, 0.24 * boost);
        a._playCymbalSwell(when, 0.65, 0.12 * boost);
        a._playBrassHorn(chord[2], when + 0.01, 0.13 * boost, 0.95, 0.2);
        this._playChordStab([chord[1], chord[2], chord[3], chord[4]], when, 0.15 * boost, 'brass');
      } else {
        // Resonant first hit on 2-hit seal
        this._playRimClap(when, 0.22 * boost);
        this._playChordStab([chord[0], chord[2], chord[3]], when, 0.11 * boost, 'strings');
      }
      return;
    }

    if (kind === 'beatOrb') {
      a._playHarpArp([scale[0], scale[2], scale[4], scale[5], scale[6] || scale[0] * 2], when, 0.045, 0.095 * boost, -0.2);
      a._playBrassHorn(chord[2], when + 0.02, 0.10 * boost, 0.72, 0.22);
      return;
    }

    if (kind === 'boss') {
      a._playTimpani(chord[0] * 0.5, when, 0.28 * boost);
      this._playRimClap(when, 0.22 * boost);
      a._playBrassHorn(chord[isPerf ? 4 : 2] * 0.5, when + 0.01, 0.11 * boost, 0.55, 0.18);
      this._playChordStab([chord[0], chord[2], chord[4]], when, 0.13 * boost, 'brass');
      return;
    }

    if (kind === 'jump' || kind === 'dash') {
      if (kind === 'dash') {
        this._playRimClap(when, 0.16 * boost);
        this._playShaker(when, 0.09 * boost, true);
      } else {
        this._playGrooveKick(when, 0.18 * boost);
      }
      this._playNotePluck(scale[(opts.noteIdx || 0) % scale.length], when, 0.065 * boost, false);
      return;
    }

    // Default: beatTarget / walker rhythmic strike
    this._playRimClap(when, 0.24 * boost);
    this._playGrooveKick(when, 0.18 * boost);
    this._playChordStab([chord[1], chord[2], chord[4]], when, 0.115 * boost, 'strings');
    if (isPerf) {
      this._playNotePluck(scale[(opts.noteIdx || 4) % scale.length] * 2, when + 0.008, 0.075, false);
    }
  };

  // --- ACOUSTIC / ORCHESTRAL PERCUSSION & HARMONIC SYNTHS ---

  // 1. Clean punchy acoustic bass drum (taiko/kick — tight, never muddy)
  RhythmAudio.prototype._playGrooveKick = function (when, vol) {
    var a = this.audio, ctx = a.ctx;
    var out = ctx.createGain();
    out.gain.setValueAtTime(0.0008, when);
    out.gain.linearRampToValueAtTime(vol, when + 0.006);
    out.gain.exponentialRampToValueAtTime(0.0008, when + 0.24);

    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(124, when);
    osc.frequency.exponentialRampToValueAtTime(48, when + 0.068);
    osc.connect(out);

    var body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(98, when);
    body.frequency.exponentialRampToValueAtTime(52, when + 0.05);
    var bg = ctx.createGain();
    bg.gain.setValueAtTime(0.28, when);
    bg.gain.exponentialRampToValueAtTime(0.001, when + 0.08);
    body.connect(bg);
    bg.connect(out);

    out.connect(a.musicBus);
    if (a.hallIn) {
      var send = ctx.createGain();
      send.gain.value = 0.16;
      out.connect(send);
      send.connect(a.hallIn);
    }

    osc.start(when);
    body.start(when);
    osc.stop(when + 0.26);
    body.stop(when + 0.10);

    // Subtle felt mallet click
    if (a.brownBuffer) {
      var mal = ctx.createBufferSource();
      mal.buffer = a.brownBuffer;
      var lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 340;
      var mg = ctx.createGain();
      mg.gain.setValueAtTime(vol * 0.38, when);
      mg.gain.exponentialRampToValueAtTime(0.001, when + 0.045);
      mal.connect(lp);
      lp.connect(mg);
      mg.connect(a.musicBus);
      mal.start(when, Math.random() * 1.4, 0.06);
    }
  };

  // 2. Dry woody rimshot + staggered organic flamenco/Rayman handclap (zero harsh white noise!)
  RhythmAudio.prototype._playRimClap = function (when, vol) {
    var a = this.audio, ctx = a.ctx;
    var panner = a._makePanner ? a._makePanner(0.08) : ctx.createGain();
    panner.connect(a.musicBus);
    if (a.hallIn) {
      var send = ctx.createGain();
      send.gain.value = 0.24;
      panner.connect(send);
      send.connect(a.hallIn);
    }

    // Crisp wooden rim knock
    var wood = ctx.createOscillator();
    wood.type = 'triangle';
    wood.frequency.setValueAtTime(430, when);
    wood.frequency.exponentialRampToValueAtTime(250, when + 0.022);
    var wg = ctx.createGain();
    wg.gain.setValueAtTime(0.001, when);
    wg.gain.linearRampToValueAtTime(vol * 0.55, when + 0.002);
    wg.gain.exponentialRampToValueAtTime(0.0008, when + 0.042);
    wood.connect(wg);
    wg.connect(panner);
    wood.start(when);
    wood.stop(when + 0.048);

    // Organic 3-tap staggered handclap body using filtered pink noise
    if (a.pinkBuffer) {
      var taps = [0, 0.009, 0.018];
      for (var i = 0; i < taps.length; i++) {
        var t = when + taps[i];
        var src = ctx.createBufferSource();
        src.buffer = a.pinkBuffer;
        var bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1180 + i * 240;
        bp.Q.value = 1.65;
        var cg = ctx.createGain();
        var dur = i === 2 ? 0.115 : 0.032;
        cg.gain.setValueAtTime(0.001, t);
        cg.gain.linearRampToValueAtTime(vol * (i === 2 ? 0.82 : 0.45), t + 0.003);
        cg.gain.exponentialRampToValueAtTime(0.0008, t + dur);
        src.connect(bp);
        bp.connect(cg);
        cg.connect(panner);
        src.start(t, Math.random() * 1.8, dur + 0.015);
      }
    }
  };

  // 3. Soft airy 16th-note acoustic shaker/maraca
  RhythmAudio.prototype._playShaker = function (when, vol, accent) {
    var a = this.audio, ctx = a.ctx;
    if (!a.pinkBuffer) return;
    var src = ctx.createBufferSource();
    src.buffer = a.pinkBuffer;
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = accent ? 6100 : 5300;
    bp.Q.value = 2.1;
    var dur = accent ? 0.048 : 0.030;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0005, when);
    g.gain.linearRampToValueAtTime(vol, when + 0.007);
    g.gain.exponentialRampToValueAtTime(0.0005, when + dur);
    var panner = a._makePanner ? a._makePanner(-0.18) : ctx.createGain();
    src.connect(bp);
    bp.connect(g);
    g.connect(panner);
    panner.connect(a.musicBus);
    src.start(when, Math.random() * 2.0, dur + 0.01);
  };

  // 4. Punchy acoustic string / horn chord stab locked to biome harmony
  RhythmAudio.prototype._playChordStab = function (freqs, when, vol, style) {
    var a = this.audio, ctx = a.ctx;
    if (!freqs || !freqs.length) return;
    var isBrass = style === 'brass';
    var dur = isBrass ? 0.42 : 0.28;
    var perVoice = vol / Math.sqrt(freqs.length);

    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = isBrass ? 1.4 : 1.1;
    lp.frequency.setValueAtTime(isBrass ? 3600 : 2800, when);
    lp.frequency.exponentialRampToValueAtTime(isBrass ? 920 : 680, when + dur * 0.85);

    var env = ctx.createGain();
    env.gain.setValueAtTime(0.0006, when);
    env.gain.linearRampToValueAtTime(1.0, when + 0.009);
    env.gain.exponentialRampToValueAtTime(0.0006, when + dur);

    var panner = a._makePanner ? a._makePanner(isBrass ? 0.14 : -0.14) : ctx.createGain();
    lp.connect(env);
    env.connect(panner);
    panner.connect(a.musicBus);
    if (a.hallIn) {
      var send = ctx.createGain();
      send.gain.value = 0.28;
      panner.connect(send);
      send.connect(a.hallIn);
    }

    for (var i = 0; i < freqs.length; i++) {
      var f = safeFreq(freqs[i]);
      var osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.setValueAtTime(f, when);
      osc1.detune.setValueAtTime(-5, when);
      var osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(f, when);
      osc2.detune.setValueAtTime(5, when);

      var vg = ctx.createGain();
      vg.gain.value = perVoice;
      osc1.connect(vg);
      osc2.connect(vg);
      vg.connect(lp);
      osc1.start(when);
      osc2.start(when);
      osc1.stop(when + dur + 0.04);
      osc2.stop(when + dur + 0.04);
    }
  };

  // 5. Warm celesta / concert harp note pluck for Note Arcs & harmonic sparkles
  RhythmAudio.prototype._playNotePluck = function (freq, when, vol, isLeader) {
    var a = this.audio, ctx = a.ctx;
    var f = safeFreq(freq);
    var dur = isLeader ? 0.82 : 0.56;

    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(5400, f * 5.2), when);
    lp.frequency.exponentialRampToValueAtTime(Math.max(520, f * 1.5), when + dur * 0.72);

    var g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0005, when);
    g1.gain.linearRampToValueAtTime(vol, when + 0.007);
    g1.gain.exponentialRampToValueAtTime(0.0005, when + dur);

    var osc1 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(f, when);

    var osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(safeFreq(f * 2), when);
    var g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0005, when);
    g2.gain.linearRampToValueAtTime(vol * (isLeader ? 0.36 : 0.24), when + 0.005);
    g2.gain.exponentialRampToValueAtTime(0.0005, when + dur * 0.45);

    var panner = a._makePanner ? a._makePanner(-0.18 + Math.random() * 0.36) : ctx.createGain();
    osc1.connect(g1);
    osc2.connect(g2);
    g1.connect(lp);
    g2.connect(lp);
    lp.connect(panner);
    panner.connect(a.sfxBus);
    if (a.hallIn) {
      var send = ctx.createGain();
      send.gain.value = 0.32;
      panner.connect(send);
      send.connect(a.hallIn);
    }

    osc1.start(when);
    osc2.start(when);
    osc1.stop(when + dur + 0.04);
    osc2.stop(when + dur + 0.04);

    // Leader note adds a luminous fifth sparkle
    if (isLeader) {
      var osc3 = ctx.createOscillator();
      osc3.type = 'sine';
      osc3.frequency.setValueAtTime(safeFreq(f * 1.498), when + 0.012);
      var g3 = ctx.createGain();
      g3.gain.setValueAtTime(0.0005, when + 0.012);
      g3.gain.linearRampToValueAtTime(vol * 0.30, when + 0.02);
      g3.gain.exponentialRampToValueAtTime(0.0005, when + dur * 0.7);
      osc3.connect(g3);
      g3.connect(lp);
      osc3.start(when + 0.012);
      osc3.stop(when + dur * 0.75);
    }
  };

  // 6. Soft muted wooden knock for offbeat strikes (never an ugly buzzer!)
  RhythmAudio.prototype._playOffbeatThud = function (when) {
    var a = this.audio, ctx = a.ctx;
    if (a.thudBuffer) {
      var src = ctx.createBufferSource();
      src.buffer = a.thudBuffer;
      src.playbackRate.value = 0.78;
      var lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.16, when);
      g.gain.exponentialRampToValueAtTime(0.001, when + 0.09);
      src.connect(lp);
      lp.connect(g);
      g.connect(a.sfxBus);
      src.start(when, 0, 0.11);
      return;
    }
    var osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(165, when);
    osc.frequency.exponentialRampToValueAtTime(92, when + 0.06);
    var og = ctx.createGain();
    og.gain.setValueAtTime(0.10, when);
    og.gain.exponentialRampToValueAtTime(0.001, when + 0.07);
    osc.connect(og);
    og.connect(a.sfxBus);
    osc.start(when);
    osc.stop(when + 0.08);
  };

  // 7. Very soft organic woodblock pulse guide (only when enabled in Settings)
  RhythmAudio.prototype._playPulseGuide = function (when, isDownbeat) {
    var a = this.audio, ctx = a.ctx;
    var osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isDownbeat ? 520 : 390, when);
    osc.frequency.exponentialRampToValueAtTime(isDownbeat ? 360 : 280, when + 0.025);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0005, when);
    g.gain.linearRampToValueAtTime(isDownbeat ? 0.048 : 0.030, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0005, when + 0.038);
    osc.connect(g);
    g.connect(a.musicBus);
    osc.start(when);
    osc.stop(when + 0.045);
  };

  Game.RhythmAudio = RhythmAudio;
})(window.Game);
