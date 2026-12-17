import { FFA } from "./constants.js";

// Free-for-All rules that need no room (test/Ffa.test.ts): the zone, the hit budget, placings.

export interface Zone {
  x: number;
  z: number;
  r: number; // radius now
  fromX: number; // where the current shrink started
  fromZ: number;
  fromR: number;
  toX: number; // where it ends
  toZ: number;
  toR: number;
  step: number; // index into FFA.zoneSteps (-1 = not started)
  shrinkStart: number; // ms
  shrinkEnd: number; // ms
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function newZone(now: number): Zone {
  const r = FFA.zoneStart;
  const z: Zone = { x: 0, z: 0, r, fromX: 0, fromZ: 0, fromR: r, toX: 0, toZ: 0, toR: r, step: -1, shrinkStart: now, shrinkEnd: now };
  return z;
}

// A random centre for the next circle: inside the current one (so the new circle fits in it) and
// inside the arena's playable square.
export function nextZoneCentre(x: number, z: number, r: number, nextR: number, rnd: () => number = Math.random): { x: number; z: number } {
  const slack = Math.max(0, r - nextR) * 0.6;
  const a = rnd() * Math.PI * 2;
  const d = Math.sqrt(rnd()) * slack;
  return { x: clamp(x + Math.sin(a) * d, -FFA.zoneCentreMax, FFA.zoneCentreMax), z: clamp(z + Math.cos(a) * d, -FFA.zoneCentreMax, FFA.zoneCentreMax) };
}

// Plans the next step when the last one is over; moves the circle during a shrink. Returns true when
// a new step started.
export function advanceZone(zone: Zone, now: number, rnd: () => number = Math.random): boolean {
  let started = false;
  if (now >= zone.shrinkEnd && zone.step < FFA.zoneSteps.length - 1) {
    const step = FFA.zoneSteps[zone.step + 1];
    zone.step++;
    zone.fromX = zone.x = zone.toX;
    zone.fromZ = zone.z = zone.toZ;
    zone.fromR = zone.r = zone.toR;
    const c = nextZoneCentre(zone.x, zone.z, zone.r, step.r, rnd);
    zone.toX = c.x;
    zone.toZ = c.z;
    zone.toR = step.r;
    zone.shrinkStart = now + step.wait * 1000;
    zone.shrinkEnd = zone.shrinkStart + step.shrink * 1000;
    started = true;
  }
  const k = zone.shrinkEnd > zone.shrinkStart ? clamp((now - zone.shrinkStart) / (zone.shrinkEnd - zone.shrinkStart), 0, 1) : 1;
  zone.x = zone.fromX + (zone.toX - zone.fromX) * k;
  zone.z = zone.fromZ + (zone.toZ - zone.fromZ) * k;
  zone.r = zone.fromR + (zone.toR - zone.fromR) * k;
  return started;
}

// Share of max armour per second lost outside the zone now.
export const zoneDps = (zone: Zone) => FFA.zoneSteps[Math.max(0, zone.step)].dps;
export const outsideZone = (zone: Zone, x: number, z: number) => Math.hypot(x - zone.x, z - zone.z) > zone.r;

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

// How much of a reported hit counts (0 = none): finite, positive, both alive and in play, in range,
// within the shooter's budget.
export function boundHit(
  b: Budget,
  amount: unknown,
  shooter: { alive: boolean; x: number; z: number },
  target: { alive: boolean; x: number; z: number },
  now: number,
): number {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) return 0;
  if (!shooter.alive || !target.alive) return 0;
  if (Math.hypot(shooter.x - target.x, shooter.z - target.z) > FFA.hitRange) return 0;
  refill(b, now);
  const take = Math.min(amount, b.left);
  b.left -= take;
  return take;
}

// The Power band for matchmaking: a whole number 0..bands-1 (the client sends its own).
export function bandOf(raw: unknown): number {
  const n = typeof raw === "number" && Number.isFinite(raw) ? Math.floor(raw) : 0;
  return clamp(n, 0, FFA.bands - 1);
}

// Spawn slot i on the ring: position and facing toward the centre.
export function spawnOf(slot: number): { x: number; z: number; facing: number } {
  const a = ((slot + 0.5) / FFA.maxPlayers) * Math.PI * 2;
  const x = Math.sin(a) * FFA.spawnRing;
  const z = Math.cos(a) * FFA.spawnRing;
  return { x, z, facing: Math.atan2(-x, -z) };
}

// A bounded reported number: finite, at least lo, at most hi (else fallback).
export function bounded(raw: unknown, lo: number, hi: number, fallback: number): number {
  return typeof raw === "number" && Number.isFinite(raw) ? clamp(raw, lo, hi) : fallback;
}
