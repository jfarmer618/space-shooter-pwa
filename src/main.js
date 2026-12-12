import Phaser from "phaser";
import "./style.css";
import { held, consume, clearInput, syncControls, pollGamepad, getSpriteScale, getInstructionMode } from "./controls.js";
const asset = (path) => import.meta.env.BASE_URL + path;

// Choose a logical playfield from the actual available canvas area.
// Keep it stable during a round so active attack curves remain valid.
function playfieldSize() {
  const area = document.getElementById("game");
  const ratio = Math.max(0.3, Math.min(5, area.clientWidth / Math.max(1, area.clientHeight)));
  const phone = Math.min(innerWidth, innerHeight) < 600;
  const minWidth = phone ? 600 : 800;
  const shortLandscape = matchMedia("(orientation: landscape) and (max-height: 599px)").matches;
  const minHeight = shortLandscape ? 480 : 600;
  return { width: Math.round(Math.max(minWidth, minHeight * ratio)), height: Math.round(Math.max(minHeight, minWidth / ratio)) };
}
const initialSize = playfieldSize();
const config = {
  type: Phaser.AUTO,
  parent: "game",
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  width: initialSize.width,
  height: initialSize.height,
  backgroundColor: "#101828",
  scene: {
    init,
    preload,
    create,
    update,
  },
};

const game = new Phaser.Game(config);

function preload() {
  this.load.audio("playerHit", asset("player-hit.mp3"));
  this.load.audio("laserFire", asset("laser-fire.mp3"));
  this.load.audio("enemyExplosion", asset("enemy-explosion.mp3"));
  this.load.audio("extraLife", asset("extra-life.wav"));
  this.load.image("player", asset("assets/player.png"));
  this.load.image("enemy", asset("assets/enemy.png"));
  this.load.image("laser", asset("assets/laser.png"));
  this.load.spritesheet("explosion", asset("assets/explosion.png"), {
    frameWidth: 128,
    frameHeight: 128,
  });
}

function init(data) {
  this.skipTitle = data.skipTitle === true;
}

