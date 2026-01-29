const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.static(path.join(__dirname, 'public')));

// --- Game Constants ---
const WORLD = 4000;
const TICK_RATE = 30;
const FOOD_COUNT = 600;
const BOT_COUNT = 10;
const BASE_SPEED = 3;
const BOOST_SPEED = 6;
const SEG_GAP = 8;

// --- Utils ---
const rand = (a, b) => Math.random() * (b - a) + a;
const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

const COLORS = [
  ['#00ff96','#00cc77'], ['#ff3366','#cc2255'], ['#3388ff','#2266cc'],
  ['#ffaa00','#cc8800'], ['#ff55ff','#cc33cc'], ['#00ccff','#0099cc'],
  ['#ffff44','#cccc22'], ['#ff8844','#cc6622'],
];
const BOT_NAMES = ['Snek','Noodle','Viper','Slimo','Worm','Ziggy','Cobra','Mamba','Python','Asp','Boa','Krait','Adder','Racer','Taipan'];

let nextId = 1;

// --- Game State ---
let snakes = new Map();
let foods = [];
let particles = [];

function createFood(x, y, value) {
  return {
    id: nextId++,
    x: x ?? rand(100, WORLD - 100),
    y: y ?? rand(100, WORLD - 100),
    value: value || 1,
    hue: Math.floor(rand(0, 360)),
  };
}

function createSnake(name, isBot) {
  const id = nextId++;
  const ci = Math.floor(rand(0, COLORS.length));
  const x = rand(200, WORLD - 200);
  const y = rand(200, WORLD - 200);
  const angle = rand(0, Math.PI * 2);
  const segs = [];
  for (let i = 0; i < 10 * SEG_GAP; i++) segs.push({ x, y });

  const snake = {
    id, name, isBot,
    colors: COLORS[ci],
    x, y,
    angle, targetAngle: angle,
    speed: BASE_SPEED,
    length: isBot ? rand(10, 30) : 10,
    score: 0,
    alive: true,
    boosting: false,
    segments: segs,
    // Bot AI
    aiTimer: 0, aiTarget: null,
  };
  if (isBot) snake.score = Math.floor((snake.length - 10) * 10);
  snakes.set(id, snake);
  return snake;
}

function killSnake(snake) {
  snake.alive = false;
  for (let i = 0; i < snake.segments.length; i += SEG_GAP * 2) {
    const s = snake.segments[i];
    foods.push(createFood(s.x + rand(-10, 10), s.y + rand(-10, 10), 3));
  }
}

function snakeRadius(snake) {
  return 8 + Math.min(snake.length * 0.15, 12);
}

// --- Bot AI ---
function botAI(bot) {
  if (!bot.alive) return;
  bot.aiTimer--;
  if (bot.aiTimer > 0) return;
  bot.aiTimer = Math.floor(rand(15, 50));

  // Find nearest food
  let best = null, bestD = Infinity;
  for (const f of foods) {
    const d = dist2(bot, f);
    if (d < bestD && d < 500 * 500) { bestD = d; best = f; }
  }

  // Avoid heads
  for (const [, other] of snakes) {
    if (other === bot || !other.alive) continue;
    const d = dist(bot, other);
    if (d < 150) {
      bot.targetAngle = Math.atan2(bot.y - other.y, bot.x - other.x);
      bot.boosting = d < 80;
      return;
    }
  }
  bot.boosting = false;
  if (best) bot.targetAngle = Math.atan2(best.y - bot.y, best.x - bot.x);
}

// --- Update ---
function updateSnake(snake) {
  if (!snake.alive) return;

  let da = snake.targetAngle - snake.angle;
  while (da > Math.PI) da -= Math.PI * 2;
  while (da < -Math.PI) da += Math.PI * 2;
  snake.angle += da * 0.12;

  const spd = snake.boosting ? BOOST_SPEED : BASE_SPEED;
  snake.x += Math.cos(snake.angle) * spd;
  snake.y += Math.sin(snake.angle) * spd;

  // World bounds push
  const margin = 50;
  if (snake.x < margin || snake.x > WORLD - margin || snake.y < margin || snake.y > WORLD - margin) {
    snake.targetAngle = Math.atan2(WORLD / 2 - snake.y, WORLD / 2 - snake.x);
  }

  snake.segments.unshift({ x: snake.x, y: snake.y });
  const targetLen = Math.floor(snake.length * SEG_GAP);
  while (snake.segments.length > targetLen) snake.segments.pop();

  // Boost cost
  if (snake.boosting && snake.length > 10) {
    if (Math.random() < 0.15) {
      const tail = snake.segments[snake.segments.length - 1];
      foods.push(createFood(tail.x + rand(-5, 5), tail.y + rand(-5, 5), 2));
      snake.length = Math.max(10, snake.length - 0.3);
    }
  }

  // Eat food
  const r = snakeRadius(snake);
  for (let i = foods.length - 1; i >= 0; i--) {
    const f = foods[i];
    if (dist2(snake, f) < (r + 6) ** 2) {
      snake.length += f.value * 0.5;
      snake.score += f.value * 10;
      foods.splice(i, 1);
    }
  }

  // Kill at edge
  if (snake.x < 10 || snake.x > WORLD - 10 || snake.y < 10 || snake.y > WORLD - 10) {
    killSnake(snake);
  }
}

