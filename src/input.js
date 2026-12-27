(function () {
  window.Game = window.Game || {};

  function Input(canvas) {
    this.canvas = canvas;
    this.keys = Object.create(null);

    // Latched edge events (consumed by fixed-timestep simulation)
    this.jumpPressed = false;
    this.jumpReleased = false;
    this.dashPressed = false;
    this.shiftAttack = false;
    this.resetPressed = false;
    this.fireTrialPressed = false;
    this.bashPressed = false;
    this.bashReleased = false;
    this.attackPressed = false;
    this.attackReleased = false;
    this.mouseAttackPressed = false;
    this.mouseAttackReleased = false;
    this.heavyPressed = false;
    this.heavyReleased = false;

    // Mouse state (CSS pixel coordinates relative to canvas)
    this.mouseX = 0;
    this.mouseY = 0;
    this.mouseDown = false;
    this.rightMouseDown = false;
    this.mouseMoved = false;
    this.lastAimMode = 'mouse'; // 'mouse' | 'keyboard'
    this.bashSource = 'key'; // 'key' | 'mouse'

    this._prevJumpHeld = false;
    this._prevBashHeld = false;
    this._prevKeyAttackHeld = false;
    this._prevHeavyHeld = false;

    this._bindEvents();
  }

  Input.prototype._bindEvents = function () {
    var self = this;

    window.addEventListener('keydown', function (e) {
      var code = e.code;
      if (
        code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
      ) {
        e.preventDefault();
      }

      var wasDown = !!self.keys[code];
      self.keys[code] = true;

      if (!wasDown) {
        if (code === 'Space' || code === 'KeyW' || code === 'ArrowUp') {
          if (!self._prevJumpHeld) {
            self.jumpPressed = true;
          }
          self._prevJumpHeld = true;
        }
        if (code === 'ShiftLeft' || code === 'ShiftRight') {
          self.dashPressed = true;
        }
        if (code === 'KeyR') {
          self.resetPressed = true;
        }
        if (code === 'KeyF') {
          self.fireTrialPressed = true;
        }
        if (code === 'KeyE') {
          if (!self._prevBashHeld) {
            self.bashPressed = true;
            self.bashSource = 'key';
          }
          self._prevBashHeld = true;
        }
        if (code === 'KeyJ' || code === 'KeyX') {
          if (!self._prevKeyAttackHeld) {
            self.attackPressed = true;
            self.shiftAttack = !!e.shiftKey || self.isShiftHeld();
          }
          self._prevKeyAttackHeld = true;
        }
        if (code === 'KeyK') {
          if (!self._prevHeavyHeld) {
            self.heavyPressed = true;
          }
          self._prevHeavyHeld = true;
        }
      }

      if (
        code === 'KeyW' ||
        code === 'KeyA' ||
        code === 'KeyS' ||
        code === 'KeyD' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
      ) {
        self.lastAimMode = 'keyboard';
      }
    });

    window.addEventListener('keyup', function (e) {
      var code = e.code;
      self.keys[code] = false;

      if (code === 'Space' || code === 'KeyW' || code === 'ArrowUp') {
        if (!self.isJumpHeld() && self._prevJumpHeld) {
          self.jumpReleased = true;
          self._prevJumpHeld = false;
        }
      }

      if (code === 'KeyE') {
        if (!self.isBashHeld() && self._prevBashHeld) {
          self.bashReleased = true;
          self._prevBashHeld = false;
        }
      }

      if (code === 'KeyJ' || code === 'KeyX') {
        if (!self.isKeyAttackHeld() && self._prevKeyAttackHeld) {
          self.attackReleased = true;
          self._prevKeyAttackHeld = false;
        }
      }

      if (code === 'KeyK') {
        if (!self.isHeavyHeld() && self._prevHeavyHeld) {
          self.heavyReleased = true;
          self._prevHeavyHeld = false;
        }
      }
    });

    this.canvas.addEventListener('mousemove', function (e) {
      var rect = self.canvas.getBoundingClientRect();
      var nx = e.clientX - rect.left;
      var ny = e.clientY - rect.top;
      if (Math.abs(nx - self.mouseX) > 1.5 || Math.abs(ny - self.mouseY) > 1.5) {
        self.mouseMoved = true;
        self.lastAimMode = 'mouse';
      }
      self.mouseX = nx;
      self.mouseY = ny;
    });

    this.canvas.addEventListener('mousedown', function (e) {
      var rect = self.canvas.getBoundingClientRect();
      self.mouseX = e.clientX - rect.left;
      self.mouseY = e.clientY - rect.top;
      self.lastAimMode = 'mouse';

      if (e.button === 0) {
        self.mouseDown = true;
        if (!self._prevBashHeld) {
          self.bashPressed = true;
          self.bashSource = 'mouse';
        }
        self._prevBashHeld = true;
        self.mouseAttackPressed = true;
        self.shiftAttack = !!e.shiftKey || self.isShiftHeld();
      } else if (e.button === 2) {
        self.rightMouseDown = true;
        if (!self._prevHeavyHeld) {
          self.heavyPressed = true;
        }
        self._prevHeavyHeld = true;
      }
    });

    window.addEventListener('mouseup', function (e) {
      if (e.button === 0) {
        self.mouseDown = false;
        self.mouseAttackReleased = true;
        if (!self.isBashHeld() && self._prevBashHeld) {
          self.bashReleased = true;
          self._prevBashHeld = false;
        }
      } else if (e.button === 2) {
        self.rightMouseDown = false;
        if (!self.isHeavyHeld() && self._prevHeavyHeld) {
          self.heavyReleased = true;
          self._prevHeavyHeld = false;
        }
      }
    });

    this.canvas.addEventListener('contextmenu', function (e) {
      e.preventDefault();
    });

    window.addEventListener('blur', function () {
      self.keys = Object.create(null);
      if (self.mouseDown) self.mouseAttackReleased = true;
      self.mouseDown = false;
      self.rightMouseDown = false;
      if (self._prevBashHeld) self.bashReleased = true;
      if (self._prevKeyAttackHeld) self.attackReleased = true;
      if (self._prevHeavyHeld) self.heavyReleased = true;
      self._prevJumpHeld = false;
      self._prevBashHeld = false;
      self._prevKeyAttackHeld = false;
      self._prevHeavyHeld = false;
    });
  };

  Input.prototype.getMoveX = function () {
    var left = !!(this.keys.KeyA || this.keys.ArrowLeft);
    var right = !!(this.keys.KeyD || this.keys.ArrowRight);
    return (right ? 1 : 0) - (left ? 1 : 0);
  };

  Input.prototype.getMoveY = function () {
    var up = !!(this.keys.KeyW || this.keys.ArrowUp);
    var down = !!(this.keys.KeyS || this.keys.ArrowDown);
    return (down ? 1 : 0) - (up ? 1 : 0);
  };

  Input.prototype.isShiftHeld = function () {
    return !!(this.keys.ShiftLeft || this.keys.ShiftRight);
  };

  Input.prototype.isJumpHeld = function () {
    return !!(this.keys.Space || this.keys.KeyW || this.keys.ArrowUp);
  };

  Input.prototype.isBashHeld = function () {
    return !!(this.keys.KeyE || this.mouseDown);
  };

  Input.prototype.isKeyAttackHeld = function () {
    return !!(this.keys.KeyJ || this.keys.KeyX);
  };

  Input.prototype.isHeavyHeld = function () {
    return !!(this.keys.KeyK || this.rightMouseDown);
  };

  Input.prototype.consumeStepFlags = function () {
    this.jumpPressed = false;
    this.jumpReleased = false;
    this.dashPressed = false;
    this.shiftAttack = false;
    this.bashPressed = false;
    this.bashReleased = false;
    this.attackPressed = false;
    this.attackReleased = false;
    this.mouseAttackPressed = false;
    this.mouseAttackReleased = false;
    this.heavyPressed = false;
    this.heavyReleased = false;
    this.mouseMoved = false;
  };

  window.Game.Input = Input;
})();
