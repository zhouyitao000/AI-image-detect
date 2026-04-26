import { performance } from "node:perf_hooks";

class ClassList {
  constructor() {
    this.items = new Set();
  }

  add(name) {
    this.items.add(name);
  }

  remove(name) {
    this.items.delete(name);
  }

  contains(name) {
    return this.items.has(name);
  }
}

function createElement(id) {
  return {
    id,
    style: {},
    classList: new ClassList(),
    textContent: "",
    width: 960,
    height: 540,
    addEventListener() {},
    removeEventListener() {},
    setAttribute(name, value) {
      this[name] = value;
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 118, height: 118 };
    },
    setPointerCapture() {},
    requestPointerLock() {}
  };
}

function createContext() {
  const gradient = { addColorStop() {} };
  const target = {
    createLinearGradient() {
      return gradient;
    },
    createRadialGradient() {
      return gradient;
    },
    measureText(text) {
      return { width: String(text).length * 8 };
    }
  };

  return new Proxy(target, {
    get(object, prop) {
      if (prop in object) return object[prop];
      return () => {};
    },
    set(object, prop, value) {
      object[prop] = value;
      return true;
    }
  });
}

const elements = new Map();
const canvas = createElement("gameCanvas");
canvas.getContext = () => createContext();
elements.set("gameCanvas", canvas);

for (const id of [
  "healthFill",
  "healthText",
  "waveText",
  "scoreText",
  "ammoText",
  "panel",
  "panelTitle",
  "panelCopy",
  "startButton",
  "soundButton",
  "hitMarker",
  "damageVignette",
  "stickBase",
  "stickKnob",
  "touchFire",
  "touchReload"
]) {
  elements.set(id, createElement(id));
}

globalThis.performance = performance;
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
globalThis.matchMedia = () => ({ matches: false });
globalThis.window = {
  location: { search: "" },
  setTimeout,
  clearTimeout,
  addEventListener() {},
  removeEventListener() {},
  matchMedia: globalThis.matchMedia
};
globalThis.document = {
  pointerLockElement: null,
  getElementById(id) {
    return elements.get(id) || createElement(id);
  },
  addEventListener() {},
  removeEventListener() {}
};

await import("../src/main.js");

const result = globalThis.window.__fpsDebug.runSelfTest();
const labels = {
  playerMoved: "player moves",
  shotDamagedEnemy: "shot damages enemy",
  enemyMoved: "enemy chases player",
  enemyAttackedPlayer: "enemy attacks player"
};

for (const [key, passed] of Object.entries(result.checks)) {
  console.log(`${passed ? "PASS" : "FAIL"} ${labels[key] || key}`);
}

if (!result.passed) {
  console.error(JSON.stringify(result, null, 2));
  process.exitCode = 1;
}
