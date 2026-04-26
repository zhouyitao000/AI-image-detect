const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d", { alpha: false });

const healthFill = document.getElementById("healthFill");
const healthText = document.getElementById("healthText");
const waveText = document.getElementById("waveText");
const scoreText = document.getElementById("scoreText");
const ammoText = document.getElementById("ammoText");
const panel = document.getElementById("panel");
const panelTitle = document.getElementById("panelTitle");
const panelCopy = document.getElementById("panelCopy");
const startButton = document.getElementById("startButton");
const soundButton = document.getElementById("soundButton");
const hitMarker = document.getElementById("hitMarker");
const damageVignette = document.getElementById("damageVignette");
const stickBase = document.getElementById("stickBase");
const stickKnob = document.getElementById("stickKnob");
const touchFire = document.getElementById("touchFire");
const touchReload = document.getElementById("touchReload");

const WIDTH = 960;
const HEIGHT = 540;
const FOV = Math.PI / 3;
const MAX_DEPTH = 18;
const PLAYER_RADIUS = 0.22;
const STARTING_AMMO = 36;
const CLIP_SIZE = 12;

canvas.width = WIDTH;
canvas.height = HEIGHT;

const rawMap = [
  "11111111111111111111",
  "1P......1..........S1",
  "1..11...1..111..11..1",
  "1..1.......1.....1..1",
  "1..1..111111..11.1..1",
  "1......S.......1....1",
  "111..111..111..1.1111",
  "1....1....1....1....1",
  "1.11.1.11.1.11...11.1",
  "1.1.....1...1..S..1.1",
  "1.1.111.111.1111..1.1",
  "1...1.......1......1",
  "111.1.11111.1.111.11",
  "1S....1.....1......1",
  "1....11..S..11.....1",
  "11111111111111111111"
];

const palette = {
  skyTop: "#76b7df",
  skyMid: "#f0c985",
  skyBottom: "#f8ead0",
  floorNear: "#3f6d53",
  floorFar: "#9cc58a",
  wall: ["#d8c6a1", "#bca485", "#92a486", "#c6b073"],
  wallDark: ["#766852", "#675745", "#52614f", "#71643f"],
  wallTrim: "#f8e5bb",
  enemy: "#a43846",
  enemyDark: "#211923",
  enemyElite: "#d4a64f",
  amber: "#f1c665",
  mint: "#85e2bc",
  aqua: "#7dd8e9",
  muzzle: "#fff1a6",
  weapon: "#37414f",
  weaponDark: "#111722",
  weaponLight: "#d9c598",
  ink: "#fff9e8"
};

const map = rawMap.map((row) => row.split(""));
const mapW = Math.max(...map.map((row) => row.length));
const mapH = map.length;
const spawns = [];
const keys = new Set();
const rays = new Float32Array(WIDTH);
const touchMove = { x: 0, y: 0, id: null };
const player = {
  x: 2,
  y: 2,
  dir: 0,
  pitch: 0,
  lookX: 0,
  lookY: 0,
  hp: 100,
  score: 0,
  wave: 1,
  clip: CLIP_SIZE,
  reserve: STARTING_AMMO,
  cooldown: 0,
  reload: 0,
  hurtFlash: 0,
  weaponKick: 0
};

let mode = "menu";
let enemies = [];
let particles = [];
let floating = [];
let lastTime = performance.now();
let audioContext = null;
let soundEnabled = false;
let shotHeld = false;
let pointerActive = false;
let dragLook = false;
let lastPointerX = 0;
let lastPointerY = 0;
let sceneTick = 1;

for (let y = 0; y < map.length; y += 1) {
  for (let x = 0; x < map[y].length; x += 1) {
    if (map[y][x] === "P") {
      player.x = x + 0.5;
      player.y = y + 0.5;
      map[y][x] = ".";
    }
    if (map[y][x] === "S") {
      spawns.push({ x: x + 0.5, y: y + 0.5 });
      map[y][x] = ".";
    }
  }
}

function cellAt(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  if (iy < 0 || iy >= mapH || ix < 0 || ix >= mapW) return "1";
  return map[iy][ix] || "1";
}

function isWall(x, y) {
  return cellAt(x, y) !== ".";
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function wrapAngle(angle) {
  while (angle < -Math.PI) angle += Math.PI * 2;
  while (angle > Math.PI) angle -= Math.PI * 2;
  return angle;
}

function distance(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

function lineClear(ax, ay, bx, by) {
  const steps = Math.ceil(distance(ax, ay, bx, by) * 8);
  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    if (isWall(ax + (bx - ax) * t, ay + (by - ay) * t)) return false;
  }
  return true;
}

function tone(freq, duration, gain = 0.08, type = "square") {
  if (!soundEnabled) return;
  audioContext ||= new AudioContext();
  const osc = audioContext.createOscillator();
  const amp = audioContext.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, audioContext.currentTime);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 0.55), audioContext.currentTime + duration);
  amp.gain.setValueAtTime(gain, audioContext.currentTime);
  amp.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + duration);
  osc.connect(amp).connect(audioContext.destination);
  osc.start();
  osc.stop(audioContext.currentTime + duration);
}

function showPanel(title, copy, buttonText = "开始") {
  panelTitle.textContent = title;
  panelCopy.textContent = copy;
  startButton.textContent = buttonText;
  panel.classList.remove("hidden");
}

function hidePanel() {
  panel.classList.add("hidden");
}

function resetGame() {
  player.x = 1.5;
  player.y = 1.5;
  player.dir = 0;
  player.pitch = 0;
  player.lookX = 0;
  player.lookY = 0;
  player.hp = 100;
  player.score = 0;
  player.wave = 1;
  player.clip = CLIP_SIZE;
  player.reserve = STARTING_AMMO;
  player.cooldown = 0;
  player.reload = 0;
  player.hurtFlash = 0;
  player.weaponKick = 0;
  particles = [];
  floating = [];
  spawnWave();
  mode = "playing";
  hidePanel();
}

