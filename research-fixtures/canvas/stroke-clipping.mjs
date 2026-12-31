// Defer stroke clipping for #109 and #128 until merged work settles #99.
// ADR 0201 proposes a schema and undo rules. A reviewed, merged ADR must
// also decide paint padding, output limits and when visible segments join.
// Revisit the experiment and its tests at b6b0efb once those decisions land.
export {};
