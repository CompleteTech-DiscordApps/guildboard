export type KeyboardMode = "overlay" | "shrink" | "hidden";
export type KeyboardCallback = "focus" | "viewport" | "geometry";

export interface VirtualKeyboardRectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface VirtualViewport extends VirtualKeyboardRectangle {}

export interface VirtualKeyboardGeometry {
  readonly sequence: number;
  readonly generation: number;
  readonly mode: KeyboardMode;
  readonly rectangle: VirtualKeyboardRectangle | null;
  readonly viewport: VirtualViewport;
}

export interface VirtualKeyboardSnapshot {
  readonly focusedTarget: string | null;
  readonly viewport: VirtualViewport;
  readonly mode: KeyboardMode;
  readonly rectangle: VirtualKeyboardRectangle | null;
  readonly navigationGeneration: number;
  readonly history: readonly VirtualKeyboardGeometry[];
}

export interface KeyboardObservationOptions {
  readonly rectangle?: VirtualKeyboardRectangle | null;
  readonly mode?: KeyboardMode;
  readonly viewport?: VirtualViewport;
  readonly order?: readonly [KeyboardCallback, KeyboardCallback, KeyboardCallback];
}

export interface CapturedKeyboardObservation extends VirtualKeyboardGeometry {
  readonly order: readonly KeyboardCallback[];
}

export interface VirtualKeyboardFixture {
  snapshot(): VirtualKeyboardSnapshot;
  focus(target: string | null): void;
  blur(target?: string | null): boolean;
  capture(options: KeyboardObservationOptions & { readonly mode: KeyboardMode }): CapturedKeyboardObservation;
  dispatch(event: CapturedKeyboardObservation): boolean;
  open(options: KeyboardObservationOptions): boolean;
  resize(options: KeyboardObservationOptions): boolean;
  rotate(options: KeyboardObservationOptions): boolean;
  dismiss(options?: Pick<KeyboardObservationOptions, "viewport" | "order">): boolean;
  navigate(): number;
  onFocus(listener: (event: { readonly target: string | null; readonly generation: number }) => void): () => void;
  onViewport(listener: (viewport: VirtualViewport) => void): () => void;
  onGeometry(listener: (geometry: VirtualKeyboardGeometry) => void): () => void;
  dispose(): void;
}

export declare function createVirtualKeyboardFixture(options?: {
  readonly initialViewport?: VirtualViewport;
  readonly maxHistory?: number;
}): VirtualKeyboardFixture;