function spawnWave() {
  enemies = [];
  const count = Math.min(4 + player.wave * 2, 18);
  const eliteEvery = player.wave >= 3 ? 4 : 99;
  for (let i = 0; i < count; i += 1) {
    const spot = spawns[(i + player.wave) % spawns.length];
    const jitter = ((i % 3) - 1) * 0.18;
    const elite = i % eliteEvery === eliteEvery - 1;
    enemies.push({
      x: spot.x + jitter,
      y: spot.y - jitter,
      hp: elite ? 80 + player.wave * 8 : 42 + player.wave * 5,
      maxHp: elite ? 80 + player.wave * 8 : 42 + player.wave * 5,
      speed: elite ? 0.72 : 0.55 + player.wave * 0.025,
      cooldown: 0.8 + i * 0.08,
      hit: 0,
      elite
    });
  }
}

function startOrResume() {
  if (mode === "gameover" || mode === "victory" || mode === "menu") {
    resetGame();
  } else {
    mode = "playing";
    hidePanel();
  }
  requestPointer();
}

function requestPointer() {
  if (!matchMedia("(hover: none), (pointer: coarse)").matches && document.pointerLockElement !== canvas) {
    try {
      const lockRequest = canvas.requestPointerLock?.();
      if (lockRequest?.catch) lockRequest.catch(() => {});
    } catch {
      pointerActive = false;
    }
  }
}

function shoot() {
  if (mode !== "playing" || player.cooldown > 0 || player.reload > 0) return;
  if (player.clip <= 0) {
    reload();
    tone(120, 0.08, 0.04);
    return;
  }

  player.clip -= 1;
  player.cooldown = 0.18;
  player.weaponKick = 1;
  tone(210, 0.07, 0.12);
  makeMuzzle();

  let best = null;
  let bestScore = Infinity;
  for (const enemy of enemies) {
    const dx = enemy.x - player.x;
    const dy = enemy.y - player.y;
    const dist = Math.hypot(dx, dy);
    const angle = wrapAngle(Math.atan2(dy, dx) - player.dir);
    const spread = Math.abs(angle);
    const projected = projectWorld(enemy.x, enemy.y, 0.85);
    const verticalAim = projected ? Math.abs((projected.y + projected.size * 0.38) - HEIGHT / 2) / HEIGHT : 1;
    if (spread < 0.055 + 0.02 / Math.max(1, dist) && verticalAim < 0.18 && lineClear(player.x, player.y, enemy.x, enemy.y)) {
      const score = spread * 16 + verticalAim * 8 + dist * 0.05;
      if (score < bestScore) {
        best = enemy;
        bestScore = score;
      }
    }
  }

  if (best) {
    const damage = 36 + Math.round(Math.random() * 12);
    best.hp -= damage;
    best.hit = 0.14;
    player.score += 15;
    hitMarker.classList.add("active");
    window.setTimeout(() => hitMarker.classList.remove("active"), 80);
    floating.push({ x: best.x, y: best.y, text: String(damage), life: 0.55 });
    splatter(best.x, best.y, best.elite ? palette.enemyElite : palette.enemy);
    tone(best.hp <= 0 ? 440 : 320, 0.08, 0.08);

    if (best.hp <= 0) {
      player.score += best.elite ? 180 : 100;
      enemies = enemies.filter((enemy) => enemy !== best);
      splatter(best.x, best.y, "#f0c25a");
    }
  }
}

function reload() {
  if (mode !== "playing" || player.reload > 0 || player.clip === CLIP_SIZE || player.reserve <= 0) return;
  player.reload = 0.82;
  tone(160, 0.05, 0.04);
}

function finishReload() {
  const need = CLIP_SIZE - player.clip;
  const taken = Math.min(need, player.reserve);
  player.clip += taken;
  player.reserve -= taken;
  tone(240, 0.05, 0.04);
}

function makeMuzzle() {
  for (let i = 0; i < 12; i += 1) {
    particles.push({
      x: player.x + Math.cos(player.dir) * 0.48,
      y: player.y + Math.sin(player.dir) * 0.48,
      vx: Math.cos(player.dir + (Math.random() - 0.5) * 0.42) * (1.5 + Math.random() * 1.5),
      vy: Math.sin(player.dir + (Math.random() - 0.5) * 0.42) * (1.5 + Math.random() * 1.5),
      life: 0.12 + Math.random() * 0.08,
      color: palette.muzzle
    });
  }
}

function splatter(x, y, color) {
  for (let i = 0; i < 16; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 0.4 + Math.random() * 1.3;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0.28 + Math.random() * 0.25,
      color
    });
  }
}

function movePlayer(dx, dy) {
  const nextX = player.x + dx;
  const nextY = player.y + dy;
  if (!isWall(nextX + Math.sign(dx) * PLAYER_RADIUS, player.y) && !isWall(nextX, player.y - PLAYER_RADIUS) && !isWall(nextX, player.y + PLAYER_RADIUS)) {
    player.x = nextX;
  }
  if (!isWall(player.x, nextY + Math.sign(dy) * PLAYER_RADIUS) && !isWall(player.x - PLAYER_RADIUS, nextY) && !isWall(player.x + PLAYER_RADIUS, nextY)) {
    player.y = nextY;
  }
}

function moveEnemy(enemy, dx, dy) {
  const radius = enemy.elite ? 0.26 : 0.22;
  const nextX = enemy.x + dx;
  const nextY = enemy.y + dy;

  const canMoveX =
    !isWall(nextX + Math.sign(dx || 1) * radius, enemy.y) &&
    !isWall(nextX, enemy.y - radius) &&
    !isWall(nextX, enemy.y + radius);
  const canMoveY =
    !isWall(enemy.x, nextY + Math.sign(dy || 1) * radius) &&
    !isWall(enemy.x - radius, nextY) &&
    !isWall(enemy.x + radius, nextY);

  if (canMoveX) enemy.x = nextX;
  if (canMoveY) enemy.y = nextY;
  return canMoveX || canMoveY;
}

