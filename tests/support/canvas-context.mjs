const DEFAULT_COMMAND_BUDGET = 10_000;
const MAX_COMMAND_BUDGET = 1_000_000;
const DEFAULT_STATE = Object.freeze({
  fillStyle: "#000000",
  strokeStyle: "#000000",
  lineWidth: 1,
  globalAlpha: 1,
  lineCap: "butt",
  lineJoin: "miter",
});
const STYLE_KEYS = new Set(Object.keys(DEFAULT_STATE));
const OPTION_KEYS = new Set(["commandBudget"]);
const UNSUPPORTED_OPERATIONS = new Set([
  "arc",
  "arcTo",
  "bezierCurveTo",
  "quadraticCurveTo",
  "drawImage",
  "putImageData",
  "getImageData",
  "createImageData",
  "createLinearGradient",
  "createRadialGradient",
  "createPattern",
  "setLineDash",
  "getLineDash",
  "strokeText",
  "fillText",
  "measureText",
]);

export class UnsupportedCanvasOperationError extends Error {
  constructor(operation) {
    super(`Unsupported canvas operation: ${operation}`);
    this.name = "UnsupportedCanvasOperationError";
  }
}

function validateOptions(options) {
  if (options === undefined) return DEFAULT_COMMAND_BUDGET;
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new TypeError("Invalid canvas recorder options");
  }
  const prototype = Object.getPrototypeOf(options);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Invalid canvas recorder options");
  }
  const keys = Reflect.ownKeys(options);
  if (keys.some((key) => typeof key !== "string" || !OPTION_KEYS.has(key))) {
    throw new TypeError("Invalid canvas recorder options");
  }
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError("Invalid canvas recorder options");
    }
  }
  const budget = options.commandBudget ?? DEFAULT_COMMAND_BUDGET;
  if (!Number.isSafeInteger(budget) || budget < 0 || budget > MAX_COMMAND_BUDGET) {
    throw new RangeError("Invalid canvas command budget");
  }
  return budget;
}

function finiteNumbers(values) {
  if (values.some((value) => typeof value !== "number" || !Number.isFinite(value))) {
    throw new TypeError("Canvas coordinates and transforms must be finite numbers");
  }
}

function detached(value) {
  if (Array.isArray(value)) return value.map(detached);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, detached(item)]));
  }
  return value;
}

function multiply(left, right) {
  const [a, b, c, d, e, f] = left;
  const [g, h, i, j, k, l] = right;
  return [
    a * g + c * h,
    b * g + d * h,
    a * i + c * j,
    b * i + d * j,
    a * k + c * l + e,
    b * k + d * l + f,
  ];
}

function point(matrix, x, y) {
  return {
    x: matrix[0] * x + matrix[2] * y + matrix[4],
    y: matrix[1] * x + matrix[3] * y + matrix[5],
  };
}

function validStyle(key, value) {
  if (key === "lineWidth") {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
  }
  if (key === "globalAlpha") {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
  }
  if (key === "lineCap") return value === "butt" || value === "round" || value === "square";
  if (key === "lineJoin") return value === "bevel" || value === "round" || value === "miter";
  return typeof value === "string";
}

