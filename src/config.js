(function () {
  window.Game = window.Game || {};

  window.Game.Config = {
    element: 'wind',
    attackStyles: {
      wind: {
        core: '#FFFFFF', edge: '#DCF8FF', outline: '#101827',
        auraOuter: 'rgba(75, 225, 240, 0.23)', auraInner: 'rgba(150, 245, 255, 0.30)',
        fiberTint: 'rgba(155, 246, 255, 0.92)', sparkTint: '#8af4ff',
        sweepHz: 2850, snapHz: 4900, bassHz: 62, chargeHz: 180
      },
      fire: {
        core: '#FFF6D6', edge: '#FF8A2B', outline: '#2A0904',
        auraOuter: 'rgba(255, 68, 18, 0.28)', auraInner: 'rgba(255, 168, 48, 0.36)',
        fiberTint: 'rgba(255, 195, 92, 0.94)', sparkTint: '#FFD166',
        sweepHz: 1650, snapHz: 3100, bassHz: 48, chargeHz: 145
      }
    },
    get attackStyle() { return this.attackStyles[this.element] || this.attackStyles.wind; },

    // Timing
    FIXED_DT: 1 / 120,
    MAX_FRAME_DT: 0.05,

    // Player dimensions
    PLAYER_W: 24,
    PLAYER_H: 36,

    // Horizontal movement
    RUN_SPEED: 345,
    CHAIN_WINDOW: 2.4,
    CHAIN_SPEED_STEP: 14,
    CHAIN_MAX_BONUS: 56,
    GROUND_ACCEL: 2900,
    GROUND_DECEL: 3100,
    AIR_ACCEL: 2850,
    AIR_DECEL: 1100,
    MOMENTUM_DECEL: 620, // gentle air drag when exceeding run speed (after dash/bash)

    // Gravity & jumping
    GRAVITY: 1920,
    FALL_GRAVITY_MULT: 1.18,
    MAX_FALL_SPEED: 920,
    JUMP_VELOCITY: -685,
    JUMP_CUT_MULT: 0.48,
    COYOTE_TIME: 0.12,
    JUMP_BUFFER_TIME: 0.12,
    CORNER_CORRECTION: 7,

    // Wall interaction (Hollow Knight Mantis Claw: strong kickback, NO hard input lock, weakened early air-control ramp)
    WALL_SLIDE_MAX_SPEED: 135,
    WALL_STICK_PAUSE: 0.05,
    WALL_JUMP_VX: 410,
    WALL_JUMP_VY: -690,
    WALL_JUMP_LOCK_TIME: 0, // hard input lock removed (replaced by control ramp below)
    WALL_JUMP_CONTROL_RAMP_TIME: 0.22, // seconds until air control returns to 100%
    WALL_JUMP_CONTROL_MIN_TOWARD: 0.32, // air-control power right after kick when steering BACK toward the wall just left
    WALL_JUMP_CONTROL_MIN_OTHER: 0.55, // air-control power right after kick for neutral / away steering
    WALL_REGRAB_COOLDOWN: 0.08,
    WALL_COYOTE_TIME: 0.14,
    WALL_DETECT_MARGIN: 5,
    LEDGE_FORGIVENESS: 10,

    // New mechanics
    CRUMBLE_SHAKE_TIME: 0.85,
    CRUMBLE_RESPAWN_TIME: 3.0,
    UPDRAFT_ACCEL: 1420,
    UPDRAFT_MAX_UP: -430,
    SPORE_BOUNCE_VY: -860,

    // Fire Wings Flight
    FIRE_FLIGHT_MAX: 2.0,
    FIRE_FLIGHT_ACCEL: 2750,
    FIRE_FLIGHT_MAX_UP: -340,
    FIRE_FLIGHT_RECHARGE_RATE: 1.9,

    // Dash
    DASH_SPEED: 940,
    DIVE_SPEED: 760,
    LEDGE_REACH: 24,
    DASH_DURATION: 0.16,
    HEAVY_CHARGE_TIME: 0.96,
    CYCLONE_CHORD_TIME: 0.04,
    DASH_COOLDOWN: 0.14,
    DASH_END_SPEED: 420,

    // Bash (Ori-style)
    BASH_RADIUS: 152,
    BASH_TIME_SCALE: 0.08,
    BASH_MAX_HOLD: 2.4, // real seconds before auto-release
    BASH_HITSTOP: 0.04, // 40ms
    BASH_LAUNCH_SPEED: 940,
    BASH_MOMENTUM_TIME: 0.24,
    BASH_ORB_RECOIL_SPEED: 360,
    BASH_ORB_RESPAWN_TIME: 2.5,
    BASH_SHAKE_INTENSITY: 5.5,
    BASH_SHAKE_DURATION: 0.13,

    // Respawn fade
    RESPAWN_FADE_OUT: 0.25,
    RESPAWN_FADE_IN: 0.22,

    // Cinematic 2D platformer camera (Hollow Knight / Ori feel)
    CAMERA_SMOOTH_X: 4.8,
    CAMERA_SMOOTH_Y: 3.4,
    CAMERA_SMOOTH_FALL: 6.4,
    CAMERA_LOOKAHEAD_X: 120,
    CAMERA_LOOKAHEAD_Y: 28,
    CAMERA_LOOKAHEAD_DELAY: 0.30,
    CAMERA_LOOKAHEAD_SMOOTH: 2.6,
    CAMERA_DEADZONE_X: 70,
    CAMERA_DEADZONE_UP: 95,
    CAMERA_DEADZONE_DOWN: 40,
    CAMERA_ZOOM_SMOOTH: 1.6,
    CAMERA_BOUNDS: {
      minX: -40,
      maxX: 92480,
      minY: -2930,
      maxY: 960
    },

    // Visual palette (Hollow Knight & Ori inspired atmospheric cave palette)
    COLORS: {
      bgTop: '#040914',
      bgMid: '#071626',
      bgBottom: '#0d2b3a',
      mistColor: 'rgba(56, 178, 194, 0.08)',
      grid: 'rgba(43, 228, 220, 0.02)',
      platformFill: '#0b111c',
      platformFillInner: '#060a12',
      platformRockLight: '#131d2d',
      platformStroke: '#4ef5eb',
      platformRimWhite: '#e6ffff',
      platformStrokeDim: 'rgba(56, 226, 220, 0.34)',
      platformWallRim: 'rgba(78, 245, 235, 0.62)',
      moss: '#174f52',
      mossLight: '#2c8f88',
      crystal: '#5ffcf0',
      player: '#f7fbff',
      playerDashReady: '#ffffff',
      playerDashUsed: '#9ec2de',
      capeReady: 'rgba(180, 252, 255, 0.88)',
      capeUsed: 'rgba(120, 170, 210, 0.55)',
      orbCore: '#f2ffff',
      orbGlow: '#2ef7ff',
      orbRing: 'rgba(110, 255, 250, 0.88)',
      orbCooldown: 'rgba(65, 215, 235, 0.22)',
      bashArrow: '#99fff9',
      bashOpposite: 'rgba(255, 145, 178, 0.62)',
      checkpointOff: 'rgba(130, 165, 195, 0.38)',
      checkpointOn: '#46f8e8',
      checkpointAmber: '#ffcf7a',
      goal: '#88ffe4',
      hintText: 'rgba(218, 245, 252, 0.85)',
      hintBox: 'rgba(7, 17, 30, 0.78)',
      hintBorder: 'rgba(78, 245, 235, 0.52)',
      hudText: 'rgba(232, 248, 255, 0.9)',
      hudMuted: 'rgba(165, 204, 226, 0.7)'
    }
  };
})();