function update(dt) {
  if (mode !== "playing") return;

  player.cooldown = Math.max(0, player.cooldown - dt);
  player.hurtFlash = Math.max(0, player.hurtFlash - dt);
  player.weaponKick = Math.max(0, player.weaponKick - dt * 8);
  player.lookX *= Math.pow(0.0008, dt);
  player.lookY *= Math.pow(0.0008, dt);

  if (player.reload > 0) {
    player.reload -= dt;
    if (player.reload <= 0) finishReload();
  }

  let forward = 0;
  let strafe = 0;
  if (keys.has("KeyW") || keys.has("ArrowUp")) forward += 1;
  if (keys.has("KeyS") || keys.has("ArrowDown")) forward -= 1;
  if (keys.has("KeyA") || keys.has("ArrowLeft")) strafe -= 1;
  if (keys.has("KeyD") || keys.has("ArrowRight")) strafe += 1;
  forward += -touchMove.y;
  strafe += touchMove.x;

  const moving = Math.hypot(forward, strafe);
  if (moving > 0) {
    forward /= Math.max(1, moving);
    strafe /= Math.max(1, moving);
    const sprint = keys.has("ShiftLeft") || keys.has("ShiftRight");
    const speed = (sprint ? 3.45 : 2.65) * dt;
    const cos = Math.cos(player.dir);
    const sin = Math.sin(player.dir);
    movePlayer((cos * forward - sin * strafe) * speed, (sin * forward + cos * strafe) * speed);
  }

  if (keys.has("KeyQ")) player.dir -= 1.7 * dt;
  if (keys.has("KeyE")) player.dir += 1.7 * dt;
  if (shotHeld) shoot();

  for (const enemy of enemies) {
    enemy.hit = Math.max(0, enemy.hit - dt);
    enemy.cooldown = Math.max(0, enemy.cooldown - dt);
    const dx = player.x - enemy.x;
    const dy = player.y - enemy.y;
    const dist = Math.hypot(dx, dy);
    const canSee = dist < 8.5 && lineClear(enemy.x, enemy.y, player.x, player.y);
    if (dist > 0.92 && dist < MAX_DEPTH + 8) {
      const speed = enemy.speed * (canSee ? 1.1 : 0.82) * dt;
      const dirX = dx / Math.max(0.001, dist);
      const dirY = dy / Math.max(0.001, dist);

      let moved = moveEnemy(enemy, dirX * speed, dirY * speed);
      if (!moved) {
        const sideStep = speed * 0.85;
        moved = moveEnemy(enemy, -dirY * sideStep, dirX * sideStep);
      }
      if (!moved) {
        moveEnemy(enemy, dirY * speed * 0.7, -dirX * speed * 0.7);
      }
    }

    if (dist < 1.15 && enemy.cooldown <= 0) {
      enemy.cooldown = enemy.elite ? 0.65 : 0.9;
      player.hp = Math.max(0, player.hp - (enemy.elite ? 18 : 12));
      player.hurtFlash = 0.2;
      damageVignette.classList.add("active");
      window.setTimeout(() => damageVignette.classList.remove("active"), 150);
      tone(80, 0.12, 0.08, "sawtooth");
      if (player.hp <= 0) {
        mode = "gameover";
      showPanel("誓约失败", `获得 ${player.score} 分，遗迹仍被暗影占据。`, "重来");
      }
    }
  }

  for (const particle of particles) {
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.vx *= 0.86;
    particle.vy *= 0.86;
    particle.life -= dt;
  }
  particles = particles.filter((particle) => particle.life > 0 && !isWall(particle.x, particle.y));

  for (const item of floating) item.life -= dt;
  floating = floating.filter((item) => item.life > 0);

  if (enemies.length === 0) {
    if (player.wave >= 6) {
      mode = "victory";
      showPanel("遗迹净化", `最终得分 ${player.score}，风与光重新回到庭院。`, "再来");
    } else {
      player.wave += 1;
      player.reserve += 8 + player.wave * 3;
      player.hp = Math.min(100, player.hp + 16);
      spawnWave();
      tone(620, 0.18, 0.08);
    }
  }
}

function shadeColor(hex, factor) {
  const color = hex.slice(1);
  const r = clamp(Math.round(parseInt(color.slice(0, 2), 16) * factor), 0, 255);
  const g = clamp(Math.round(parseInt(color.slice(2, 4), 16) * factor), 0, 255);
  const b = clamp(Math.round(parseInt(color.slice(4, 6), 16) * factor), 0, 255);
  return `rgb(${r}, ${g}, ${b})`;
}

function castRay(angle) {
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  let depth = 0.02;
  let hit = "1";
  let hitX = player.x;
  let hitY = player.y;
  let side = 0;

  while (depth < MAX_DEPTH) {
    hitX = player.x + cos * depth;
    hitY = player.y + sin * depth;
    hit = cellAt(hitX, hitY);
    if (hit !== ".") {
      const fx = Math.abs(hitX - Math.floor(hitX) - 0.5);
      const fy = Math.abs(hitY - Math.floor(hitY) - 0.5);
      side = fx > fy ? 1 : 0;
      break;
    }
    depth += 0.025;
  }

  return { depth, hit, side, hitX, hitY };
}