export function createCanvasContextRecorder(options = undefined) {
  const commandBudget = validateOptions(options);
  let matrix = [1, 0, 0, 1, 0, 0];
  let state = { ...DEFAULT_STATE };
  const stack = [];
  let path = [];
  const commands = [];

  function ensureCapacity() {
    if (commands.length >= commandBudget) throw new RangeError("Canvas command budget exhausted");
  }

  function record(command) {
    ensureCapacity();
    commands.push(detached(command));
  }

  function transformBy(next) {
    const composed = multiply(matrix, next);
    finiteNumbers(composed);
    record({ op: "transform", matrix: composed });
    matrix = composed;
  }

  function addPath(op, localPoints) {
    const transformed = localPoints.map(([x, y]) => point(matrix, x, y));
    finiteNumbers(transformed.flatMap(({ x, y }) => [x, y]));
    record({ op, points: transformed });
    path.push({ op, points: transformed });
  }

  function paint(op, extra = {}) {
    record({ op, path, style: state, ...extra });
  }

  const context = {
    beginPath() {
      record({ op: "beginPath" });
      path = [];
    },
    moveTo(x, y) {
      finiteNumbers([x, y]);
      addPath("moveTo", [[x, y]]);
    },
    lineTo(x, y) {
      finiteNumbers([x, y]);
      addPath("lineTo", [[x, y]]);
    },
    closePath() {
      record({ op: "closePath" });
      path.push({ op: "closePath", points: [] });
    },
    rect(x, y, width, height) {
      finiteNumbers([x, y, width, height]);
      const x2 = x + width;
      const y2 = y + height;
      finiteNumbers([x2, y2]);
      addPath("rect", [[x, y], [x2, y], [x2, y2], [x, y2]]);
    },
    fill(rule = "nonzero") {
      if (rule !== "nonzero" && rule !== "evenodd") throw new TypeError("Unsupported fill rule");
      paint("fill", { rule });
    },
    stroke() {
      paint("stroke");
    },
    fillRect(x, y, width, height) {
      finiteNumbers([x, y, width, height]);
      const x2 = x + width;
      const y2 = y + height;
      finiteNumbers([x2, y2]);
      const points = [[x, y], [x2, y], [x2, y2], [x, y2]].map(([px, py]) =>
        point(matrix, px, py),
      );
      finiteNumbers(points.flatMap(({ x: px, y: py }) => [px, py]));
      paint("fillRect", { points });
    },
    strokeRect(x, y, width, height) {
      finiteNumbers([x, y, width, height]);
      const x2 = x + width;
      const y2 = y + height;
      finiteNumbers([x2, y2]);
      const points = [[x, y], [x2, y], [x2, y2], [x, y2]].map(([px, py]) =>
        point(matrix, px, py),
      );
      finiteNumbers(points.flatMap(({ x: px, y: py }) => [px, py]));
      paint("strokeRect", { points });
    },
    clearRect(x, y, width, height) {
      finiteNumbers([x, y, width, height]);
      const x2 = x + width;
      const y2 = y + height;
      finiteNumbers([x2, y2]);
      const points = [[x, y], [x2, y], [x2, y2], [x, y2]].map(([px, py]) =>
        point(matrix, px, py),
      );
      finiteNumbers(points.flatMap(({ x: px, y: py }) => [px, py]));
      paint("clearRect", { points });
    },
    save() {
      record({ op: "save" });
      stack.push({ matrix: [...matrix], state: { ...state } });
    },
    restore() {
      if (stack.length === 0) throw new Error("Canvas state stack is empty");
      record({ op: "restore" });
      const saved = stack.pop();
      matrix = saved.matrix;
      state = saved.state;
    },
    transform(a, b, c, d, e, f) {
      finiteNumbers([a, b, c, d, e, f]);
      transformBy([a, b, c, d, e, f]);
    },
    setTransform(a, b, c, d, e, f) {
      finiteNumbers([a, b, c, d, e, f]);
      record({ op: "setTransform", matrix: [a, b, c, d, e, f] });
      matrix = [a, b, c, d, e, f];
    },
    resetTransform() {
      record({ op: "resetTransform", matrix: [1, 0, 0, 1, 0, 0] });
      matrix = [1, 0, 0, 1, 0, 0];
    },
    translate(x, y) {
      finiteNumbers([x, y]);
      transformBy([1, 0, 0, 1, x, y]);
    },
    scale(x, y) {
      finiteNumbers([x, y]);
      transformBy([x, 0, 0, y, 0, 0]);
    },
    rotate(radians) {
      finiteNumbers([radians]);
      const cosine = Math.cos(radians);
      const sine = Math.sin(radians);
      transformBy([cosine, sine, -sine, cosine, 0, 0]);
    },
    unsupported(operation) {
      throw new UnsupportedCanvasOperationError(String(operation));
    },
    getCommands() {
      return detached(commands);
    },
    get commandCount() {
      return commands.length;
    },
    get remainingCommandBudget() {
      return commandBudget - commands.length;
    },
    get currentTransform() {
      return [...matrix];
    },
    get stackDepth() {
      return stack.length;
    },
    get currentPath() {
      return detached(path);
    },
  };

  for (const key of STYLE_KEYS) {
    Object.defineProperty(context, key, {
      enumerable: true,
      get() {
        return state[key];
      },
      set(value) {
        if (!validStyle(key, value)) throw new TypeError(`Invalid canvas style: ${key}`);
        state = { ...state, [key]: value };
      },
    });
  }

  return new Proxy(context, {
    get(target, property, receiver) {
      if (typeof property === "string" && UNSUPPORTED_OPERATIONS.has(property)) {
        return () => target.unsupported(property);
      }
      return Reflect.get(target, property, receiver);
    },
  });
}
