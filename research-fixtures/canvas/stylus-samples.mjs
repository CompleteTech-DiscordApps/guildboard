/** Observe synthetic PointerEvent-like traces without making device claims. */
export function observePointerTrace(events) {
  if (!Array.isArray(events)) throw new TypeError('events must be an array');

  const active = new Map();
  const contacts = [];
  const outOfRangeSamples = [];
  const unpairedEvents = [];
  const supportedTypes = new Set(['pen','touch','mouse']);
  const keyFor = (pointerId,pointerType) => JSON.stringify([pointerType,pointerId]);
  const appendPressure = (contact,event) => {
    if (!Object.hasOwn(event,'pressure') || event.pressure === undefined || event.pressure === null) return;
    if (typeof event.pressure !== 'number' || !Number.isFinite(event.pressure) || event.pressure < 0 || event.pressure > 1) {
      outOfRangeSamples.push({
        pointerId:contact.pointerId,
        pointerType:contact.pointerType,
        type:event.type,
        pressure:typeof event.pressure === 'number' && !Number.isFinite(event.pressure) ? 'non-finite' : event.pressure
      });
      return;
    }
    contact.pressures.push(event.pressure);
  };
  const finish = (contact,status) => {
    contact.status = status;
    const unique = new Set(contact.pressures);
    const pressure = {
      classification:contact.pressures.length === 0 ? 'missing' : unique.size === 1 ? 'constant' : 'varied',
      min:contact.pressures.length === 0 ? null : Math.min(...contact.pressures),
      max:contact.pressures.length === 0 ? null : Math.max(...contact.pressures),
      samples:contact.pressures.length
    };
    contacts.push({
      pointerId:contact.pointerId,
      pointerType:contact.pointerType,
      status,
      pressure,
      hardwareSupport:'unknown'
    });
  };

  for (const event of events) {
    if (event === null || typeof event !== 'object' || Array.isArray(event)) {
      unpairedEvents.push({type:'invalid'});
      continue;
    }
    const {type,pointerId,pointerType} = event;
    if (!['pointerdown','pointermove','pointerup','pointercancel'].includes(type)
      || !Number.isSafeInteger(pointerId) || pointerId < 0 || !supportedTypes.has(pointerType)) {
      unpairedEvents.push({type:typeof type === 'string' ? type : 'invalid'});
      continue;
    }
    const key = keyFor(pointerId,pointerType);

    if (type === 'pointerdown') {
      if (active.has(key)) {
        finish(active.get(key),'incomplete');
        active.delete(key);
        unpairedEvents.push({type,pointerId,pointerType});
      }
      const contact = {pointerId,pointerType,pressures:[]};
      appendPressure(contact,event);
      active.set(key,contact);
      continue;
    }

    const contact = active.get(key);
    if (!contact) {
      unpairedEvents.push({type,pointerId,pointerType});
      continue;
    }
    appendPressure(contact,event);
    if (type === 'pointerup' || type === 'pointercancel') {
      active.delete(key);
      finish(contact,type === 'pointerup' ? 'complete' : 'cancelled');
    }
  }

  for (const contact of active.values()) finish(contact,'incomplete');
  return {
    contacts,
    incompleteContacts:contacts.filter(contact=>contact.status === 'incomplete')
      .map(({pointerId,pointerType})=>({pointerId,pointerType})),
    outOfRangeSamples,
    unpairedEvents
  };
}
