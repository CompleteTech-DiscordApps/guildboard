/** A deliberately small focus model for explicit synthetic control trees. */
export interface FocusControlEntry {
  readonly type?: "control";
  readonly id: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly hidden?: boolean;
  readonly inert?: boolean;
  /** Defaults to 0. Negative values remain programmatically focusable only. */
  readonly tabIndex?: number;
  readonly onFocus?: (event: FocusEventContext) => void;
}

export interface FocusSectionEntry {
  readonly type: "section";
  readonly id: string;
  readonly inert?: boolean;
  readonly children: readonly FocusEntry[];
}

export type FocusEntry = FocusControlEntry | FocusSectionEntry;

export interface FocusControl {
  readonly type: "control";
  readonly id: string;
  readonly label: string;
}

export interface FocusSection {
  readonly type: "section";
  readonly id: string;
}

export type FocusNode = FocusControl | FocusSection;

export interface FocusAttempt {
  readonly target: FocusControl | unknown;
  readonly focused: boolean;
}

export interface FocusEventContext {
  readonly document: FocusDocument;
  readonly control: FocusControl;
}

export type FocusDirection = "forward" | "backward";

/**
 * Models explicit controls and nested inert sections only; it does not emulate
 * browser DOM, shadow trees, radio groups, positive tabindex ordering or modal policy.
 */
export interface FocusDocument {
  activeElement(): FocusControl | null;
  controls(): readonly FocusControl[];
  focus(control: FocusControl): boolean;
  focusAttempts(): readonly FocusAttempt[];
  get(id: string): FocusNode | undefined;
  remove(node: FocusNode): boolean;
  replaceChildren(section: FocusSection, entries: readonly FocusEntry[]): readonly (FocusControl | FocusSection)[];
  tab(direction?: FocusDirection): boolean;
}

export declare function createFocusDocument(entries?: readonly FocusEntry[]): FocusDocument;
