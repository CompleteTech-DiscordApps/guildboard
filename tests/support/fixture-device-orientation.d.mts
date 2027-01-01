import type { TestClock } from "./clock.mjs";

export interface DeviceOrientationSnapshot {
  readonly type: string;
  readonly angle: number;
}

export interface DeviceOrientationChangeEvent {
  readonly type: "change";
  readonly target: FakeScreenOrientation;
  readonly currentTarget: FakeScreenOrientation;
}

export type DeviceOrientationListener = (this: FakeScreenOrientation, event: DeviceOrientationChangeEvent) => void;

export interface FakeScreenOrientation {
  readonly type: string;
  readonly angle: number;
  addEventListener(type: "change", listener: DeviceOrientationListener): () => void;
  removeEventListener(type: "change", listener: DeviceOrientationListener): void;
}

export interface FakeDeviceOrientation {
  readonly screen: { readonly orientation: FakeScreenOrientation };
  snapshot(): DeviceOrientationSnapshot;
  observe(snapshot: DeviceOrientationSnapshot): void;
  schedule(snapshot: DeviceOrientationSnapshot, delayMs: number): () => void;
  dispose(): void;
}

export declare function createFakeDeviceOrientation(
  initialSnapshot: DeviceOrientationSnapshot,
  options: { readonly clock: TestClock },
): FakeDeviceOrientation;
