export interface MediaPreferenceChangeEvent {
  readonly type: "change";
  readonly media: string;
  readonly matches: boolean;
  readonly target: MediaPreferenceHandle;
  readonly currentTarget: MediaPreferenceHandle;
}

export interface MediaPreferenceListenerObject {
  handleEvent(event: MediaPreferenceChangeEvent): void;
}

export type MediaPreferenceListener =
  | ((this: MediaPreferenceHandle, event: MediaPreferenceChangeEvent) => void)
  | MediaPreferenceListenerObject;

export interface MediaPreferenceHandle {
  readonly media: string;
  readonly matches: boolean;
  onchange: MediaPreferenceListener | null;
  addEventListener(type: "change", listener: MediaPreferenceListener | null): void;
  removeEventListener(type: "change", listener: MediaPreferenceListener | null): void;
  addListener(listener: MediaPreferenceListener | null): void;
  removeListener(listener: MediaPreferenceListener | null): void;
  dispatchEvent(event: MediaPreferenceChangeEvent): boolean;
}

export interface MediaPreferences {
  matchMedia(query: string): MediaPreferenceHandle;
  setMatches(changes: Readonly<Record<string, boolean>>): void;
  dispose(): void;
}

export declare function createMediaPreferences(
  initialMatches: Readonly<Record<string, boolean>>,
): MediaPreferences;
