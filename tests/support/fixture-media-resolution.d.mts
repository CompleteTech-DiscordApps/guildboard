export interface FixtureMediaResolutionReadings {
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly devicePixelRatio: number;
}

export type FixtureMediaResolutionUpdate = Partial<FixtureMediaResolutionReadings>;

export interface FixtureResolutionChangeEvent {
  readonly type: "change";
  readonly media: string;
  readonly matches: boolean;
}

export type FixtureResolutionChangeListener = (event: FixtureResolutionChangeEvent) => void;

export interface FixtureResolutionQueryList {
  readonly media: string;
  readonly matches: boolean;
  onchange: FixtureResolutionChangeListener | null;
  addEventListener(type: "change", listener: FixtureResolutionChangeListener): void;
  removeEventListener(type: "change", listener: FixtureResolutionChangeListener): void;
}

export interface FixtureMediaResolution {
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly devicePixelRatio: number;
  setReadings(readings: FixtureMediaResolutionUpdate): void;
  matchMedia(query: string): FixtureResolutionQueryList;
  dispose(): void;
}

export declare function createFixtureMediaResolution(
  readings: FixtureMediaResolutionReadings,
): FixtureMediaResolution;
