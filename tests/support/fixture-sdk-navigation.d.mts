export interface FixtureNavigationSnapshot {
  readonly entries: readonly string[];
  readonly index: number;
  readonly location: string;
}

export interface FixturePopStateEvent {
  readonly location: string;
  readonly index: number;
}

export interface FakeNavigation {
  snapshot(): FixtureNavigationSnapshot;
  push(location: string): string;
  replace(location: string): string;
  go(delta: number): boolean;
  back(): boolean;
  forward(): boolean;
  onPopState(listener: (event: FixturePopStateEvent) => void): () => void;
  dispose(): void;
}

export declare function createFakeNavigation(options?: {
  initialLocation?: string;
  maxEntries?: number;
}): FakeNavigation;
