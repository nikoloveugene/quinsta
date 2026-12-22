type MatrixInit =
  | DOMMatrixPolyfill
  | ArrayLike<number>
  | { a?: number; b?: number; c?: number; d?: number; e?: number; f?: number }
  | undefined;

function numbersFrom(init: MatrixInit): [number, number, number, number, number, number] {
  if (!init) return [1, 0, 0, 1, 0, 0];
  if (init instanceof DOMMatrixPolyfill) {
    return [init.a, init.b, init.c, init.d, init.e, init.f];
  }
  if (Array.isArray(init) || ArrayBuffer.isView(init)) {
    const values = Array.from(init as ArrayLike<number>);
    if (values.length >= 6) {
      return [values[0], values[1], values[2], values[3], values[4], values[5]];
    }
  }
  const named = init as { a?: number; b?: number; c?: number; d?: number; e?: number; f?: number };
  return [
    named.a ?? 1,
    named.b ?? 0,
    named.c ?? 0,
    named.d ?? 1,
    named.e ?? 0,
    named.f ?? 0,
  ];
}

export class DOMMatrixPolyfill {
  a = 1;
  b = 0;
  c = 0;
  d = 1;
  e = 0;
  f = 0;

  constructor(init?: MatrixInit | string) {
    if (typeof init === "string") {
      const values = init
        .replace(/matrix\(|\)/g, "")
        .split(",")
        .map((part) => Number(part.trim()));
      this.set(...numbersFrom(values));
      return;
    }
    this.set(...numbersFrom(init));
  }

  get m11() {
    return this.a;
  }
  set m11(value: number) {
    this.a = value;
  }
  get m12() {
    return this.b;
  }
  set m12(value: number) {
    this.b = value;
  }
  get m21() {
    return this.c;
  }
  set m21(value: number) {
    this.c = value;
  }
  get m22() {
    return this.d;
  }
  set m22(value: number) {
    this.d = value;
  }
  get m41() {
    return this.e;
  }
  set m41(value: number) {
    this.e = value;
  }
  get m42() {
    return this.f;
  }
  set m42(value: number) {
    this.f = value;
  }

  get isIdentity() {
    return (
      this.a === 1 &&
      this.b === 0 &&
      this.c === 0 &&
      this.d === 1 &&
      this.e === 0 &&
      this.f === 0
    );
  }

  set(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.a = a;
    this.b = b;
    this.c = c;
    this.d = d;
    this.e = e;
    this.f = f;
    return this;
  }

  multiplySelf(other: MatrixInit) {
    const [a, b, c, d, e, f] = numbersFrom(other);
    return this.set(
      this.a * a + this.c * b,
      this.b * a + this.d * b,
      this.a * c + this.c * d,
      this.b * c + this.d * d,
      this.a * e + this.c * f + this.e,
      this.b * e + this.d * f + this.f,
    );
  }

  preMultiplySelf(other: MatrixInit) {
    const next = new DOMMatrixPolyfill(other).multiplySelf(this);
    return this.set(next.a, next.b, next.c, next.d, next.e, next.f);
  }

  translateSelf(tx = 0, ty = 0) {
    return this.multiplySelf([1, 0, 0, 1, tx, ty]);
  }

  scaleSelf(scaleX = 1, scaleY = scaleX) {
    return this.multiplySelf([scaleX, 0, 0, scaleY, 0, 0]);
  }

  invertSelf() {
    const det = this.a * this.d - this.b * this.c;
    if (!det) {
      return this.set(NaN, NaN, NaN, NaN, NaN, NaN);
    }
    return this.set(
      this.d / det,
      -this.b / det,
      -this.c / det,
      this.a / det,
      (this.c * this.f - this.d * this.e) / det,
      (this.b * this.e - this.a * this.f) / det,
    );
  }

  multiply(other: MatrixInit) {
    return new DOMMatrixPolyfill(this).multiplySelf(other);
  }

  translate(tx = 0, ty = 0) {
    return new DOMMatrixPolyfill(this).translateSelf(tx, ty);
  }

  scale(scaleX = 1, scaleY = scaleX) {
    return new DOMMatrixPolyfill(this).scaleSelf(scaleX, scaleY);
  }

  inverse() {
    return new DOMMatrixPolyfill(this).invertSelf();
  }

  transformPoint(point: { x?: number; y?: number } = {}) {
    const x = point.x ?? 0;
    const y = point.y ?? 0;
    return {
      x: this.a * x + this.c * y + this.e,
      y: this.b * x + this.d * y + this.f,
      z: 0,
      w: 1,
    };
  }
}

class ImageDataPolyfill {
  data: Uint8ClampedArray;
  width: number;
  height: number;

  constructor(
    dataOrWidth: Uint8ClampedArray | number,
    widthOrHeight: number,
    height?: number,
  ) {
    if (typeof dataOrWidth === "number") {
      this.width = dataOrWidth;
      this.height = widthOrHeight;
      this.data = new Uint8ClampedArray(this.width * this.height * 4);
      return;
    }
    this.data = dataOrWidth;
    this.width = widthOrHeight;
    this.height = height ?? Math.floor(dataOrWidth.length / (4 * widthOrHeight));
  }
}

class Path2DPolyfill {
  addPath() {}
  moveTo() {}
  lineTo() {}
  closePath() {}
  rect() {}
}

export function ensurePdfDomPolyfills() {
  const global = globalThis as Record<string, unknown>;
  if (typeof global.DOMMatrix !== "function") {
    global.DOMMatrix = DOMMatrixPolyfill;
  }
  if (typeof global.ImageData !== "function") {
    global.ImageData = ImageDataPolyfill;
  }
  if (typeof global.Path2D !== "function") {
    global.Path2D = Path2DPolyfill;
  }
}

export function isPdfRuntimeError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err ?? "");
  return /DOMMatrix|ImageData|Path2D|Failed to load external module|pdf-parse|Cannot polyfill|fake worker|pdf\.worker/i.test(
    message,
  );
}

export function friendlyPdfError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err ?? "");
  if (isPdfRuntimeError(err)) {
    return "Could not read that PDF on the server. Try Excel, CSV, or a clearer file.";
  }
  if (/timed out/i.test(message)) {
    return "PDF reading timed out. Try a smaller file.";
  }
  return "Could not read that PDF. Try Excel, CSV, or a clearer file.";
}

export function publicUploadError(
  err: unknown,
  fallback = "Upload failed. Try another file.",
): string {
  if (isPdfRuntimeError(err)) return friendlyPdfError(err);
  if (err instanceof Error && err.message.trim()) return err.message;
  return fallback;
}
