// Offline fixture with a recorder supplied by trusted test setup.
const THRESHOLDS = Object.freeze({
  status: "illustrative",
  durableReceiptP95Ms: 100,
  durableReceiptP99Ms: 250,
  cpuUsedPercent: 60,
  residentMemoryPercent: 70,
  persistentDiskUsedPercent: 70,
});

const BUCKETS = Object.freeze({
  operation_latency: Object.freeze([
    THRESHOLDS.durableReceiptP95Ms,
    THRESHOLDS.durableReceiptP99Ms,
  ]),
});

export function createSyntheticOperationalMetricsV1(createRecorder, startUtc, endUtc) {
  if (typeof createRecorder !== "function") return;
  let recorder = createRecorder(startUtc, endUtc, BUCKETS);
  if (!recorder) return;

  function gaugeSetter(signal, component) {
    const dimensions = Object.freeze({ component });
    return (value) => recorder?.setGauge(signal, dimensions, value) ?? false;
  }

  function reportMissing() {
    return recorder?.reportMissing() ?? false;
  }

  const producers = Object.freeze({
    collaboration: Object.freeze({
      setActiveSockets: gaugeSetter("active_sockets", "collaboration"),
      setActiveBoards: gaugeSetter("active_boards", "collaboration"),
      setAdmissionDepth: gaugeSetter("admission_depth", "collaboration"),
      setAdmissionCapacity: gaugeSetter("admission_capacity", "collaboration"),
      setOutputDepth: gaugeSetter("output_depth", "collaboration"),
      setOutputCapacity: gaugeSetter("output_capacity", "collaboration"),
      reportMissing,
    }),
    api: Object.freeze({
      setAdmissionDepth: gaugeSetter("admission_depth", "api"),
      setAdmissionCapacity: gaugeSetter("admission_capacity", "api"),
      recordOperationLatency: (outcome, milliseconds) =>
        recorder?.observe("operation_latency", { outcome }, milliseconds) ?? false,
      reportMissing,
    }),
    host: Object.freeze({
      setCpuUsed: gaugeSetter("cpu_used", "host"),
      setCpuAllocatable: gaugeSetter("cpu_allocatable", "host"),
      setResidentMemory: gaugeSetter("resident_memory", "host"),
      setAllocatableMemory: gaugeSetter("allocatable_memory", "host"),
      setPersistentDiskUsed: gaugeSetter("persistent_disk_used", "host"),
      setPersistentDiskUsable: gaugeSetter("persistent_disk_usable", "host"),
      reportMissing,
    }),
    persistence: Object.freeze({
      setDatabaseHealth: gaugeSetter("database_health", "persistence"),
      reportMissing,
    }),
  });

  // Clear the shared recorder binding before making the detached snapshot.
  function closeInterval() {
    const current = recorder;
    recorder = undefined;
    return current;
  }

  const collector = Object.freeze({
    collect() {
      const current = closeInterval();
      if (!current) return;
      return Object.freeze({
        scope: "synthetic",
        thresholds: THRESHOLDS,
        records: current.snapshot(),
        accounting: current.status(),
      });
    },
    cancel: () => closeInterval() !== undefined,
  });

  return Object.freeze({ producers, collector });
}
