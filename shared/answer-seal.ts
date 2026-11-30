import type { Answer } from "./answers";

export type AnswerSeal = {
  s: string;
  h: string;
  c: string;
};

export type QuestionSealPayload = {
  a: Answer;
  e: string;
  h: string;
};

export type LadderSealPayload = {
  a: Answer;
  e: string;
};

export type SupportSealPayload = {
  a: Answer;
  e: string;
  h: string;
  r: string;
  w: { i: string; e: string; z: string }[];
  k: { p: string; o: string[]; a: string; e: string }[];
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const H0 = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
  0x1f83d9ab, 0x5be0cd19,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  const totalBits = data.length * 8;
  view.setUint32(paddedLen - 8, Math.floor(totalBits / 0x100000000), false);
  view.setUint32(paddedLen - 4, totalBits >>> 0, false);

  const hash = new Uint32Array(H0);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = hash[0];
    let b = hash[1];
    let c = hash[2];
    let d = hash[3];
    let e = hash[4];
    let f = hash[5];
    let g = hash[6];
    let h = hash[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, hash[i], false);
  return out;
}

export function sha256Hex(text: string): string {
  const bytes = sha256Bytes(encoder.encode(text));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomSalt(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  }
  return btoa(parts.join(""));
}

function base64ToBytes(encoded: string): Uint8Array {
  const bin = atob(encoded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function xorStream(bytes: Uint8Array, keyMaterial: string): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let offset = 0, counter = 0; offset < bytes.length; offset += 32, counter++) {
    const block = sha256Bytes(
      encoder.encode(`wl-seal:v1|${keyMaterial}|${counter}`),
    );
    for (let i = 0; i < 32 && offset + i < bytes.length; i++) {
      out[offset + i] = bytes[offset + i] ^ block[i];
    }
  }
  return out;
}

function answerDigest(
  scope: string,
  id: string,
  salt: string,
  answer: Answer,
): string {
  return sha256Hex(
    `wl-ans:v1|${scope}|${id}|${salt}|${JSON.stringify(answer)}`,
  ).slice(0, 32);
}

export function sealSalt(studentId: string, scope: string, id: string): string {
  return sha256Hex(`wl-salt:v1|${studentId}|${scope}|${id}`).slice(0, 24);
}

export function sealAnswer<T>(
  scope: string,
  id: string,
  answer: Answer,
  payload: T,
  salt = randomSalt(),
): AnswerSeal {
  const s = salt;
  const h = answerDigest(scope, id, s, answer);
  const c = bytesToBase64(
    xorStream(
      encoder.encode(JSON.stringify(payload)),
      `wl-pay:v1|${scope}|${id}|${s}`,
    ),
  );
  return { s, h, c };
}

export function verifyAnswerSeal(
  seal: AnswerSeal,
  scope: string,
  id: string,
  candidate: Answer,
): boolean {
  return seal.h === answerDigest(scope, id, seal.s, candidate);
}

export function unsealPayload<T>(
  seal: AnswerSeal,
  scope: string,
  id: string,
): T {
  const plain = xorStream(
    base64ToBytes(seal.c),
    `wl-pay:v1|${scope}|${id}|${seal.s}`,
  );
  return JSON.parse(decoder.decode(plain)) as T;
}
