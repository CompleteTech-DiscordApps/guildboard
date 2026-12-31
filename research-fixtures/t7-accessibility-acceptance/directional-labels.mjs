function makeElement(document, tagName) {
  return document.createElement(tagName);
}

function makeText(document, tagName, attribute, value) {
  const element = makeElement(document, tagName);
  element.setAttribute(attribute, "true");
  element.textContent = value;
  return element;
}

function copyItem(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    throw new TypeError("Each fixture item must be an object");
  }
  for (const key of ["id", "name", "role", "position", "save"]) {
    if (typeof item[key] !== "string") {
      throw new TypeError(`Fixture item ${key} must be a string`);
    }
  }
  return { id: item.id, name: item.name, role: item.role, position: item.position, save: item.save };
}

function renderItem(document, item) {
  const row = makeElement(document, "li");
  row.setAttribute("data-object-id", item.id);

  const name = makeElement(document, "bdi");
  name.setAttribute("data-user-name", "true");
  name.setAttribute("dir", "auto");
  name.textContent = item.name;

  row.appendChild(name);
  row.appendChild(makeText(document, "span", "data-role-label", item.role));
  row.appendChild(makeText(document, "span", "data-position-label", item.position));
  row.appendChild(makeText(document, "span", "data-save-label", item.save));
  return row;
}

export function createDirectionalLabelFixture(document) {
  if (!document || typeof document.createElement !== "function") {
    throw new TypeError("An injected document with createElement is required");
  }

  const root = makeElement(document, "ul");
  root.setAttribute("data-fixture", "directional-labels");
  let items = [];

  function render() {
    root.replaceChildren(...items.map((item) => renderItem(document, item)));
  }

  function setItems(nextItems) {
    if (!Array.isArray(nextItems)) throw new TypeError("Fixture items must be an array");
    const next = nextItems.map(copyItem);
    const ids = new Set();
    for (const item of next) {
      if (item.id.length === 0 || ids.has(item.id)) {
        throw new TypeError("Fixture item IDs must be nonempty and unique");
      }
      ids.add(item.id);
    }
    items = next;
    render();
  }

  function edit(id, name) {
    if (typeof name !== "string") throw new TypeError("Edited name must be a string");
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) throw new RangeError("Unknown fixture item ID");
    items = items.map((item, itemIndex) => itemIndex === index ? { ...item, name } : item);
    render();
  }

  return { root, setItems, edit, getItems() { return items.map((item) => ({ ...item })); } };
}
