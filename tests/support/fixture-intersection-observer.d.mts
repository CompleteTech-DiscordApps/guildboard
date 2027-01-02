export interface FixtureRectInput {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FixtureRect extends FixtureRectInput {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface FixtureIntersectionEntry<T = unknown> {
  readonly time: number;
  readonly target: T;
  readonly rootBounds: FixtureRect;
  readonly boundingClientRect: FixtureRect;
  readonly intersectionRect: FixtureRect;
  readonly isIntersecting: boolean;
  readonly intersectionRatio: number;
}

export interface FixtureIntersectionObserver<T = unknown> {
  readonly root: null;
  readonly rootMargin: "0px";
  readonly thresholds: readonly number[];
  observe(target: T): void;
  unobserve(target: T): void;
  disconnect(): void;
  takeRecords(): FixtureIntersectionEntry<T>[];
}

export interface FixtureIntersectionObserverFixture {
  createObserver<T = unknown>(
    callback: (entries: readonly FixtureIntersectionEntry<T>[], observer: FixtureIntersectionObserver<T>) => void,
    options?: { threshold?: number | readonly number[] },
  ): FixtureIntersectionObserver<T>;
  setRootRect(rect: FixtureRectInput): void;
  setRect<T>(target: T, rect: FixtureRectInput, options?: { clipRects?: readonly FixtureRectInput[] }): void;
  step(time?: number): void;
  deliver(): number;
}

/**
 * Explicit rectangle and clipping fixture; it does not patch globalThis.
 * It does not compute layout, scrolling, transforms, root margins, shadow DOM,
 * iframe clipping, or browser scheduling.
 */
export declare function createFixtureIntersectionObserver(options?: {
  rootRect?: FixtureRectInput;
}): FixtureIntersectionObserverFixture;
