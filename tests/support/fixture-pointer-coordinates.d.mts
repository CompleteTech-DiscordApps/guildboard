export interface FixturePointerPoint {
  readonly x: number;
  readonly y: number;
}

export interface FixturePointerRect extends FixturePointerPoint {
  readonly width: number;
  readonly height: number;
}

export interface FixturePointerSpaceOptions {
  readonly parent: FixturePointerSpace;
  readonly offsetX?: number;
  readonly offsetY?: number;
  readonly scrollX?: number;
  readonly scrollY?: number;
  readonly borderLeft?: number;
  readonly borderTop?: number;
  readonly scaleX?: number;
  readonly scaleY?: number;
}

export interface FixturePointerSpace {
  readonly id: number;
}

export interface FixturePointerCoordinates {
  readonly top: FixturePointerSpace;
  createSpace(options: FixturePointerSpaceOptions): FixturePointerSpace;
  moveSpace(space: FixturePointerSpace, options: FixturePointerSpaceOptions): void;
  detachSpace(space: FixturePointerSpace): void;
  measureRect(space: FixturePointerSpace, rect: FixturePointerRect): FixturePointerRect;
  translatePoint(
    from: FixturePointerSpace,
    to: FixturePointerSpace,
    point: FixturePointerPoint,
  ): FixturePointerPoint;
  dispose(): void;
}

export declare function createFixturePointerCoordinates(options?: {
  readonly maxDepth?: number;
}): FixturePointerCoordinates;
