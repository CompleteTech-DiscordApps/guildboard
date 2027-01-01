const CONTROL_TYPES = new Set(["text", "checkbox", "submit", "button"]);
const CONTROL_KEYS = new Set(["type", "name", "value", "disabled", "checked"]);
const CHANGE_KEYS = new Set(["value", "disabled", "checked"]);
const OPTION_KEYS = new Set(["onSubmit", "defaultAction"]);

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readRecord(value, allowed, label) {
  if (!isRecord(value)) throw new TypeError(`Invalid fixture form ${label}`);
  const result = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !allowed.has(key)) {
      throw new TypeError(`Invalid fixture form ${label}`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError(`Invalid fixture form ${label}`);
    }
    result[key] = descriptor.value;
  }
  return result;
}

function readControl(value) {
  const fields = readRecord(value, CONTROL_KEYS, "control");
  if (
    !CONTROL_TYPES.has(fields.type) ||
    (fields.name !== undefined && typeof fields.name !== "string") ||
    (fields.value !== undefined && typeof fields.value !== "string") ||
    (fields.disabled !== undefined && typeof fields.disabled !== "boolean") ||
    (fields.checked !== undefined && typeof fields.checked !== "boolean") ||
    (fields.checked !== undefined && fields.type !== "checkbox")
  ) {
    throw new TypeError("Invalid fixture form control");
  }
  return {
    type: fields.type,
    name: fields.name ?? "",
    value: fields.value ?? "",
    disabled: fields.disabled ?? false,
    checked: fields.checked ?? false,
  };
}

function snapshotEntries(controls, submitterIndex) {
  const entries = [];
  for (let index = 0; index < controls.length; index += 1) {
    const control = controls[index];
    if (control.disabled || control.name === "") continue;
    if (control.type === "text") {
      entries.push(Object.freeze({ name: control.name, value: control.value }));
    } else if (control.type === "checkbox" && control.checked) {
      entries.push(Object.freeze({ name: control.name, value: control.value }));
    } else if (control.type === "submit" && index === submitterIndex) {
      entries.push(Object.freeze({ name: control.name, value: control.value }));
    }
  }
  return Object.freeze(entries);
}

/**
 * Create an isolated, synchronous test form model. It supports named text inputs,
 * checkboxes, submit buttons and unrelated buttons. Successful entries preserve
 * control order and repeated names; disabled and unnamed controls are omitted.
 * Only the explicitly selected submit button contributes a button entry. The
 * caller supplies submit/default callbacks; no keyboard or browser behavior,
 * navigation, network, validation or authorization is modeled.
 */
export function createFixtureForm(rawControls, rawOptions = undefined) {
  if (!Array.isArray(rawControls) || rawControls.length > 256) {
    throw new TypeError("Invalid fixture form controls");
  }
  const options = rawOptions === undefined ? {} : readRecord(rawOptions, OPTION_KEYS, "options");
  const onSubmit = options.onSubmit ?? (() => {});
  const defaultAction = options.defaultAction;
  if (
    typeof onSubmit !== "function" ||
    (defaultAction !== undefined && typeof defaultAction !== "function")
  ) {
    throw new TypeError("Invalid fixture form callback");
  }

  const initial = rawControls.map(readControl);
  const controls = initial.map((control) => ({ ...control }));

  function setControl(index, rawChanges) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= controls.length) {
      throw new TypeError("Invalid fixture form control index");
    }
    const changes = readRecord(rawChanges, CHANGE_KEYS, "control changes");
    const control = controls[index];
    if (
      Object.values(changes).some((value) => value === undefined) ||
      (changes.value !== undefined && typeof changes.value !== "string") ||
      (changes.disabled !== undefined && typeof changes.disabled !== "boolean") ||
      (changes.checked !== undefined && typeof changes.checked !== "boolean") ||
      (changes.checked !== undefined && control.type !== "checkbox")
    ) {
      throw new TypeError("Invalid fixture form control changes");
    }
    Object.assign(control, changes);
  }

  function submit(rawSubmitOptions = undefined) {
    const submitOptions =
      rawSubmitOptions === undefined
        ? {}
        : readRecord(rawSubmitOptions, new Set(["submitter"]), "submit options");
    const submitterIndex = submitOptions.submitter ?? null;
    let submitter = null;
    if (submitterIndex !== null) {
      if (
        !Number.isSafeInteger(submitterIndex) ||
        submitterIndex < 0 ||
        submitterIndex >= controls.length
      ) {
        throw new TypeError("Invalid fixture form submitter");
      }
      const control = controls[submitterIndex];
      if (control.type !== "submit" || control.disabled) {
        throw new TypeError("Invalid fixture form submitter");
      }
      submitter = Object.freeze({
        index: submitterIndex,
        name: control.name,
        value: control.value,
      });
    }

    const entries = snapshotEntries(controls, submitterIndex);
    let defaultPrevented = false;
    const event = Object.freeze({
      entries,
      submitter,
      preventDefault() {
        defaultPrevented = true;
      },
      get defaultPrevented() {
        return defaultPrevented;
      },
    });

    onSubmit(event);
    if (!defaultPrevented && defaultAction !== undefined) {
      defaultAction(Object.freeze({ entries, submitter }));
    }
    return Object.freeze({ entries, submitter, defaultPrevented });
  }

  function reset() {
    for (let index = 0; index < initial.length; index += 1) {
      Object.assign(controls[index], initial[index]);
    }
  }

  return Object.freeze({ setControl, submit, reset });
}
