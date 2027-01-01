(function () {
  window.Game = window.Game || {};

  var BEST_TIME_KEY = 'aether_leap_best_time_v2';

  var GHOST_KEY = 'aether_leap_ghost_v3';

  function loadGhost(best) {
    try {
      var run = JSON.parse(localStorage.getItem(GHOST_KEY));
      if (run && run.time === best && Array.isArray(run.frames) && run.frames.every(function (frame, i) {
        return Array.isArray(frame) && frame.length === 3 && frame.every(Number.isFinite) &&
          (i === 0 || frame[0] >= run.frames[i - 1][0]);
      })) return run.frames;
    } catch (e) {}
    return [];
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

  function loadBestTime() {
    try {
      var raw = localStorage.getItem(BEST_TIME_KEY);
      if (!raw) return null;
      var val = parseFloat(raw);
      return isFinite(val) && val > 0 ? val : null;
    } catch (e) {
      return null;
    }
  }

  function saveBestTime(val) {
    try {
      localStorage.setItem(BEST_TIME_KEY, String(val));
    } catch (e) {}
  }

  function start() {
    var game = window.Game;
    if (!game.Config || !game.Input || !game.AudioEngine || !game.AudioEngine.prototype.setSuspended ||
        !game.RhythmAudio || !game.Particles || !game.Camera ||
        !game.Level || !game.Level.prototype.resetEncounters || !game.Player ||
        !game.Player.prototype.extendChain || !game.Renderer || !document.getElementById('pauseMenu')) {
      var retry = document.getElementById('startBtn');
      if (retry) {
        retry.textContent = 'Eksik veya eski dosya · Yeniden yükle';
        retry.onclick = function () { window.location.reload(); };
      }
      return;
    }
    var cfg = window.Game.Config;
    var canvas = document.getElementById('gameCanvas');

    var input = new window.Game.Input(canvas);
    var audio = new window.Game.AudioEngine();
    var rhythmAudio = new window.Game.RhythmAudio(audio);
    var particles = new window.Game.Particles();
    var slashVfx = window.Game.SlashVfx ? new window.Game.SlashVfx() : null;
    var camera = new window.Game.Camera();
    var level = new window.Game.Level(true);
    cfg.CAMERA_BOUNDS = level.bounds;
    var player = new window.Game.Player(level.spawn.x, level.spawn.y);
    var renderer = new window.Game.Renderer(canvas);

    // UI elements
    var pauseMenu = document.getElementById('pauseMenu');
    var pauseBtn = document.getElementById('pauseBtn');
    var pauseSound = document.getElementById('pauseSound');
    var rhythmGuideToggle = document.getElementById('rhythmGuideToggle');
    var offsetMinus = document.getElementById('offsetMinus');
    var offsetPlus = document.getElementById('offsetPlus');
    var offsetVal = document.getElementById('offsetVal');
    var pausedAt = 0;
    var titleOverlay = document.getElementById('titleOverlay');
    var endOverlay = document.getElementById('endOverlay');
    var startBtn = document.getElementById('startBtn');
    var restartBtn = document.getElementById('restartBtn');
    var muteBtn = document.getElementById('muteBtn');
    var muteIconOn = document.getElementById('muteIconOn');
    var muteIconOff = document.getElementById('muteIconOff');
    var endTimeEl = document.getElementById('endTime');
    var endFallsEl = document.getElementById('endFalls');
    var endBestEl = document.getElementById('endBest');
    var endCrystalsEl = document.getElementById('endCrystals');
    var endRhythmRow = document.getElementById('endRhythmRow');
    var endRhythmStat = document.getElementById('endRhythmStat');
    var newRecordBadge = document.getElementById('newRecordBadge');

    camera.setViewport(renderer.width, renderer.height);
    camera.snapTo(player.x + player.w * 0.5, player.y + player.h * 0.5, 1);

    var state = {
      mode: 'title', // 'title' | 'playing' | 'completed'
      level: level,
      rhythm: new game.Rhythm(audio, rhythmAudio),
      player: player,
      camera: camera,
      particles: particles,
      slashVfx: slashVfx,
      time: 0,
      runTime: 0,
      finishTime: 0,
      falls: 0,
      bestTime: loadBestTime(),
      completed: false,
      fadeAlpha: 0
    };

    var bestFrames = loadGhost(state.bestTime);
    var frames = [];
    var ghostIndex = 0;
    state.showGhost = true;

    function updateGhost() {
      if (state.fireTrial) return;
      var ms = Math.round(state.runTime * 1000);
      if (frames.length < 4200 && (!frames.length || ms - frames[frames.length - 1][0] >= 110)) {
        frames.push([ms, Math.round(player.x), Math.round(player.y)]);
      }
      while (bestFrames[ghostIndex + 1] && bestFrames[ghostIndex + 1][0] <= ms) ghostIndex++;
      var a = bestFrames[ghostIndex];
      var b = bestFrames[ghostIndex + 1];
      state.ghost = null;
      if (!a || !b || !state.showGhost) return;
      var t = Math.hypot(b[1] - a[1], b[2] - a[2]) > 110 ? 0 :
        Math.max(0, (ms - a[0]) / (b[0] - a[0]));
      state.ghost = { x: a[1] + (b[1] - a[1]) * t, y: a[2] + (b[2] - a[2]) * t,
        facing: b[1] < a[1] ? -1 : 1 };
    }

    var hitstopTimer = 0;
    var respawnState = 'none'; // 'none' | 'fadeOut' | 'fadeIn'
    var respawnTimer = 0;
    var accumulator = 0;
    var currentBiome = -1;
    var lastTime = performance.now();
    var runStartedAt = lastTime;

    var callbacks = {
      onHitstop: function (duration) {
        if (level.score) return;
        hitstopTimer = Math.max(hitstopTimer, duration);
      },
      onJump: function (isWall) {
        var air = !isWall && !player.doubleJumpAvailable;
        var feet = player.y + player.h;
        var center = player.x + player.w / 2;
        if (isWall) {
          particles.cloud('propulsion', center + player.lastWallDir * player.w / 2,
            feet - player.h / 2, 86, 0.32, player.lastWallDir > 0 ? Math.PI : 0, 0.82);
        } else {
          particles.cloud(air ? 'ring' : 'jump', center, feet, air ? 97 : 112, 0.38, 0, air ? 0.63 : 0.85);
        }
        audio.playJump(isWall, air);
        if (level.score) state.rhythm.onAction('jump', state);
      },
      onStep: function () {
        var running = Math.abs(player.vx) > 250 && !player.dashTimer;
        if (running && !state.lowEffects) {
          particles.cloud('landing', player.x + player.w / 2 - Math.sign(player.vx) * 9,
            player.y + player.h, 49, 0.24, 0, 0.46);
        }
        audio.playStep(running);
      },
      onLand: function (impact) {
        particles.cloud('landing', player.x + player.w / 2, player.y + player.h,
          72 + impact * 118, 0.27 + impact * 0.22, 0, 0.48 + impact * 0.42);
        audio.playLand(impact);
      },
      onDash: function () {
        if (slashVfx) slashVfx.clear();
        var c = player.getCenter();
        particles.cloud('dash', c.x + 35 * player.dashDir, c.y + 35 * player.dashY,
          191, 0.35, Math.atan2(player.dashY, player.dashDir), 0.88);
        audio.playDash();
        if (level.score) state.rhythm.onAction('dash', state);
      },
      onBashRelease: function (comboIndex) {
        level.learnedHints.bash = true;
        var c = player.getCenter();
        particles.cloud('propulsion', c.x, c.y, 160, 0.4, Math.atan2(player.vy, player.vx), 0.85);
        audio.playBashRelease(comboIndex);
        if (level.score && level.orbs) {
          for (var oi = 0; oi < level.orbs.length; oi++) {
            var orb = level.orbs[oi];
            if (orb.isBeatOrb && orb.state === 'recoil' && orb.timer < 0.05) {
              state.rhythm.onAction('beatOrb', state, {
                x: orb.homeX,
                y: orb.homeY,
                targetTick: orb.beatTick,
                step: orb.step,
                palette: orb.palette
              });
              break;
            }
          }
        }
      },
      onCrumbleStart: function () {
        audio.playCrumbleStart();
      },
      onCrumbleBreak: function () {
        audio.playCrumbleBreak();
      },
      onBounceSpore: function () {
        level.learnedHints.spore = true;
        audio.playBounceSpore();
      },
      onAttack: function (kind) {
        if (kind === 'dashStrike') renderer.beginDashCut(player);
        audio.playAttack(kind);
        if (slashVfx && kind !== 'heavy' && kind !== 'spin' && kind !== 'dashStrike') {
          slashVfx.spawn(player, kind, state.lowEffects);
        }
      },
      onSpiritImpact: function (x, y, type, dx, dy) {
        renderer.showImpact(x, y, type, dx, dy);
        audio.playImpact(type);
      },
      onChargeReady: function (isHeavy) {
        audio.playChargeReady(isHeavy);
      },
      onAttackHit: function (hitbox, attackType) {
        player.onAttackHit(hitbox, attackType, camera, particles, callbacks);
      },
      onCrystalBreak: function (isHeavy) {
        audio.playCrystalBreak(isHeavy);
      },
      onSealDeflect: function () {
        audio.playSealDeflect();
      },
      onPogoOrb: function (po) {
        level.learnedHints.pogo = true;
        audio.playPogoOrb();
        if (level.score && po && po.isBeatDrum) {
          state.rhythm.onAction('beatDrum', state, {
            x: po.x,
            y: po.y,
            targetTick: po.beatTick,
            step: po.step,
            palette: po.palette
          });
        }
      },
      onBeatTargetHit: function (bt) {
        if (level.score && bt) {
          state.rhythm.onAction('beatTarget', state, {
            x: bt.x,
            y: bt.y,
            targetTick: bt.tick,
            step: bt.step,
            palette: bt.palette,
            noteIdx: bt.noteIdx
          });
        }
      },
      onBeatStackHit: function (st, tier) {
        if (level.score && st && tier) {
          state.rhythm.onAction('beatStack', state, {
            x: tier.x,
            y: tier.y,
            targetTick: tier.tick,
            step: tier.step,
            palette: st.palette,
            tier: tier.tier,
            finalTier: tier.finalTier
          });
        }
      },
      onBeatSealHit: function (cr, broken) {
        if (level.score && cr) {
          state.rhythm.onAction('beatSeal', state, {
            x: cr.x + cr.w * 0.5,
            y: cr.y + cr.h * 0.5,
            targetTick: cr.beatTick,
            step: cr.step,
            palette: cr.palette,
            broken: broken
          });
        }
      },
      onRhythmEnemyHit: function (enemy, attack) {
        if (!level.score || !enemy) return null;
        var ev = null;
        if (enemy.kind !== 'boss' && level.score.events) {
          var eIdx = level.enemies.indexOf(enemy);
          for (var ei = 0; ei < level.score.events.length; ei++) {
            if (level.score.events[ei].enemy === eIdx) {
              ev = level.score.events[ei];
              break;
            }
          }
        }
        var res = state.rhythm.onAction(enemy.kind === 'boss' ? 'boss' : 'enemy', state, {
          x: enemy.x,
          y: enemy.y,
          targetTick: enemy.kind === 'boss' ? null : (ev ? ev.tick : null),
          step: ev ? ev.step : undefined,
          palette: ev ? ev.palette : undefined
        });
        if (res && (res.judgment === 'perfect' || res.judgment === 'good')) {
          var perfect = res.judgment === 'perfect';
          audio.setHitTempo(perfect ? 1.06 : 1.03);
          particles.cloud('impact', enemy.x, enemy.y, perfect ? 154 : 113, 0.32, 0, 1);
        }
        return {
          bonusDamage: res && res.bonusDamage ? res.bonusDamage * (attack ? attack.damage : 1) : 0
        };
      },
      getRhythmBeatInfo: function () {
        return state.rhythm.getBeatInfo();
      },
      onElementAbsorb: function (element) {
        audio.playElementAbsorb(element);
        if (element === 'fire') {
          renderer.showBiomeBanner('ALEV ÇEKİRDEĞİ EMİLDİ', 'Katon & Alev Kanatları');
        } else {
          renderer.showBiomeBanner('RÜZGAR ÖZÜ DÖNDÜ', 'Saf Rüzgar Kesikleri');
        }
      },
      onFireballLaunch: function (x, y, dx, dy) {
        level.spawnFireball(x, y, dx, dy);
        audio.playFireballLaunch();
      },
      onFireballExplode: function () {
        audio.playFireballExplode();
      }
    };

    function syncMuteUi() {
      var muted = audio.isMuted();
      pauseSound.checked = !muted;
      muteBtn.classList.toggle('muted', muted);
      muteIconOn.style.display = muted ? 'none' : 'block';
      muteIconOff.style.display = muted ? 'block' : 'none';
    }

    function unlockAudio() {
      audio.unlock();
    }

    function resetCourse(fireTrial, musical) {
      if (fireTrial) musical = false;
      if (musical !== undefined && musical !== !!level.score) {
        level = state.level = new game.Level(musical);
      }
      var suffix = level.score ? '_music1' : '';
      BEST_TIME_KEY = 'aether_leap_best_time_v2' + suffix;
      GHOST_KEY = 'aether_leap_ghost_v3' + suffix;
      state.bestTime = loadBestTime();
      bestFrames = loadGhost(state.bestTime);
      state.rhythm.reset();
      if (!level.score) state.rhythm.deactivate();
      else state.rhythm.setSuspended(false);
      state.fireTrial = fireTrial === true;
      input.fireTrialPressed = false;
      pauseBtn.hidden = false;
      level.reset();
      if (level.bounds) cfg.CAMERA_BOUNDS = level.bounds;
      var spawn = state.fireTrial ? level.fireTrialSpawn : level.spawn;
      if (state.fireTrial) {
        var cpIdx = typeof level.fireTrialCheckpointId === 'number' ? level.fireTrialCheckpointId : 4;
        var cp = level.checkpoints[cpIdx] || level.checkpoints[0];
        cp.active = true;
        cp.pulse = 1;
        level.activeCheckpoint = { id: cp.id, x: spawn.x, y: spawn.y };
      }
      player.reset(spawn.x, spawn.y);
      particles.clear();
      if (slashVfx) slashVfx.clear();
      camera.snapTo(player.x + player.w * 0.5, player.y + player.h * 0.5, 1);
      state.runTime = 0;
      frames = [[0, player.x, player.y]];
      ghostIndex = 0;
      state.ghost = null;
      runStartedAt = performance.now();
      state.finishTime = 0;
      state.falls = 0;
      state.acidHit = false;
      state.completed = false;
      state.fadeAlpha = 0;
      respawnState = 'none';
      respawnTimer = 0;
      hitstopTimer = 0;
      accumulator = 0;
      audio.setBulletTime(false);
      audio.setWallSliding(false);
      audio.setUpdraft(false);
      audio.setFlying(false);
      audio.setChargeState('', 0, 0, false, player.element);
      currentBiome = level.getBiomeIndex(player.x + player.w * 0.5);
      if (!level.score) audio.setBiome(level.getPaletteIndex(player.x + player.w * 0.5));
      if (level.score && state.mode === 'playing') audio.restartRhythmTrack(0);
      if (state.fireTrial) renderer.showBiomeBanner('KOR TAPINAĞI', 'Deneme · Rekor kaydedilmez');
      else renderer.showBiomeBanner(level.biomes[0].name, level.biomes[0].sub);
      endOverlay.classList.add('hidden');
      input.consumeStepFlags();
    }

    function teleportToFireTrial() {
      titleOverlay.classList.add('hidden');
      state.mode = 'playing';
      resetCourse(true);
    }

    function beginPlay(classic) {
      unlockAudio();
      audio.playStartChime();
      if (state.mode === 'title') {
        titleOverlay.classList.add('hidden');
        state.mode = 'playing';
        resetCourse(false, classic !== true);
      } else {
        state.mode = 'playing';
        resetCourse();
      }
    }

    function respawnAtCheckpoint() {
      var cp = level.activeCheckpoint;
      var prevElement = player.element;
      player.reset(cp.x, cp.y);
      if (prevElement === 'fire') player.setElement('fire');
      level.resetOrbs();
      level.resetEncounters();
      if (level.score) {
        if (game.BeatCourse && game.BeatCourse.resetEntities) {
          game.BeatCourse.resetEntities(level, cp.x - 40);
        }
        // Restore any beatSeal gates ahead of this checkpoint so section climax replays cleanly
        for (var ci = 0; ci < level.crystals.length; ci++) {
          var cr = level.crystals[ci];
          if (cr.kind === 'beatSeal' && cr.x >= cp.x - 40) {
            cr.broken = false;
            cr.solid = true;
            cr.hp = cr.maxHp || 2;
            cr.deflectTimer = 0;
            cr.flash = 0;
          }
        }
        state.rhythm.resetForCheckpoint(level.getBiomeIndex(cp.x));
        audio.restartRhythmTrack(level.getPaletteIndex(cp.x));
        state.rhythm.setSuspended(false);
        state.rhythm.update(state);
      }
      particles.clear();
      if (slashVfx) slashVfx.clear();
      camera.snapTo(player.x + player.w * 0.5, player.y + player.h * 0.5, 1);
      hitstopTimer = 0;
      accumulator = 0;
      audio.setBulletTime(false);
      audio.setWallSliding(false);
      audio.setUpdraft(false);
      audio.setFlying(false);
      audio.setChargeState('', 0, 0, false, player.element);
    }

    function checkCheckpointsAndGoal() {
      var pc = player.getCenter();
      var i;

      // Checkpoints
      for (i = 0; i < level.checkpoints.length; i++) {
        var cp = level.checkpoints[i];
        if (!cp.active && cp.id > level.activeCheckpoint.id) {
          var dx = pc.x - cp.x;
          var dy = pc.y - (cp.y - 26);
          if (Math.abs(dx) < 34 && dy < 52) {
            cp.active = true;
            cp.pulse = 1;
            level.activeCheckpoint = { id: cp.id, x: cp.x - player.w * 0.5, y: cp.y - player.h };
            particles.spawnRing(cp.x, cp.y - 52, 8, 54, 0.35, cfg.COLORS.checkpointOn, 2.5);
            particles.spawnBurst(cp.x, cp.y - 52, 12, 60, 190, '#7cf7ff', 2, 3.5, 0.25, 0.45);
            audio.playCheckpoint();
          }
        }
      }

      // Goal beacon (Spirit Tree)
      if (!state.completed && !level.boss.hp) {
        var g = level.goal;
        if (
          player.x + player.w > g.x &&
          player.x < g.x + g.w &&
          player.y + player.h > g.y &&
          player.y < g.y + g.h
        ) {
          state.completed = true;
          state.mode = 'completed';
          state.rhythm.deactivate();
          player.cancelCharge();
          audio.setChargeState('', 0, 0, false, player.element);
          pauseBtn.hidden = true;
          state.finishTime = state.runTime;
          audio.setBulletTime(false);
          audio.setWallSliding(false);
          audio.playGoal();

          var isNewRecord = false;
          if (!state.fireTrial && (state.bestTime === null || state.finishTime < state.bestTime)) {
            state.bestTime = state.finishTime;
            saveBestTime(state.bestTime);
            frames.push([Math.round(state.finishTime * 1000), Math.round(player.x), Math.round(player.y)]);
            bestFrames = frames;
            try {
              localStorage.setItem(GHOST_KEY, JSON.stringify({ time: state.bestTime, frames: frames }));
            } catch (e) {}
            isNewRecord = true;
          }

          var gx = g.x + g.w * 0.5;
          var gy = g.y + g.h * 0.5;
          particles.spawnRing(gx, gy, 16, 155, 0.65, cfg.COLORS.goal, 4);
          particles.spawnRing(gx, gy, 8, 95, 0.45, '#ffcf7a', 2.5);
          particles.spawnBurst(gx, gy, 36, 140, 420, '#88ffe4', 2.5, 5.5, 0.45, 0.95);
          camera.shake(6.5, 0.24);

          endOverlay.querySelector('.end-title').textContent = state.fireTrial ? 'DENEME TAMAMLANDI' : 'PARKUR TAMAMLANDI';
          endTimeEl.textContent = formatTime(state.finishTime);
          endFallsEl.textContent = String(state.falls);
          endBestEl.textContent = state.bestTime !== null ? formatTime(state.bestTime) : '—';
          if (endCrystalsEl) {
            document.getElementById('courseStat').textContent = level.score ? 'BÖLGE' : 'KIRILAN MÜHÜR';
            endCrystalsEl.textContent = level.score ? '10/10' : level.crystalsBroken + '/' + level.totalCrystals;
          }
          if (endRhythmRow && endRhythmStat) {
            if (level.score) {
              var roman = ['TEMEL', 'KATMAN I', 'KATMAN II', 'KATMAN III', 'KATMAN IV'];
              var maxLv = state.rhythm.getMaxGrooveLevel();
              endRhythmStat.textContent = '%' + state.rhythm.getSyncPercent() + ' · ' + (roman[maxLv] || 'TEMEL');
              endRhythmRow.classList.remove('hidden');
            } else {
              endRhythmRow.classList.add('hidden');
            }
          }
          newRecordBadge.classList.toggle('hidden', !isNewRecord);
          endOverlay.classList.remove('hidden');
        }
      }
    }

    window.addEventListener('blur', function () {
      player.cancelCharge();
      audio.setChargeState('', 0, 0, false, player.element);
      input.consumeStepFlags();
      state.rhythm.setSuspended(true);
    });

    window.addEventListener('focus', function () {
      lastTime = performance.now();
      if (state.mode === 'playing' && !pauseMenu.open && !document.hidden && respawnState !== 'fadeOut' && level.score) {
        state.rhythm.setSuspended(false);
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        state.rhythm.setSuspended(true);
        if (state.mode === 'playing' && !pauseMenu.open) audio.setSuspended(true);
      } else {
        lastTime = performance.now();
        if (state.mode === 'playing' && !pauseMenu.open) {
          audio.setSuspended(false);
          if (level.score && respawnState !== 'fadeOut') state.rhythm.setSuspended(false);
        }
      }
    });

    function togglePause() {
      player.cancelCharge();
      audio.setChargeState('', 0, 0, false, player.element);
      if (state.mode !== 'playing') return;
      input.consumeStepFlags();
      input.resetPressed = false;
      input.fireTrialPressed = false;
      if (pauseMenu.open) {
        if (pauseMenu.showModal) pauseMenu.close();
        else {
          pauseMenu.removeAttribute('open');
          pauseMenu.open = false;
        }
        lastTime = performance.now();
        runStartedAt += lastTime - pausedAt;
        pauseBtn.blur();
        audio.setSuspended(false);
        if (level.score && respawnState !== 'fadeOut') state.rhythm.setSuspended(false);
      } else {
        pausedAt = performance.now();
        showPage(root);
        audio.setSuspended(true);
        state.rhythm.setSuspended(true);
      }
    }

    pauseBtn.addEventListener('click', togglePause);
    pauseMenu.addEventListener('cancel', function (event) {
      event.preventDefault();
      goBack();
    });
    document.getElementById('resumeBtn').addEventListener('click', togglePause);
    document.getElementById('retryBtn').addEventListener('click', function () {
      togglePause();
      resetCourse();
    });
    var fireTrialBtn = document.getElementById('fireTrialBtn');
    if (fireTrialBtn) {
      fireTrialBtn.addEventListener('click', function () {
        togglePause();
        teleportToFireTrial();
      });
    }
    pauseSound.addEventListener('change', function () {
      audio.toggleMute();
      if (state.mode === 'playing') audio.setSuspended(true);
      syncMuteUi();
    });
    document.getElementById('ghostToggle').addEventListener('change', function () {
      state.showGhost = this.checked;
    });
    document.getElementById('effectsToggle').addEventListener('change', function () {
      state.lowEffects = !this.checked;
    });
    function syncRhythmSettingsUi() {
      if (rhythmGuideToggle) rhythmGuideToggle.checked = rhythmAudio.isMetronomeEnabled();
      if (offsetVal) {
        var ms = rhythmAudio.getAudioOffsetMs();
        offsetVal.textContent = (ms > 0 ? '+' : '') + ms + ' ms';
      }
    }
    if (rhythmGuideToggle) {
      rhythmGuideToggle.addEventListener('change', function () {
        rhythmAudio.setMetronomeEnabled(this.checked);
      });
    }
    if (offsetMinus) {
      offsetMinus.addEventListener('click', function () {
        rhythmAudio.setAudioOffsetMs(rhythmAudio.getAudioOffsetMs() - 10);
        syncRhythmSettingsUi();
      });
    }
    if (offsetPlus) {
      offsetPlus.addEventListener('click', function () {
        rhythmAudio.setAudioOffsetMs(rhythmAudio.getAudioOffsetMs() + 10);
        syncRhythmSettingsUi();
      });
    }
    syncRhythmSettingsUi();
    var root = document.getElementById('pauseRoot');
    var opener;
    function showPage(page) {
      pauseMenu.querySelectorAll('section').forEach(function (section) {
        section.hidden = section !== page;
      });
      pauseMenu.setAttribute('aria-labelledby', page.querySelector('h2').id);
      if (!pauseMenu.open) {
        if (pauseMenu.showModal) pauseMenu.showModal();
        else pauseMenu.setAttribute('open', '');
      }
      pauseMenu.scrollTop = 0;
      page.querySelector('button,input').focus({ preventScroll: true });
    }

    function goBack() {
      if (!root.hidden) return togglePause();
      if (state.mode === 'playing') showPage(root);
      else if (pauseMenu.close) pauseMenu.close();
      else pauseMenu.removeAttribute('open');
      opener.focus();
    }

    document.querySelectorAll('[data-page]').forEach(function (button) {
      button.onclick = function () {
        opener = button;
        showPage(document.getElementById(button.dataset.page));
      };
    });
    document.querySelectorAll('[data-back]').forEach(function (button) {
      button.onclick = goBack;
    });
    document.querySelectorAll('[data-home]').forEach(function (button) {
      button.onclick = function () {
        if (pauseMenu.open) togglePause();
        resetCourse(false, true);
        state.rhythm.deactivate();
        audio.leaveCourse();
        state.mode = 'title';
        pauseBtn.hidden = true;
        titleOverlay.classList.remove('hidden');
        startBtn.focus();
      };
    });

    window.addEventListener('keydown', function (event) {
      var key = event.code;
      if (key === 'Escape' && (pauseMenu.open || state.mode === 'playing')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) {
          audio.playMenu(true);
          if (pauseMenu.open) goBack();
          else togglePause();
        }
        return;
      }
      if (!pauseMenu.open && state.mode === 'playing') return;
      var menu = pauseMenu.open ? pauseMenu : state.mode === 'title' ? titleOverlay : endOverlay;
      var items = Array.from(menu.querySelectorAll('button,input')).filter(function (item) {
        return !item.closest('[hidden]');
      });
      var index = items.indexOf(document.activeElement);
      if (key === 'ArrowUp' || key === 'ArrowDown') {
        event.preventDefault();
        var next = key === 'ArrowDown' ? index + 1 : (index <= 0 ? items.length : index) - 1;
        items[next % items.length].focus();
      } else if (key === 'Enter' || key === 'Space') {
        event.preventDefault();
        if (!event.repeat) (document.activeElement === muteBtn ? muteBtn : items[Math.max(0, index)]).click();
      } else if (key === 'KeyM' && !event.repeat) {
        pauseSound.click();
      } else if (!pauseMenu.open && state.mode === 'completed' && (key === 'KeyR' || key === 'KeyF')) {
        return;
      }
      event.stopImmediatePropagation();
    }, true);

    function menuHover(event) {
      if (event.target.closest('button,label')) audio.playMenu(false);
    }
    document.addEventListener('pointerover', menuHover);
    document.addEventListener('focusin', menuHover);
    document.addEventListener('click', function (event) {
      if (event.target.closest('button,input')) audio.playMenu(true);
    }, true);

    // Event bindings
    syncMuteUi();
    startBtn.addEventListener('click', beginPlay);
    document.getElementById('classicBtn').onclick = function () { beginPlay(true); };
    restartBtn.addEventListener('click', beginPlay);
    muteBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      unlockAudio();
      audio.toggleMute();
      syncMuteUi();
    });

    window.addEventListener('pointerdown', function () {
      if (!pauseMenu.open) unlockAudio();
    });
    window.addEventListener('keydown', function (e) {
      unlockAudio();
      if (e.code === 'KeyM' && !e.repeat) {
        audio.toggleMute();
        syncMuteUi();
      }
    });

    window.addEventListener('resize', function () {
      renderer.resize();
      camera.setViewport(renderer.width, renderer.height);
    });

    function frame(now) {
      var rawDt = (now - lastTime) / 1000;
      lastTime = now;
      if (rawDt < 0) rawDt = 0;
      // Catch up to the audio clock after a slow render without changing the physics step.
      rawDt = Math.min(rawDt, level.score && state.mode === 'playing' ? .125 : cfg.MAX_FRAME_DT);

      if (pauseMenu.open) {
        requestAnimationFrame(frame);
        return;
      }

      // Live title screen: ambient cavern, glowing spores, breathing rays, waving cape
      if (state.mode === 'title') {
        audio.setChargeState('', 0, 0, false, player.element);
        audio.setOrchestraState({ mode: 'title', element: player.element, bossActive: false, bossPhase2: false });
        state.time += rawDt;
        level.update(rawDt, state.time, particles);
        particles.update(rawDt);
        var idleX = player.x + player.w * 0.5 + 115 + Math.sin(state.time * 0.35) * 20;
        var idleY = player.y + player.h * 0.5 - 40 + Math.cos(state.time * 0.28) * 8;
        camera.update(rawDt, idleX, idleY, { freeTarget: true, targetZoom: camera.baseZoom });
        input.consumeStepFlags();
        input.resetPressed = false;
        input.fireTrialPressed = false;
        renderer.render(state);
        requestAnimationFrame(frame);
        return;
      }

      // Instant full course reset
      if (input.resetPressed) {
        input.resetPressed = false;
        state.mode = 'playing';
        resetCourse();
      }

      // Instant jump to dedicated Fire Trial parkour (F key)
      if (input.fireTrialPressed) {
        input.fireTrialPressed = false;
        teleportToFireTrial();
      }

      if (state.mode === 'playing') {
        state.runTime = Math.max(0, (now - runStartedAt) / 1000);
        updateGhost();
      }

      // Completed screen: keep particles, tree, and cape alive calmly
      if (state.mode === 'completed') {
        audio.setChargeState('', 0, 0, false, player.element);
        audio.setOrchestraState({ mode: 'completed', element: player.element, bossActive: false, bossPhase2: false });
        state.time += rawDt;
        level.update(rawDt, state.time, particles);
        particles.update(rawDt);
        var gc = level.goal;
        camera.update(rawDt, gc.x + gc.w * 0.5, gc.y + gc.h * 0.45 - 24, {
          freeTarget: true,
          targetZoom: camera.baseZoom * 0.92
        });
        input.consumeStepFlags();
        renderer.render(state);
        requestAnimationFrame(frame);
        return;
      }

      // Respawn fade-out / fade-in state machine
      if (respawnState === 'fadeOut') {
        respawnTimer += rawDt;
        if (state.acidHit) particles.update(rawDt);
        state.fadeAlpha = Math.min(1, respawnTimer / cfg.RESPAWN_FADE_OUT);
        if (respawnTimer >= cfg.RESPAWN_FADE_OUT) {
          respawnAtCheckpoint();
          respawnState = 'fadeIn';
          respawnTimer = 0;
        }
        input.consumeStepFlags();
        renderer.render(state);
        requestAnimationFrame(frame);
        return;
      }

      if (respawnState === 'fadeIn') {
        respawnTimer += rawDt;
        state.fadeAlpha = Math.max(0, 1 - respawnTimer / cfg.RESPAWN_FADE_IN);
        if (respawnTimer >= cfg.RESPAWN_FADE_IN) {
          state.fadeAlpha = 0;
          respawnState = 'none';
          respawnTimer = 0;
        }
      }

      // Hit-stop micro-freeze (real time)
      if (hitstopTimer > 0) {
        var frozenDt = Math.min(rawDt, hitstopTimer);
        hitstopTimer -= frozenDt;
        rawDt -= frozenDt;
        var hpc = player.getCenter();
        camera.update(frozenDt, hpc.x, hpc.y, {
          vx: player.vx,
          vy: player.vy,
          onGround: player.onGround
        });
        if (rawDt <= 0) {
          renderer.render(state);
          requestAnimationFrame(frame);
          return;
        }
      }

      // Bash input & aiming always respond in real time (even during 0.08x bullet-time)
      player.updateBashControls(rawDt, input, level, camera, particles, callbacks);
      audio.setBulletTime(player.bashing);

      var timeScale = player.bashing ? cfg.BASH_TIME_SCALE : 1;
      var scaledDt = rawDt * timeScale * (level.score ? audio.hitTempo() : 1);

      // Fixed-timestep simulation
      accumulator += hitstopTimer > 0 ? 0 : scaledDt;
      var stepped = false, acid = null;
      while (accumulator >= cfg.FIXED_DT) {
        state.time += cfg.FIXED_DT;
        level.update(cfg.FIXED_DT, state.time, particles, callbacks, player);
        player.updatePhysics(cfg.FIXED_DT, input, level, camera, particles, callbacks);
        level.checkElementCores(player, camera, particles, callbacks);
        level.checkAttackHits(player, camera, particles, callbacks);
        level.updateEncounters(cfg.FIXED_DT, player, camera, particles, callbacks);
        particles.update(cfg.FIXED_DT);
        if (slashVfx) slashVfx.update(cfg.FIXED_DT);
        acid = level.acidContact(player);
        if (!player.hitHazard && !acid) checkCheckpointsAndGoal();

        // Consume latched edge inputs once processed by a physics step
        input.consumeStepFlags();
        stepped = true;
        accumulator -= cfg.FIXED_DT;
        if (hitstopTimer > 0 || state.completed || player.hitHazard || acid) {
          accumulator = 0;
          break;
        }
      }

      if (level.score && stepped && !state.completed) state.rhythm.update(state);
      audio.setWallSliding(player.wallSliding && !player.bashing);
      audio.setUpdraft(player.inUpdraft && !player.bashing);
      audio.setFlying(player.flying && !player.bashing);
      audio.setChargeState(
        player.bashing ? '' : player.chargeSource,
        player.chargeTime,
        player.chargeProgress(),
        player.chargeReady,
        player.element
      );
      var bossObj = level.boss;
      var bossMaxHp = bossObj && bossObj.home ? bossObj.home.hp : 24;
      var bossTriggerX = level.bossArenaX || 12020;
      var activeGuardian = null;
      if (bossObj && bossObj.hp > 0 && player.x > bossTriggerX) {
        activeGuardian = bossObj;
      } else if (level.enemies) {
        for (var gi = 0; gi < level.enemies.length; gi++) {
          var ge = level.enemies[gi];
          if (ge.kind === 'miniboss' && ge.hp > 0 && Math.abs(player.x - ge.home.x) < 580) {
            activeGuardian = ge;
            break;
          }
        }
      }
      var gMaxHp = activeGuardian && activeGuardian.home ? activeGuardian.home.hp : bossMaxHp;
      audio.setOrchestraState({
        mode: 'playing',
        element: player.element,
        bossActive: !!activeGuardian,
        bossPhase2: !!(activeGuardian && activeGuardian.hp <= Math.ceil(gMaxHp * 0.5))
      });

      // Zone / Biome detection -> smooth 4-palette audio crossfade + multi-act banner
      var bIdx = level.getBiomeIndex(player.x + player.w * 0.5);
      if (bIdx !== currentBiome) {
        currentBiome = bIdx;
        if (!level.score) audio.setBiome(level.getPaletteIndex(player.x + player.w * 0.5));
        var bInfo = level.biomes[bIdx];
        if (bInfo) {
          renderer.showBiomeBanner(bInfo.name, bInfo.sub);
        }
      }

      // Ensure edge inputs don't linger during very slow 0.08x bullet-time frames
      if (!stepped && player.bashing) {
        input.bashPressed = false;
        input.bashReleased = false;
        input.mouseMoved = false;
      }

      // Resolve the same fixed-step contact that stopped checkpoint processing.
      if (!state.completed && (acid || player.hitHazard)) {
        state.acidHit = !!acid;
        if (acid) {
          var splashX = player.x + player.w * 0.5;
          particles.spawnBurst(splashX, acid.y, state.lowEffects ? 6 : 22, 60, 240, '#d6fa83', 2, 5, 0.16, 0.32);
        }
        player.bashing = false;
        player.bashOrb = null;
        player.hitHazard = false;
        state.falls++;
        audio.setBulletTime(false);
        audio.setWallSliding(false);
        audio.setUpdraft(false);
        audio.setFlying(false);
        player.cancelCharge();
        audio.setChargeState('', 0, 0, false, player.element);
        audio.playRespawn();
        state.rhythm.setSuspended(true);
        respawnState = 'fadeOut';
        respawnTimer = 0;
      }

      // Cinematic deadzone camera with hysteresis look-ahead, ground snapping & gentle zoom
      var pc = player.getCenter();
      var gx = level.goal.x + level.goal.w * 0.5;
      var gy = level.goal.y + level.goal.h * 0.5;
      var goalDist = Math.hypot(gx - pc.x, gy - pc.y);
      camera.update(rawDt, pc.x, pc.y, {
        vx: player.vx,
        vy: player.vy,
        onGround: player.onGround,
        goalDist: goalDist
      });

      renderer.render(state);
      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  window.addEventListener('DOMContentLoaded', start);
})();
