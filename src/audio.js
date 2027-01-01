(function () {
  window.Game = window.Game || {};

  // Musical scales matched to the exact measured keys of the 4 active soundtrack tracks:
  // 0: Forest Rune Run (117 BPM)
  // 1: Voxel Revolution   (122 BPM, C# Minor)
  // 2: 8bit Dungeon Boss  (134 BPM, C Minor)
  // 3: Neon Laser Horizon (160 BPM, C# Major)
  var PENTATONIC_D = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66];
  var BIOME_SCALES = [
    [293.66, 329.63, 349.23, 392.00, 440.00, 466.16, 523.25, 587.33], // 0: D minor
    [277.18, 311.13, 329.63, 369.99, 415.30, 440.00, 493.88, 554.37], // 1: C# Minor
    [261.63, 293.66, 311.13, 349.23, 392.00, 415.30, 466.16, 523.25], // 2: C Minor
    [277.18, 311.13, 349.23, 369.99, 415.30, 466.16, 523.25, 554.37]  // 3: C# Major
  ];

  var BIOME_PADS = [
    [73.42, 146.83, 174.61, 220.00], // Dm
    [69.30, 138.59, 164.81, 207.65], // C#m
    [65.41, 130.81, 155.56, 196.00], // Cm
    [69.30, 138.59, 174.61, 207.65]  // C#maj
  ];

  // 16-step lyrical Hollow Knight / Ori inspired melodic contour (scale indices, -1 = breath/rest)
  var MELODY_PHRASES = [
    [0, -1, 3, 2, 1, -1, 3, 5, 4, -1, 3, 2, 1, -1, 0, -1],
    [3, -1, 5, 4, 3, -1, 2, 1, 0, -1, 2, 3, 4, -1, 3, -1],
    [5, -1, 4, 3, 5, -1, 6, 5, 4, -1, 3, 1, 2, -1, 0, -1]
  ];
  var ARP_PATTERN = [0, 2, 3, 5, 3, 2, 1, 3];

  function jitter(base, pct) {
    var val = base * (1 + (Math.random() * 2 - 1) * pct);
    return isFinite(val) && val > 20 ? val : 220;
  }

  function jitterRate(base, pct) {
    var b = isFinite(base) && base > 0.2 ? base : 1;
    var val = b * (1 + (Math.random() * 2 - 1) * (pct === undefined ? 0.06 : pct));
    return isFinite(val) && val > 0.25 && val < 4 ? val : b;
  }

  function safeFreq(f) {
    return isFinite(f) && f > 20 && f < 18000 ? f : 220;
  }

  // Key centers & chord voicings matched to the 4 active tracks (0..3) + Victory (4)
  var BIOME_STRINGS = [
    [146.83, 220.00, 293.66, 349.23, 440.00], // 0: D minor  — Forest Rune Run (117 BPM)
    [138.59, 207.65, 277.18, 329.63, 415.30], // 1: C# Minor — Voxel Revolution   (122 BPM)
    [130.81, 196.00, 261.63, 311.13, 392.00], // 2: C Minor  — 8bit Dungeon Boss  (134 BPM)
    [138.59, 207.65, 277.18, 349.23, 415.30], // 3: C# Major — Neon Laser Horizon (160 BPM)
    [146.83, 220.00, 293.66, 369.99, 587.33]  // 4: D Major  — Victory Fanfare
  ];

  // Upbeat rhythmic CC BY 4.0 soundtrack (Kevin MacLeod, incompetech.com),
  // verified at 0.0 ms beat-grid drift in Chromium Web Audio.
  var THEMES = [
    { id: 'forest', file: 'assets/audio/music/forest_rune_run.mp3', title: 'Forest Rune Run', artist: 'ElevenLabs', bpm: 117, firstBeat: 0, rhythmStart: 0, gain: 0.50 },
    { id: 'voxel', file: 'assets/audio/music/voxel_revolution.mp3',   title: 'Voxel Revolution',   artist: 'Kevin MacLeod', bpm: 122, firstBeat: 0.0251, rhythmStart: 0.0251, gain: 0.50 },
    { id: 'boss8', file: 'assets/audio/music/8bit_dungeon_boss.mp3',  title: '8bit Dungeon Boss',  artist: 'Kevin MacLeod', bpm: 134, firstBeat: 0.0200, rhythmStart: 0.0200, gain: 0.52 },
    { id: 'neon',  file: 'assets/audio/music/neon_laser_horizon.mp3', title: 'Neon Laser Horizon', artist: 'Kevin MacLeod', bpm: 160, firstBeat: 0.0301, rhythmStart: 6.0301, gain: 0.48 },
    { id: 'win',   file: 'assets/audio/music/who_likes_to_party.mp3', title: 'Who Likes to Party', artist: 'Kevin MacLeod', bpm: 117, firstBeat: 0.0251, rhythmStart: 0.0251, gain: 0.48 }
  ];

  function AudioEngine() {
    this.ctx = null;
    this.masterGain = null;
    this.musicBus = null;
    this.musicLowShelf = null;
    this.musicMidDip = null;
    this.musicHighShelf = null;
    this.musicFilter = null;
    this.musicHallSend = null;
    this.sfxBus = null;
    this._actionUntil = [];
    this._nextAction = Object.create(null);
    this.reverbIn = null;
    this.hallIn = null;
    this.ambientFilter = null;
    this.ambientGain = null;
    this.pinkBuffer = null;
    this.brownBuffer = null;
    this.ripBuffer = null;
    this.steelBuffer = null;
    this.crackleBuffer = null;
    this.thudBuffer = null;

    this.padOscs = [];
    this.slideGain = null;
    this.updraftGain = null;
    this.flightGain = null;
    this.bashPulseGain = null;
    this._sfxBuffers = Object.create(null);
    this._trackCache = Object.create(null);
    this._rhythmClock = null;
    this._chargeShot = null;

    this.initialized = false;
    this.muted = false; // Always start unmuted by default
    this._bulletTimeActive = false;
    this._wallSliding = false;
    this._inUpdraft = false;
    this._flying = false;
    this._biome = 0;
    this._element = 'wind';
    this._mode = 'title';
    this._bossActive = false;
    this._bossPhase2 = false;
    this._orchStep = 0;
    this._orchTimer = null;
    this._dripTimer = null;
    this._musicTimer = null;
    this._theme = null;
    this._themeSource = null;
    this._themeLoading = false;
    this._decodedTheme = null;
    this._preparedTheme = null;
    this._course = null;
    this._stepIndex = 0;
    this._phraseIndex = 0;
  }

  AudioEngine.prototype.unlock = function () {
    var AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx || this._audioFailed) return false;

    if (!this.initialized) {
      try {
        this.ctx = new AudioCtx();
        this._initAudioGraph();
      } catch (e) {
        this._audioFailed = true;
        this.initialized = false;
        if (this.ctx && this.ctx.close) {
          try { Promise.resolve(this.ctx.close()).catch(function () {}); } catch (ignored) {}
        }
        this.ctx = null;
        console.warn('[Aether Leap] Ses başlatılamadı, oyun sessiz devam ediyor.', e);
        return false;
      }
    }
    if (this.ctx.state !== 'running') this.setSuspended(false);
    return true;
  };

  AudioEngine.prototype.setSuspended = function (paused) {
    if (!this.ctx || this.ctx.state === 'closed') return;
    try {
      var pending = paused ? this.ctx.suspend() : this.ctx.resume();
      if (pending && pending.catch) pending.catch(function () {});
    } catch (e) {
      // Audio policies may reject a transition. Retry on the next gesture.
    }
  };

  AudioEngine.prototype._initAudioGraph = function () {
    this.initialized = true;
    var now = this.ctx.currentTime;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.setValueAtTime(this.muted ? 0 : 0.88, now);
    this.masterGain.connect(this.ctx.destination);

    // Symphonic Mastering Chain on Music Bus:
    // Full-spectrum 18.5 kHz open top (no 2.4 kHz muffle!) + warm cello low-shelf + mud-cleanup + silky string air + glue compressor
    this.musicBus = this.ctx.createGain();
    this.musicBus.gain.setValueAtTime(0.70, now);

    this.musicLowShelf = this.ctx.createBiquadFilter();
    this.musicLowShelf.type = 'lowshelf';
    this.musicLowShelf.frequency.setValueAtTime(105, now);
    this.musicLowShelf.gain.setValueAtTime(2.8, now);

    this.musicMidDip = this.ctx.createBiquadFilter();
    this.musicMidDip.type = 'peaking';
    this.musicMidDip.frequency.setValueAtTime(360, now);
    this.musicMidDip.Q.setValueAtTime(1.0, now);
    this.musicMidDip.gain.setValueAtTime(-1.6, now);

    this.musicHighShelf = this.ctx.createBiquadFilter();
    this.musicHighShelf.type = 'highshelf';
    this.musicHighShelf.frequency.setValueAtTime(6200, now);
    this.musicHighShelf.gain.setValueAtTime(2.4, now);

    this.musicFilter = this.ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.setValueAtTime(18500, now);
    this.musicFilter.Q.setValueAtTime(0.65, now);

    var musicComp = this.ctx.createDynamicsCompressor();
    musicComp.threshold.value = -15;
    musicComp.knee.value = 12;
    musicComp.ratio.value = 2.6;
    musicComp.attack.value = 0.018;
    musicComp.release.value = 0.22;

    this.musicBus.connect(this.musicLowShelf);
    this.musicLowShelf.connect(this.musicMidDip);
    this.musicMidDip.connect(this.musicHighShelf);
    this.musicHighShelf.connect(this.musicFilter);
    this.musicFilter.connect(musicComp);
    musicComp.connect(this.masterGain);

    this.sfxBus = this.ctx.createGain();
    this.sfxBus.gain.setValueAtTime(0.84, now);
    var compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -5;
    compressor.knee.value = 8;
    compressor.ratio.value = 2.5;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.11;
    this.sfxBus.connect(compressor);
    compressor.connect(this.masterGain);

    this.slashNoise = this._createNoiseBuffer(0.25, 'white');
    this.pinkBuffer = this._createNoiseBuffer(3.0, 'pink');
    this.brownBuffer = this._createNoiseBuffer(3.0, 'brown');
    this._initFoleyBuffers();

    this._initReverbBus();

    // Route mastered music lightly into Stereo Hall so punchy rhythmic drums stay crisp and tight
    this.musicHallSend = this.ctx.createGain();
    this.musicHallSend.gain.setValueAtTime(0.055, now);
    this.musicFilter.connect(this.musicHallSend);
    this.musicHallSend.connect(this.hallIn);

    this._startAmbient();
    this._initLoops();
    this._scheduleWaterDrip();
    this._startOrchestraPulse();
    this._preloadSfxPack();
    this._selectTheme(this._biome);
  };

  AudioEngine.prototype.isMuted = function () {
    return this.muted;
  };

  AudioEngine.prototype.toggleMute = function () {
    this.unlock();
    this.muted = !this.muted;

    if (this.masterGain && this.ctx) {
      var now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.85, now, 0.03);
      if (!this.muted) {
        // Immediate audible confirmation chime when unmuting
        this._playPianoNote(587.33, now + 0.02, 0.14, 0.9, this.sfxBus);
      }
    }
    return this.muted;
  };

  // Separate from the suspended game mix so pause controls still respond.
  AudioEngine.prototype.playMenu = function (confirm) {
    if (this.muted || (!confirm && !this._menuContext)) return;
    try {
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      var ctx = this._menuContext || (this._menuContext = new AudioCtx());
      if (ctx.state !== 'running') {
        if (!confirm) return;
        ctx.resume().catch(function () {});
      }
      var now = ctx.currentTime;
      if (!confirm && now < this._nextHover) return;
      this._nextHover = now + 0.095;
      var gain = ctx.createGain();
      gain.connect(ctx.destination);
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(confirm ? 0.055 : 0.018, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + (confirm ? 0.16 : 0.042));
      if (confirm) {
        var seal = ctx.createOscillator();
        seal.frequency.setValueAtTime(148, now);
        seal.frequency.exponentialRampToValueAtTime(47, now + 0.09);
        seal.connect(gain);
        seal.start(now);
        seal.stop(now + 0.17);
      }
      if (!this._paper) {
        this._paper = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.045), ctx.sampleRate);
        var samples = this._paper.getChannelData(0);
        for (var i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      var paper = ctx.createBufferSource();
      paper.buffer = this._paper;
      var band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = confirm ? 780 : 2600;
      paper.connect(band);
      band.connect(gain);
      paper.start(now);
    } catch (ignored) { /* Sound is optional. */ }
  };

  AudioEngine.prototype.playStartChime = function () {
    if (!this.initialized || !this.ctx || this.muted) return;
    var now = this.ctx.currentTime;
    // Opening Overture Swell: warm cello pedal + rising concert harp arpeggio + ethereal choir breath
    this._playStringVoice(146.83, now, 0.095, 2.5, 0.35, 0.65);
    this._playStringVoice(220.0, now + 0.06, 0.072, 2.3, -0.35, 0.72);
    this._playHarpArp([293.66, 349.23, 440.0, 587.33, 659.25, 880.0], now + 0.02, 0.075, 0.105, -0.25);
    this._playChoirChord([293.66, 440.0, 587.33], now + 0.14, 0.055, 2.4);
  };

  AudioEngine.prototype._createNoiseBuffer = function (seconds, kind) {
    var rate = this.ctx.sampleRate;
    var length = Math.floor(rate * seconds);
    var buffer = this.ctx.createBuffer(1, length, rate);
    var data = buffer.getChannelData(0);
    var b0 = 0, b1 = 0, b2 = 0, last = 0;

    for (var i = 0; i < length; i++) {
      var white = Math.random() * 2 - 1;
      if (kind === 'white') {
        data[i] = white;
      } else if (kind === 'brown') {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      } else {
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.06) * 1.45;
      }
    }
    return buffer;
  };

  // Procedural Physical Foley Buffers (inspired by tape-rip, steel tape-measure, zipper & bubble-wrap Foley)
  AudioEngine.prototype._initFoleyBuffers = function () {
    var rate = this.ctx.sampleRate;
    var i, len, buf, data;

    // 1. Rip Buffer (2.0s): sticky adhesive-tape tear / heavy silk-rip texture for visceral air-cleaving slashes
    len = Math.floor(rate * 2.0);
    buf = this.ctx.createBuffer(1, len, rate);
    data = buf.getChannelData(0);
    var tearEnv = 0, hpPrev = 0, lpPrev = 0;
    for (i = 0; i < len; i++) {
      // Irregular micro-tear clusters every ~1.5-4.5ms
      if (Math.random() < 0.0085) tearEnv = Math.min(1.6, tearEnv + 0.55 + Math.random() * 0.95);
      tearEnv *= 0.965;
      var w = Math.random() * 2 - 1;
      var hp = w - hpPrev * 0.62;
      hpPrev = w;
      lpPrev = lpPrev * 0.55 + hp * 0.45;
      data[i] = Math.max(-1, Math.min(1, (lpPrev * (0.35 + tearEnv * 1.45)) * 0.85));
    }
    this.ripBuffer = buf;

    // 2. Steel Buffer (1.6s): cold serrated steel tape-measure / zipper scrape + inharmonic forged blade modes
    len = Math.floor(rate * 1.6);
    buf = this.ctx.createBuffer(1, len, rate);
    data = buf.getChannelData(0);
    // Short, damped inharmonic resonances driven by independent random impulses.
    var modes = [1610, 2518, 3865, 5370];
    for (var m = 0; m < modes.length; m++) {
      var decay = Math.exp(-Math.PI * (285 + 110 * m) / rate);
      var coeff = 2 * decay * Math.cos(2 * Math.PI * modes[m] / rate);
      var prev = 0, prev2 = 0;
      for (i = 0; i < len; i++) {
        var next = coeff * prev - decay * decay * prev2 + (Math.random() - 0.5) * 0.016;
        data[i] += next;
        prev2 = prev;
        prev = next;
      }
    }
    this.steelBuffer = buf;

    // 3. Crackle Buffer (2.0s): crisp bubble-wrap / ice-crystal / stone-shard micro-snaps
    len = Math.floor(rate * 2.0);
    buf = this.ctx.createBuffer(1, len, rate);
    data = buf.getChannelData(0);
    var snap = 0, snapFreq = 1800, snapAge = 0;
    for (i = 0; i < len; i++) {
      if (Math.random() < 0.0028) {
        snap = 0.7 + Math.random() * 0.8;
        snapFreq = 1400 + Math.random() * 3400;
        snapAge = 0;
      }
      snap *= 0.92;
      snapAge += 1 / rate;
      var pop = Math.sin(2 * Math.PI * snapFreq * snapAge) * snap;
      var micro = (Math.random() * 2 - 1) * snap * 0.65;
      data[i] = Math.max(-1, Math.min(1, (pop + micro) * 0.85));
    }
    this.crackleBuffer = buf;

    // 4. Thud Buffer (0.45s): organic damped physical stone/wood/body impact knock (non-synthetic)
    len = Math.floor(rate * 0.45);
    buf = this.ctx.createBuffer(1, len, rate);
    data = buf.getChannelData(0);
    var thLp = 0;
    for (i = 0; i < len; i++) {
      var tt = i / rate;
      var env = Math.exp(-tt * 28);
      var body = Math.sin(2 * Math.PI * (92 + 120 * Math.exp(-tt * 42)) * tt) * env;
      var nw = (Math.random() * 2 - 1) * Math.exp(-tt * 48);
      thLp = thLp * 0.78 + nw * 0.22;
      data[i] = Math.max(-1, Math.min(1, Math.tanh((body * 0.85 + thLp * 1.35) * 1.4)));
    }
    this.thudBuffer = buf;
  };

  // Preload studio-rendered stereo 44.1kHz WAV SFX pack (gracefully falls back to procedural wind on file://)
  AudioEngine.prototype._preloadSfxPack = function () {
    if (window.location.protocol === 'file:' || !window.fetch || !this.ctx) return;
    var names = [
      'slash_cut', 'slash_1', 'great_slash',
      'charge_heavy', 'charge_ready', 'spin_slash',
      'hit_light', 'hit_heavy', 'crystal_break'
    ];
    var self = this;
    var ctx = this.ctx;
    for (var i = 0; i < names.length; i++) {
      (function (name) {
        fetch('assets/audio/sfx/' + name + '.wav?v=89', { cache: 'no-store' })
          .then(function (r) { return r.ok ? r.arrayBuffer() : null; })
          .then(function (bytes) { return bytes ? ctx.decodeAudioData(bytes) : null; })
          .then(function (buf) { if (buf) self._sfxBuffers[name] = buf; })
          .catch(function () {});
      })(names[i]);
    }
  };

  // Play a pre-mastered stereo WAV SFX buffer with subtle organic pitch jitter
  AudioEngine.prototype._playSfxSample = function (name, level, rate, jitterPct) {
    if (!this.ctx || !this._sfxBuffers || !this._sfxBuffers[name]) return false;
    var ctx = this.ctx;
    var now = ctx.currentTime;
    var src = ctx.createBufferSource();
    src.buffer = this._sfxBuffers[name];
    src.playbackRate.value = jitterRate(rate || 1, jitterPct !== undefined ? jitterPct : 0.045);
    var g = ctx.createGain();
    var lvl = (level || 0.85) / Math.sqrt(1 + 0.16 * Math.max(0, this._actionUntil.length - 1));
    g.gain.setValueAtTime(lvl, now);
    src.connect(g);
    g.connect(this.sfxBus);
    src.onended = function () {
      try { src.disconnect(); g.disconnect(); } catch (e) {}
    };
    src.start(now);
    return true;
  };

  AudioEngine.prototype._stopChargeShot = function (fade) {
    if (!this._chargeShot || !this.ctx) return;
    var shot = this._chargeShot;
    this._chargeShot = null;
    try {
      var now = this.ctx.currentTime;
      var value = shot.gain.gain.value;
      shot.gain.gain.cancelScheduledValues(now);
      shot.gain.gain.setValueAtTime(value, now);
      shot.gain.gain.linearRampToValueAtTime(0.0001, now + (fade || 0.042));
      shot.src.stop(now + (fade || 0.042) + 0.003);
    } catch (e) {}
  };

  // Silky aerodynamic wind-blade whoosh (true bell-curve rise -> whip peak -> airy tail, zero harsh static)
  AudioEngine.prototype._playWindWhoosh = function (opts) {
    if (!this.ctx || !this.pinkBuffer) return;
    var ctx = this.ctx;
    var start = ctx.currentTime + (opts.delay || 0);
    var dur = opts.duration || 0.15;
    var peakAt = start + dur * (opts.peakFrac || 0.24);
    var lvl = (opts.level || 0.65) / Math.sqrt(1 + 0.20 * Math.max(0, this._actionUntil.length - 1));

    var src = ctx.createBufferSource();
    src.buffer = opts.deep && this.brownBuffer ? this.brownBuffer : this.pinkBuffer;
    src.loop = true;

    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = opts.q || 1.35;
    var fStart = safeFreq(jitter(opts.startHz || 420, 0.05));
    var fPeak = safeFreq(jitter(opts.peakHz || 2200, 0.05));
    var fEnd = safeFreq(opts.endHz || 460);
    bp.frequency.setValueAtTime(fStart, start);
    bp.frequency.exponentialRampToValueAtTime(fPeak, peakAt);
    bp.frequency.exponentialRampToValueAtTime(fEnd, start + dur);

    // Gentle high-shelf softener so air stays silky instead of harsh/buzzy
    var soften = ctx.createBiquadFilter();
    soften.type = 'lowpass';
    soften.frequency.setValueAtTime(opts.maxHz || 6800, start);

    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(lvl, peakAt);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, lvl * 0.34), start + dur * 0.58);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    var panner = this._makePanner(opts.pan || 0);
    if (opts.minHz) {
      var hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = opts.minHz;
      src.connect(hp);
      hp.connect(bp);
    } else {
      src.connect(bp);
    }
    bp.connect(soften);
    soften.connect(gain);
    gain.connect(panner);
    panner.connect(this.sfxBus);
    if (opts.hall && this.hallIn) {
      var hs = ctx.createGain();
      hs.gain.value = opts.hall;
      panner.connect(hs);
      hs.connect(this.hallIn);
    }

    src.start(start, Math.random() * 1.8, dur + 0.03);
  };

  // Play a physical Foley buffer with organic pitch jitter, filter sweep, and optional concert hall depth
  AudioEngine.prototype._playFoley = function (buffer, opts) {
    if (!this.ctx || !buffer) return;
    var ctx = this.ctx;
    var start = ctx.currentTime + (opts.delay || 0);
    var dur = opts.duration || 0.14;
    var src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = jitterRate(opts.rate || 1, opts.rateJitter || 0.07);

    var filt = ctx.createBiquadFilter();
    filt.type = opts.filterType || 'bandpass';
    filt.Q.value = opts.q || 0.9;
    var fFrom = safeFreq(jitter(opts.from || 1600, 0.06));
    var fTo = safeFreq(opts.to || fFrom);
    filt.frequency.setValueAtTime(fFrom, start);
    if (fTo !== fFrom) {
      filt.frequency.exponentialRampToValueAtTime(fTo, start + dur * 0.78);
    }

    var gain = ctx.createGain();
    var lvl = (opts.level || 0.5) / Math.sqrt(1 + 0.22 * Math.max(0, this._actionUntil.length - 1));
    var atk = opts.attack || 0.004;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(lvl, start + atk);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, lvl * 0.36), start + Math.max(atk + 0.008, dur * 0.38));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    src.connect(filt);
    filt.connect(gain);
    gain.connect(this.sfxBus);
    if (opts.hall && this.hallIn) {
      var hs = ctx.createGain();
      hs.gain.value = opts.hall;
      gain.connect(hs);
      hs.connect(this.hallIn);
    }

    var maxOff = Math.max(0, buffer.duration - dur - 0.02);
    var offset = opts.fromStart ? 0 : Math.random() * maxOff;
    src.start(start, offset, dur + 0.02);
  };

  // Visceral physical body / ground-splitting impact thump (organic grit + sub weight, zero sci-fi sine zap)
  AudioEngine.prototype._playPhysicalPunch = function (startHz, endHz, level, duration, delay, hall) {
    if (!this.ctx) return;
    var ctx = this.ctx;
    var start = ctx.currentTime + (delay || 0);

    // 1. Acoustic thud buffer knock
    if (this.thudBuffer) {
      this._playFoley(this.thudBuffer, {
        fromStart: true,
        filterType: 'lowpass',
        from: 740,
        to: 165,
        level: level * 1.35,
        duration: Math.min(0.32, duration * 1.1),
        rate: jitterRate(startHz / 130, 0.06),
        delay: delay || 0,
        hall: hall || 0.14
      });
    }

    // 2. Deep chest-felt sub membrane drop (low-passed triangle for warm organic thump)
    var osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(safeFreq(startHz), start);
    osc.frequency.exponentialRampToValueAtTime(safeFreq(endHz), start + duration * 0.62);
    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(220, start);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(level * 0.92, start + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.sfxBus);
    if (hall && this.hallIn) {
      var hs = ctx.createGain();
      hs.gain.value = hall;
      g.connect(hs);
      hs.connect(this.hallIn);
    }
    osc.start(start);
    osc.stop(start + duration + 0.02);
  };

  // Procedurally synthesized Stereo Concert Hall Impulse Response (asymmetric early reflections + warm diffused tail)
  AudioEngine.prototype._createHallImpulse = function (seconds, decay) {
    var rate = this.ctx.sampleRate;
    var length = Math.floor(rate * seconds);
    var impulse = this.ctx.createBuffer(2, length, rate);
    var earlyL = [0.017, 0.029, 0.043, 0.061, 0.079];
    var earlyR = [0.021, 0.034, 0.048, 0.066, 0.084];

    for (var ch = 0; ch < 2; ch++) {
      var data = impulse.getChannelData(ch);
      var lp = 0;
      var taps = ch === 0 ? earlyL : earlyR;
      for (var t = 0; t < taps.length; t++) {
        var idx = Math.min(length - 1, Math.floor(taps[t] * rate));
        data[idx] += (0.58 - t * 0.08) * (t % 2 === 0 ? 1 : -0.88);
      }
      for (var i = 0; i < length; i++) {
        var progress = i / length;
        var env = Math.pow(1 - progress, decay);
        var white = (Math.random() * 2 - 1) * env;
        // Progressive high-frequency air absorption as the hall tail decays
        var smooth = 0.22 + progress * 0.66;
        lp = lp * smooth + white * (1 - smooth);
        data[i] += lp * 0.42;
      }
    }
    return impulse;
  };

  // True Stereo Concert Hall Convolver + warm cavern reflection bus
  AudioEngine.prototype._initReverbBus = function () {
    var ctx = this.ctx;
    this.hallIn = ctx.createGain();
    this.hallIn.gain.value = 0.54;
    this.reverbIn = this.hallIn;

    try {
      var convolver = ctx.createConvolver();
      convolver.buffer = this._createHallImpulse(2.6, 2.75);

      var hallTone = ctx.createBiquadFilter();
      hallTone.type = 'lowpass';
      hallTone.frequency.value = 5400;

      var hallOut = ctx.createGain();
      hallOut.gain.value = 0.78;

      this.hallIn.connect(convolver);
      convolver.connect(hallTone);
      hallTone.connect(hallOut);
      hallOut.connect(this.masterGain);
    } catch (e) {
      // Fallback stereo delay tail if ConvolverNode is unavailable
      var d1 = ctx.createDelay(1.0);
      var d2 = ctx.createDelay(1.0);
      d1.delayTime.value = 0.23;
      d2.delayTime.value = 0.37;
      var fb1 = ctx.createGain();
      var fb2 = ctx.createGain();
      fb1.gain.value = 0.38;
      fb2.gain.value = 0.35;
      var damp = ctx.createBiquadFilter();
      damp.type = 'lowpass';
      damp.frequency.value = 2600;
      this.hallIn.connect(d1);
      this.hallIn.connect(d2);
      d1.connect(damp);
      d2.connect(damp);
      damp.connect(this.masterGain);
      damp.connect(fb1);
      fb1.connect(d2);
      damp.connect(fb2);
      fb2.connect(d1);
    }
  };

  // Stereo orchestra seating helper (Violins L, Harp L-mid, Horns/Cellos/Bass R)
  AudioEngine.prototype._makePanner = function (pan) {
    if (this.ctx.createStereoPanner) {
      var p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan || 0));
      return p;
    }
    return this.ctx.createGain();
  };

  // 1. Lush Detuned Ensemble String Section (Violins / Violas / Cellos / Contrabass)
  AudioEngine.prototype._playStringVoice = function (freq, startTime, volume, duration, pan, brightness) {
    if (!this.ctx) return;
    var ctx = this.ctx;
    var f = safeFreq(freq);
    var br = brightness || 0.7;
    var attack = Math.min(duration * 0.42, 0.36);

    var out = ctx.createGain();
    var sustainEnd = Math.max(attack + 0.02, duration * 0.68);
    out.gain.setValueAtTime(0.0004, startTime);
    out.gain.linearRampToValueAtTime(volume, startTime + attack);
    out.gain.linearRampToValueAtTime(volume * 0.80, startTime + sustainEnd);
    out.gain.exponentialRampToValueAtTime(0.0004, startTime + duration);

    var filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.Q.value = 0.9;
    filt.frequency.setValueAtTime(Math.max(320, f * 1.4), startTime);
    filt.frequency.exponentialRampToValueAtTime(Math.min(4800, f * (2.6 + br * 3.4)), startTime + attack * 1.15);
    filt.frequency.exponentialRampToValueAtTime(Math.max(420, f * 1.8), startTime + duration);

    var panner = this._makePanner(pan);
    filt.connect(out);
    out.connect(panner);
    panner.connect(this.musicBus);
    if (this.hallIn) panner.connect(this.hallIn);

    // Subtle human ensemble vibrato
    var vib = ctx.createOscillator();
    var vibG = ctx.createGain();
    vib.frequency.setValueAtTime(5.1 + Math.random() * 0.4, startTime);
    vibG.gain.setValueAtTime(0.0001, startTime);
    vibG.gain.linearRampToValueAtTime(f * 0.0045, startTime + attack * 1.3);
    vib.connect(vibG);

    var detunes = [-7.5, 0, 7.5];
    for (var i = 0; i < detunes.length; i++) {
      var osc = ctx.createOscillator();
      osc.type = i === 1 ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(f, startTime);
      osc.detune.setValueAtTime(detunes[i], startTime);
      vibG.connect(osc.frequency);
      var vg = ctx.createGain();
      vg.gain.value = i === 1 ? 0.5 : 0.25;
      osc.connect(vg);
      vg.connect(filt);
      osc.start(startTime);
      osc.stop(startTime + duration + 0.06);
    }
    vib.start(startTime);
    vib.stop(startTime + duration + 0.06);
  };

  // 2. Noble French Horn / Low Brass Swell
  AudioEngine.prototype._playBrassHorn = function (freq, startTime, volume, duration, pan) {
    if (!this.ctx) return;
    var ctx = this.ctx;
    var f = safeFreq(freq);
    var atk = Math.min(0.22, duration * 0.28);

    var osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(f, startTime);

    var osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(safeFreq(f * 0.5), startTime);

    var filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.Q.value = 1.6;
    filt.frequency.setValueAtTime(Math.max(220, f * 1.2), startTime);
    filt.frequency.exponentialRampToValueAtTime(Math.min(2600, f * 5.2), startTime + atk);
    filt.frequency.exponentialRampToValueAtTime(Math.max(300, f * 2.1), startTime + duration);

    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0005, startTime);
    g.gain.linearRampToValueAtTime(volume, startTime + atk);
    g.gain.exponentialRampToValueAtTime(0.0005, startTime + duration);

    var gSub = ctx.createGain();
    gSub.gain.value = 0.55;

    var panner = this._makePanner(pan !== undefined ? pan : 0.26);
    osc1.connect(filt);
    osc2.connect(gSub);
    gSub.connect(filt);
    filt.connect(g);
    g.connect(panner);
    panner.connect(this.musicBus);
    if (this.hallIn) panner.connect(this.hallIn);

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + duration + 0.06);
    osc2.stop(startTime + duration + 0.06);
  };

  // 3. Ethereal Wordless Choir ("Ooh/Aah" dual formant bandpass)
  AudioEngine.prototype._playChoirChord = function (freqs, startTime, volume, duration) {
    if (!this.ctx || !freqs || !freqs.length) return;
    var ctx = this.ctx;
    var atk = Math.min(0.65, duration * 0.4);
    var perVoice = volume / Math.sqrt(freqs.length);

    for (var i = 0; i < freqs.length; i++) {
      var f = safeFreq(freqs[i]);
      var oscA = ctx.createOscillator();
      var oscB = ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscB.type = 'sawtooth';
      oscA.frequency.setValueAtTime(f, startTime);
      oscB.frequency.setValueAtTime(f, startTime);
      oscA.detune.setValueAtTime(-5.5, startTime);
      oscB.detune.setValueAtTime(5.5, startTime);

      var f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.frequency.setValueAtTime(580, startTime);
      f1.Q.value = 3.2;

      var f2 = ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.frequency.setValueAtTime(1140, startTime);
      f2.Q.value = 3.8;

      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0004, startTime);
      g.gain.linearRampToValueAtTime(perVoice, startTime + atk);
      g.gain.exponentialRampToValueAtTime(0.0004, startTime + duration);

      var panner = this._makePanner(i % 2 === 0 ? -0.32 : 0.32);
      oscA.connect(f1);
      oscB.connect(f1);
      oscA.connect(f2);
      oscB.connect(f2);
      f1.connect(g);
      f2.connect(g);
      g.connect(panner);
      panner.connect(this.musicBus);
      if (this.hallIn) panner.connect(this.hallIn);

      oscA.start(startTime);
      oscB.start(startTime);
      oscA.stop(startTime + duration + 0.08);
      oscB.stop(startTime + duration + 0.08);
    }
  };

  // 4. Concert Harp & Celesta Glissando / Arpeggio
  AudioEngine.prototype._playHarpArp = function (freqs, startTime, stepSec, volume, pan) {
    if (!this.ctx || !freqs) return;
    var ctx = this.ctx;
    var panner = this._makePanner(pan !== undefined ? pan : -0.24);
    panner.connect(this.musicBus);
    if (this.hallIn) panner.connect(this.hallIn);

    for (var i = 0; i < freqs.length; i++) {
      var t = startTime + i * stepSec;
      var f = safeFreq(freqs[i]);
      var dur = 1.65 + i * 0.12;

      var osc1 = ctx.createOscillator();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(f, t);

      var osc2 = ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(safeFreq(f * 2), t);

      var lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(Math.min(5800, f * 6.0), t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(480, f * 1.5), t + dur * 0.7);

      var g1 = ctx.createGain();
      g1.gain.setValueAtTime(0.0005, t);
      g1.gain.linearRampToValueAtTime(volume, t + 0.008);
      g1.gain.exponentialRampToValueAtTime(0.0005, t + dur);

      var g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0005, t);
      g2.gain.linearRampToValueAtTime(volume * 0.24, t + 0.006);
      g2.gain.exponentialRampToValueAtTime(0.0005, t + dur * 0.45);

      osc1.connect(g1);
      osc2.connect(g2);
      g1.connect(lp);
      g2.connect(lp);
      lp.connect(panner);
      osc1.start(t);
      osc2.start(t);
      osc1.stop(t + dur + 0.05);
      osc2.stop(t + dur + 0.05);
    }
  };

  // 5. Tuned Orchestral Timpani Strike
  AudioEngine.prototype._playTimpani = function (freq, startTime, volume) {
    if (!this.ctx) return;
    var ctx = this.ctx;
    var f = safeFreq(freq || 73.42);

    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f * 1.18, startTime);
    osc.frequency.exponentialRampToValueAtTime(f, startTime + 0.085);

    var body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(f * 1.5, startTime);
    body.frequency.exponentialRampToValueAtTime(f * 1.48, startTime + 0.14);

    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0008, startTime);
    g.gain.linearRampToValueAtTime(volume, startTime + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.92);

    var bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0008, startTime);
    bg.gain.linearRampToValueAtTime(volume * 0.28, startTime + 0.01);
    bg.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.34);

    var panner = this._makePanner(0.12);
    osc.connect(g);
    body.connect(bg);
    g.connect(panner);
    bg.connect(panner);
    panner.connect(this.musicBus);
    if (this.hallIn) panner.connect(this.hallIn);

    osc.start(startTime);
    body.start(startTime);
    osc.stop(startTime + 0.96);
    body.stop(startTime + 0.38);

    // Warm felt mallet impact
    if (this.brownBuffer) {
      var mal = ctx.createBufferSource();
      mal.buffer = this.brownBuffer;
      var mf = ctx.createBiquadFilter();
      mf.type = 'lowpass';
      mf.frequency.value = 340;
      var mg = ctx.createGain();
      mg.gain.setValueAtTime(volume * 0.42, startTime);
      mg.gain.exponentialRampToValueAtTime(0.001, startTime + 0.09);
      mal.connect(mf);
      mf.connect(mg);
      mg.connect(panner);
      mal.start(startTime, Math.random() * 1.5, 0.11);
    }
  };

  // 6. Suspended Orchestral Cymbal Swell
  AudioEngine.prototype._playCymbalSwell = function (startTime, duration, volume) {
    if (!this.ctx || !this.pinkBuffer) return;
    var ctx = this.ctx;
    var src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    src.loop = true;

    var hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(4200, startTime);

    var shimmer = ctx.createBiquadFilter();
    shimmer.type = 'bandpass';
    shimmer.frequency.setValueAtTime(6800, startTime);
    shimmer.Q.value = 0.75;

    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0004, startTime);
    g.gain.exponentialRampToValueAtTime(volume, startTime + duration * 0.72);
    g.gain.exponentialRampToValueAtTime(0.0004, startTime + duration);

    var panner = this._makePanner(-0.18);
    src.connect(hp);
    hp.connect(shimmer);
    shimmer.connect(g);
    g.connect(panner);
    panner.connect(this.musicBus);
    if (this.hallIn) panner.connect(this.hallIn);

    src.start(startTime, Math.random() * 1.2, duration + 0.05);
  };

  // Adaptive Symphonic Companion Engine (enhances live WAV themes during Boss / Fire / Title with real orchestral sections)
  AudioEngine.prototype._startOrchestraPulse = function () {
    var self = this;
    function step() {
      if (self.initialized && self.ctx && self.ctx.state === 'running' && !self.muted && !self._musicTimer && !self._course) {
        self._tickLiveOrchestra();
      }
      var ms = self._bossActive ? (self._bossPhase2 ? 320 : 390) : 1350;
      self._orchTimer = setTimeout(step, ms);
    }
    this._orchTimer = setTimeout(step, 900);
  };

  AudioEngine.prototype._tickLiveOrchestra = function () {
    var now = this.ctx.currentTime;
    var s = this._orchStep++;
    var chord = BIOME_STRINGS[this._biome] || BIOME_STRINGS[0];
    var root = chord[0];

    if (this._bossActive) {
      // Driving orchestral boss layer: low string ostinato + timpani accents + heroic French horn & choir in Phase 2
      var ostIdx = [0, 0, 2, 1, 0, 0, 3, 2][s % 8];
      var ostFreq = chord[ostIdx % chord.length] * 0.5;
      this._playStringVoice(ostFreq, now, this._bossPhase2 ? 0.068 : 0.05, 0.34, 0.36, 0.85);
      if (s % 4 === 0) {
        this._playTimpani(root * 0.5, now, this._bossPhase2 ? 0.15 : 0.11);
      } else if (this._bossPhase2 && s % 4 === 2) {
        this._playTimpani(chord[1] * 0.5, now, 0.09);
      }
      if (s % 8 === 0) {
        this._playBrassHorn(chord[this._bossPhase2 ? 2 : 1] * 0.5, now + 0.02, this._bossPhase2 ? 0.068 : 0.048, 1.5, 0.28);
      }
      if (this._bossPhase2 && s % 16 === 0) {
        this._playChoirChord([chord[2], chord[3], chord[4]], now + 0.04, 0.042, 2.4);
        this._playCymbalSwell(now, 1.4, 0.055);
      }
      return;
    }

    if (this._mode === 'title' && s % 4 === 0) {
      this._playChoirChord([chord[1], chord[2], chord[4]], now, 0.032, 3.6);
      this._playHarpArp([chord[2], chord[3], chord[4]], now + 0.2, 0.16, 0.032, -0.3);
      return;
    }

    if (this._element === 'fire' && this._mode === 'playing' && s % 3 === 0) {
      // Subtle heroic low-horn & cello warmth while wielding Fire element
      this._playStringVoice(root * 0.5, now, 0.036, 2.4, 0.42, 0.6);
      if (s % 6 === 0) {
        this._playBrassHorn(chord[1] * 0.5, now + 0.08, 0.034, 1.9, 0.25);
      }
    }
  };

  AudioEngine.prototype.setOrchestraState = function (info) {
    if (!this.initialized || !this.ctx || !info) return;
    var now = this.ctx.currentTime;
    var prevBoss = this._bossActive;
    var prevPhase2 = this._bossPhase2;
    var prevElem = this._element;

    this._mode = info.mode || this._mode;
    this._element = info.element || this._element;
    this._bossActive = !!info.bossActive;
    this._bossPhase2 = !!info.bossPhase2;

    // Shape mastering EQ dynamically for Fire/Boss warmth and orchestral grandeur
    if (this.musicLowShelf && (prevElem !== this._element || prevBoss !== this._bossActive || prevPhase2 !== this._bossPhase2)) {
      var lowBoost = this._bossActive ? (this._bossPhase2 ? 4.6 : 3.8) : this._element === 'fire' ? 3.9 : 2.8;
      var airBoost = this._bossPhase2 ? 3.2 : this._element === 'fire' ? 2.8 : 2.4;
      this.musicLowShelf.gain.cancelScheduledValues(now);
      this.musicLowShelf.gain.setTargetAtTime(lowBoost, now, 0.35);
      if (this.musicHighShelf) {
        this.musicHighShelf.gain.cancelScheduledValues(now);
        this.musicHighShelf.gain.setTargetAtTime(airBoost, now, 0.35);
      }
    }

    // Dramatic orchestral sting when entering Boss Fight or Phase 2
    if (!this.muted) {
      if (this._bossActive && !prevBoss) {
        var c = BIOME_STRINGS[this._biome] || BIOME_STRINGS[3];
        this._playTimpani(c[0] * 0.5, now, 0.18);
        this._playBrassHorn(c[0], now + 0.04, 0.085, 1.8, 0.25);
        this._playStringVoice(c[2], now + 0.08, 0.075, 2.0, -0.4, 0.85);
      } else if (this._bossPhase2 && !prevPhase2) {
        var c2 = BIOME_STRINGS[this._biome] || BIOME_STRINGS[3];
        this._playCymbalSwell(now, 1.1, 0.08);
        this._playTimpani(c2[0] * 0.5, now, 0.20);
        this._playTimpani(c2[1] * 0.5, now + 0.22, 0.22);
        this._playBrassHorn(c2[2], now + 0.08, 0.095, 2.0, 0.28);
        this._playChoirChord([c2[2], c2[3], c2[4]], now + 0.1, 0.065, 2.5);
      }
    }
  };

  AudioEngine.prototype._startAmbient = function () {
    var ctx = this.ctx;
    var now = ctx.currentTime;

    this.ambientFilter = ctx.createBiquadFilter();
    this.ambientFilter.type = 'lowpass';
    this.ambientFilter.frequency.setValueAtTime(1500, now);
    this.ambientFilter.Q.setValueAtTime(0.7, now);

    this.ambientGain = ctx.createGain();
    this.ambientGain.gain.setValueAtTime(0.001, now);
    this.ambientGain.gain.linearRampToValueAtTime(0.22, now + 1.6);
    this.ambientFilter.connect(this.ambientGain);
    this.ambientGain.connect(this.masterGain);

    // Deep cavern rumble (brown noise)
    var rumble = ctx.createBufferSource();
    rumble.buffer = this.brownBuffer;
    rumble.loop = true;
    var rFilt = ctx.createBiquadFilter();
    rFilt.type = 'lowpass';
    rFilt.frequency.value = 115;
    var rGain = ctx.createGain();
    rGain.gain.value = 0.18;
    rumble.connect(rFilt);
    rFilt.connect(rGain);
    rGain.connect(this.ambientFilter);
    rumble.start();

    // Soft distant cavern breath (low-profile, never harsh wind hiss)
    var wind = ctx.createBufferSource();
    wind.buffer = this.pinkBuffer;
    wind.loop = true;
    var wBand = ctx.createBiquadFilter();
    wBand.type = 'bandpass';
    wBand.frequency.value = 230;
    wBand.Q.value = 0.72;

    var wLfo = ctx.createOscillator();
    var wLfoGain = ctx.createGain();
    wLfo.frequency.value = 0.08;
    wLfoGain.gain.value = 65;
    wLfo.connect(wLfoGain);
    wLfoGain.connect(wBand.frequency);
    wLfo.start();

    var wGain = ctx.createGain();
    wGain.gain.value = 0.019;
    wind.connect(wBand);
    wBand.connect(wGain);
    wGain.connect(this.ambientFilter);
    wind.start();
  };

  AudioEngine.prototype._startFallbackScore = function () {
    if (this._musicTimer) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;
    this._startMusicSequencer();
    // Warm breathing string/pad chord bed (routed through musicBus so Bullet-Time muffles it too)
    var chord = BIOME_PADS[this._biome] || BIOME_PADS[0];
    var gains = [0.11, 0.075, 0.048, 0.032];
    this.padOscs = [];
    for (var i = 0; i < chord.length; i++) {
      var osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(chord[i], now);
      osc.detune.setValueAtTime((i - 1.5) * 4, now);

      var g = ctx.createGain();
      g.gain.setValueAtTime(gains[i], now);

      osc.connect(g);
      g.connect(this.musicBus);
      osc.start();
      this.padOscs.push(osc);
    }
  };

  // Decode rhythmic MP3 track without dulling Beat 1 transients; compute exact 4-bar loop bounds.
  async function decodeTheme(ctx, theme, cache) {
    if (cache && cache[theme.file]) {
      return { theme: theme, buffer: cache[theme.file] };
    }
    var response = await fetch(theme.file + '?v=89', { cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    var bytes = await response.arrayBuffer();
    var buffer = await ctx.decodeAudioData(bytes);
    if (cache) cache[theme.file] = buffer;
    return { theme: theme, buffer: buffer };
  }

  AudioEngine.prototype.prepareCourse = function (index) {
    var theme = THEMES[index];
    if (!this._course || !theme || theme === this._theme || this._musicTimer ||
        window.location.protocol === 'file:' || !window.fetch ||
        (this._trackCache && this._trackCache[theme.file]) ||
        (this._preparedTheme && this._preparedTheme.theme === theme)) return;
    var slot = { theme: theme };
    this._preparedTheme = slot;
    slot.promise = decodeTheme(this.ctx, theme, this._trackCache).then(function (decoded) {
      slot.decoded = decoded;
      return decoded;
    }, function () {
      // Keep the current score intact. Retry only on actual entry.
      return null;
    });
  };

  AudioEngine.prototype._fadeTheme = function (duration) {
    var previous = this._themeSource, now = this.ctx.currentTime;
    if (!previous) return;
    this._themeSource = null;
    var volume = previous.gain.gain;
    var current = volume.value;
    volume.cancelScheduledValues(now);
    volume.setValueAtTime(current, now);
    volume.linearRampToValueAtTime(0, now + duration);
    previous.source.stop(now + duration);
  };

  AudioEngine.prototype._playDecodedTheme = function () {
    var decoded = this._decodedTheme, ctx = this.ctx, course = this._course;
    if (!decoded || decoded.theme !== this._theme) return;
    var theme = decoded.theme;
    var now = ctx.currentTime, start = now;
    var beatSec = 60 / (theme.bpm || 120);
    var loopStart = course ? (theme.rhythmStart || theme.firstBeat || 0) : (theme.firstBeat || 0);
    var barSec = beatSec * 4;
    var fullBars = Math.max(4, Math.floor((decoded.buffer.duration - loopStart - 0.12) / barSec));
    var loopEnd = Math.min(decoded.buffer.duration, loopStart + fullBars * barSec);
    var offset = loopStart;

    if (this._themeSource) {
      this._fadeTheme(course ? .055 : .45);
      if (!course) start += .45;
    }
    var source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = decoded.buffer;
    source.loop = true;
    source.loopStart = loopStart;
    source.loopEnd = loopEnd;
    source.connect(gain);
    gain.connect(this.musicBus);
    source.onended = function () {
      source.disconnect();
      gain.disconnect();
    };
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(theme.gain, start + (course ? .022 : .85));
    source.start(start, offset);
    this._themeSource = { id: theme.id, source: source, gain: gain, start: start, loopStart: loopStart, loopEnd: loopEnd };

    if (course) {
      // Hardware-exact Beat 0 timestamp: BufferSource.start(start, loopStart) places Beat 1 at exact ctx.currentTime = start!
      this._rhythmClock = {
        palette: course.index,
        bpm: theme.bpm || 120,
        beatSec: beatSec,
        startTime: start,
        ready: true,
        track: theme
      };
    }
  };

  AudioEngine.prototype.restartRhythmTrack = function (index) {
    if (!this.initialized || !this.ctx) return;
    var idx = (index >= 0 && index < 4) ? index : 0;
    var theme = THEMES[idx] || THEMES[0];
    var beatSec = 60 / (theme.bpm || 120);
    var now = this.ctx.currentTime;
    this._biome = idx;
    this._course = { index: idx, beat: -1, moving: true, seconds: 0 };
    this.musicBus.gain.setTargetAtTime(.74, now, .015);
    this._rhythmClock = {
      palette: idx,
      bpm: theme.bpm || 120,
      beatSec: beatSec,
      startTime: now,
      ready: false,
      track: theme
    };
    if (this._musicTimer) {
      this._rhythmClock.ready = true;
      return;
    }
    this._theme = theme;
    if (this._trackCache && this._trackCache[theme.file]) {
      this._decodedTheme = { theme: theme, buffer: this._trackCache[theme.file] };
      this._playDecodedTheme();
    } else {
      this._theme = null;
      this._selectTheme(idx);
    }
  };

  // Re-anchor at the same fractional beat so a rate change never skips notes.
  AudioEngine.prototype.setHitTempo = function (rate) {
    var clk = this._rhythmClock;
    if (!clk || !this._course || !clk.ready || !this.ctx) return;
    var now = this.ctx.currentTime;
    var beat = Math.max(0, now - clk.startTime) / clk.beatSec;
    if (this._themeSource) this._themeSource.source.playbackRate.setValueAtTime(rate, now);
    clk.rate = rate;
    clk.bpm = (clk.track.bpm || 120) * rate;
    clk.beatSec = 60 / clk.bpm;
    clk.startTime = Math.max(now, clk.startTime) - beat * clk.beatSec;
    clk.boostEnd = now + 2 * clk.beatSec;
  };

  AudioEngine.prototype.hitTempo = function () {
    var clk = this._rhythmClock;
    if (!clk || !clk.rate || clk.rate === 1) return 1;
    if (this.ctx.currentTime >= clk.boostEnd) this.setHitTempo(1);
    return clk.rate;
  };

  AudioEngine.prototype.getRhythmClock = function () {
    if (!this.initialized || !this.ctx || !this._course) return null;
    var idx = this._course.index || 0;
    var theme = THEMES[idx] || THEMES[0];
    var beatSec = 60 / (theme.bpm || 120);
    var clk = this._rhythmClock;
    if (!clk || clk.palette !== idx) {
      clk = this._rhythmClock = {
        palette: idx,
        bpm: theme.bpm || 120,
        beatSec: beatSec,
        startTime: this.ctx.currentTime,
        ready: !!this._musicTimer,
        track: theme
      };
    }
    var elapsed = Math.max(0, this.ctx.currentTime - clk.startTime);
    return {
      playing: this.ctx.state === 'running',
      palette: idx,
      bpm: clk.bpm,
      beatSec: clk.beatSec,
      songSec: elapsed,
      beatFloat: elapsed / clk.beatSec,
      trackStartTime: clk.startTime,
      ready: clk.ready,
      title: theme.title || ''
    };
  };

  // Continuous hardware-clocked rhythm playback: NEVER cuts out or restarts when player pauses briefly!
  AudioEngine.prototype.followCourse = function (index, seconds, moving) {
    if (!this.initialized || !this.ctx) return;
    var idx = (index >= 0 && index < 4) ? index : 0;
    var course = this._course;
    if (!course || course.index !== idx) {
      this._fadeTheme(.055);
      this._course = course = { index: idx, beat: -1, moving: true, seconds: 0 };
      if (this._preparedTheme && this._preparedTheme.theme !== THEMES[idx]) this._preparedTheme = null;
      this._biome = idx;
      var chord = BIOME_PADS[idx];
      for (var i = 0; i < this.padOscs.length; i++) {
        this.padOscs[i].frequency.setTargetAtTime(safeFreq(chord[i]), this.ctx.currentTime, .2);
      }
      var theme = THEMES[idx] || THEMES[0];
      this._rhythmClock = {
        palette: idx,
        bpm: theme.bpm || 120,
        beatSec: 60 / (theme.bpm || 120),
        startTime: this.ctx.currentTime,
        ready: !!this._musicTimer,
        track: theme
      };
    }
    this.musicBus.gain.setTargetAtTime(.74, this.ctx.currentTime, .02);
    if (this._musicTimer) {
      // Offline file:// fallback: drive procedural score strictly on exact hardware BPM clock!
      var clk = this.getRhythmClock();
      var beat = clk ? Math.floor(clk.beatFloat) : 0;
      if (beat !== course.beat && this.ctx.state === 'running') {
        course.beat = beat;
        this._stepIndex = beat;
        this._phraseIndex = Math.floor(beat / 16) % MELODY_PHRASES.length;
        if (!this.muted) this._playMusicStep();
      }
      return;
    }
    if (this._theme !== THEMES[idx] || !this._decodedTheme || this._decodedTheme.theme !== this._theme) {
      if (!this._themeLoading || this._theme !== THEMES[idx]) this._selectTheme(idx);
      return;
    }
    if (!this._themeSource) {
      this._playDecodedTheme();
    }
  };

  AudioEngine.prototype.leaveCourse = function (skipRestart) {
    if (!this._course) return;
    this._course = null;
    this._rhythmClock = null;
    this._preparedTheme = null;
    this.musicBus.gain.setTargetAtTime(.70, this.ctx.currentTime, .02);
    this._fadeTheme(.06);
    if (!skipRestart) this._selectTheme(this._biome);
  };

  AudioEngine.prototype._selectTheme = async function (index) {
    var theme = THEMES[index] || THEMES[0];
    if (this._musicTimer || (this._theme === theme && (this._themeLoading || this._themeSource))) return;
    this._theme = theme;
    if (this._trackCache && this._trackCache[theme.file]) {
      this._decodedTheme = { theme: theme, buffer: this._trackCache[theme.file] };
      this._playDecodedTheme();
      return;
    }
    if (this._decodedTheme && this._decodedTheme.theme === theme) {
      this._playDecodedTheme();
      return;
    }
    // Keep direct file launches playable when local fetch is restricted.
    if (window.location.protocol === 'file:' || !window.fetch) {
      this._startFallbackScore();
      return;
    }
    if (this._themeLoading) return;
    this._themeLoading = true;
    var ctx = this.ctx;
    var cache = this._trackCache;
    try {
      // Serialize decodes and discard stale requests after quick biome changes.
      while (true) {
        theme = this._theme;
        var prepared = this._preparedTheme;
        var decoded = null;
        if (cache && cache[theme.file]) {
          decoded = { theme: theme, buffer: cache[theme.file] };
        } else if (prepared && prepared.theme === theme) {
          this._preparedTheme = null;
          decoded = prepared.decoded || await prepared.promise;
        }
        if (!decoded && theme === this._theme) decoded = await decodeTheme(ctx, theme, cache);
        if (theme !== this._theme) {
          if (this._decodedTheme && this._decodedTheme.theme === this._theme) break;
          continue;
        }
        this._decodedTheme = decoded;
        this._playDecodedTheme();
        break;
      }
    } catch (error) {
      console.warn('[Aether Leap] ' + theme.file, error);
      if (!this._themeSource && theme === this._theme) this._startFallbackScore();
    } finally {
      this._themeLoading = false;
      if (theme !== this._theme && (!this._decodedTheme || this._decodedTheme.theme !== this._theme)) {
        var pending = THEMES.indexOf(this._theme);
        this._theme = null;
        this._selectTheme(pending);
      }
    }
  };

  // Melodic Hollow Knight × Ori procedural soundtrack sequencer (Piano/Harp arpeggios + lyrical melody)
  AudioEngine.prototype._startMusicSequencer = function () {
    var self = this;
    function tick() {
      if (self.initialized && self.ctx && self.ctx.state === 'running' && !self.muted && !self._course) {
        self._playMusicStep();
      }
      // ~86 BPM eighth-note pulse (695ms) with gentle rubato feel
      var stepMs = self._biome === 3 ? 620 : 695;
      self._musicTimer = setTimeout(tick, stepMs);
    }
    this._musicTimer = setTimeout(tick, 450);
  };

  // Full Virtual Symphony Orchestra fallback sequencer (Strings, Cellos, Harp, Choir, French Horns, Timpani)
  AudioEngine.prototype._playMusicStep = function () {
    var now = this.ctx.currentTime;
    var scale = BIOME_SCALES[this._biome] || BIOME_SCALES[0];
    var chord = BIOME_STRINGS[this._biome] || BIOME_STRINGS[0];
    var phrase = MELODY_PHRASES[this._phraseIndex % MELODY_PHRASES.length];
    var step = this._stepIndex % 16;

    // 1. Warm Cello & Contrabass harmonic swell every 4 steps
    if (step % 4 === 0) {
      var bassNote = step === 8 ? chord[1] * 0.5 : chord[0] * 0.5;
      this._playStringVoice(bassNote, now, 0.088, 2.7, 0.44, 0.55);
      this._playStringVoice(chord[step === 8 ? 3 : 2], now + 0.04, 0.056, 2.5, -0.32, 0.72);
      if (step === 0 || (this._bossActive && step === 8)) {
        this._playTimpani(bassNote, now, this._bossActive ? 0.14 : 0.085);
      }
    }

    // 2. Concert Harp Arpeggio weaving through the stereo hall
    if (step % 2 === 0) {
      var arpNote = scale[ARP_PATTERN[(step / 2) % ARP_PATTERN.length] % scale.length];
      var arpVol = this._biome === 3 ? 0.085 : 0.064;
      this._playHarpArp([arpNote * 0.5, arpNote], now + 0.01, 0.11, arpVol, -0.26);
    }

    // 3. Soaring Ensemble Violins + Piano lyrical lead melody
    var melIdx = phrase[step];
    if (melIdx >= 0) {
      var octShift = this._biome === 3 && step >= 8 ? 2 : 1;
      var noteFreq = scale[melIdx % scale.length] * octShift;
      if (Math.random() < 0.14 && melIdx + 1 < scale.length) {
        noteFreq = scale[melIdx + 1] * octShift;
      }
      var vel = (this._biome === 3 ? 0.115 : 0.095) * (0.86 + Math.random() * 0.24);
      this._playPianoNote(noteFreq, now + 0.02, vel, 2.4, this.musicBus);
      if (step % 2 === 0) {
        this._playStringVoice(noteFreq, now + 0.03, vel * 0.62, 1.65, -0.44, 0.85);
      }
    }

    // 4. Ethereal Choir & French Horn swells on dramatic phrases / Fire / Summit
    if (step === 0 && (this._phraseIndex === 1 || this._biome === 3 || this._bossActive)) {
      this._playChoirChord([chord[2], chord[3], chord[4]], now + 0.06, 0.048, 3.8);
    }
    if (step === 8 && (this._element === 'fire' || this._biome === 2 || this._bossActive)) {
      this._playBrassHorn(chord[1], now + 0.04, 0.062, 2.1, 0.26);
    }

    this._stepIndex++;
    if (this._stepIndex % 16 === 0) {
      this._phraseIndex = (this._phraseIndex + 1) % MELODY_PHRASES.length;
    }
  };

  // Warm filtered Piano / Harp voice (sine fundamental + soft triangle 2nd harmonic + gentle reverb)
  AudioEngine.prototype._playPianoNote = function (freq, startTime, volume, duration, targetBus) {
    if (!this.ctx) return;
    var ctx = this.ctx;
    var f = safeFreq(freq);

    var osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(f, startTime);

    var osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(f * 2, startTime);

    var filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(Math.min(3400, f * 4.2), startTime);
    filt.frequency.exponentialRampToValueAtTime(Math.max(380, f * 1.4), startTime + duration * 0.7);

    var g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0008, startTime);
    g1.gain.linearRampToValueAtTime(volume, startTime + 0.024);
    g1.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);

    var g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0008, startTime);
    g2.gain.linearRampToValueAtTime(volume * 0.26, startTime + 0.018);
    g2.gain.exponentialRampToValueAtTime(0.0008, startTime + duration * 0.48);

    osc1.connect(g1);
    osc2.connect(g2);
    g1.connect(filt);
    g2.connect(filt);
    filt.connect(targetBus || this.musicBus);
    if (this.reverbIn) {
      filt.connect(this.reverbIn);
    }

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + duration + 0.05);
    osc2.stop(startTime + duration + 0.05);
  };

  AudioEngine.prototype._initLoops = function () {
    var ctx = this.ctx;

    // Stone wall-slide friction loop
    var slideSrc = ctx.createBufferSource();
    slideSrc.buffer = this.pinkBuffer;
    slideSrc.loop = true;
    var slideFilt = ctx.createBiquadFilter();
    slideFilt.type = 'bandpass';
    slideFilt.frequency.value = 780;
    slideFilt.Q.value = 1.4;
    this.slideGain = ctx.createGain();
    this.slideGain.gain.value = 0;
    slideSrc.connect(slideFilt);
    slideFilt.connect(this.slideGain);
    this.slideGain.connect(this.sfxBus);
    slideSrc.start();

    // Updraft airy wind column loop
    var upSrc = ctx.createBufferSource();
    upSrc.buffer = this.pinkBuffer;
    upSrc.loop = true;
    var upFilt = ctx.createBiquadFilter();
    upFilt.type = 'bandpass';
    upFilt.frequency.value = 540;
    upFilt.Q.value = 1.1;
    this.updraftGain = ctx.createGain();
    this.updraftGain.gain.value = 0;
    upSrc.connect(upFilt);
    upFilt.connect(this.updraftGain);
    this.updraftGain.connect(this.sfxBus);
    upSrc.start();

    // Flame Wings warm fiery wind & roar flight loop
    var flSrc = ctx.createBufferSource();
    flSrc.buffer = this.pinkBuffer;
    flSrc.loop = true;
    var flFilt = ctx.createBiquadFilter();
    flFilt.type = 'bandpass';
    flFilt.frequency.value = 340;
    flFilt.Q.value = 0.9;
    this.flightGain = ctx.createGain();
    this.flightGain.gain.value = 0;
    flSrc.connect(flFilt);
    flFilt.connect(this.flightGain);
    this.flightGain.connect(this.sfxBus);
    flSrc.start();

    // Bash bullet-time warm sub heartbeat
    var pulseOsc = ctx.createOscillator();
    pulseOsc.type = 'sine';
    pulseOsc.frequency.value = 54;
    this.bashPulseGain = ctx.createGain();
    this.bashPulseGain.gain.value = 0;

    var pulseLfo = ctx.createOscillator();
    var pulseDepth = ctx.createGain();
    pulseLfo.frequency.value = 2.4;
    pulseDepth.gain.value = 0.06;
    pulseLfo.connect(pulseDepth);
    pulseDepth.connect(this.bashPulseGain.gain);
    pulseLfo.start();

    pulseOsc.connect(this.bashPulseGain);
    this.bashPulseGain.connect(this.sfxBus);
    pulseOsc.start();

  };

  // The attack clock drives both the rendered vortex and its sound envelope.
  // The final 200 ms are a seamless sustain, without the one-shot lock transient.
  AudioEngine.prototype.setChargeState = function (source, chargeTime, progress, ready, element) {
    if (!this.initialized || !this.ctx) return;
    var heavy = source === 'heavy';
    if (!source || this.muted || (!heavy && chargeTime < 0.14)) {
      this._stopChargeShot();
      return;
    }
    var ctx = this.ctx, now = ctx.currentTime;
    var p = ready ? 1 : Math.min(1, Math.max(0, progress));
    var shot = this._chargeShot;
    // Re-align after a long stall before the sustain loop, crossfading the old voice.
    if (shot && (shot.source !== source || p < shot.power ||
        (shot.sampled && !ready && Math.abs(now - shot.started - chargeTime) > 0.075))) {
      this._stopChargeShot();
      shot = null;
    }
    if (!shot) {
      var sample = heavy && this._sfxBuffers.charge_heavy;
      var src = ctx.createBufferSource(), gain = ctx.createGain();
      var pan = this._makePanner(0);
      src.loop = true;
      src.buffer = sample || this.pinkBuffer;
      var filter = ctx.createBiquadFilter();
      filter.type = sample ? 'lowpass' : 'bandpass';
      filter.Q.value = sample ? -3 : 0.86;
      filter.frequency.value = sample ? 6800 : 520;
      src.connect(filter);
      filter.connect(pan);
      // The file:// fallback adds a narrow, noise-driven steel texture.
      if (!sample && heavy) {
        var edge = ctx.createBiquadFilter(), trim = ctx.createGain();
        edge.type = 'bandpass';
        edge.frequency.value = 2280;
        edge.Q.value = 3.8;
        trim.gain.value = 0.36;
        src.connect(edge);
        edge.connect(trim);
        trim.connect(pan);
      }
      pan.connect(gain);
      gain.gain.value = 0;
      gain.connect(this.sfxBus);
      var offset = 0;
      if (sample) {
        src.loopEnd = sample.duration;
        src.loopStart = Math.max(0, sample.duration - 0.20);
        src.playbackRate.value = sample.duration / window.Game.Config.HEAVY_CHARGE_TIME;
        offset = ready ? src.loopStart : sample.duration * p;
      }
      src.onended = function () {
        src.disconnect(); filter.disconnect(); pan.disconnect(); gain.disconnect();
      };
      src.start(now, offset);
      shot = this._chargeShot = { source: source, src: src, gain: gain, pan: pan,
        filter: filter, sampled: !!sample, started: now - offset / src.playbackRate.value };
    }
    shot.power = p;
    var phase = heavy ? 8.8 * (window.Game.Config.HEAVY_CHARGE_TIME * (p + p * p) +
      3 * Math.max(0, chargeTime - window.Game.Config.HEAVY_CHARGE_TIME)) : 12 * chargeTime;
    var flutter = ready ? 1 + 0.065 * Math.sin(phase * 1.7) : 1;
    var level = shot.sampled ? 0.29 + 0.19 * p : (heavy ? 0.36 : 0.18) * (0.09 + 0.91 * p);
    shot.gain.gain.setTargetAtTime(level * flutter, now, 0.018);
    if (shot.pan.pan) shot.pan.pan.setTargetAtTime(Math.sin(phase) * (shot.sampled ? 0.14 : 0.58), now, 0.013);
    if (!shot.sampled) {
      shot.filter.frequency.setTargetAtTime((element === 'fire' ? 390 : 490) + 880 * p, now, 0.022);
    }
  };

  AudioEngine.prototype._scheduleWaterDrip = function () {
    // Disabled periodic high-pitched sine water-drip chirps so cavern stays clean without random 'bip' tones
  };

  AudioEngine.prototype._playWaterDrip = function () {};

  AudioEngine.prototype.setBiome = function (biomeIndex) {
    if (!this.initialized || !this.ctx) return;
    this.leaveCourse(true);
    this._selectTheme(biomeIndex);
    if (biomeIndex === this._biome) return;
    this._biome = biomeIndex;
    var chord = BIOME_PADS[biomeIndex] || BIOME_PADS[0];
    var now = this.ctx.currentTime;
    for (var i = 0; i < this.padOscs.length; i++) {
      this.padOscs[i].frequency.cancelScheduledValues(now);
      this.padOscs[i].frequency.setTargetAtTime(safeFreq(chord[i]), now, 1.4);
    }
    // Delicate key-matched orchestral bridge swell during biome crossfade
    if (!this.muted && this._mode === 'playing') {
      var sc = BIOME_STRINGS[biomeIndex] || BIOME_STRINGS[0];
      this._playStringVoice(sc[0], now + 0.05, 0.052, 2.1, 0.36, 0.65);
      this._playHarpArp([sc[2], sc[3], sc[4]], now + 0.12, 0.09, 0.048, -0.26);
    }
  };

  AudioEngine.prototype.setBulletTime = function (active) {
    if (!this.initialized || !this.ctx || active === this._bulletTimeActive) return;
    this._bulletTimeActive = active;
    var now = this.ctx.currentTime;

    if (this.ambientFilter) {
      this.ambientFilter.frequency.cancelScheduledValues(now);
      this.ambientFilter.frequency.setTargetAtTime(active ? 260 : 1500, now, active ? 0.045 : 0.16);
    }
    if (this.musicFilter) {
      this.musicFilter.frequency.cancelScheduledValues(now);
      this.musicFilter.frequency.setTargetAtTime(active ? 340 : 18500, now, active ? 0.045 : 0.18);
    }
    if (this.bashPulseGain) {
      this.bashPulseGain.gain.cancelScheduledValues(now);
      this.bashPulseGain.gain.setTargetAtTime(active ? 0.18 : 0, now, 0.05);
    }
  };

  AudioEngine.prototype.setWallSliding = function (sliding) {
    if (!this.initialized || !this.ctx || sliding === this._wallSliding) return;
    this._wallSliding = sliding;
    var now = this.ctx.currentTime;
    if (this.slideGain) {
      this.slideGain.gain.cancelScheduledValues(now);
      this.slideGain.gain.setTargetAtTime(sliding ? 0.14 : 0, now, 0.04);
    }
  };

  AudioEngine.prototype.setUpdraft = function (active) {
    if (!this.initialized || !this.ctx || active === this._inUpdraft) return;
    this._inUpdraft = active;
    var now = this.ctx.currentTime;
    if (this.updraftGain) {
      this.updraftGain.gain.cancelScheduledValues(now);
      this.updraftGain.gain.setTargetAtTime(active ? 0.26 : 0, now, 0.12);
    }
  };

  AudioEngine.prototype.setFlying = function (active) {
    if (!this.initialized || !this.ctx || active === this._flying) return;
    this._flying = active;
    var now = this.ctx.currentTime;
    if (this.flightGain) {
      this.flightGain.gain.cancelScheduledValues(now);
      this.flightGain.gain.setTargetAtTime(active ? 0.30 : 0, now, active ? 0.06 : 0.12);
    }
  };

  AudioEngine.prototype.playElementAbsorb = function (element) {
    if (!this.initialized || !this.ctx || this.muted) return;
    var now = this.ctx.currentTime;
    if (element === 'fire') {
      // Surging flame ignition roar + heroic orchestral French Horn, Strings, Timpani & Cymbal Awakening
      this._combatNoise(220, 1450, 0.62, 0.36);
      this._combatNoise(1800, 420, 0.48, 0.28, 0.04);
      this._actionTone(110, 48, 0.30, 0.26);
      this._playTimpani(73.42, now, 0.22);
      this._playCymbalSwell(now, 1.25, 0.09);
      this._playBrassHorn(146.83, now + 0.03, 0.095, 2.2, 0.25);
      this._playBrassHorn(220.0, now + 0.08, 0.082, 2.1, -0.22);
      this._playStringVoice(293.66, now + 0.06, 0.08, 2.4, -0.4, 0.9);
      this._playStringVoice(440.0, now + 0.11, 0.072, 2.3, 0.38, 0.92);
      this._playHarpArp([293.66, 440.0, 587.33, 880.0], now + 0.04, 0.055, 0.09, -0.25);
    } else {
      this._combatNoise(620, 2600, 0.50, 0.24);
      this._playStringVoice(293.66, now, 0.065, 1.7, -0.35, 0.85);
      this._playHarpArp([440.0, 587.33, 659.25, 880.0], now + 0.02, 0.06, 0.085, -0.22);
    }
  };

  AudioEngine.prototype.playFireballLaunch = function () {
    if (!this._allowAction('fireball', 0.08, 0.30)) return;
    // Organic roaring Katon flame torrent + crackling embers (zero sci-fi sine)
    this._playFoley(this.thudBuffer, { from: 355, to: 185, level: 0.16, duration: 0.09, fromStart: true });
    this._playFoley(this.ripBuffer, { filterType: 'bandpass', from: 320, to: 1450, q: 0.75, level: 0.24, duration: 0.25, hall: 0.18 });
    this._playFoley(this.crackleBuffer, { filterType: 'highpass', from: 1600, to: 900, level: 0.18, duration: 0.22, delay: 0.015 });
  };

  AudioEngine.prototype.playFireballExplode = function () {
    if (!this._allowAction('fireboom', 0.08, 0.34)) return;
    // Heavy roaring blast + shattering rock/ember crackle
    this._playFoley(this.thudBuffer, { from: 320, to: 125, level: 0.32, duration: 0.15, fromStart: true });
    this._playFoley(this.ripBuffer, { filterType: 'lowpass', from: 1200, to: 140, level: 0.4, duration: 0.30, hall: 0.24 });
    this._playFoley(this.crackleBuffer, { filterType: 'bandpass', from: 2600, to: 540, q: 0.7, level: 0.34, duration: 0.24, delay: 0.012, hall: 0.16 });
  };

  // Soft earthy moss/stone footstep
  // Count a layered gesture as one voice. Leave two slots for contact sounds.
  AudioEngine.prototype._allowAction = function (name, cooldown, duration) {
    if (!this.initialized || !this.ctx || this.muted) return false;
    var now = this.ctx.currentTime;
    if (now < this._nextAction[name]) return false;
    var voices = this._actionUntil;
    for (var i = voices.length - 1; i >= 0; i--) {
      if (voices[i] <= now) voices.splice(i, 1);
    }
    if (voices.length >= (name === 'impact' || name === 'great' || name === 'lock' ? 8 : 6)) return false;
    voices.push(now + duration);
    this._nextAction[name] = now + cooldown;
    return true;
  };

  AudioEngine.prototype._actionTone = function (from, to, level, duration) {
    var ctx = this.ctx;
    var now = ctx.currentTime;
    var tone = ctx.createOscillator();
    var gain = ctx.createGain();
    tone.frequency.setValueAtTime(from, now);
    tone.frequency.exponentialRampToValueAtTime(to, now + duration * 0.65);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(level, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    tone.connect(gain);
    gain.connect(this.sfxBus);
    tone.start(now);
    tone.stop(now + duration);
  };

  // Short dry noise sweeps share the existing buffer and action limiter.
  AudioEngine.prototype._combatNoise = function (from, to, level, duration, delay) {
    var ctx = this.ctx;
    var start = ctx.currentTime + (delay || 0);
    var src = ctx.createBufferSource();
    var filter = ctx.createBiquadFilter();
    var gain = ctx.createGain();
    src.buffer = this.pinkBuffer;
    filter.type = 'bandpass';
    filter.Q.value = 0.74;
    filter.frequency.setValueAtTime(jitter(from, 0.07), start);
    filter.frequency.exponentialRampToValueAtTime(to, start + duration * 0.72);
    gain.gain.setValueAtTime(0, start);
    level /= Math.sqrt(1 + 0.28 * Math.max(0, this._actionUntil.length - 1));
    gain.gain.linearRampToValueAtTime(level, start + 0.003);
    gain.gain.exponentialRampToValueAtTime(level * 0.38, start + duration * 0.32);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    src.start(start, Math.random() * 2, duration);
  };

  AudioEngine.prototype.playImpact = function (type) {
    if (!this._allowAction('impact', 0.055, 0.20)) return;
    var heavy = type === 'heavy';
    var level = heavy ? 0.72 : type === 'pogo' ? 0.36 : 0.58;
    if (this._playSfxSample(heavy ? 'hit_heavy' : 'hit_light', level, type === 'spin' ? 0.96 : 1, 0.036)) return;
    this._steelCut(level, 0.064, 0, heavy ? 0.85 : 1.05);
    this._playFoley(this.thudBuffer, { from: heavy ? 310 : 440, to: heavy ? 155 : 215,
      q: 0.76, level: level * 0.6, duration: heavy ? 0.13 : 0.085, fromStart: true });
  };

  AudioEngine.prototype.playStep = function (running) {
    if (!this._allowAction('step', 0.07, 0.07)) return;
    if (running) this._combatNoise(1650, 510, 0.055, 0.085, 0.009);
    var ctx = this.ctx;
    var now = ctx.currentTime;

    var src = ctx.createBufferSource();
    src.buffer = this.brownBuffer;
    var filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = jitter(440, 0.18);
    filt.Q.value = 1.2;

    var g = ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

    src.connect(filt);
    filt.connect(g);
    g.connect(this.sfxBus);
    src.start(now, Math.random() * 1.5, 0.065);
  };

  // Impact-scaled grounded landing thud + soft stone grit (zero sine blip)
  AudioEngine.prototype.playLand = function (intensity) {
    if (!this._allowAction('land', 0.085, 0.15)) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;
    var imp = isFinite(intensity) ? Math.min(1, Math.max(0, intensity)) : 0.4;
    var vol = 0.075 + imp * 0.18;
    this._combatNoise(1950, 340, 0.08 + imp * 0.19, 0.09 + imp * 0.13, 0.016);

    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(jitter(92, 0.08), now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.11);
    var og = ctx.createGain();
    og.gain.setValueAtTime(vol, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(og);
    og.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.14);

    var src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    var filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 460 + imp * 380;
    var ng = ctx.createGain();
    ng.gain.setValueAtTime(vol * 0.45, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    src.connect(filt);
    filt.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now, Math.random() * 1.5, 0.09);
  };

  // Soft grounded push-off & gentle air lift (minimal wind, never harsh)
  AudioEngine.prototype.playJump = function (isWall, air) {
    if (!this._allowAction('jump', 0.04, 0.14)) return;
    this._playWindWhoosh({
      startHz: isWall ? 320 : 240,
      peakHz: isWall ? 920 : 680,
      endHz: isWall ? 420 : 300,
      q: 0.92,
      maxHz: 1500,
      level: isWall ? 0.11 : 0.08,
      duration: 0.10,
      peakFrac: 0.28
    });
    if (air) {
      this._combatNoise(630, 2640, 0.21, 0.16, 0);
      return;
    }
    this._combatNoise(isWall ? 2200 : 1480, 410, 0.17, 0.13, 0.008);
    if (isWall) {
      this._playPhysicalPunch(150, 62, 0.18, 0.08, 0, 0.05);
    } else {
      this._playFoley(this.thudBuffer, { fromStart: true, filterType: 'lowpass', from: 380, to: 125, level: 0.14, duration: 0.075, rate: 1.2 });
    }
  };

  // Feather-light 'fhu!' air-step Dash (airy, nimble, zero heavy bass)
  AudioEngine.prototype.playDash = function () {
    if (!this._allowAction('dash', 0.09, 0.14)) return;
    this._combatNoise(2400, 290, 0.24, 0.21, 0.012);
    this._playWindWhoosh({ startHz: 420, peakHz: 1180, endHz: 340, q: 1.15, minHz: 280, maxHz: 1950, level: 0.105, duration: 0.11, peakFrac: 0.24, hall: 0.06 });
  };

  // Pressurized physical air-burst + Ori-style pentatonic harp resonance on Bash release
  AudioEngine.prototype.playBashRelease = function (comboIndex) {
    if (!this.initialized || !this.ctx || this.muted) return;
    var now = this.ctx.currentTime;

    this._playPhysicalPunch(145, 36, 0.36, 0.24, 0, 0.18);
    this._playFoley(this.ripBuffer, { filterType: 'bandpass', from: 1350, to: 320, q: 0.8, level: 0.36, duration: 0.20, hall: 0.16 });

    var idx = Math.min(PENTATONIC_D.length - 1, Math.max(0, comboIndex || 0));
    var freq = PENTATONIC_D[idx];
    this._playHarpArp([freq, freq * 1.5], now, 0.025, 0.11, 0);
  };

  AudioEngine.prototype.playCrumbleStart = function () {
    if (!this.initialized || !this.ctx || this.muted) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;
    var src = ctx.createBufferSource();
    src.buffer = this.brownBuffer;
    var filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = jitter(260, 0.15);
    filt.Q.value = 2.0;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.sfxBus);
    src.start(now, Math.random() * 1.2, 0.3);
  };

  AudioEngine.prototype.playCrumbleBreak = function () {
    if (!this.initialized || !this.ctx || this.muted) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;
    var src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    var filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(950, now);
    filt.frequency.exponentialRampToValueAtTime(160, now + 0.36);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.36, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.sfxBus);
    src.start(now, Math.random() * 1.0, 0.4);
  };

  AudioEngine.prototype.playBounceSpore = function () {
    if (!this.initialized || !this.ctx || this.muted) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;

    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(jitter(310, 0.06), now + 0.14);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g);
    g.connect(this.sfxBus);
    if (this.reverbIn) g.connect(this.reverbIn);
    osc.start(now);
    osc.stop(now + 0.24);
  };

  AudioEngine.prototype.playCheckpoint = function () {
    if (!this.initialized || !this.ctx || this.muted) return;
    var now = this.ctx.currentTime;
    // Sanctuary Harp & String Bloom + warm timpani heartbeat
    this._playTimpani(73.42, now, 0.10);
    this._playStringVoice(293.66, now + 0.02, 0.062, 1.9, -0.35, 0.78);
    this._playStringVoice(440.0, now + 0.08, 0.055, 1.9, 0.35, 0.82);
    this._playHarpArp([293.66, 369.99, 440.0, 554.37, 659.25, 880.0], now, 0.06, 0.09, -0.22);
  };

  AudioEngine.prototype.playGoal = function () {
    this.leaveCourse(true);
    if (this.initialized && this.ctx) this._selectTheme(4);
    if (!this.initialized || !this.ctx || this.muted) return;
    var now = this.ctx.currentTime;
    // Grand Symphonic Victory Finale: full strings + heroic horns + ethereal choir + harp glissando + timpani & cymbal
    this._playCymbalSwell(now, 1.8, 0.095);
    this._playTimpani(73.42, now, 0.22);
    this._playTimpani(110.0, now + 0.28, 0.19);
    this._playBrassHorn(146.83, now + 0.04, 0.095, 3.0, 0.26);
    this._playBrassHorn(220.0, now + 0.12, 0.082, 2.9, -0.24);
    this._playStringVoice(293.66, now + 0.06, 0.085, 3.4, -0.42, 0.92);
    this._playStringVoice(369.99, now + 0.14, 0.075, 3.3, 0.38, 0.92);
    this._playStringVoice(587.33, now + 0.22, 0.068, 3.2, -0.28, 0.95);
    this._playChoirChord([293.66, 369.99, 440.0, 587.33], now + 0.18, 0.075, 3.6);
    this._playHarpArp([293.66, 369.99, 440.0, 587.33, 739.99, 880.0, 1174.66], now + 0.04, 0.075, 0.095, -0.2);
  };

  // Short broadband transients excite the blade, never a pitched oscillator.
  AudioEngine.prototype._steelCut = function (scale, duration, delay, pitch) {
    this._playFoley(this.steelBuffer, { from: 3250 * pitch, to: 1470 * pitch,
      q: 1.4, level: 0.38 * scale, attack: 0.002, duration: duration, delay: delay, hall: 0.07 });
    this._playFoley(this.ripBuffer, { from: 1320 * pitch, to: 2440 * pitch,
      q: 0.82, level: 0.29 * scale, duration: duration * 0.56, delay: delay + 0.004 });
  };

  AudioEngine.prototype.playChargeReady = function (isHeavy) {
    if (!this._allowAction('lock', 0.11, 0.12)) return;
    var level = isHeavy ? 0.54 : 0.34;
    if (!this._playSfxSample('charge_ready', level, isHeavy ? 1 : 1.08, 0)) {
      this._steelCut(level * 1.6, 0.083, 0, 1);
    }
  };

  AudioEngine.prototype._playBlade = function (pitch) {
    var ctx = this.ctx, now = ctx.currentTime, bus = this.sfxBus;
    var mix = 1 / Math.sqrt(1 + 0.22 * (this._actionUntil.length - 1));

    function layer(type, from, to, duration, attack, level) {
      var noise = type === 'noise';
      var source = noise ? ctx.createBufferSource() : ctx.createOscillator();
      var output = source;
      if (noise) {
        source.buffer = buffer;
        output = ctx.createBiquadFilter();
        output.type = 'bandpass';
        output.Q.value = 2.8;
        source.connect(output);
      } else {
        source.type = type;
      }
      output.frequency.setValueAtTime(from * pitch, now);
      output.frequency.exponentialRampToValueAtTime(to * pitch, now + duration * 0.76);
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(level * mix, now + attack);
      gain.gain.exponentialRampToValueAtTime(level * mix * 0.28, now + duration * 0.47);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      output.connect(gain);
      gain.connect(bus);
      source.start(now);
      source.stop(now + duration);
    }

    var buffer = this.slashNoise;
    layer('noise', 3600, 650, 0.20, 0.004, 1.05);
    layer('triangle', 2600, 950, 0.045, 0.001, 0.043);
    layer('sine', 170, 52, 0.08, 0.002, 0.19);
  };

  AudioEngine.prototype.playAttack = function (kind) {
    var large = kind === 'heavy', spin = kind === 'spin';
    if (large || spin) this._stopChargeShot(0.012);
    if (!this._allowAction(large ? 'great' : 'attack', 0.052, spin || large ? 0.45 : 0.20)) return;
    if (!large && !spin && kind !== 'dashStrike') {
      var bladeRate = kind === 'combo2' ? 1.12 : kind === 'combo3' ? 0.88 : 1;
      if (!this._playSfxSample('slash_cut', 0.74, bladeRate, 0)) this._playBlade(bladeRate);
      return;
    }
    var name = large ? 'great_slash' : spin ? 'spin_slash' : 'slash_1';
    var rate = (kind === 'dashStrike' ? 1.09 : 1) * (window.Game.Config.element === 'fire' ? 0.96 : 1);
    if (this._playSfxSample(name, large ? 0.83 : spin ? 0.65 : 0.68, spin ? 1 : rate, spin ? 0 : 0.023)) return;
    var pitch = rate * (kind === 'dashStrike' ? 0.92 : 1);
    for (var i = 0; i < (spin ? 3 : 1); i++) {
      var delay = i * 0.075;
      this._playWindWhoosh({ startHz: 510, peakHz: large ? 1950 : spin ? 1570 * pitch : 1420 * pitch, endHz: 650,
        minHz: 285, maxHz: 2380, level: large ? 0.38 : spin ? 0.23 : 0.29, duration: large ? 0.31 : spin ? 0.15 : 0.19,
        peakFrac: large ? 0.30 : 0.22, pan: spin ? (i - 1) * 0.7 : 0, delay: delay, hall: 0.08 });
      this._steelCut(large ? 1.25 : spin ? 0.62 : 0.58, large ? 0.19 : 0.11, delay + (large || spin ? 0 : 0.022), pitch);
    }
    if (large) this._playFoley(this.thudBuffer, { from: 240, to: 135, level: 0.30,
      duration: 0.12, delay: 0.026, fromStart: true, hall: 0.09 });
  };

  AudioEngine.prototype.playCrystalBreak = function (isHeavy) {
    if (!this._allowAction('shatter', 0.09, 0.26)) return;
    if (this._playSfxSample('crystal_break', isHeavy ? 0.56 : 0.46, 1, 0.045)) return;
    for (var i = 0; i < 6; i++) {
      this._playFoley(this.crackleBuffer, { from: 1940 + Math.random() * 2340, to: 1410,
        q: 1.9, level: 0.25 - i * 0.03, duration: 0.09, delay: 0.023 * i });
    }
  };

  AudioEngine.prototype.playSealDeflect = function () {
    if (!this._allowAction('deflect', 0.09, 0.15)) return;
    this._steelCut(0.72, 0.081, 0, 0.76);
  };

  AudioEngine.prototype.playPogoOrb = function () {
    if (!this._allowAction('pogo', 0.1, 0.14)) return;
    // Soft organic air-bubble pop + cushioned bounce (zero high-pitched beep)
    this._playFoley(this.ripBuffer, { filterType: 'bandpass', from: 380, to: 980, q: 1.0, level: 0.22, duration: 0.09 });
    this._playFoley(this.thudBuffer, { from: 340, to: 170, level: 0.19, duration: 0.068, fromStart: true });
  };

  AudioEngine.prototype.playRespawn = function () {
    if (!this.initialized || !this.ctx || this.muted) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;
    var src = ctx.createBufferSource();
    src.buffer = this.brownBuffer;
    var filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(420, now);
    filt.frequency.exponentialRampToValueAtTime(90, now + 0.28);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.sfxBus);
    src.start(now, Math.random() * 1.2, 0.32);
  };

  AudioEngine.TRACKS = THEMES;
  AudioEngine.BIOME_SCALES = BIOME_SCALES;
  AudioEngine.BIOME_STRINGS = BIOME_STRINGS;
  window.Game.AudioEngine = AudioEngine;
})();
