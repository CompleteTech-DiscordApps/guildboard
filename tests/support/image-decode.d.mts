export interface ImageDecodeScript {
  readonly width: number;
  readonly height: number;
  /** When present, completion rejects with this synthetic failure message. */
  readonly failure?: string;
}

export interface SyntheticImageBitmap {
  readonly width: number;
  readonly height: number;
  readonly closed: boolean;
  /** Number of close() calls, including repeated calls after release. */
  readonly closeCount: number;
  close(): void;
}

/** Opaque identity for one decode request, scoped to its decoder instance. */
export type ImageDecodeRequestId = object;

export interface ImageDecodeDouble {
  decode(reference: string, options?: { readonly signal?: AbortSignal }): Promise<SyntheticImageBitmap>;
  /** Complete one outstanding request; returns false when its id is unknown or complete. */
  complete(requestId: ImageDecodeRequestId): boolean;
  pendingRequestIds(): ImageDecodeRequestId[];
  openBitmapCount(): number;
  allocatedBitmapCount(): number;
  closedBitmapCount(): number;
  closeAll(): number;
}

export declare function createImageDecodeDouble(
  scripts: Readonly<Record<string, ImageDecodeScript>>,
): ImageDecodeDouble;