function checkCollisions() {
  const all = [...snakes.values()].filter(s => s.alive);
  for (const snake of all) {
    if (!snake.alive) continue;
    const hr = snakeRadius(snake);
    for (const other of all) {
      if (other === snake || !other.alive) continue;
      const or = snakeRadius(other);
      for (let i = SEG_GAP * 3; i < other.segments.length; i += Math.floor(SEG_GAP / 2)) {
        const s = other.segments[i];
        if (dist2(snake, s) < (hr + or * 0.6) ** 2) {
          killSnake(snake);
          other.score += snake.score;
          other.length += Math.floor(snake.length * 0.3);
          break;
        }
      }
      if (!snake.alive) break;
    }
  }
}

function tick() {
  for (const [, snake] of snakes) {
    if (snake.isBot) botAI(snake);
    updateSnake(snake);
  }
  checkCollisions();

  // Respawn bots
  let botCount = 0;
  for (const [id, snake] of snakes) {
    if (snake.isBot && !snake.alive) { snakes.delete(id); }
    else if (snake.isBot) botCount++;
  }
  while (botCount < BOT_COUNT) { createSnake(BOT_NAMES[Math.floor(rand(0, BOT_NAMES.length))], true); botCount++; }

  // Refill food
  while (foods.length < FOOD_COUNT) foods.push(createFood());

  // Broadcast state
  broadcast();
}

// --- Networking ---
const clients = new Map(); // ws -> snakeId

function broadcast() {
  // Build leaderboard
  const allSnakes = [...snakes.values()].filter(s => s.alive);
  allSnakes.sort((a, b) => b.score - a.score);
  const leaderboard = allSnakes.slice(0, 5).map(s => ({ name: s.name, score: s.score, id: s.id }));

  for (const [ws, snakeId] of clients) {
    if (ws.readyState !== 1) continue;
    const player = snakes.get(snakeId);
    if (!player) continue;

    // Only send nearby snakes (viewport culling)
    const viewR = 1200;
    const nearSnakes = [];
    for (const [, s] of snakes) {
      if (!s.alive) continue;
      if (Math.abs(s.x - player.x) < viewR && Math.abs(s.y - player.y) < viewR) {
        // Downsample segments
        const segs = [];
        for (let i = 0; i < s.segments.length; i += SEG_GAP) {
          segs.push([Math.round(s.segments[i].x), Math.round(s.segments[i].y)]);
        }
        nearSnakes.push({
          id: s.id, name: s.name, colors: s.colors,
          x: Math.round(s.x), y: Math.round(s.y),
          angle: +(s.angle.toFixed(2)),
          length: Math.floor(s.length),
          score: s.score,
          boosting: s.boosting,
          segments: segs,
        });
      }
    }

    // Nearby food
    const nearFood = [];
    for (const f of foods) {
      if (Math.abs(f.x - player.x) < viewR && Math.abs(f.y - player.y) < viewR) {
        nearFood.push({ id: f.id, x: Math.round(f.x), y: Math.round(f.y), value: f.value, hue: f.hue });
      }
    }

    const msg = JSON.stringify({
      type: 'state',
      playerId: snakeId,
      alive: player.alive,
      snakes: nearSnakes,
      foods: nearFood,
      leaderboard,
    });

    try { ws.send(msg); } catch (e) {}
  }
}

wss.on('connection', (ws) => {
  let snakeId = null;

  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data);

      if (msg.type === 'join') {
        const snake = createSnake(msg.name || 'Player', false);
        snakeId = snake.id;
        clients.set(ws, snakeId);
        ws.send(JSON.stringify({ type: 'joined', id: snakeId, world: WORLD }));
      }

      if (msg.type === 'input' && snakeId) {
        const snake = snakes.get(snakeId);
        if (snake && snake.alive) {
          snake.targetAngle = msg.angle;
          snake.boosting = msg.boosting;
        }
      }

      if (msg.type === 'respawn' && snakeId) {
        // Remove old
        snakes.delete(snakeId);
        const snake = createSnake(msg.name || 'Player', false);
        snakeId = snake.id;
        clients.set(ws, snakeId);
        ws.send(JSON.stringify({ type: 'joined', id: snakeId, world: WORLD }));
      }
    } catch (e) {}
  });

  ws.on('close', () => {
    if (snakeId) {
      snakes.delete(snakeId);
      clients.delete(ws);
    }
  });
});

// Init bots & food
for (let i = 0; i < BOT_COUNT; i++) createSnake(BOT_NAMES[Math.floor(rand(0, BOT_NAMES.length))], true);
for (let i = 0; i < FOOD_COUNT; i++) foods.push(createFood());

// Game loop
setInterval(tick, 1000 / TICK_RATE);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