function drawBackground() {
  const horizon = HEIGHT / 2 + player.pitch;
  const sky = ctx.createLinearGradient(0, 0, 0, Math.max(1, horizon + 70));
  sky.addColorStop(0, palette.skyTop);
  sky.addColorStop(0.34, "#b9ddf0");
  sky.addColorStop(0.64, palette.skyMid);
  sky.addColorStop(1, palette.skyBottom);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WIDTH, Math.max(0, horizon + 70));

  const sun = ctx.createRadialGradient(WIDTH * 0.76, HEIGHT * 0.17, 2, WIDTH * 0.76, HEIGHT * 0.17, 118);
  sun.addColorStop(0, "rgba(255, 252, 223, 0.86)");
  sun.addColorStop(0.3, "rgba(255, 220, 145, 0.38)");
  sun.addColorStop(1, "rgba(255, 220, 145, 0)");
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, WIDTH, Math.max(0, horizon));

  for (let i = 0; i < 8; i += 1) {
    const x = ((i * 173 + sceneTick * 0.42) % (WIDTH + 180)) - 90;
    const y = 42 + (i % 4) * 28;
    const cloud = ctx.createRadialGradient(x, y, 6, x, y, 96);
    cloud.addColorStop(0, "rgba(255, 255, 255, 0.36)");
    cloud.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = cloud;
    ctx.beginPath();
    ctx.ellipse(x, y, 86 + (i % 2) * 26, 19 + (i % 3) * 4, 0, 0, Math.PI * 2);
    ctx.ellipse(x + 42, y + 5, 60, 15, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let layer = 0; layer < 3; layer += 1) {
    const yBase = horizon - 48 + layer * 28;
    ctx.fillStyle = [
      "rgba(91, 122, 122, 0.38)",
      "rgba(78, 113, 93, 0.48)",
      "rgba(57, 92, 72, 0.55)"
    ][layer];
    ctx.beginPath();
    ctx.moveTo(0, yBase + 42);
    for (let x = -80; x <= WIDTH + 100; x += 96) {
      const peak = yBase - 58 - Math.sin((x + layer * 47) * 0.02) * 20;
      ctx.lineTo(x + 48, peak);
      ctx.lineTo(x + 118, yBase + 32);
    }
    ctx.lineTo(WIDTH, horizon + 40);
    ctx.lineTo(0, horizon + 40);
    ctx.closePath();
    ctx.fill();
  }

  const floor = ctx.createLinearGradient(0, horizon, 0, HEIGHT);
  floor.addColorStop(0, palette.floorFar);
  floor.addColorStop(0.42, "#6e9a66");
  floor.addColorStop(0.72, "#496f53");
  floor.addColorStop(1, palette.floorNear);
  ctx.fillStyle = floor;
  ctx.fillRect(0, horizon, WIDTH, HEIGHT - horizon);

  ctx.strokeStyle = "rgba(255, 244, 210, 0.12)";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 22; i += 1) {
    const y = horizon + 28 + i * i * 1.35;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.quadraticCurveTo(WIDTH * 0.5, y + Math.sin(i * 0.7 + sceneTick * 0.05) * 9, WIDTH, y - 5);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(23, 56, 39, 0.22)";
  for (let i = 0; i < 48; i += 1) {
    const x = (i * 61 + sceneTick * 3) % WIDTH;
    const y = horizon + 72 + ((i * 37) % Math.max(1, HEIGHT - horizon - 72));
    const blade = 4 + (i % 5);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + 3, y - blade, x + 7, y - blade * 1.6);
    ctx.stroke();
  }
}

function drawWalls() {
  const horizon = HEIGHT / 2 + player.pitch;
  for (let x = 0; x < WIDTH; x += 1) {
    const rayAngle = player.dir - FOV / 2 + (x / WIDTH) * FOV;
    const ray = castRay(rayAngle);
    const corrected = ray.depth * Math.cos(rayAngle - player.dir);
    rays[x] = corrected;
    const wallHeight = Math.min(HEIGHT * 1.5, HEIGHT / Math.max(0.08, corrected));
    const wallTop = Math.floor(horizon - wallHeight / 2);
    const wallBottom = Math.floor(horizon + wallHeight / 2);
    const wallIndex = Math.abs(ray.hit.charCodeAt(0) || 1) % palette.wall.length;
    const fog = clamp(1.15 - corrected / MAX_DEPTH, 0.22, 1);
    const colorBase = ray.side ? palette.wallDark[wallIndex] : palette.wall[wallIndex];
    const grain = 0.88 + Math.sin(ray.hitX * 12.7 + ray.hitY * 8.3 + x * 0.017) * 0.07;
    const highlight = 0.08 + Math.max(0, Math.sin(ray.hitX * 4.1 + ray.hitY * 6.7)) * 0.12;
    const wallGlow = ctx.createLinearGradient(0, wallTop, 0, wallBottom);
    wallGlow.addColorStop(0, shadeColor(palette.wallTrim, fog * (1.02 + highlight)));
    wallGlow.addColorStop(0.26, shadeColor(colorBase, fog * 1.08 * grain));
    wallGlow.addColorStop(0.72, shadeColor(colorBase, fog * 0.82 * grain));
    wallGlow.addColorStop(1, shadeColor(palette.wallDark[wallIndex], fog * 0.68));
    ctx.fillStyle = wallGlow;
    ctx.fillRect(x, wallTop, 1, wallBottom - wallTop);

    if (x % 9 === 0) {
      ctx.fillStyle = `rgba(255, 246, 218, ${0.075 * fog})`;
      ctx.fillRect(x, wallTop, 1, wallBottom - wallTop);
    }

    if (x % 23 === 0) {
      const crackTop = wallTop + Math.abs(Math.sin(ray.hitX * 5.4)) * wallHeight * 0.25;
      ctx.fillStyle = `rgba(27, 31, 33, ${0.18 + corrected / MAX_DEPTH * 0.14})`;
      ctx.fillRect(x, crackTop, 1, Math.max(8, wallHeight * 0.42));
    }

    if (x % 37 === 0 && corrected < 9) {
      ctx.fillStyle = `rgba(72, 116, 72, ${0.2 * fog})`;
      ctx.fillRect(x, wallTop + wallHeight * 0.12, 1, wallHeight * 0.32);
    }
  }
}

