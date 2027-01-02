import type { MessagePort, Worker } from "node:worker_threads";

export interface WorkerObservationProducer {
  /** Unique synthetic worker name within one run. */
  name: string;
  /** Start a Node worker and transfer the supplied port to it. */
  start(port: MessagePort): Worker;
}

export type WorkerObservationIssueCode =
  | "duplicate_sequence"
  | "early_port_close"
  | "invalid_finish"
  | "invalid_message"
  | "invalid_sequence"
  | "message_error"
  | "observation_budget_exceeded"
  | "producer_failed"
  | "sequence_after_finish"
  | "sequence_gap"
  | "worker_error"
  | "worker_exit_before_finish";

export interface WorkerObservationIssue {
  readonly workerId: string;
  readonly code: WorkerObservationIssueCode;
}

export interface WorkerObservation {
  readonly runId: string;
  readonly workerId: string;
  readonly sequence: number;
  readonly value: unknown;
}

export interface WorkerObservationResult {
  readonly runId: string;
  /** True only when every expected producer finished and all checks passed. */
  readonly complete: boolean;
  readonly observations: readonly WorkerObservation[];
  readonly issues: readonly WorkerObservationIssue[];
  readonly portsReleased: boolean;
  readonly workersStopped: boolean;
}

/** Collect bounded observations sent by independent Node workers over MessagePorts. */
export declare function collectWorkerObservations(options: {
  runId: string;
  producers: readonly WorkerObservationProducer[];
  maxObservations: number;
}): Promise<WorkerObservationResult>;
