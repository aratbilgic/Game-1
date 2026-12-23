(function () {
  window.Game = window.Game || {};

  // D-minor / Dorian pentatonic & biome scales for melodic score
  var PENTATONIC_D = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66];
  var BIOME_SCALES = [
    // 0: Sönük Yosun Mağarası — wistful D Dorian / minor
    [293.66, 329.63, 349.23, 440.0, 493.88, 587.33, 659.25],
    // 1: Rüzgârlı Kristal Yarığı — airy F# minor 9
    [369.99, 415.30, 440.0, 554.37, 659.25, 739.99, 880.0],
    // 2: Kül ve Kor Harabeleri — brooding C minor
    [261.63, 293.66, 311.13, 392.0, 466.16, 523.25, 587.33],
    // 3: Altın Ruh Zirvesi — luminous warm D Major 9
    [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 739.99, 880.0]
  ];

  var BIOME_PADS = [
    [73.42, 110.0, 174.61, 220.0], // Dm
    [92.50, 138.59, 220.0, 277.18], // F#m
    [65.41, 98.00, 155.56, 196.0], // Cm
    [73.42, 146.83, 185.00, 220.0] // Dmaj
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

  function safeFreq(f) {
    return isFinite(f) && f > 20 && f < 18000 ? f : 220;
  }

  // Four palette themes and the results theme, balanced by measured RMS.
  var THEMES = [
    { id: 11, gain: 0.57 },
    { id: 4, gain: 0.32 },
    { id: 6, gain: 0.27 },
    { id: 10, gain: 0.33 },
    { id: 2, gain: 0.42 }
  ];

  function AudioEngine() {
    this.ctx = null;
    this.masterGain = null;
    this.musicBus = null;
    this.musicFilter = null;
    this.sfxBus = null;
    this._actionUntil = [];
    this._nextAction = Object.create(null);
    this.reverbIn = null;
    this.ambientFilter = null;
    this.ambientGain = null;
    this.pinkBuffer = null;
    this.brownBuffer = null;

    this.padOscs = [];
    this.slideGain = null;
    this.updraftGain = null;
    this.bashPulseGain = null;

    this.initialized = false;
    this.muted = false; // Always start unmuted by default
    this._bulletTimeActive = false;
    this._wallSliding = false;
    this._inUpdraft = false;
    this._biome = 0;
    this._dripTimer = null;
    this._musicTimer = null;
    this._theme = null;
    this._themeSource = null;
    this._themeLoading = false;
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

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.setValueAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime);
    this.masterGain.connect(this.ctx.destination);

    // Separate Music Bus & SFX Bus for clean balance + Bullet-Time low-pass dive
    this.musicFilter = this.ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.setValueAtTime(2400, this.ctx.currentTime);
    this.musicFilter.Q.setValueAtTime(0.6, this.ctx.currentTime);

    this.musicBus = this.ctx.createGain();
    this.musicBus.gain.setValueAtTime(0.58, this.ctx.currentTime);
    this.musicBus.connect(this.musicFilter);
    this.musicFilter.connect(this.masterGain);

    this.sfxBus = this.ctx.createGain();
    this.sfxBus.gain.setValueAtTime(0.92, this.ctx.currentTime);
    var compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 8;
    compressor.ratio.value = 5;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.12;
    this.sfxBus.connect(compressor);
    compressor.connect(this.masterGain);

    this.pinkBuffer = this._createNoiseBuffer(3.0, 'pink');
    this.brownBuffer = this._createNoiseBuffer(3.0, 'brown');

    this._initReverbBus();
    this._startAmbient();
    this._initLoops();
    this._scheduleWaterDrip();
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

  AudioEngine.prototype.playStartChime = function () {
    if (!this.initialized || !this.ctx || this.muted) return;
    var now = this.ctx.currentTime;
    this._playPianoNote(293.66, now + 0.02, 0.14, 1.4, this.sfxBus);
    this._playPianoNote(440.0, now + 0.12, 0.12, 1.5, this.sfxBus);
    this._playPianoNote(587.33, now + 0.24, 0.11, 1.7, this.sfxBus);
  };

  AudioEngine.prototype._createNoiseBuffer = function (seconds, kind) {
    var rate = this.ctx.sampleRate;
    var length = Math.floor(rate * seconds);
    var buffer = this.ctx.createBuffer(1, length, rate);
    var data = buffer.getChannelData(0);
    var b0 = 0, b1 = 0, b2 = 0, last = 0;

    for (var i = 0; i < length; i++) {
      var white = Math.random() * 2 - 1;
      if (kind === 'brown') {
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

  // Warm stereo-like feedback delay reverb for lush cavern space
  AudioEngine.prototype._initReverbBus = function () {
    var ctx = this.ctx;
    this.reverbIn = ctx.createGain();
    this.reverbIn.gain.value = 0.44;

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
    damp.frequency.value = 2200;

    this.reverbIn.connect(d1);
    this.reverbIn.connect(d2);
    d1.connect(damp);
    d2.connect(damp);
    damp.connect(this.masterGain);

    damp.connect(fb1);
    fb1.connect(d2);
    damp.connect(fb2);
    fb2.connect(d1);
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
    this.ambientGain.gain.linearRampToValueAtTime(0.42, now + 1.6);
    this.ambientFilter.connect(this.ambientGain);
    this.ambientGain.connect(this.masterGain);

    // Deep cavern rumble (brown noise)
    var rumble = ctx.createBufferSource();
    rumble.buffer = this.brownBuffer;
    rumble.loop = true;
    var rFilt = ctx.createBiquadFilter();
    rFilt.type = 'lowpass';
    rFilt.frequency.value = 140;
    var rGain = ctx.createGain();
    rGain.gain.value = 0.24;
    rumble.connect(rFilt);
    rFilt.connect(rGain);
    rGain.connect(this.ambientFilter);
    rumble.start();

    // Distant cavern wind current (pink noise with slow LFO sweep)
    var wind = ctx.createBufferSource();
    wind.buffer = this.pinkBuffer;
    wind.loop = true;
    var wBand = ctx.createBiquadFilter();
    wBand.type = 'bandpass';
    wBand.frequency.value = 340;
    wBand.Q.value = 0.85;

    var wLfo = ctx.createOscillator();
    var wLfoGain = ctx.createGain();
    wLfo.frequency.value = 0.09;
    wLfoGain.gain.value = 135;
    wLfo.connect(wLfoGain);
    wLfoGain.connect(wBand.frequency);
    wLfo.start();

    var wGain = ctx.createGain();
    wGain.gain.value = 0.16;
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

  AudioEngine.prototype._selectTheme = async function (index) {
    var theme = THEMES[index] || THEMES[0];
    if (this._musicTimer || (this._theme === theme && (this._themeLoading || this._themeSource))) return;
    this._theme = theme;
    // Keep direct file launches playable when local fetch is restricted.
    if (window.location.protocol === 'file:' || !window.fetch) {
      this._startFallbackScore();
      return;
    }
    if (this._themeLoading) return;
    this._themeLoading = true;
    var ctx = this.ctx;
    try {
      // Serialize decodes and discard stale requests after quick biome changes.
      while (true) {
        theme = this._theme;
        var response = await fetch('assets/audio/Adventure' + theme.id + '.wav');
        if (!response.ok) throw new Error('HTTP ' + response.status);
        var bytes = await response.arrayBuffer();
        if (theme !== this._theme) continue;
        var buffer = await ctx.decodeAudioData(bytes);
        if (theme !== this._theme) continue;

        // Taper both edges to avoid clicks on hard-cut loop boundaries.
        var fade = Math.min(Math.round(buffer.sampleRate * 0.04), Math.floor(buffer.length / 2));
        for (var ch = 0; ch < buffer.numberOfChannels; ch++) {
          var samples = buffer.getChannelData(ch);
          for (var i = 0; i < fade; i++) {
            samples[i] *= i / fade;
            samples[samples.length - 1 - i] *= i / fade;
          }
        }

        var source = ctx.createBufferSource();
        var gain = ctx.createGain();
        source.buffer = buffer;
        source.loop = true;
        source.connect(gain);
        gain.connect(this.musicBus);
        source.onended = function () {
          source.disconnect();
          gain.disconnect();
        };
        var start = ctx.currentTime;
        if (this._themeSource) {
          var previous = this._themeSource;
          var volume = previous.gain.gain;
          if (previous.start > start) {
            // Cancel a queued track without interrupting the outgoing fade.
            previous.source.stop(start);
            start = previous.start;
          } else {
            var current = volume.value;
            volume.cancelScheduledValues(start);
            volume.setValueAtTime(current, start);
            start += 0.45;
            volume.linearRampToValueAtTime(0, start);
            previous.source.stop(start);
          }
        }
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(theme.gain, start + 1.1);
        source.start(start);
        this._themeSource = { source: source, gain: gain, start: start };
        break;
      }
    } catch (error) {
      console.warn('[Aether Leap] Adventure' + theme.id + '.wav', error);
      if (!this._themeSource && theme === this._theme) this._startFallbackScore();
    } finally {
      this._themeLoading = false;
      if (theme !== this._theme) {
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
      if (self.initialized && self.ctx && self.ctx.state === 'running' && !self.muted) {
        self._playMusicStep();
      }
      // ~86 BPM eighth-note pulse (695ms) with gentle rubato feel
      var stepMs = self._biome === 3 ? 620 : 695;
      self._musicTimer = setTimeout(tick, stepMs);
    }
    this._musicTimer = setTimeout(tick, 450);
  };

  AudioEngine.prototype._playMusicStep = function () {
    var now = this.ctx.currentTime;
    var scale = BIOME_SCALES[this._biome] || BIOME_SCALES[0];
    var phrase = MELODY_PHRASES[this._phraseIndex % MELODY_PHRASES.length];
    var step = this._stepIndex % 16;

    // 1. Soft Harp / Piano Arpeggio (plays gently on alternating steps)
    if (step % 2 === 0) {
      var arpNote = scale[ARP_PATTERN[(step / 2) % ARP_PATTERN.length] % scale.length];
      var arpVol = this._biome === 3 ? 0.095 : 0.07;
      this._playPianoNote(arpNote * 0.5, now + 0.01, arpVol, 2.2, this.musicBus);
    }

    // 2. Lyrical Melodic Piano Voice with natural phrasing & slight variation
    var melIdx = phrase[step];
    if (melIdx >= 0) {
      var octShift = this._biome === 3 && step >= 8 ? 2 : 1;
      var noteFreq = scale[melIdx % scale.length] * octShift;
      // Subtle organic variation on phrase repeats
      if (Math.random() < 0.14 && melIdx + 1 < scale.length) {
        noteFreq = scale[melIdx + 1] * octShift;
      }
      var vel = (this._biome === 3 ? 0.13 : 0.105) * (0.85 + Math.random() * 0.25);
      this._playPianoNote(noteFreq, now + 0.02, vel, 2.6, this.musicBus);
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

  AudioEngine.prototype._scheduleWaterDrip = function () {
    var self = this;
    var delayMs = 2800 + Math.random() * 4200;
    this._dripTimer = setTimeout(function () {
      if (self.initialized && self.ctx && self.ctx.state === 'running' && !self.muted && self._biome <= 1) {
        self._playWaterDrip();
      }
      self._scheduleWaterDrip();
    }, delayMs);
  };

  AudioEngine.prototype._playWaterDrip = function () {
    var ctx = this.ctx;
    var now = ctx.currentTime;
    var base = jitter(920, 0.22);

    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.65, now + 0.045);

    var g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.045, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.065);

    osc.connect(g);
    g.connect(this.reverbIn);
    osc.start(now);
    osc.stop(now + 0.075);
  };

  AudioEngine.prototype.setBiome = function (biomeIndex) {
    if (!this.initialized || !this.ctx) return;
    this._selectTheme(biomeIndex);
    if (biomeIndex === this._biome) return;
    this._biome = biomeIndex;
    var chord = BIOME_PADS[biomeIndex] || BIOME_PADS[0];
    var now = this.ctx.currentTime;
    for (var i = 0; i < this.padOscs.length; i++) {
      this.padOscs[i].frequency.cancelScheduledValues(now);
      this.padOscs[i].frequency.setTargetAtTime(safeFreq(chord[i]), now, 1.4);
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
      this.musicFilter.frequency.setTargetAtTime(active ? 320 : 2400, now, active ? 0.045 : 0.16);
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
    if (voices.length >= (name === 'impact' ? 8 : 6)) return false;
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

  AudioEngine.prototype.playImpact = function (type) {
    if (!this._allowAction('impact', 0.055, 0.18)) return;
    var heavy = type === 'heavy';
    this._actionTone(heavy ? 190 : 285, heavy ? 48 : 88, heavy ? 0.24 : 0.17, heavy ? 0.18 : 0.11);
    this._actionTone(type === 'pogo' ? 1320 : 1046, heavy ? 392 : 740, 0.065, 0.095);
  };

  AudioEngine.prototype.playStep = function () {
    if (!this._allowAction('step', 0.07, 0.07)) return;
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

  // Impact-scaled grounded landing thud + soft stone grit
  AudioEngine.prototype.playLand = function (intensity) {
    if (!this._allowAction('land', 0.085, 0.15)) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;
    var imp = isFinite(intensity) ? Math.min(1, Math.max(0, intensity)) : 0.4;
    var vol = 0.075 + imp * 0.18;
    this._actionTone(290 + imp * 90, 125, vol * 0.38, 0.065);

    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(jitter(98, 0.08), now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.12);
    var og = ctx.createGain();
    og.gain.setValueAtTime(vol, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(og);
    og.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.15);

    var src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    var filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 540 + imp * 520;
    var ng = ctx.createGain();
    ng.gain.setValueAtTime(vol * 0.65, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    src.connect(filt);
    filt.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now, Math.random() * 1.5, 0.1);
  };

  // Air/fabric whoosh + delicate spirit chime on jump; crisp stone claw kick on Mantis Claw
  AudioEngine.prototype.playJump = function (isWall) {
    if (!this._allowAction('jump', 0.04, 0.19)) return;
    this._actionTone(isWall ? 370 : 294, isWall ? 740 : 587, 0.085, 0.19);
    var ctx = this.ctx;
    var now = ctx.currentTime;

    var src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    var filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(isWall ? 950 : 620, now);
    filt.frequency.exponentialRampToValueAtTime(isWall ? 1650 : 1200, now + 0.11);
    filt.Q.value = isWall ? 1.8 : 1.1;

    var ng = ctx.createGain();
    ng.gain.setValueAtTime(isWall ? 0.24 : 0.18, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    src.connect(filt);
    filt.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now, Math.random() * 1.5, 0.14);

    if (isWall) {
      var kick = ctx.createOscillator();
      kick.type = 'sine';
      kick.frequency.setValueAtTime(jitter(175, 0.07), now);
      kick.frequency.exponentialRampToValueAtTime(60, now + 0.08);
      var kg = ctx.createGain();
      kg.gain.setValueAtTime(0.16, now);
      kg.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      kick.connect(kg);
      kg.connect(this.sfxBus);
      kick.start(now);
      kick.stop(now + 0.1);
    }
  };

  // Deep layered air-tear Dash
  AudioEngine.prototype.playDash = function () {
    if (!this._allowAction('dash', 0.09, 0.25)) return;
    this._actionTone(660, 210, 0.065, 0.14);
    var ctx = this.ctx;
    var now = ctx.currentTime;

    var src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    var filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(1900, now);
    filt.frequency.exponentialRampToValueAtTime(280, now + 0.22);
    filt.Q.value = 1.25;
    var ng = ctx.createGain();
    ng.gain.setValueAtTime(0.25, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    src.connect(filt);
    filt.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now, Math.random() * 1.2, 0.25);

    var sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(155, now);
    sub.frequency.exponentialRampToValueAtTime(48, now + 0.16);
    var sg = ctx.createGain();
    sg.gain.setValueAtTime(0.22, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    sub.connect(sg);
    sg.connect(this.sfxBus);
    sub.start(now);
    sub.stop(now + 0.19);
  };

  // Resonant shockwave + reverberant glass/bell harmonic on Bash release
  AudioEngine.prototype.playBashRelease = function (comboIndex) {
    if (!this.initialized || !this.ctx || this.muted) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;

    var boom = ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(180, now);
    boom.frequency.exponentialRampToValueAtTime(38, now + 0.24);
    var bg = ctx.createGain();
    bg.gain.setValueAtTime(0.36, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    boom.connect(bg);
    bg.connect(this.sfxBus);
    boom.start(now);
    boom.stop(now + 0.27);

    var src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    var filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(1250, now);
    filt.frequency.exponentialRampToValueAtTime(380, now + 0.2);
    var ng = ctx.createGain();
    ng.gain.setValueAtTime(0.26, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    src.connect(filt);
    filt.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now, Math.random() * 1.2, 0.23);

    var idx = Math.min(PENTATONIC_D.length - 1, Math.max(0, comboIndex || 0));
    var freq = PENTATONIC_D[idx];
    this._playPianoNote(freq, now, 0.18, 1.25, this.sfxBus);
    this._playPianoNote(freq * 1.5, now + 0.02, 0.08, 0.9, this.sfxBus);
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
    var notes = [293.66, 369.99, 440.0, 554.37, 659.25];
    for (var i = 0; i < notes.length; i++) {
      this._playPianoNote(notes[i], now + i * 0.065, 0.12, 1.5, this.sfxBus);
    }
  };

  AudioEngine.prototype.playGoal = function () {
    if (this.initialized && this.ctx) this._selectTheme(4);
    if (!this.initialized || !this.ctx || this.muted) return;
    var now = this.ctx.currentTime;
    var notes = [293.66, 440.0, 587.33, 739.99, 880.0, 1174.66];
    for (var i = 0; i < notes.length; i++) {
      this._playPianoNote(notes[i], now + i * 0.09, 0.13, 2.4, this.sfxBus);
    }
  };

  AudioEngine.prototype.playChargeReady = function (isHeavy) {
    if (!this.initialized || !this.ctx || this.muted) return;
    var now = this.ctx.currentTime;
    var freq = isHeavy ? 880.0 : 1046.5;
    this._playPianoNote(freq, now, 0.08, 0.55, this.sfxBus);
    if (isHeavy) {
      this._playPianoNote(1318.5, now + 0.04, 0.07, 0.65, this.sfxBus);
    }
  };

  AudioEngine.prototype.playAttack = function (kind) {
    if (!this._allowAction('attack', 0.055, kind === 'heavy' ? 0.82 : kind === 'spin' ? 0.58 : 0.24)) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;

    if (kind === 'heavy') {
      // Heavy Spirit Blast: deep sub-bass surge + resonant crystal shatter burst + wide filtered shockwave
      var sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(145, now);
      sub.frequency.exponentialRampToValueAtTime(36, now + 0.34);
      var subG = ctx.createGain();
      subG.gain.setValueAtTime(0.001, now);
      subG.gain.linearRampToValueAtTime(0.26, now + 0.014);
      subG.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      sub.connect(subG);
      subG.connect(this.sfxBus);
      sub.start(now);
      sub.stop(now + 0.40);

      var bSrc = ctx.createBufferSource();
      bSrc.buffer = this.pinkBuffer;
      var bFilt = ctx.createBiquadFilter();
      bFilt.type = 'bandpass';
      bFilt.Q.value = 1.4;
      bFilt.frequency.setValueAtTime(2100, now);
      bFilt.frequency.exponentialRampToValueAtTime(240, now + 0.36);
      var bG = ctx.createGain();
      bG.gain.setValueAtTime(0.001, now);
      bG.gain.linearRampToValueAtTime(0.36, now + 0.012);
      bG.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      bSrc.connect(bFilt);
      bFilt.connect(bG);
      bG.connect(this.sfxBus);
      if (this.reverbIn) bG.connect(this.reverbIn);
      bSrc.start(now, Math.random() * 1.2, 0.42);

      // Crystalline harmonic burst chord
      var chord = [587.33, 880.0, 1174.66, 1760.0];
      for (var ci = 0; ci < chord.length; ci++) {
        this._playPianoNote(jitter(chord[ci], 0.02), now + ci * 0.015, 0.048, 0.72, this.sfxBus);
      }
      return;
    }

    if (kind === 'spin') {
      // Whirlwind 360° vortex: dual swirling bandpass whooshes + airy harmonic shimmer
      for (var si = 0; si < 2; si++) {
        var t0 = now + si * 0.11;
        var wSrc = ctx.createBufferSource();
        wSrc.buffer = this.pinkBuffer;
        var wFilt = ctx.createBiquadFilter();
        wFilt.type = 'bandpass';
        wFilt.Q.value = 2.6;
        wFilt.frequency.setValueAtTime(jitter(1200 + si * 500, 0.08), t0);
        wFilt.frequency.exponentialRampToValueAtTime(520, t0 + 0.16);
        var wG = ctx.createGain();
        wG.gain.setValueAtTime(0.001, t0);
        wG.gain.linearRampToValueAtTime(0.24, t0 + 0.02);
        wG.gain.exponentialRampToValueAtTime(0.001, t0 + 0.18);
        wSrc.connect(wFilt);
        wFilt.connect(wG);
        wG.connect(this.sfxBus);
        wSrc.start(t0, Math.random() * 1.4, 0.20);
      }
      this._playPianoNote(jitter(783.99, 0.03), now, 0.075, 0.42, this.sfxBus);
      this._playPianoNote(jitter(1174.66, 0.03), now + 0.07, 0.065, 0.45, this.sfxBus);
      return;
    }

    var isFinisher = kind === 'combo3' || kind === 3;
    var isPogo = kind === 'pogo';
    var isSpecial = kind === 'uppercut' || kind === 'dashStrike';

    // Crisp airy spirit blade whoosh (bandpass pink noise sweep)
    var src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    var filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.Q.value = isFinisher ? 1.6 : 1.9;
    var startF = isFinisher ? 1600 : isPogo ? 1950 : isSpecial ? 1850 : kind === 'combo2' ? 1780 : 1450;
    var endF = isFinisher ? 400 : isPogo ? 780 : 620;
    filt.frequency.setValueAtTime(jitter(startF, 0.06), now);
    filt.frequency.exponentialRampToValueAtTime(endF, now + (isFinisher ? 0.19 : 0.13));

    var g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(isFinisher ? 0.30 : 0.22, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isFinisher ? 0.21 : 0.14));

    src.connect(filt);
    filt.connect(g);
    g.connect(this.sfxBus);
    src.start(now, Math.random() * 1.4, 0.22);

    // Subtle crystalline spirit edge shimmer
    var chimeMap = {
      combo1: 587.33,
      combo2: 698.46,
      combo3: 880.0,
      uppercut: 783.99,
      dashStrike: 932.33,
      pogo: 1046.5,
      air: 739.99
    };
    var osc = ctx.createOscillator();
    osc.type = 'sine';
    var f0 = jitter(chimeMap[kind] || 587.33, 0.03);
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f0 * (isFinisher ? 1.38 : 1.18), now + 0.08);

    var cg = ctx.createGain();
    cg.gain.setValueAtTime(0.0008, now);
    cg.gain.linearRampToValueAtTime(isFinisher ? 0.065 : 0.042, now + 0.010);
    cg.gain.exponentialRampToValueAtTime(0.0008, now + (isFinisher ? 0.22 : 0.14));

    osc.connect(cg);
    cg.connect(this.sfxBus);
    if (this.reverbIn) cg.connect(this.reverbIn);
    osc.start(now);
    osc.stop(now + 0.24);
  };

  AudioEngine.prototype.playCrystalBreak = function (isHeavy) {
    if (!this.initialized || !this.ctx || this.muted) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;

    if (isHeavy) {
      // Heavy Seal Door shatter: deep sub-boom + wide crystalline glass burst + triumphant chord
      var sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(130, now);
      sub.frequency.exponentialRampToValueAtTime(34, now + 0.42);
      var subG = ctx.createGain();
      subG.gain.setValueAtTime(0.001, now);
      subG.gain.linearRampToValueAtTime(0.42, now + 0.015);
      subG.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
      sub.connect(subG);
      subG.connect(this.sfxBus);
      sub.start(now);
      sub.stop(now + 0.48);

      var src = ctx.createBufferSource();
      src.buffer = this.pinkBuffer;
      var filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.Q.value = 1.6;
      filt.frequency.setValueAtTime(2800, now);
      filt.frequency.exponentialRampToValueAtTime(420, now + 0.42);
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.38, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
      src.connect(filt);
      filt.connect(g);
      g.connect(this.sfxBus);
      if (this.reverbIn) g.connect(this.reverbIn);
      src.start(now, Math.random() * 1.1, 0.48);

      var chord = [523.25, 783.99, 1046.5, 1318.5, 1567.98];
      for (var ci = 0; ci < chord.length; ci++) {
        this._playPianoNote(jitter(chord[ci], 0.025), now + ci * 0.022, 0.095, 0.78, this.sfxBus);
      }
      return;
    }

    // Thin Spirit Crystal shatter: crisp high chime shards + light glass crack
    var nSrc = ctx.createBufferSource();
    nSrc.buffer = this.pinkBuffer;
    var nFilt = ctx.createBiquadFilter();
    nFilt.type = 'highpass';
    nFilt.frequency.setValueAtTime(2100, now);
    var nG = ctx.createGain();
    nG.gain.setValueAtTime(0.001, now);
    nG.gain.linearRampToValueAtTime(0.24, now + 0.008);
    nG.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    nSrc.connect(nFilt);
    nFilt.connect(nG);
    nG.connect(this.sfxBus);
    nSrc.start(now, Math.random() * 1.2, 0.18);

    var shards = [1174.66, 1567.98, 2093.0];
    for (var si = 0; si < shards.length; si++) {
      this._playPianoNote(jitter(shards[si], 0.04), now + si * 0.018, 0.075, 0.36, this.sfxBus);
    }
  };

  AudioEngine.prototype.playSealDeflect = function () {
    if (!this.initialized || !this.ctx || this.muted) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;

    // Muted stone/crystal bounce thud
    var thud = ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(190, now);
    thud.frequency.exponentialRampToValueAtTime(72, now + 0.11);
    var tg = ctx.createGain();
    tg.gain.setValueAtTime(0.24, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    thud.connect(tg);
    tg.connect(this.sfxBus);
    thud.start(now);
    thud.stop(now + 0.14);

    // Metallic dissonant ping signaling "needs Heavy / Spin!"
    this._playPianoNote(jitter(370.0, 0.03), now, 0.08, 0.22, this.sfxBus);
    this._playPianoNote(jitter(493.88, 0.03), now + 0.01, 0.065, 0.20, this.sfxBus);
  };

  AudioEngine.prototype.playPogoOrb = function () {
    if (!this.initialized || !this.ctx || this.muted) return;
    var ctx = this.ctx;
    var now = ctx.currentTime;

    // Elastic buoyant spring chime
    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(jitter(330, 0.04), now);
    osc.frequency.exponentialRampToValueAtTime(jitter(740, 0.04), now + 0.12);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    osc.connect(g);
    g.connect(this.sfxBus);
    if (this.reverbIn) g.connect(this.reverbIn);
    osc.start(now);
    osc.stop(now + 0.28);

    this._playPianoNote(jitter(987.77, 0.03), now + 0.02, 0.085, 0.42, this.sfxBus);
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

  window.Game.AudioEngine = AudioEngine;
})();