// *** create is called once when the scene is created, after preload
function create() {
  const { width: W, height: H } = playfieldSize();
  this.scale.setGameSize(W, H);
  this.fieldWidth = W;
  this.fieldHeight = H;
  clearInput();
  // Generate a texture for particle effects
  if (!this.textures.exists("engineParticle")) {
    const graphics = this.make.graphics({ add: false });

    graphics.fillStyle(0xffffff, 1);
    graphics.fillCircle(4, 4, 4);

    graphics.generateTexture("engineParticle", 8, 8);

    graphics.destroy();
  }
  console.log("Create called");

  this.anims.create({
    key: "explode",
    frames: this.anims.generateFrameNumbers("explosion", {
      start: 0,
      end: 7,
    }),
    frameRate: 24,
    repeat: 0,
  });

  // Keep the sound preference in one scene variable.
  this.soundEnabled = true;
  this.sound.setMute(false);

  // Create the background starfield
  this.stars = [];

  const starLayers = [{ count: 100, radius: 1, alpha: 0.65, speed: 35 }];

  starLayers.forEach((layer) => {
    for (let i = 0; i < layer.count; i++) {
      const x = Phaser.Math.Between(0, W);
      const y = Phaser.Math.Between(0, H);

      const star = this.add.circle(x, y, layer.radius, 0xffffff);

      star.setAlpha(layer.alpha);
      star.setDepth(-1);

      star.speed = layer.speed;

      this.stars.push(star);
    }
  });

  this.player = this.add.image(W / 2, H - 90, "player");

  this.shipScale = getSpriteScale();
  this.player.setDisplaySize(50 * this.shipScale, 50 * this.shipScale);

  // Track the player's downward movement speed
  this.playerDownwardSpeed = 0;

  // Create the player engine particle emitter
  this.engineEmitter = this.add.particles(0, 0, "engineParticle", {
    speed: () => {
      return Phaser.Math.Between(30, 60) + this.playerDownwardSpeed;
    },
    angle: { min: 80, max: 100 },
    lifespan: 400,
    scale: { start: 0.4, end: 0 },
    alpha: { start: 0.7, end: 0 },
    tint: 0xffaa44,
    frequency: 40,
    quantity: 1,
  });

  this.engineEmitter.setDepth(-1);

  // Make the engine emitter follow the player
  this.engineEmitter.startFollow(this.player, 0, 25 * this.shipScale);

  this.playerHitbox = new Phaser.Geom.Circle(0, 0, 10 * this.shipScale);
  this.secondShipHitbox = new Phaser.Geom.Circle(0, 0, 10 * this.shipScale);
  this.playerCaptured = false;
  this.captureOwner = null;
  this.dualShipMode = false;
  this.secondShip = null;
  // Set to 1 temporarily to test capture attacks more frequently.
  const captureChance = 0.1;

  this.cursors = this.input.keyboard.createCursorKeys();
  this.debugKey = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.D);
  this.muteKey = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.M);
  this.pauseKey = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.P);
  this.startKey = this.input.keyboard.addKey(
    Phaser.Input.Keyboard.KeyCodes.ENTER,
  );

  this.restartKey = this.input.keyboard.addKey(
    Phaser.Input.Keyboard.KeyCodes.R,
  );

  this.direction = new Phaser.Math.Vector2(0, 0);

  // Player firing cooldown
  this.playerFireDelay = 200;
  this.nextPlayerFireTime = 0;

  // Create a reusable pool of player projectiles
  this.playerBullets = [];

  for (let i = 0; i < 10; i++) {
    const bullet = this.add.image(0, 0, "laser");

    bullet.setDisplaySize(8, 32);
    bullet.setVisible(false);
    bullet.setActive(false);

    this.playerBullets.push(bullet);
  }

  // Create a reusable pool of enemy projectiles
  this.enemyBullets = [];

  for (let i = 0; i < 8; i++) {
    const bullet = this.add.rectangle(0, 0, 6, 16, 0xff4444);

    bullet.setVisible(false);
    bullet.setActive(false);

    bullet.velocityX = 0;
    bullet.velocityY = 0;

    this.enemyBullets.push(bullet);
  }

  this.score = 0;

  this.highScore = Number(localStorage.getItem("spaceShooterHighScore") || 0);

  this.nextExtraLifeScore = 5000;
  this.highScoreAnnounced = false;
  this.wave = 1;
  this.waveTransition = false;
  this.lives = 3;

  this.instructionMode = null;
  this.gameOver = false;
  this.gameStarted = this.skipTitle;
  this.gamePaused = false;

  // Reset Phaser timers and tweens
  this.time.paused = false;
  this.tweens.paused = false;
  // Emit engine particles only when gameplay starts
  this.engineEmitter.emitting = this.gameStarted;

  this.pauseText = this.add.text(W / 2, H / 2, "PAUSED\n\nTap screen or press P", {
    fontSize: "32px",
    color: "#ffff00",
    align: "center",
  });

  this.pauseText.setOrigin(0.5);
  this.pauseText.setDepth(20);
  this.pauseText.setVisible(false);

  this.startText = this.add.text(
    W / 2,
    H / 2,
    [
      "SPACE SHOOTER",
      "",
      "CONTROLS",
      "Arrow Keys - Move",
      "SPACE - Fire",
      "M - Toggle Sound",
      "",
      "Tap screen or press ENTER",
    ],
    {
      fontSize: "26px",
      color: "#ffffff",
      align: "center",
      lineSpacing: 8,
    },
  );

  this.startText.setOrigin(0.5);
  this.startText.setDepth(10);
  this.startText.setVisible(!this.gameStarted);

  this.playerInvulnerable = false;

  this.scoreText = this.add.text(20, 20, "Score: 0", {
    fontSize: "24px",
    color: "#ffffff",
  });

  this.livesText = this.add.text(W - 150, 20, `Lives: ${this.lives}`, {
    fontSize: "24px",
    color: "#ffffff",
  });

  this.waveText = this.add.text(W / 2, 20, "Wave: 1", {
    fontSize: "20px",
    color: "#00ffff",
  });

  this.waveText.setOrigin(0.5, 0);
  this.highScoreText = this.add.text(W / 2, 50, `HIGH SCORE: ${this.highScore}`, {
    fontSize: "18px",
    color: "#ffff00",
  });

  this.highScoreText.setOrigin(0.5, 0);

  this.soundText = this.add.text(W - 20, 55, "Sound: ON", {
    fontSize: "18px",
    color: "#00ff00",
  });
  this.soundText.setOrigin(1, 0);

  this.gameOverText = this.add.text(W / 2, H / 2, "GAME OVER", {
    fontSize: "48px",
    color: "#ff0000",
  });

  this.gameOverText.setOrigin(0.5);
  this.gameOverText.setDepth(30);
  this.gameOverText.setVisible(false);

  this.restartText = this.add.text(W / 2, H / 2 + 60, "Tap screen or press R", {
    fontSize: "24px",
    color: "#ffffff",
  });
  this.restartText.setOrigin(0.5);
  this.restartText.setDepth(30);
  this.restartText.setVisible(false);

  this.debugText = this.add.text(20, 55, "", {
    fontSize: "16px",
    color: "#ffff00",
  });
  this.debugText.setVisible(false);

  this.formationDirection = 1;
  this.formationSpeed = 50;
  this.formationOffsetX = 0;
  this.enemies = [];
  this.formationEntering = false;

  const formationConfigs = [
    { minWave: 1, rows: 2, cols: 3 },
    { minWave: 4, rows: 2, cols: 4 },
    { minWave: 7, rows: 3, cols: 4 },
    { minWave: 10, rows: 3, cols: 5 },
  ];

  // Data-driven enemy characteristics and behavior.
  const enemyTypes = {
    SCOUT: {
      points: 100,
      health: 1,
      diveSpeedMultiplier: 1,
      tint: 0x38bdf8,
      attackPatterns: ["DIRECT"],
      firingPatterns: ["SINGLE"],
    },

    FIGHTER: {
      points: 200,
      health: 1,
      diveSpeedMultiplier: 1.15,
      tint: 0xf97316,
      attackPatterns: ["S_CURVE", "SWEEP"],
      firingPatterns: ["SINGLE", "BURST"],
    },

    COMMANDER: {
      points: 400,
      health: 2,
      diveSpeedMultiplier: 1,
      tint: 0xa855f7,
      attackPatterns: ["SWEEP", "S_CURVE", "DIRECT"],
      firingPatterns: ["SINGLE", "SPREAD", "BURST"],
    },
  };

  const getEnemyType = (row, totalRows) => {
    if (row === totalRows - 1) return "SCOUT";
    if (totalRows === 3 && row === 0) return "COMMANDER";
    return "FIGHTER";
  };

  this.cancelEnemyDamageTimer = (enemy) => {
    if (enemy.damageTimer) {
      enemy.damageTimer.remove(false);
      enemy.damageTimer = null;
    }
  };

  this.showEnemyDamage = (enemy) => {
    this.cancelEnemyDamageTimer(enemy);

    enemy.setAlpha(0.2);

    enemy.damageTimer = this.time.delayedCall(300, () => {
      enemy.damageTimer = null;

      enemy.setAlpha(1);

      if (!enemy.visible || enemy.health <= 0) return;

      enemy.clearTint();
      enemy.setTint(0xff6666);
    });
  };

  // Lesson 1.47: warning resources are separate from damage and movement.
  this.cancelEnemyWarning = (enemy) => {
    if (enemy.warningRing) {
      enemy.warningRing.destroy();
      enemy.warningRing = null;
    }
    if (enemy.warningTimer) {
      enemy.warningTimer.remove(false);
      enemy.warningTimer = null;
    }
    const group = enemy.warningGroup;
    enemy.warningGroup = null;
    if (
      group &&
      !group.members.some(
        (member) =>
          member.visible &&
          member.state === "PREPARING" &&
          member.warningGroup === group,
      )
    ) {
      if (group.timer) group.timer.remove(false);
      group.timer = null;
    }
  };

  // Cancel pending burst shots without dispatching their callbacks.
  this.cancelEnemyBurst = (enemy) => {
    (enemy.burstTimers || []).forEach((timer) => timer.remove(false));
    enemy.burstTimers = [];
  };

  this.showAttackWarning = (enemy) => {
    this.cancelEnemyBurst(enemy);
    enemy.state = "PREPARING";
    enemy.warningRing = this.add.circle(enemy.x, enemy.y, 28 * this.shipScale);
    enemy.warningRing.baseShipScale = this.shipScale;
    enemy.warningRing.setStrokeStyle(2, 0xffff00);
  };

  this.removeCaptureBeam = (enemy) => {
    if (enemy.beamTimer) enemy.beamTimer.remove(false);
    enemy.beamTimer = null;
    if (enemy.beamGraphics) {
      this.tweens.killTweensOf(enemy.beamGraphics);
      enemy.beamGraphics.destroy();
    }
    enemy.beamGraphics = null;
    enemy.beamTriangle = null;
  };

  this.cancelCapture = (enemy) => {
    this.removeCaptureBeam(enemy);
    if (this.captureOwner !== enemy) return;
    if (this.playerCaptured) {
      this.tweens.killTweensOf(this.player);
      this.playerCaptured = false;
      this.player.setPosition(W / 2, H - 60);
      if (!this.gameOver) this.protectPlayer();
    }
    this.captureOwner = null;
  };

  this.createFormation = () => {
    const config = formationConfigs.findLast(
      (formation) => this.wave >= formation.minWave,
    );
    const spacingX = Math.min(100, W / 6);
    const formationWidth = (config.cols - 1) * spacingX;
    const startX = (W - formationWidth) / 2;
    this.maxFormationOffset = startX - 20 * this.shipScale;
    this.formationOffsetX = 0;
    this.formationDirection = 1;

    const count = config.rows * config.cols;
    for (let i = 0; i < count; i++) {
      const row = Math.floor(i / config.cols);
      const col = i % config.cols;
      const x = startX + col * spacingX;
      const y = H < 600 ? 85 + row * 55 : 100 + row * 70;

      // Reuse existing enemies and create additional ones when needed.
      let enemy = this.enemies[i];
      if (!enemy) {
        enemy = this.add.image(x, y, "enemy");
        enemy.setDisplaySize(40 * this.shipScale, 30 * this.shipScale);
        this.enemies.push(enemy);
      }
      this.cancelEnemyBurst(enemy);
      this.cancelEnemyWarning(enemy);
      this.cancelCapture(enemy);
      if (enemy.capturedShip) enemy.capturedShip.destroy();
      enemy.capturedShip = null;
      enemy.formationX = x;
      enemy.formationY = y;
      enemy.state = "FORMATION";
      enemy.attackProgress = null;
      enemy.attackGroup = null;
      const type = getEnemyType(row, config.rows);
      const stats = enemyTypes[type];
      this.cancelEnemyDamageTimer(enemy);
      // Avoid overwriting Phaser's built-in GameObject.type property.
      enemy.enemyType = type;
      enemy.points = stats.points;
      enemy.maxHealth = stats.health;
      enemy.health = stats.health;
      enemy.diveSpeedMultiplier = stats.diveSpeedMultiplier;
      enemy.clearTint();
      enemy.setAlpha(1);
      enemy.setTint(stats.tint);
      enemy.setPosition(x, y);
      enemy.setRotation(0);
      enemy.setVisible(true);
    }
  };

  this.checkFormationEntrance = () => {
    if (
      this.formationEntering &&
      this.enemies.every(
        (enemy) => enemy.state === "FORMATION" || enemy.state === "DEFEATED",
      )
    ) {
      this.formationEntering = false;
    }
  };

  this.startFormationEntrance = () => {
    this.formationEntering = true;
    this.enemies.forEach((enemy, i) => {
      const left = i % 2 === 0;
      const start = new Phaser.Math.Vector2(left ? 70 : W - 70, -30);
      const curve = new Phaser.Curves.CubicBezier(
        start,
        new Phaser.Math.Vector2(left ? 40 : W - 40, H * 0.58),
        new Phaser.Math.Vector2(left ? W * 0.6875 : W * 0.3125, H * 0.58),
        new Phaser.Math.Vector2(enemy.formationX, enemy.formationY),
      );
      enemy.state = "ENTERING";
      enemy.setPosition(start.x, start.y);
      enemy.setVisible(true);
      const progress = { t: 0 };
      enemy.attackProgress = progress;
      this.tweens.add({
        targets: progress,
        t: 1,
        duration: 2400,
        delay: i * 250,
        ease: "Linear",
        onUpdate: () => {
          if (!enemy.visible || enemy.state !== "ENTERING") return;
          const point = curve.getPoint(progress.t);
          enemy.setPosition(point.x, point.y);
          const tangent = curve.getTangent(progress.t);
          enemy.setRotation(Math.atan2(tangent.y, tangent.x) - Math.PI / 2);
        },
        onComplete: () => {
          if (!enemy.visible || enemy.state !== "ENTERING") return;
          enemy.setPosition(enemy.formationX, enemy.formationY);
          enemy.setRotation(0);
          enemy.state = "FORMATION";
          enemy.attackProgress = null;
          this.checkFormationEntrance();
        },
      });
    });
  };

  this.createFormation();
  if (this.gameStarted) {
    this.startFormationEntrance();
  } else {
    this.enemies.forEach((enemy) => enemy.setVisible(false));
  }

  this.createAttackCurve = (enemy, pattern) => {
    const start = new Phaser.Math.Vector2(enemy.x, enemy.y);
    const end = new Phaser.Math.Vector2(this.player.x, H + 40);

    const direction = Phaser.Utils.Array.GetRandom([-1, 1]);

    switch (pattern) {
      case "DIRECT":
        return new Phaser.Curves.Line(start, end);

      case "SWEEP":
        return new Phaser.Curves.CubicBezier(
          start,
          new Phaser.Math.Vector2(
            Phaser.Math.Clamp(start.x + 300 * direction, 40, W - 40),
            start.y + 100,
          ),
          new Phaser.Math.Vector2(
            Phaser.Math.Clamp(end.x + 300 * direction, 40, W - 40),
            H * 2 / 3,
          ),
          end,
        );

      case "S_CURVE":
      default:
        return new Phaser.Curves.CubicBezier(
          start,
          new Phaser.Math.Vector2(start.x + 200 * direction, start.y + 100),
          new Phaser.Math.Vector2(end.x - 150 * direction, H * 2 / 3),
          end,
        );
    }
  };

  this.returnEnemyToFormation = (enemy, fromCurrent = false) => {
    enemy.state = "RETURNING";

    const startX = fromCurrent
      ? enemy.x
      : enemy.formationX + this.formationOffsetX;
    const startY = fromCurrent ? enemy.y : -30;

    enemy.setPosition(startX, startY);

    const returnProgress = { t: 0 };
    enemy.attackProgress = returnProgress;

    this.tweens.add({
      targets: returnProgress,
      t: 1,
      duration: 1000,
      ease: "Linear",

      onUpdate: () => {
        if (!enemy.visible || enemy.state !== "RETURNING") {
          return;
        }

        const targetX = enemy.formationX + this.formationOffsetX;

        enemy.x = Phaser.Math.Linear(startX, targetX, returnProgress.t);

        enemy.y = Phaser.Math.Linear(
          startY,
          enemy.formationY,
          returnProgress.t,
        );
      },

      onComplete: () => {
        if (enemy.visible && enemy.state === "RETURNING") {
          enemy.state = "FORMATION";
          enemy.attackProgress = null;
        }
      },
    });
  };

  this.startEnemyDive = (enemy) => {
    enemy.state = "DIVING";
    enemy.hasFiredDuringDive = false;
    enemy.diveFirePoint = Phaser.Math.FloatBetween(0.25, 0.6);

    // Randomly select a type-specific attack pattern
    const stats = enemyTypes[enemy.enemyType];

    const pattern = Phaser.Utils.Array.GetRandom(stats.attackPatterns);

    // Generate the selected attack trajectory
    const curve = this.createAttackCurve(enemy, pattern);

    const progress = { t: 0 };
    enemy.attackProgress = progress;

    const baseDuration = Math.max(2500, 3500 - (this.wave - 1) * 50);
    const diveDuration = baseDuration / enemy.diveSpeedMultiplier;
    this.tweens.add({
      targets: progress,
      t: 1,
      duration: diveDuration,
      ease: "Linear",

      onUpdate: () => {
        if (!enemy.visible || enemy.state !== "DIVING") {
          return;
        }

        const point = curve.getPoint(progress.t);

        enemy.setPosition(point.x, point.y);

        // Fire once during the dive
        if (progress.t >= enemy.diveFirePoint && !enemy.hasFiredDuringDive) {
          this.fireEnemyBullet(enemy);
          enemy.hasFiredDuringDive = true;
        }

        // Calculate the direction along the curve
        const tangent = curve.getTangent(progress.t);

        // Rotate the enemy to face its direction of movement
        const angle = Math.atan2(tangent.y, tangent.x);

        enemy.setRotation(angle - Math.PI / 2);
      },

      onComplete: () => {
        if (!enemy.visible || enemy.state !== "DIVING") {
          return;
        }

        this.returnEnemyToFormation(enemy);
      },
    });
  };

  // One shared tween owns the coordinated dive, not the individual enemies.
  this.startEscortAttack = (
    commander,
    escorts,
    speedMultiplier = commander.diveSpeedMultiplier,
  ) => {
    const members = [commander, ...escorts];
    const progress = { t: 0 };
    const group = { members, progress };
    const pattern = Phaser.Utils.Array.GetRandom(
      enemyTypes[commander.enemyType].attackPatterns,
    );
    const curve = this.createAttackCurve(commander, pattern);
    const offsets = members.map((enemy, i) => ({
      startX: enemy.x - commander.x,
      startY: enemy.y - commander.y,
      x: i === 0 ? 0 : i === 1 ? -60 : 60,
      y: i === 0 ? 0 : -30,
    }));

    members.forEach((enemy) => {
      enemy.state = "DIVING";
      enemy.attackGroup = group;
      enemy.attackProgress = null;
      enemy.hasFiredDuringDive = false;
      enemy.diveFirePoint = Phaser.Math.FloatBetween(0.25, 0.6);
    });

    const duration =
      Math.max(2500, 3500 - (this.wave - 1) * 50) / speedMultiplier;
    this.tweens.add({
      targets: progress,
      t: 1,
      duration,
      ease: "Linear",
      onUpdate: () => {
        const point = curve.getPoint(progress.t);
        const tangent = curve.getTangent(progress.t);
        const angle = Math.atan2(tangent.y, tangent.x) - Math.PI / 2;
        // Blend from the original formation offsets over the first quarter.
        const blend = Math.min(1, progress.t / 0.25);
        const smooth = blend * blend * (3 - 2 * blend);
        members.forEach((enemy, i) => {
          if (
            !enemy.visible ||
            enemy.state !== "DIVING" ||
            enemy.attackGroup !== group
          )
            return;
          const offset = offsets[i];
          enemy.setPosition(
            point.x + Phaser.Math.Linear(offset.startX, offset.x, smooth),
            point.y + Phaser.Math.Linear(offset.startY, offset.y, smooth),
          );
          enemy.setRotation(angle);
          if (progress.t >= enemy.diveFirePoint && !enemy.hasFiredDuringDive) {
            this.fireEnemyBullet(enemy);
            enemy.hasFiredDuringDive = true;
          }
        });
      },
      onComplete: () => {
        members.forEach((enemy) => {
          if (enemy.attackGroup !== group) return;
          enemy.attackGroup = null;
          if (enemy.visible && enemy.state === "DIVING") {
            this.returnEnemyToFormation(enemy);
          }
        });
      },
    });
  };

  this.startCaptureApproach = (enemy) => {
    enemy.state = "CAPTURE_APPROACH";
    const targetX = Phaser.Math.Clamp(this.player.x, 100, W - 100);
    const startX = enemy.x;
    const startY = enemy.y;
    const progress = { t: 0 };
    enemy.attackProgress = progress;
    this.tweens.add({
      targets: progress,
      t: 1,
      duration: 1000,
      ease: "Sine.easeInOut",
      onUpdate: () => {
        if (enemy.visible && enemy.state === "CAPTURE_APPROACH") {
          enemy.setPosition(
            Phaser.Math.Linear(startX, targetX, progress.t),
            Phaser.Math.Linear(startY, H * 5 / 12, progress.t),
          );
        }
      },
      onComplete: () => {
        if (
          !enemy.visible ||
          enemy.state !== "CAPTURE_APPROACH" ||
          this.gameOver
        )
          return;
        enemy.attackProgress = null;
        this.activateCaptureBeam(enemy);
      },
    });
  };

  this.activateCaptureBeam = (enemy) => {
    enemy.state = "CAPTURE_BEAM";
    const coords = [
      enemy.x,
      enemy.y + 20 * this.shipScale,
      enemy.x - 100,
      H,
      enemy.x + 100,
      H,
    ];
    enemy.beamTriangle = new Phaser.Geom.Triangle(...coords);
    const graphics = this.add.graphics();
    enemy.beamGraphics = graphics;
    graphics.fillStyle(0x22d3ee, 0.25);
    graphics.fillTriangle(...coords);
    graphics.lineStyle(2, 0x22d3ee, 0.8);
    graphics.strokeTriangle(...coords);
    this.tweens.add({
      targets: graphics,
      alpha: 0.4,
      duration: 250,
      yoyo: true,
      repeat: -1,
    });
    enemy.beamTimer = this.time.delayedCall(2000, () => {
      enemy.beamTimer = null;
      if (!enemy.visible || enemy.state !== "CAPTURE_BEAM") return;
      this.cancelCapture(enemy);
      this.returnEnemyToFormation(enemy, true);
    });
  };

  this.beginPlayerCapture = (enemy) => {
    if (
      this.playerCaptured ||
      this.playerInvulnerable ||
      this.dualShipMode ||
      this.gameOver
    )
      return;
    this.playerCaptured = true;
    enemy.state = "CAPTURE_PULL";
    if (enemy.beamTimer) enemy.beamTimer.remove(false);
    enemy.beamTimer = null;
    this.tweens.add({
      targets: this.player,
      x: enemy.x,
      y: enemy.y + 40 * this.shipScale,
      duration: 1200,
      ease: "Sine.easeInOut",
      onComplete: () => {
        if (
          this.gameOver ||
          !enemy.visible ||
          this.captureOwner !== enemy ||
          enemy.state !== "CAPTURE_PULL"
        )
          return;
        this.removeCaptureBeam(enemy);
        this.captureOwner = null;
        this.playerCaptured = false;
        this.lives--;
        this.livesText.setText(`Lives: ${this.lives}`);
        if (this.lives === 0) {
          this.finishGame(true);
          return;
        }
        enemy.capturedShip = this.add.image(enemy.x, enemy.y + 40 * this.shipScale, "player");
        enemy.capturedShip.setDisplaySize(50 * this.shipScale, 50 * this.shipScale).setTint(0x94a3b8);
        this.returnEnemyToFormation(enemy, true);
        this.player.setPosition(W / 2, H - 60);
        this.protectPlayer();
      },
    });
  };

  this.prepareCaptureAttack = (enemy) => {
    this.captureOwner = enemy;
    this.showAttackWarning(enemy);
    enemy.warningTimer = this.time.delayedCall(600, () => {
      enemy.warningTimer = null;
      const eligible =
        enemy.visible &&
        enemy.state === "PREPARING" &&
        this.captureOwner === enemy;
      this.cancelEnemyWarning(enemy);
      if (eligible && !this.gameOver && !this.waveTransition)
        this.startCaptureApproach(enemy);
      else this.cancelCapture(enemy);
    });
  };

  this.prepareEnemyAttack = (enemy) => {
    this.showAttackWarning(enemy);
    enemy.warningTimer = this.time.delayedCall(600, () => {
      enemy.warningTimer = null;
      const eligible = enemy.visible && enemy.state === "PREPARING";
      this.cancelEnemyWarning(enemy);
      if (eligible && !this.gameOver && !this.waveTransition) {
        this.startEnemyDive(enemy);
      }
    });
  };

  this.prepareEscortAttack = (commander, escorts) => {
    const group = { members: [commander, ...escorts], timer: null };
    group.members.forEach((enemy) => {
      this.showAttackWarning(enemy);
      enemy.warningGroup = group;
    });
    group.timer = this.time.delayedCall(600, () => {
      group.timer = null;
      const survivors = group.members.filter(
        (enemy) =>
          enemy.visible &&
          enemy.state === "PREPARING" &&
          enemy.warningGroup === group,
      );
      survivors.forEach((enemy) => this.cancelEnemyWarning(enemy));
      if (this.gameOver || this.waveTransition) return;
      if (survivors.length === 1) {
        this.startEnemyDive(survivors[0]);
      } else if (survivors.length > 1) {
        // If the Commander was defeated, the first surviving Fighter leads.
        this.startEscortAttack(
          survivors[0],
          survivors.slice(1),
          commander.diveSpeedMultiplier,
        );
      }
    });
  };

  const scheduleAttack = () => {
    const delay = Math.max(4000, 5000 - (this.wave - 1) * 50);

    this.time.delayedCall(delay, () => {
      if (this.gameOver) {
        return;
      }

      scheduleAttack();

      if (
        !this.gameStarted ||
        this.gamePaused ||
        this.waveTransition ||
        this.formationEntering
      ) {
        return;
      }

      const availableEnemies = this.enemies.filter(
        (enemy) => enemy.visible && enemy.state === "FORMATION",
      );

      if (availableEnemies.length === 0) {
        return;
      }

      if (
        this.wave >= 7 &&
        !this.captureOwner &&
        !this.dualShipMode &&
        !this.enemies.some((enemy) => enemy.capturedShip) &&
        Math.random() < captureChance
      ) {
        const commanders = availableEnemies.filter(
          (enemy) => enemy.enemyType === "COMMANDER",
        );
        if (commanders.length) {
          this.prepareCaptureAttack(Phaser.Utils.Array.GetRandom(commanders));
          return;
        }
      }
      // Occasionally replace the normal attack with a coordinated escort dive.
      if (this.wave >= 7 && Math.random() < 0.25) {
        const commanders = availableEnemies.filter(
          (enemy) => enemy.enemyType === "COMMANDER",
        );
        const fighters = availableEnemies.filter(
          (enemy) => enemy.enemyType === "FIGHTER",
        );
        if (commanders.length && fighters.length) {
          const commander = Phaser.Utils.Array.GetRandom(commanders);
          const escorts = Phaser.Utils.Array.Shuffle([...fighters]).slice(0, 2);
          this.prepareEscortAttack(commander, escorts);
          return;
        }
      }

      const attackCount = this.wave >= 6 ? 2 : 1;
      Phaser.Utils.Array.Shuffle(availableEnemies);
      availableEnemies.slice(0, attackCount).forEach((enemy) => {
        this.prepareEnemyAttack(enemy);
      });
    });
  };

  scheduleAttack();

  this.firePlayerBullet = () => {
    const ships = this.dualShipMode
      ? [this.player, this.secondShip]
      : [this.player];
    const free = this.playerBullets
      .slice(0, this.dualShipMode ? 10 : 5)
      .filter((bullet) => !bullet.active);
    if (free.length < ships.length) return;
    ships.forEach((ship, i) => {
      const bullet = free[i];

      bullet.setPosition(ship.x, ship.y - 30 * this.shipScale);
      bullet.setActive(true);
      bullet.setVisible(true);
    });

    this.sound.play("laserFire", { volume: 0.3 });
  };

  this.fireEnemyBullet = (enemy, angleOffset = 0) => {
    const bullet = this.enemyBullets.find((bullet) => !bullet.active);

    if (!bullet) {
      return;
    }

    bullet.setPosition(enemy.x, enemy.y + 20 * this.shipScale);

    // Calculate direction toward the player
    const dx = this.player.x - bullet.x;
    const dy = this.player.y - bullet.y;

    const direction = new Phaser.Math.Vector2(dx, dy);

    // Handle identical player and projectile positions
    if (direction.lengthSq() === 0) {
      direction.set(0, 1);
    }

    direction.normalize();

    // Rotate the projectile direction by the optional angle
    direction.rotate(Phaser.Math.DegToRad(angleOffset));

    // Calculate projectile velocity based on the current wave
    const bulletSpeed = Math.min(210, 150 + (this.wave - 1) * 5);
    bullet.velocityX = direction.x * bulletSpeed;
    bullet.velocityY = direction.y * bulletSpeed;

    // Rotate the projectile to match its direction of travel
    const angle = Math.atan2(bullet.velocityY, bullet.velocityX);

    bullet.setRotation(angle - Math.PI / 2);

    bullet.setActive(true);
    bullet.setVisible(true);
  };

  // Fire three enemy projectiles in a burst pattern
  this.fireEnemyBurst = (enemy) => {
    this.cancelEnemyBurst(enemy);
    const burstWave = this.wave;

    this.fireEnemyBullet(enemy);

    [200, 400].forEach((delay) => {
      const timer = this.time.delayedCall(delay, () => {
        enemy.burstTimers = enemy.burstTimers.filter(
          (pending) => pending !== timer,
        );
        if (
          this.gameOver ||
          this.waveTransition ||
          this.wave !== burstWave ||
          !enemy.visible ||
          enemy.state !== "FORMATION"
        ) {
          return;
        }

        this.fireEnemyBullet(enemy);
      });
      enemy.burstTimers.push(timer);
    });
  };

  // Fire three enemy projectiles in a spread pattern
  this.fireEnemySpread = (enemy) => {
    const angles = [-25, 0, 25];

    angles.forEach((angle) => {
      this.fireEnemyBullet(enemy, angle);
    });
  };

  // Select an enemy firing pattern
  this.selectEnemyFiringPattern = (enemy) => {
    const stats = enemyTypes[enemy.enemyType];

    const specialPatterns = stats.firingPatterns.filter(
      (pattern) => pattern !== "SINGLE",
    );

    const specialFireChance = 0.2;

    if (specialPatterns.length > 0 && Math.random() < specialFireChance) {
      return Phaser.Utils.Array.GetRandom(specialPatterns);
    }

    return "SINGLE";
  };

  // Dynamic enemy firing timer
  const scheduleEnemyFire = () => {
    const delay = Math.max(2000, 3000 - (this.wave - 1) * 75);

    this.time.delayedCall(delay, () => {
      if (this.gameOver) {
        return;
      }

      scheduleEnemyFire();

      if (
        !this.gameStarted ||
        this.gamePaused ||
        this.waveTransition ||
        this.formationEntering
      ) {
        return;
      }

      const availableEnemies = this.enemies.filter(
        (enemy) => enemy.visible && enemy.state === "FORMATION",
      );

      if (availableEnemies.length === 0) {
        return;
      }

      const enemy = Phaser.Utils.Array.GetRandom(availableEnemies);
      const pattern = this.selectEnemyFiringPattern(enemy);

      switch (pattern) {
        case "SPREAD":
          this.fireEnemySpread(enemy);
          break;
        case "BURST":
          this.fireEnemyBurst(enemy);
          break;
        case "SINGLE":
        default:
          this.fireEnemyBullet(enemy);
          break;
      }
    });
  };

  scheduleEnemyFire();

  this.addScore = (points) => {
    this.score += points;
    this.scoreText.setText(`Score: ${this.score}`);

    // Check for a new high score
    if (this.score > this.highScore) {
      this.highScore = this.score;

      this.highScoreText.setText(`HIGH SCORE: ${this.highScore}`);

      localStorage.setItem("spaceShooterHighScore", String(this.highScore));
      // Announce the new high score only once per game
      if (!this.highScoreAnnounced) {
        this.highScoreAnnounced = true;

        const announcement = this.add.text(W / 2, H / 2 + 70, "NEW HIGH SCORE!", {
          fontSize: "32px",
          color: "#ffff00",
          fontStyle: "bold",
        });

        announcement.setOrigin(0.5);
        announcement.setDepth(15);
        announcement.setName("waveAnnouncement");

        this.tweens.add({
          targets: announcement,
          alpha: 0,
          duration: 500,
          delay: 2000,
          onComplete: () => {
            announcement.destroy();
          },
        });
      }
    }

    let extraLives = 0;

    // Award extra lives at score milestones
    while (this.score >= this.nextExtraLifeScore) {
      this.lives++;
      extraLives++;

      this.livesText.setText(`Lives: ${this.lives}`);

      this.nextExtraLifeScore += 5000;
    }

    // Play the sound and display the bonus life announcement
    if (extraLives > 0) {
      this.sound.play("extraLife", { volume: 0.5 });
      const announcement = this.add.text(
        W / 2,
        H / 2 - 70,
        extraLives === 1 ? "EXTRA LIFE!" : `EXTRA LIVES! +${extraLives}`,
        {
          fontSize: "36px",
          color: "#00ff00",
          fontStyle: "bold",
        },
      );

      announcement.setOrigin(0.5);
      announcement.setDepth(15);
      announcement.setName("waveAnnouncement");

      this.tweens.add({
        targets: announcement,
        alpha: 0,
        duration: 500,
        delay: 1500,
        onComplete: () => {
          announcement.destroy();
        },
      });
    }
  };

  this.showExplosion = (x, y) => {
    // Play the existing explosion sound
    this.sound.play("enemyExplosion", {
      volume: 0.4,
    });

    // Create the explosion sprite
    const explosion = this.add.sprite(x, y, "explosion");

    // Scale it to fit our enemy spaceships
    explosion.setDisplaySize(70, 70);

    // Play the animation
    explosion.play("explode");

    // Remove the sprite when the animation finishes
    explosion.once("animationcomplete", () => {
      explosion.destroy();
    });
  };

  this.finishGame = (captured = false) => {
    this.gameOver = true;
    this.enemies.forEach((enemy) => {
      this.cancelEnemyBurst(enemy);
      this.cancelEnemyWarning(enemy);
      this.cancelCapture(enemy);
      if (enemy.capturedShip) enemy.capturedShip.destroy();
      enemy.capturedShip = null;
    });
    if (this.secondShip) this.secondShip.destroy();
    this.secondShip = null;
    this.dualShipMode = false;

    // Freeze enemy movement and timers
    this.time.paused = true;
    this.tweens.paused = true;

    // Remove any remaining wave announcements
    const announcements = this.children.getAll("name", "waveAnnouncement");

    announcements.forEach((announcement) => {
      this.tweens.killTweensOf(announcement);
      announcement.destroy();
    });

    // Hide the player
    this.player.setVisible(false);

    // Disable and hide the engine exhaust
    this.engineEmitter.emitting = false;
    this.engineEmitter.setVisible(false);

    // Recycle all player projectiles
    this.playerBullets.forEach((bullet) => {
      bullet.setActive(false);
      bullet.setVisible(false);
    });

    // Recycle all enemy projectiles
    this.enemyBullets.forEach((bullet) => {
      bullet.setActive(false);
      bullet.setVisible(false);
    });

    if (captured) {
      this.gameOverText.setVisible(true);
      this.restartText.setVisible(true);
      return;
    }
    // Create a larger final explosion
    const explosion = this.add.sprite(
      this.player.x,
      this.player.y,
      "explosion",
    );

    explosion.setDisplaySize(120, 120);
    explosion.setDepth(5);

    explosion.once("animationcomplete", () => {
      explosion.destroy();

      this.gameOverText.setVisible(true);
      this.restartText.setVisible(true);
    });

    explosion.play("explode");
  };

  this.protectPlayer = () => {
    // Temporarily protect the player
    this.playerInvulnerable = true;

    // Tint the player red
    this.player.setTint(0xff3333);

    // Flash the player during invulnerability
    this.tweens.add({
      targets: this.player,
      alpha: 0.2,
      duration: 100,
      yoyo: true,
      repeat: 4,
    });

    // Restore normal appearance and vulnerability
    this.time.delayedCall(1000, () => {
      this.player.clearTint();
      this.player.setAlpha(1);
      this.playerInvulnerable = false;
    });
  };

  this.hitPlayer = (hitPrimary = true) => {
    if (
      this.playerInvulnerable ||
      this.playerCaptured ||
      this.gameOver ||
      this.lives <= 0
    )
      return;
    this.sound.play("playerHit", { volume: 0.4 });
    this.cameras.main.shake(200, 0.008);
    if (this.dualShipMode && this.secondShip) {
      const hit = hitPrimary ? this.player : this.secondShip;
      this.showExplosion(hit.x, hit.y);
      if (hitPrimary)
        this.player.setPosition(this.secondShip.x, this.secondShip.y);
      this.secondShip.destroy();
      this.secondShip = null;
      this.dualShipMode = false;
      this.playerHitbox.setPosition(this.player.x, this.player.y);
      this.protectPlayer();
      return;
    }
    this.lives--;
    this.livesText.setText(`Lives: ${this.lives}`);
    if (this.lives === 0) {
      this.finishGame();
      return;
    }
    // Create a player explosion without the enemy explosion sound
    const explosion = this.add.sprite(
      this.player.x,
      this.player.y,
      "explosion",
    );

    explosion.setDisplaySize(80, 80);
    explosion.setDepth(5);
    explosion.play("explode");

    explosion.once("animationcomplete", () => {
      explosion.destroy();
    });

    this.protectPlayer();
  };
}

