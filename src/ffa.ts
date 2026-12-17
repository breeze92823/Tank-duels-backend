import { FFA } from "./constants.js";

// Free-for-All rules that need no room (test/Ffa.test.ts): the hit budget and the spawn points.

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// A shooter's damage budget: a bucket that refills at the reported dps x slack, holding a burst
// (a magazine dumped at once) plus 2 s of fire. A reported hit spends it; what doesn't fit is dropped.
export interface Budget {
  dps: number;
  cap: number;
  left: number;
  at: number; // ms of the last refill
}

export function newBudget(dps: number, burst: number, now: number): Budget {
  const b: Budget = { dps: 0, cap: 0, left: 0, at: now };
  setBudget(b, dps, burst, now);
  b.left = b.cap;
  return b;
}

export function setBudget(b: Budget, dps: number, burst: number, now: number) {
  refill(b, now);
  b.dps = Math.max(0, dps) * FFA.dpsSlack;
  b.cap = Math.max(0, burst) * FFA.burstSlack + Math.max(0, dps) * 2;
  b.left = Math.min(b.left, b.cap);
}

function refill(b: Budget, now: number) {
  const dt = Math.max(0, now - b.at) / 1000;
  b.left = Math.min(b.cap, b.left + b.dps * dt);
  b.at = now;
}

// How much of a reported hit counts (0 = none): finite, positive, both alive, the target not under spawn
// protection, in range, within the shooter's budget.
export function boundHit(
  b: Budget,
  amount: unknown,
  shooter: { alive: boolean; x: number; z: number },
  target: { alive: boolean; safe?: boolean; x: number; z: number },
  now: number,
): number {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) return 0;
  if (!shooter.alive || !target.alive || target.safe) return 0;
  if (Math.hypot(shooter.x - target.x, shooter.z - target.z) > FFA.hitRange) return 0;
  refill(b, now);
  const take = Math.min(amount, b.left);
  b.left -= take;
  return take;
}

// Spawn point i on the ring: position and facing toward the centre.
export function spawnOf(i: number): { x: number; z: number; facing: number } {
  const a = ((i + 0.5) / FFA.spawnPoints) * Math.PI * 2;
  const x = Math.sin(a) * FFA.spawnRing;
  const z = Math.cos(a) * FFA.spawnRing;
  return { x, z, facing: Math.atan2(-x, -z) };
}

// The spawn point farthest from every living enemy (ties: a random one of them). `others` are the
// positions of the tanks alive now (not the one spawning).
export function pickSpawn(others: { x: number; z: number }[], rnd: () => number = Math.random): number {
  let best: number[] = [];
  let bestD = -1;
  for (let i = 0; i < FFA.spawnPoints; i++) {
    const s = spawnOf(i);
    let d = Infinity;
    for (const o of others) d = Math.min(d, Math.hypot(o.x - s.x, o.z - s.z));
    if (d > bestD + 1e-6) {
      bestD = d;
      best = [i];
    } else if (d === bestD || Math.abs(d - bestD) <= 1e-6) best.push(i); // (Infinity: no enemies at all)
  }
  return best[Math.min(best.length - 1, Math.floor(rnd() * best.length))];
}

// A bounded reported number: finite, at least lo, at most hi (else fallback).
export function bounded(raw: unknown, lo: number, hi: number, fallback: number): number {
  return typeof raw === "number" && Number.isFinite(raw) ? clamp(raw, lo, hi) : fallback;
}

// The arena a client asks for: its Hub (world) room id, or "" (no Hub room: one shared arena).
export function hubOf(raw: unknown): string {
  return typeof raw === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(raw) ? raw : "";
}