function projectWorld(x, y, height = 1) {
  const horizon = HEIGHT / 2 + player.pitch;
  const dx = x - player.x;
  const dy = y - player.y;
  const dist = Math.hypot(dx, dy);
  const angle = wrapAngle(Math.atan2(dy, dx) - player.dir);
  if (Math.abs(angle) > FOV * 0.78 || dist < 0.08) return null;
  const screenX = WIDTH / 2 + Math.tan(angle) * (WIDTH / 2) / Math.tan(FOV / 2);
  const rawSize = (HEIGHT / dist) * height;
  const size = clamp(rawSize, 10, 132);
  const footY = clamp(horizon + size * 0.52, horizon + 4, HEIGHT - 34);
  return { x: screenX, y: footY - size, footY, size, dist, angle };
}

function drawSprites() {
  const sprites = [
    ...particles.map((particle) => ({ ...particle, kind: "particle" })),
    ...enemies.map((enemy) => ({ ...enemy, kind: "enemy" })),
    ...floating.map((item) => ({ ...item, kind: "text" }))
  ].sort((a, b) => distance(player.x, player.y, b.x, b.y) - distance(player.x, player.y, a.x, a.y));

  for (const sprite of sprites) {
    const projected = projectWorld(sprite.x, sprite.y, sprite.kind === "enemy" ? 0.85 : 0.18);
    if (!projected) continue;
    const column = clamp(Math.floor(projected.x), 0, WIDTH - 1);
    if (projected.dist > rays[column] + 0.2) continue;

    if (sprite.kind === "enemy") {
      drawEnemy(sprite, projected);
    } else if (sprite.kind === "particle") {
      const size = clamp(projected.size, 1.5, 10);
      const glow = ctx.createRadialGradient(projected.x, projected.y, 1, projected.x, projected.y, size * 1.6);
      glow.addColorStop(0, sprite.color);
      glow.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(projected.x, projected.y, size * 1.6, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = "#fff1b6";
      ctx.font = "bold 14px ui-serif, Georgia, serif";
      ctx.shadowColor = "rgba(65, 33, 12, 0.75)";
      ctx.shadowBlur = 5;
      ctx.fillText(sprite.text, Math.floor(projected.x - 8), Math.floor(projected.y - 16 - (0.55 - sprite.life) * 28));
      ctx.shadowBlur = 0;
    }
  }
}

function roundRect(x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawEnemy(enemy, projected) {
  const size = clamp(projected.size, 24, 132);
  const x = Math.floor(projected.x - size / 2);
  const y = Math.floor(projected.footY - size);
  const color = enemy.hit > 0 ? "#fff0bb" : enemy.elite ? palette.enemyElite : palette.enemy;
  const dark = enemy.elite ? "#6f522a" : palette.enemyDark;
  const accent = enemy.elite ? "#fff0a8" : "#d9eef3";
  const skin = enemy.hit > 0 ? "#fff6cf" : enemy.elite ? "#f0cf91" : "#d5b39c";
  const armor = enemy.elite ? "#7a6643" : "#2c3240";

  ctx.fillStyle = "rgba(25, 28, 33, 0.34)";
  ctx.beginPath();
  ctx.ellipse(projected.x, projected.footY + size * 0.04, size * 0.36, Math.max(4, size * 0.075), 0, 0, Math.PI * 2);
  ctx.fill();

  const aura = ctx.createRadialGradient(projected.x, y + size * 0.42, 2, projected.x, y + size * 0.42, size * 0.72);
  aura.addColorStop(0, enemy.elite ? "rgba(242, 200, 103, 0.28)" : "rgba(143, 211, 220, 0.2)");
  aura.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = aura;
  ctx.fillRect(x - size * 0.25, y - size * 0.12, size * 1.5, size * 1.2);

  const cloak = ctx.createLinearGradient(x, y + size * 0.26, x, y + size);
  cloak.addColorStop(0, color);
  cloak.addColorStop(0.46, shadeColor(color, 0.78));
  cloak.addColorStop(1, dark);
  ctx.fillStyle = cloak;
  ctx.beginPath();
  ctx.moveTo(x + size * 0.28, y + size * 0.35);
  ctx.quadraticCurveTo(x + size * 0.18, y + size * 0.62, x + size * 0.22, y + size * 0.94);
  ctx.quadraticCurveTo(x + size * 0.5, y + size * 1.06, x + size * 0.78, y + size * 0.94);
  ctx.quadraticCurveTo(x + size * 0.82, y + size * 0.62, x + size * 0.72, y + size * 0.35);
  ctx.quadraticCurveTo(x + size * 0.5, y + size * 0.25, x + size * 0.28, y + size * 0.35);
  ctx.fill();

  ctx.strokeStyle = "rgba(255, 244, 210, 0.28)";
  ctx.lineWidth = Math.max(1, size * 0.012);
  ctx.beginPath();
  ctx.moveTo(x + size * 0.36, y + size * 0.39);
  ctx.quadraticCurveTo(x + size * 0.46, y + size * 0.65, x + size * 0.42, y + size * 0.93);
  ctx.moveTo(x + size * 0.64, y + size * 0.39);
  ctx.quadraticCurveTo(x + size * 0.54, y + size * 0.65, x + size * 0.58, y + size * 0.93);
  ctx.stroke();

  const breastplate = ctx.createLinearGradient(x + size * 0.34, y + size * 0.34, x + size * 0.66, y + size * 0.68);
  breastplate.addColorStop(0, "#d7dee4");
  breastplate.addColorStop(0.35, armor);
  breastplate.addColorStop(1, "#11151d");
  ctx.fillStyle = breastplate;
  roundRect(x + size * 0.34, y + size * 0.38, size * 0.32, size * 0.25, size * 0.07);
  ctx.fill();

  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(1, size * 0.02);
  ctx.beginPath();
  ctx.moveTo(x + size * 0.37, y + size * 0.47);
  ctx.lineTo(x + size * 0.5, y + size * 0.61);
  ctx.lineTo(x + size * 0.63, y + size * 0.47);
  ctx.stroke();

  ctx.strokeStyle = shadeColor(dark, 0.9);
  ctx.lineWidth = Math.max(2, size * 0.07);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x + size * 0.32, y + size * 0.48);
  ctx.quadraticCurveTo(x + size * 0.16, y + size * 0.56, x + size * 0.17, y + size * 0.72);
  ctx.moveTo(x + size * 0.68, y + size * 0.48);
  ctx.quadraticCurveTo(x + size * 0.84, y + size * 0.56, x + size * 0.83, y + size * 0.72);
  ctx.stroke();
  ctx.lineCap = "butt";

  ctx.strokeStyle = "#171019";
  ctx.lineWidth = Math.max(2, size * 0.085);
  ctx.beginPath();
  ctx.moveTo(x + size * 0.4, y + size * 0.78);
  ctx.lineTo(x + size * 0.35, y + size * 0.98);
  ctx.moveTo(x + size * 0.6, y + size * 0.78);
  ctx.lineTo(x + size * 0.65, y + size * 0.98);
  ctx.stroke();

  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.ellipse(x + size * 0.5, y + size * 0.25, size * 0.19, size * 0.22, 0, 0, Math.PI * 2);
  ctx.fill();

  const hair = ctx.createLinearGradient(x, y, x, y + size * 0.44);
  hair.addColorStop(0, enemy.elite ? "#f1d680" : "#24323a");
  hair.addColorStop(1, enemy.elite ? "#8a6536" : "#12161c");
  ctx.fillStyle = hair;
  ctx.beginPath();
  ctx.moveTo(x + size * 0.29, y + size * 0.22);
  ctx.quadraticCurveTo(x + size * 0.5, y - size * 0.03, x + size * 0.71, y + size * 0.22);
  ctx.quadraticCurveTo(x + size * 0.67, y + size * 0.38, x + size * 0.58, y + size * 0.42);
  ctx.quadraticCurveTo(x + size * 0.5, y + size * 0.33, x + size * 0.42, y + size * 0.42);
  ctx.quadraticCurveTo(x + size * 0.33, y + size * 0.38, x + size * 0.29, y + size * 0.22);
  ctx.fill();

  ctx.fillStyle = "#151018";
  ctx.beginPath();
  ctx.arc(x + size * 0.43, y + size * 0.25, Math.max(1.8, size * 0.025), 0, Math.PI * 2);
  ctx.arc(x + size * 0.57, y + size * 0.25, Math.max(1.8, size * 0.025), 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(1, size * 0.015);
  ctx.beginPath();
  ctx.moveTo(x + size * 0.35, y + size * 0.18);
  ctx.quadraticCurveTo(x + size * 0.5, y + size * 0.07, x + size * 0.65, y + size * 0.18);
  ctx.stroke();

  const barW = Math.floor(size * 0.52);
  const barX = x + Math.floor(size * 0.24);
  const barY = Math.max(8, y - Math.floor(size * 0.09));
  ctx.fillStyle = "rgba(33, 28, 23, 0.72)";
  roundRect(barX - 2, barY - 2, barW + 4, 6, 3);
  ctx.fill();
  ctx.fillStyle = enemy.elite ? palette.amber : palette.mint;
  roundRect(barX, barY, Math.max(2, Math.floor(barW * clamp(enemy.hp / enemy.maxHp, 0, 1))), 2, 1);
  ctx.fill();
}

function drawWeapon() {
  ctx.save();
  ctx.translate(WIDTH / 2, HEIGHT);
  ctx.scale(1.42, 1.42);
  ctx.translate(-WIDTH / 2, -HEIGHT);

  const kick = player.weaponKick * 10;
  const swayX = clamp(player.lookX * 0.55, -24, 24);
  const swayY = clamp(player.lookY * 0.55 + player.pitch * 0.18, -18, 22);
  const baseX = WIDTH / 2 - 82 + kick + swayX;
  const baseY = HEIGHT - 118 + kick + swayY;

  const slideMetal = ctx.createLinearGradient(baseX, baseY + 8, baseX + 176, baseY + 52);
  slideMetal.addColorStop(0, "#9aa3af");
  slideMetal.addColorStop(0.18, "#e4ebf1");
  slideMetal.addColorStop(0.45, "#828d98");
  slideMetal.addColorStop(0.82, "#2f3744");
  slideMetal.addColorStop(1, "#161c26");

  const frameMetal = ctx.createLinearGradient(baseX + 34, baseY + 34, baseX + 130, baseY + 122);
  frameMetal.addColorStop(0, "#343f4d");
  frameMetal.addColorStop(0.5, "#1c222d");
  frameMetal.addColorStop(1, "#0e1218");

  const gripBlend = ctx.createLinearGradient(baseX + 82, baseY + 70, baseX + 118, baseY + 152);
  gripBlend.addColorStop(0, "#6d4e35");
  gripBlend.addColorStop(0.32, "#4b3422");
  gripBlend.addColorStop(1, "#23170f");

  ctx.fillStyle = "rgba(0, 0, 0, 0.34)";
  ctx.beginPath();
  ctx.ellipse(WIDTH / 2 + 36, HEIGHT - 18, 120, 22, -0.06, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = slideMetal;
  roundRect(baseX + 24, baseY + 18, 154, 26, 8);
  ctx.fill();
  ctx.fillStyle = "#121820";
  roundRect(baseX + 152, baseY + 20, 26, 22, 5);
  ctx.fill();
  ctx.fillStyle = "rgba(255, 255, 255, 0.32)";
  roundRect(baseX + 48, baseY + 23, 76, 4, 2);
  ctx.fill();
  ctx.fillStyle = frameMetal;
  roundRect(baseX + 60, baseY + 42, 96, 28, 10);
  ctx.fill();

  ctx.fillStyle = "#0b0f14";
  roundRect(baseX + 74, baseY + 64, 22, 34, 8);
  ctx.fill();

  ctx.strokeStyle = "rgba(15, 20, 27, 0.92)";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(baseX + 118, baseY + 58);
  ctx.lineTo(baseX + 132, baseY + 88);
  ctx.lineTo(baseX + 122, baseY + 134);
  ctx.stroke();

  ctx.fillStyle = gripBlend;
  ctx.beginPath();
  ctx.moveTo(baseX + 102, baseY + 68);
  ctx.lineTo(baseX + 138, baseY + 72);
  ctx.lineTo(baseX + 128, baseY + 148);
  ctx.lineTo(baseX + 92, baseY + 138);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "rgba(214, 184, 134, 0.22)";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 6; i += 1) {
    ctx.beginPath();
    ctx.moveTo(baseX + 99 + i * 5, baseY + 82);
    ctx.lineTo(baseX + 90 + i * 5, baseY + 132);
    ctx.stroke();
  }

  ctx.fillStyle = "#11161e";
  ctx.beginPath();
  ctx.arc(baseX + 95, baseY + 83, 12, Math.PI * 0.1, Math.PI * 1.06);
  ctx.strokeStyle = "#0f141b";
  ctx.lineWidth = 5;
  ctx.stroke();

  ctx.fillStyle = "#cdd7e1";
  roundRect(baseX + 158, baseY + 26, 12, 7, 3);
  ctx.fill();

  ctx.fillStyle = "#2b313a";
  roundRect(baseX + 88, baseY + 47, 34, 10, 4);
  ctx.fill();
  ctx.fillStyle = "#0d1217";
  roundRect(baseX + 105, baseY + 10, 14, 12, 3);
  ctx.fill();
  roundRect(baseX + 43, baseY + 14, 10, 8, 3);
  ctx.fill();

  if (player.cooldown > 0.11) {
    const flash = ctx.createRadialGradient(baseX + 182, baseY + 32, 2, baseX + 182, baseY + 32, 40);
    flash.addColorStop(0, "#ffffff");
    flash.addColorStop(0.34, palette.muzzle);
    flash.addColorStop(1, "rgba(255, 120, 60, 0)");
    ctx.fillStyle = flash;
    ctx.beginPath();
    ctx.arc(baseX + 182, baseY + 32, 40, 0, Math.PI * 2);
    ctx.fill();
  }

  if (player.reload > 0) {
    const progress = 1 - player.reload / 0.82;
    ctx.fillStyle = "rgba(20, 23, 34, 0.72)";
    roundRect(WIDTH / 2 - 58, HEIGHT - 112, 116, 10, 5);
    ctx.fill();
    ctx.fillStyle = palette.mint;
    roundRect(WIDTH / 2 - 56, HEIGHT - 110, Math.floor(112 * progress), 6, 3);
    ctx.fill();
  }

  ctx.restore();
}

function drawMiniMap() {
  const cx = 96;
  const cy = HEIGHT - 92;
  const radius = 70;
  const glass = ctx.createRadialGradient(cx - 12, cy - 16, 4, cx, cy, radius);
  glass.addColorStop(0, "rgba(255, 248, 219, 0.32)");
  glass.addColorStop(0.48, "rgba(38, 54, 63, 0.42)");
  glass.addColorStop(1, "rgba(12, 18, 27, 0.68)");
  ctx.fillStyle = glass;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 226, 154, 0.45)";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius - 4, 0, Math.PI * 2);
  ctx.clip();

  const range = 7.5;
  ctx.strokeStyle = "rgba(255, 248, 219, 0.08)";
  ctx.lineWidth = 1;
  for (let r = 16; r < radius; r += 16) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(127, 225, 223, 0.18)";
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 4) {
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
    ctx.stroke();
  }

  ctx.fillStyle = "rgba(127, 225, 223, 0.3)";
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, radius, player.dir - 0.35, player.dir + 0.35);
  ctx.closePath();
  ctx.fill();

  for (const enemy of enemies) {
    const dx = enemy.x - player.x;
    const dy = enemy.y - player.y;
    const dist = Math.hypot(dx, dy);
    if (dist > range) continue;
    const px = cx + (dx / range) * radius;
    const py = cy + (dy / range) * radius;
    ctx.fillStyle = enemy.elite ? palette.amber : palette.enemy;
    ctx.beginPath();
    ctx.arc(px, py, enemy.elite ? 3.5 : 2.6, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = palette.mint;
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(player.dir) * 9, cy + Math.sin(player.dir) * 9);
  ctx.lineTo(cx + Math.cos(player.dir + 2.35) * 6, cy + Math.sin(player.dir + 2.35) * 6);
  ctx.lineTo(cx + Math.cos(player.dir - 2.35) * 6, cy + Math.sin(player.dir - 2.35) * 6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function render() {
  sceneTick = (sceneTick + 1) % 64;
  drawBackground();
  drawWalls();
  drawSprites();
  drawWeapon();
  drawMiniMap();

  const vignette = ctx.createRadialGradient(WIDTH * 0.5, HEIGHT * 0.52, HEIGHT * 0.12, WIDTH * 0.5, HEIGHT * 0.52, HEIGHT * 0.78);
  vignette.addColorStop(0, "rgba(255, 255, 255, 0)");
  vignette.addColorStop(0.72, "rgba(38, 44, 54, 0.08)");
  vignette.addColorStop(1, "rgba(13, 18, 26, 0.34)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  if (mode !== "playing") {
    ctx.fillStyle = "rgba(21, 25, 34, 0.26)";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }
}

function updateHud() {
  healthText.textContent = String(Math.ceil(player.hp));
  healthFill.style.width = `${clamp(player.hp, 0, 100)}%`;
  waveText.textContent = `WAVE ${player.wave}`;
  scoreText.textContent = String(player.score);
  ammoText.textContent = player.reload > 0 ? "RELOAD" : `${player.clip} / ${player.reserve}`;
}

function snapshotState() {
  return {
    mode,
    player: {
      x: player.x,
      y: player.y,
      dir: player.dir,
      hp: player.hp,
      score: player.score,
      wave: player.wave,
      clip: player.clip,
      reserve: player.reserve
    },
    enemies: enemies.map((enemy) => ({
      x: enemy.x,
      y: enemy.y,
      hp: enemy.hp,
      maxHp: enemy.maxHp,
      elite: enemy.elite
    }))
  };
}

function runSelfTest() {
  const previousSound = soundEnabled;
  soundEnabled = false;
  keys.clear();
  shotHeld = false;
  dragLook = false;
  resetGame();

  mode = "playing";
  player.x = 1.5;
  player.y = 1.5;
  player.dir = 0;
  player.pitch = 0;
  player.hp = 100;
  player.clip = CLIP_SIZE;
  player.reserve = STARTING_AMMO;
  player.cooldown = 0;
  player.reload = 0;
  enemies = [
    {
      x: 4.35,
      y: 1.5,
      hp: 120,
      maxHp: 120,
      speed: 0.7,
      cooldown: 10,
      hit: 0,
      elite: false
    }
  ];

  const startX = player.x;
  const startY = player.y;
  keys.add("KeyW");
  update(0.28);
  keys.delete("KeyW");
  const playerMoved = distance(startX, startY, player.x, player.y) > 0.2;

  const target = enemies[0];
  const hpBeforeShot = target.hp;
  player.dir = Math.atan2(target.y - player.y, target.x - player.x);
  player.cooldown = 0;
  shoot();
  const shotDamagedEnemy = target.hp < hpBeforeShot;

  const distanceBeforeChase = distance(player.x, player.y, target.x, target.y);
  target.cooldown = 10;
  update(0.9);
  const distanceAfterChase = distance(player.x, player.y, target.x, target.y);
  const enemyMoved = distanceAfterChase < distanceBeforeChase - 0.12;

  target.x = player.x + 0.78;
  target.y = player.y;
  target.cooldown = 0;
  player.hp = 100;
  update(0.12);
  const enemyAttackedPlayer = player.hp < 100;

  const checks = {
    playerMoved,
    shotDamagedEnemy,
    enemyMoved,
    enemyAttackedPlayer
  };
  const passed = Object.values(checks).every(Boolean);
  const result = {
    passed,
    checks,
    state: snapshotState()
  };

  window.__fpsSelfTest = result;
  if (passed) {
    console.info("[selftest] PASS", result);
  } else {
    console.error("[selftest] FAIL", result);
  }

  soundEnabled = previousSound;
  return result;
}

function frame(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  update(dt);
  render();
  updateHud();
  requestAnimationFrame(frame);
}

window.addEventListener("keydown", (event) => {
  keys.add(event.code);
  if (event.code === "Space") {
    event.preventDefault();
    shoot();
  }
  if (event.code === "KeyR") reload();
  if (event.code === "Escape" && mode === "playing") {
    mode = "paused";
    showPanel("暂停", `得分 ${player.score}，剩余目标 ${enemies.length}。`, "继续");
  }
});

window.addEventListener("keyup", (event) => {
  keys.delete(event.code);
});

canvas.addEventListener("click", () => {
  if (mode === "playing") {
    requestPointer();
    shoot();
  } else {
    startOrResume();
  }
});

window.addEventListener("mousedown", (event) => {
  if (event.button === 0) {
    shotHeld = true;
    dragLook = true;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
  }
});

window.addEventListener("mouseup", () => {
  shotHeld = false;
  dragLook = false;
});

document.addEventListener("pointerlockchange", () => {
  pointerActive = document.pointerLockElement === canvas;
});

document.addEventListener("mousemove", (event) => {
  if (mode === "playing" && pointerActive) {
    player.dir += event.movementX * 0.0024;
    player.pitch = clamp(player.pitch - event.movementY * 0.28, -96, 96);
    player.lookX += event.movementX;
    player.lookY += event.movementY;
  } else if (mode === "playing" && dragLook) {
    player.dir += (event.clientX - lastPointerX) * 0.0032;
    player.pitch = clamp(player.pitch - (event.clientY - lastPointerY) * 0.34, -96, 96);
    player.lookX += event.clientX - lastPointerX;
    player.lookY += event.clientY - lastPointerY;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
  }
});

startButton.addEventListener("click", startOrResume);

soundButton.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  soundButton.setAttribute("aria-pressed", String(soundEnabled));
  soundButton.textContent = soundEnabled ? "有声" : "声音";
  if (soundEnabled) tone(300, 0.08, 0.05);
});