// *** update is called every frame, with the time and delta since the last frame
function update(time, delta) {
  const W = this.fieldWidth, H = this.fieldHeight;
  const scale = getSpriteScale();
  if (scale !== this.shipScale) {
    this.shipScale = scale;
    this.player.setDisplaySize(50 * scale, 50 * scale);
    this.playerHitbox.radius = this.secondShipHitbox.radius = 10 * scale;
    this.engineEmitter.startFollow(this.player, 0, 25 * scale);
    for (const enemy of this.enemies) {
      enemy.setDisplaySize(40 * scale, 30 * scale);
      enemy.warningRing?.setScale(scale / (enemy.warningRing.baseShipScale || 1));
      if (enemy.capturedShip) {
        enemy.capturedShip.setDisplaySize(50 * scale, 50 * scale);
        enemy.capturedShip.setPosition(enemy.x, enemy.y + 40 * scale);
      }
    }
    if (this.enemies.length) this.maxFormationOffset = Math.min(...this.enemies.map(e => e.formationX)) - 20 * scale;
    if (!this.playerCaptured) {
      this.player.x = Phaser.Math.Clamp(this.player.x, 25 * scale, W - (this.dualShipMode ? 65 : 25) * scale);
      this.player.y = Phaser.Math.Clamp(this.player.y, 20 * scale, H - 20 * scale);
    }
    if (this.secondShip) this.secondShip.setDisplaySize(50 * scale, 50 * scale).setPosition(this.player.x + 40 * scale, this.player.y);
  }
  syncControls(this);
  pollGamepad();
  const instructionMode = getInstructionMode();
  if (this.instructionMode !== instructionMode) {
    this.instructionMode = instructionMode;
    const instructions = {
      touch: ["D-pad - Move", "FIRE - Shoot", "Sound button - Toggle Sound", "Tap screen to start", "Tap screen to resume", "Tap screen to play again"],
      controller: ["Left stick / D-pad - Move", "Fire button - Shoot", "Sound button - Toggle Sound", "Press Start/Restart button", "Press Pause/Resume button", "Press Start/Restart button"],
      keyboard: ["Arrow Keys - Move", "SPACE - Fire", "M - Toggle Sound", "Press ENTER to start", "Press P to resume", "Press R to play again"],
    }[instructionMode];
    this.startText.setText(["SPACE SHOOTER", "", "CONTROLS", ...instructions.slice(0, 3), "", instructions[3]]);
    this.pauseText.setText("PAUSED\n\n" + instructions[4]);
    this.restartText.setText(instructions[5]);
  }
  if ((consume("mute") || Phaser.Input.Keyboard.JustDown(this.muteKey))) {
    this.soundEnabled = !this.soundEnabled;
    this.sound.setMute(!this.soundEnabled);
    this.soundText.setText(this.soundEnabled ? "Sound: ON" : "Sound: OFF");
    this.soundText.setColor(this.soundEnabled ? "#00ff00" : "#ff0000");
  }

  if (!this.gameStarted) {
    if ((consume("start") || Phaser.Input.Keyboard.JustDown(this.startKey))) {
      this.gameStarted = true;
      syncControls(this);
      this.startText.setVisible(false);

      this.engineEmitter.emitting = true;
      this.startFormationEntrance();
    }

    return;
  }

  if (!this.gameOver && (consume("pause") || Phaser.Input.Keyboard.JustDown(this.pauseKey))) {
    clearInput();
    this.gamePaused = !this.gamePaused;
    syncControls(this);
    this.pauseText.setVisible(this.gamePaused);

    this.time.paused = this.gamePaused;
    this.tweens.paused = this.gamePaused;

    if (this.gamePaused) {
      this.engineEmitter.pause();
    } else {
      this.engineEmitter.resume();
    }
  }

  if (this.gamePaused) {
    return;
  }

  if (this.gameOver) {
    if ((consume("restart") || Phaser.Input.Keyboard.JustDown(this.restartKey))) {
      this.scene.restart({ skipTitle: true });
    }
    return;
  }

  // Move and recycle the background stars
  this.stars.forEach((star) => {
    star.y += star.speed * (delta / 1000);

    if (star.y > H + 2) {
      star.y = -2;
      star.x = Phaser.Math.Between(0, W);
    }
  });

  if (!this.playerCaptured) {
    const speed = 280;
    const movement = speed * (delta / 1000);
    const direction = this.direction.set(0, 0);

    if ((this.cursors.left.isDown || held("left"))) {
      direction.x -= 1;
    }
    if ((this.cursors.right.isDown || held("right"))) {
      direction.x += 1;
    }
    if ((this.cursors.up.isDown || held("up"))) {
      direction.y -= 1;
    }
    if ((this.cursors.down.isDown || held("down"))) {
      direction.y += 1;
    }

    direction.normalize();
    this.player.x += direction.x * movement;
    this.player.y += direction.y * movement;

    // Track downward player movement for the exhaust
    this.playerDownwardSpeed = Math.max(0, direction.y * speed);

    this.player.x = Phaser.Math.Clamp(
      this.player.x,
      25 * this.shipScale,
      W - (this.dualShipMode ? 65 : 25) * this.shipScale,
    );
    this.player.y = Phaser.Math.Clamp(this.player.y, 20 * this.shipScale, H - 20 * this.shipScale);

    if (this.secondShip)
      this.secondShip.setPosition(this.player.x + 40 * this.shipScale, this.player.y);
    // Fire player projectiles using a cooldown
    if ((this.cursors.space.isDown || held("space")) && this.time.now >= this.nextPlayerFireTime) {
      this.firePlayerBullet();

      this.nextPlayerFireTime = this.time.now + this.playerFireDelay;
    }
  } else {
    this.playerDownwardSpeed = 0;
  }

  // Move and recycle active player projectiles
  this.playerBullets.forEach((bullet) => {
    if (!bullet.active) {
      return;
    }

    const laserSpeed = 400;

    bullet.y -= laserSpeed * (delta / 1000);

    if (bullet.y < -20) {
      bullet.setActive(false);
      bullet.setVisible(false);
    }
  });

  // Move active enemy projectiles
  this.enemyBullets.forEach((bullet) => {
    if (!bullet.active) {
      return;
    }

    bullet.x += bullet.velocityX * (delta / 1000);
    bullet.y += bullet.velocityY * (delta / 1000);

    // Recycle projectiles outside the game screen
    if (bullet.x < -20 || bullet.x > W + 20 || bullet.y < -20 || bullet.y > H + 20) {
      bullet.setActive(false);
      bullet.setVisible(false);
    }
  });

  if (Phaser.Input.Keyboard.JustDown(this.debugKey)) {
    this.debugText.setVisible(!this.debugText.visible);
  }

  this.formationSpeed = Math.min(80, 50 + (this.wave - 1) * 3);

  const enemyDirection = this.formationDirection > 0 ? "Right" : "Left";
  this.debugText.setText(
    `Formation: ${this.formationSpeed} px/s (${enemyDirection})`,
  );

  // Freeze formation movement, but keep collision checks active during entry.
  if (!this.formationEntering && !this.waveTransition) {
    const formationMovement =
      this.formationSpeed * this.formationDirection * (delta / 1000);

    // Update the shared formation offset
    this.formationOffsetX += formationMovement;

    // Keep the entire formation within the screen boundaries
    this.formationOffsetX = Phaser.Math.Clamp(
      this.formationOffsetX,
      -this.maxFormationOffset,
      this.maxFormationOffset,
    );

    // Position only enemies that are in formation
    this.enemies.forEach((enemy) => {
      if (enemy.state === "FORMATION" || enemy.state === "PREPARING") {
        enemy.x = enemy.formationX + this.formationOffsetX;
        enemy.y = enemy.formationY;

        enemy.setRotation(0);
        if (enemy.warningRing) {
          const timer = enemy.warningTimer || enemy.warningGroup?.timer;
          enemy.warningRing.setPosition(enemy.x, enemy.y);
          if (timer) {
            enemy.warningRing.setVisible(
              Math.floor(timer.getElapsed() / 100) % 2 === 0,
            );
          }
        }
      }
    });

    // Reverse direction at the formation boundaries
    if (this.formationOffsetX <= -this.maxFormationOffset) {
      this.formationDirection = 1;
    } else if (this.formationOffsetX >= this.maxFormationOffset) {
      this.formationDirection = -1;
    }
  }

  // Check player projectile collisions with formation enemies
  this.playerBullets.forEach((bullet) => {
    if (!bullet.active) {
      return;
    }

    const bulletBounds = bullet.getBounds();

    for (const enemy of this.enemies) {
      if (!enemy.visible || (enemy.state === "ENTERING" && enemy.y < 0)) {
        continue;
      }

      if (
        Phaser.Geom.Intersects.RectangleToRectangle(
          bulletBounds,
          enemy.getBounds(),
        )
      ) {
        // Recycle the projectile
        bullet.setActive(false);
        bullet.setVisible(false);

        // A surviving armored enemy keeps its current movement state.
        enemy.health -= 1;
        if (enemy.health > 0) {
          this.showEnemyDamage(enemy);
          break;
        }

        this.cancelEnemyDamageTimer(enemy);
        // Destroy the enemy and cancel any active attack tween
        enemy.setVisible(false);
        this.cancelEnemyBurst(enemy);
        this.cancelEnemyWarning(enemy);
        this.cancelCapture(enemy);
        if (enemy.capturedShip) {
          if (enemy.state === "DIVING" && !this.dualShipMode) {
            this.secondShip = enemy.capturedShip;
            this.secondShip.clearTint();
            this.dualShipMode = true;
            this.player.x = Math.min(this.player.x, W - 65 * this.shipScale);
            this.secondShip.setPosition(this.player.x + 40 * this.shipScale, this.player.y);
          } else enemy.capturedShip.destroy();
          enemy.capturedShip = null;
        }
        const group = enemy.attackGroup;
        if (group) {
          enemy.attackGroup = null;
          const hasSurvivors = group.members.some(
            (member) =>
              member.visible &&
              member.state === "DIVING" &&
              member.attackGroup === group,
          );
          if (!hasSurvivors) this.tweens.killTweensOf(group.progress);
        }
        if (enemy.attackProgress) {
          this.tweens.killTweensOf(enemy.attackProgress);
          enemy.attackProgress = null;
        }
        this.showExplosion(enemy.x, enemy.y);
        this.addScore(enemy.points);
        enemy.state = "DEFEATED";
        this.checkFormationEntrance();

        // Check whether the entire formation has been defeated
        if (
          !this.waveTransition &&
          this.enemies.every((enemy) => !enemy.visible)
        ) {
          this.waveTransition = true;
          this.enemies.forEach((enemy) => this.cancelEnemyBurst(enemy));

          // Clear enemy projectiles for the recovery period
          this.enemyBullets.forEach((bullet) => {
            bullet.setActive(false);
            bullet.setVisible(false);
          });

          const announcement = this.add.text(
            W / 2,
            H / 2,
            `WAVE ${this.wave + 1}`,
            {
              fontSize: "48px",
              color: "#00ffff",
              fontStyle: "bold",
            },
          );
          announcement.setOrigin(0.5);
          announcement.setDepth(15);
          announcement.setName("waveAnnouncement");

          this.tweens.add({
            targets: announcement,
            alpha: 0,
            duration: 500,
            delay: 1500,
            onComplete: () => announcement.destroy(),
          });

          this.time.delayedCall(2000, () => {
            if (this.gameOver) return;

            this.wave++;
            this.waveText.setText(`Wave: ${this.wave}`);

            // Clear player projectiles before restoring the formation
            this.playerBullets.forEach((bullet) => {
              bullet.setActive(false);
              bullet.setVisible(false);
            });

            this.createFormation();

            this.startFormationEntrance();

            this.waveTransition = false;
          });
        }

        // Prevent this projectile from hitting another enemy
        break;
      }
    }
  });

  this.enemies.forEach((enemy) => {
    if (enemy.visible && enemy.capturedShip)
      enemy.capturedShip.setPosition(enemy.x, enemy.y + 40 * this.shipScale);
  });
  const owner = this.captureOwner;
  if (
    owner?.visible &&
    owner.state === "CAPTURE_BEAM" &&
    owner.beamTriangle &&
    Phaser.Geom.Triangle.Contains(
      owner.beamTriangle,
      this.player.x,
      this.player.y,
    )
  ) {
    this.beginPlayerCapture(owner);
  }
  this.playerHitbox.setPosition(this.player.x, this.player.y);
  if (this.secondShip)
    this.secondShipHitbox.setPosition(this.secondShip.x, this.secondShip.y);

  const hitTest = (bounds) => {
    const primary = Phaser.Geom.Intersects.CircleToRectangle(
      this.playerHitbox,
      bounds,
    );
    const second =
      this.dualShipMode &&
      Phaser.Geom.Intersects.CircleToRectangle(this.secondShipHitbox, bounds);
    return { primary, second };
  };
  this.enemyBullets.forEach((bullet) => {
    if (!bullet.active || this.gameOver) return;
    const { primary, second } = hitTest(bullet.getBounds());
    if (primary || second) {
      bullet.setActive(false).setVisible(false);
      this.hitPlayer(primary);
    }
  });
  this.enemies.forEach((enemy) => {
    if (
      !enemy.visible ||
      this.gameOver ||
      (enemy.state === "ENTERING" && enemy.y < 0)
    )
      return;
    const { primary, second } = hitTest(enemy.getBounds());
    if (primary || second) this.hitPlayer(primary);
  });
}
