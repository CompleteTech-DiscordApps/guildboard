import { MessageChannel } from "node:worker_threads";
import { setImmediate } from "node:timers";

const MAX_SAFE_SEQUENCE = Number.MAX_SAFE_INTEGER;

function validSequence(value) {
  return Number.isSafeInteger(value) && value >= 1;
}

function addIssue(issues, workerId, code) {
  if (!issues.some((issue) => issue.workerId === workerId && issue.code === code))
    issues.push(Object.freeze({ workerId, code }));
}

/** Collect bounded, synthetic observations from independently running Node workers. */
export function collectWorkerObservations({ runId, producers, maxObservations }) {
  if (
    typeof runId !== "string" ||
    runId.length === 0 ||
    !Array.isArray(producers) ||
    producers.length === 0 ||
    !Number.isSafeInteger(maxObservations) ||
    maxObservations < 1
  )
    throw new TypeError("Invalid worker observation run");

  const names = new Set();
  for (const producer of producers) {
    if (
      !producer ||
      typeof producer.name !== "string" ||
      producer.name.length === 0 ||
      names.has(producer.name) ||
      typeof producer.start !== "function"
    )
      throw new TypeError("Invalid worker observation producer");
    names.add(producer.name);
  }

  return new Promise((resolve, reject) => {
    const observations = [];
    const issues = [];
    const states = [];
    let done = false;

    const closePorts = () => {
      for (const state of states) {
        state.port1.removeAllListeners();
        state.port1.close();
        state.port2.close();
        state.portsClosed = true;
      }
    };

    const stopWorkers = async () => {
      closePorts();
      const workerStops = await Promise.allSettled(
        states
          .filter((state) => state.worker)
          .map((state) => state.worker.terminate()),
      );
      return Object.freeze({
        portsReleased: states.every((state) => state.portsClosed),
        workersStopped: workerStops.every((result) => result.status === "fulfilled"),
      });
    };

    const completeIfReady = () => {
      if (done || states.length !== producers.length || states.some((state) => !state.terminal)) return;
      done = true;
      void stopWorkers().then(({ portsReleased, workersStopped }) => {
        resolve(
          Object.freeze({
            runId,
            complete: issues.length === 0,
            observations: Object.freeze([...observations]),
            issues: Object.freeze([...issues]),
            portsReleased,
            workersStopped,
          }),
        );
      });
    };

    const abortStartup = async (error) => {
      if (done) return;
      done = true;
      await stopWorkers();
      reject(error);
    };

    const markTerminal = (state, reason) => {
      if (state.terminal) return;
      state.terminal = true;
      if (reason) {
        addIssue(issues, state.name, reason);
        state.port1.close();
        state.port2.close();
      }
      completeIfReady();
    };

    try {
      for (const producer of producers) {
        const channel = new MessageChannel();
        const state = {
          name: producer.name,
          port1: channel.port1,
          port2: channel.port2,
          portsClosed: false,
          worker: null,
          terminal: false,
          finished: false,
          seen: new Set(),
          highest: 0,
        };
        states.push(state);
        channel.port1.on("message", (message) => {
          if (done || state.terminal) return;
          if (!message || typeof message !== "object" || Array.isArray(message)) {
            markTerminal(state, "invalid_message");
            return;
          }
          if (message.type === "observe") {
            if (!validSequence(message.sequence)) {
              markTerminal(state, "invalid_sequence");
              return;
            }
            if (state.seen.has(message.sequence)) {
              addIssue(issues, state.name, "duplicate_sequence");
              return;
            }
            if (observations.length >= maxObservations) {
              markTerminal(state, "observation_budget_exceeded");
              return;
            }
            state.seen.add(message.sequence);
            state.highest = Math.max(state.highest, message.sequence);
            observations.push(
              Object.freeze({
                runId,
                workerId: state.name,
                sequence: message.sequence,
                value: message.value,
              }),
            );
            return;
          }
          if (message.type === "finish") {
            const finalSequence = message.finalSequence;
            if (!Number.isSafeInteger(finalSequence) || finalSequence < 0 || finalSequence > MAX_SAFE_SEQUENCE) {
              markTerminal(state, "invalid_finish");
              return;
            }
            state.finished = true;
            if (state.highest > finalSequence) addIssue(issues, state.name, "sequence_after_finish");
            let expected = 1;
            for (const sequence of [...state.seen].sort((a, b) => a - b)) {
              if (sequence !== expected) addIssue(issues, state.name, "sequence_gap");
              expected = sequence + 1;
            }
            if (expected <= finalSequence) addIssue(issues, state.name, "sequence_gap");
            markTerminal(state);
            return;
          }
          if (message.type === "fail") {
            markTerminal(state, "producer_failed");
            return;
          }
          markTerminal(state, "invalid_message");
        });
        channel.port1.on("messageerror", () => markTerminal(state, "message_error"));
        channel.port1.on("close", () => {
          if (!state.finished && !state.terminal) markTerminal(state, "early_port_close");
        });

        const worker = producer.start(channel.port2);
        if (!worker || typeof worker.on !== "function" || typeof worker.terminate !== "function")
          throw new TypeError("Producer start must return a Node Worker");
        state.worker = worker;
        worker.on("error", () => markTerminal(state, "worker_error"));
        worker.on("exit", (code) => {
          if (!state.terminal) {
            setImmediate(() => {
              if (!state.terminal)
                markTerminal(state, code === 0 ? "worker_exit_before_finish" : "worker_error");
            });
          }
        });
      }
    } catch (error) {
      void abortStartup(error);
      return;
    }
    completeIfReady();
  });
}
