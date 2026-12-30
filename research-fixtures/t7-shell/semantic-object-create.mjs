/**
 * Standalone semantic-create fixture. The supplied document and result callback
 * are test seams; this module has no Activity, canvas, or transport dependency.
 */
export function createSemanticObjectCreate({
  document,
  limits = { textLength: 80, minX: 0, maxX: 100 },
  onResult = async () => ({ outcome: "accepted", id: "simulated-note" }),
  accepted = [],
}) {
  if (!document?.createElement || !document?.createTextNode) {
    throw new TypeError("A document with element and text node creation is required.");
  }
  if (typeof onResult !== "function") throw new TypeError("onResult must be a function.");

  const root = document.createElement("section");
  root.setAttribute("aria-labelledby", "semantic-create-title");
  const heading = element(document, "h2", { id: "semantic-create-title" }, "Create a note");
  const form = document.createElement("form");
  form.noValidate = true;

  const text = field(document, "note-text", "Note text", "text", {
    required: true,
    maxLength: limits.textLength,
  });
  const x = field(document, "note-x", "Horizontal position", "number", {
    required: true,
    min: limits.minX,
    max: limits.maxX,
    step: 1,
  });
  x.input.value = String(limits.minX);

  const error = element(document, "p", { id: "note-error", role: "alert" }, "");
  text.input.setAttribute("aria-describedby", "note-error");
  x.input.setAttribute("aria-describedby", "note-error");
  form.append(text.label, text.input, x.label, x.input, error);

  const reviewButton = element(document, "button", { type: "button" }, "Review note");
  const review = element(document, "section", {
    id: "note-review",
    "aria-labelledby": "note-review-title",
    hidden: true,
  });
  review.append(element(document, "h3", { id: "note-review-title" }, "Review your note"));
  const preview = element(document, "p", { id: "note-preview" }, "");
  const cancel = element(document, "button", { type: "button" }, "Return to draft");
  const submit = element(document, "button", { type: "button" }, "Submit note");
  review.append(preview, cancel, submit);

  const status = element(document, "p", { role: "status", "aria-live": "polite", tabindex: "-1" }, "Draft ready.");
  const outlineHeading = element(document, "h3", {}, "Accepted notes");
  const outline = element(document, "ul", { "aria-label": "Accepted notes" });
  root.append(heading, form, reviewButton, review, status, outlineHeading, outline);

  let canRead = true;
  let phase = "draft";
  let generation = 0;
  const acceptedNotes = accepted.map((note) => ({ ...note }));

  const renderOutline = () => {
    outline.replaceChildren();
    for (const note of acceptedNotes) {
      const item = document.createElement("li");
      item.append(document.createTextNode(`${note.text} (position ${note.x})`));
      outline.append(item);
    }
  };

  const validDraft = () => {
    const note = text.input.value;
    const position = Number(x.input.value);
    if (!note.trim() || note.length > limits.textLength) return "Enter note text within the allowed length.";
    if (x.input.value === "" || !Number.isInteger(position) || position < limits.minX || position > limits.maxX) {
      return "Enter a whole number within the allowed position range.";
    }
    return "";
  };

  const setError = (message, input) => {
    error.textContent = message;
    for (const control of [text.input, x.input]) control.removeAttribute("aria-invalid");
    if (message && input) input.setAttribute("aria-invalid", "true");
  };

  const sync = () => {
    const pending = phase === "pending";
    text.input.disabled = !canRead || pending;
    x.input.disabled = !canRead || pending;
    reviewButton.disabled = !canRead || pending;
    cancel.disabled = !canRead || pending;
    submit.disabled = !canRead || pending;
    form.hidden = phase === "review";
    review.hidden = phase !== "review" && phase !== "pending";
    reviewButton.hidden = phase !== "draft";
    if (phase === "pending") status.textContent = "Note submission pending.";
  };

  const showReview = () => {
    if (!canRead || phase !== "draft") return;
    const problem = validDraft();
    if (problem) {
      const badInput = !text.input.value.trim() || text.input.value.length > limits.textLength ? text.input : x.input;
      setError(problem, badInput);
      badInput.focus();
      return;
    }
    setError("");
    preview.textContent = `${text.input.value} — position ${Number(x.input.value)}`;
    phase = "review";
    sync();
    cancel.focus();
  };

  const returnToDraft = () => {
    if (!canRead || phase !== "review") return;
    phase = "draft";
    sync();
    reviewButton.focus();
  };

  const submitNote = async () => {
    if (!canRead || phase !== "review") return;
    const problem = validDraft();
    if (problem) {
      phase = "draft";
      sync();
      setError(problem, text.input);
      text.input.focus();
      return;
    }
    phase = "pending";
    const requestGeneration = ++generation;
    const proposal = { text: text.input.value, x: Number(x.input.value) };
    sync();
    try {
      const result = await onResult({ ...proposal });
      if (!canRead || requestGeneration !== generation) return;
      if (result?.outcome === "accepted") {
        acceptedNotes.push({ ...proposal, id: String(result.id ?? "simulated-note") });
        renderOutline();
        phase = "draft";
        text.input.value = "";
        x.input.value = String(limits.minX);
        status.textContent = "Note accepted in the simulated result.";
        setError("");
      } else {
        phase = "draft";
        setError(result?.message || "The simulated request was rejected. Review the draft and try again.");
        status.textContent = "Note rejected. The draft is available for review.";
        sync();
        reviewButton.focus();
        return;
      }
      sync();
      reviewButton.focus();
    } catch {
      if (!canRead || requestGeneration !== generation) return;
      phase = "draft";
      setError("The simulated result could not be confirmed. The draft is still available.");
      status.textContent = "Result not confirmed.";
      sync();
      reviewButton.focus();
    }
  };

  reviewButton.addEventListener("click", showReview);
  cancel.addEventListener("click", returnToDraft);
  submit.addEventListener("click", submitNote);
  renderOutline();
  sync();

  return {
    element: root,
    controls: { text: text.input, x: x.input, review: reviewButton, cancel, submit, error, status, outline },
    setReadAccess(value) {
      if (value === canRead) return;
      canRead = Boolean(value);
      generation += 1;
      if (!canRead) {
        acceptedNotes.length = 0;
        outline.replaceChildren();
        text.input.value = "";
        x.input.value = "";
        preview.textContent = "";
        phase = "unavailable";
        setError("Read access was lost. Note content has been cleared.");
        status.textContent = "Read access lost.";
        root.replaceChildren(heading, error, status);
        status.focus();
      } else {
        phase = "draft";
        sync();
      }
    },
    get phase() { return phase; },
  };
}

function element(document, tag, attributes, value) {
  const node = document.createElement(tag);
  for (const [name, setting] of Object.entries(attributes)) {
    if (name === "hidden") node.hidden = setting;
    else node.setAttribute(name, String(setting));
  }
  if (value) node.append(document.createTextNode(value));
  return node;
}

function field(document, id, labelText, type, attributes) {
  const label = element(document, "label", { for: id }, labelText);
  const input = document.createElement("input");
  input.setAttribute("id", id);
  input.setAttribute("type", type);
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "required" || name === "maxLength") input[name] = value;
    else input.setAttribute(name, String(value));
  }
  return { label, input };
}
