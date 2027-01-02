export type FixtureFontStatus = "pending" | "loaded" | "failed";

export interface FixtureFontRequestSnapshot {
  readonly family: string;
  readonly status: FixtureFontStatus;
}

export interface FixtureFontCycleSnapshot {
  readonly id: number;
  readonly requests: readonly FixtureFontRequestSnapshot[];
}

export interface FixtureFontResult {
  readonly family: string;
  readonly status: "loaded";
}

export interface FixtureFontReadiness {
  request(family: string): Promise<FixtureFontResult>;
  loaded(family: string): void;
  failed(family: string, reason?: string): void;
  ready(): Promise<FixtureFontCycleSnapshot>;
  completeCycle(): FixtureFontCycleSnapshot;
  subscribe(listener: (cycle: FixtureFontCycleSnapshot) => void): () => void;
  snapshot(): FixtureFontCycleSnapshot;
}

export declare function createFixtureFontReadiness(): FixtureFontReadiness;