touchFire.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  shotHeld = true;
  shoot();
});

touchFire.addEventListener("pointerup", () => {
  shotHeld = false;
});

touchFire.addEventListener("pointercancel", () => {
  shotHeld = false;
});

touchReload.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  reload();
});

stickBase.addEventListener("pointerdown", (event) => {
  touchMove.id = event.pointerId;
  stickBase.setPointerCapture(event.pointerId);
  updateStick(event);
});

stickBase.addEventListener("pointermove", (event) => {
  if (event.pointerId === touchMove.id) updateStick(event);
});

function resetStick() {
  touchMove.id = null;
  touchMove.x = 0;
  touchMove.y = 0;
  stickKnob.style.transform = "translate(0, 0)";
}

stickBase.addEventListener("pointerup", resetStick);
stickBase.addEventListener("pointercancel", resetStick);

function updateStick(event) {
  const rect = stickBase.getBoundingClientRect();
  const x = event.clientX - rect.left - rect.width / 2;
  const y = event.clientY - rect.top - rect.height / 2;
  const length = Math.max(1, Math.hypot(x, y));
  const limit = 36;
  const nx = clamp(x / limit, -1, 1);
  const ny = clamp(y / limit, -1, 1);
  const px = (x / length) * Math.min(length, limit);
  const py = (y / length) * Math.min(length, limit);
  touchMove.x = nx;
  touchMove.y = ny;
  player.dir += nx * 0.012;
  stickKnob.style.transform = `translate(${px}px, ${py}px)`;
}

window.addEventListener("blur", () => {
  shotHeld = false;
  dragLook = false;
  keys.clear();
});

window.__fpsDebug = {
  getState: snapshotState,
  resetGame,
  runSelfTest,
  shoot,
  update
};

render();
updateHud();
if (new URLSearchParams(window.location.search).has("selftest")) {
  runSelfTest();
}
requestAnimationFrame(frame);
