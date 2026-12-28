import fs from "node:fs";

// Keep this topological order aligned with the boundary graph and build.
const projects = [
  "packages/contracts",
  "packages/canvas",
  "packages/auth",
  "packages/collaboration",
  "packages/config",
  "apps/activity",
  "apps/api",
  "apps/bot",
];

// Declarations are build outputs. Never leave a completion manifest describing
// outputs that this command has removed or replaced.
fs.rmSync("engineering-build", { recursive: true, force: true });
for (const project of projects) fs.rmSync(`${project}/dist`, { recursive: true, force: true });

const { default: ts } = await import("typescript");
// Keep each workspace's own config and module resolution. Only the programs
// checked in this invocation may emit JavaScript, after the entire graph passes.
const build = process.argv[2] === "--build";
const checked = [];
function check(project, phase, diagnostics, skipped = false) {
  if (diagnostics.length) {
    console.error(
      ts.formatDiagnostics(diagnostics, {
        getCurrentDirectory: ts.sys.getCurrentDirectory,
        getNewLine: () => ts.sys.newLine,
        getCanonicalFileName: (name) => name,
      }),
    );
  }
  if (skipped || diagnostics.some((d) => d.category === ts.DiagnosticCategory.Error)) {
    console.error(`typecheck failed: ${project} (${phase})`);
    process.exit(1);
  }
}

for (const project of projects) {
  const config = ts.getParsedCommandLineOfConfigFile(
    `${project}/tsconfig.json`,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (error) => check(project, "config", [error], true),
    },
  );
  check(project, "config", config.errors);
  if (!config.options.declaration || config.options.emitDeclarationOnly || config.options.noCheck)
    throw new Error(`expected checked JavaScript and declarations: ${project}`);
  const program = ts.createProgram({
    rootNames: config.fileNames,
    options: config.options,
    projectReferences: config.projectReferences,
  });
  check(project, "--noEmit", ts.getPreEmitDiagnostics(program));
  const declarations = program.emit(undefined, undefined, undefined, true);
  check(project, "--emitDeclarationOnly", declarations.diagnostics, declarations.emitSkipped);
  if (build) checked.push({ project, program });
}

for (const { project, program } of checked) {
  const result = program.emit();
  check(project, "build", result.diagnostics, result.emitSkipped);
}
