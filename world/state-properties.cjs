'use strict';

// Mirror engine/states.ts. A property can contain a resource name or a
// signed value. It is opaque data, never a file path or another state.
function validValue(value, limit = Infinity) {
  return typeof value === 'string' && value.length <= limit && /^[a-z0-9_:./+-]+$/.test(value);
}
function propertyPair(text) {
  const at = text.indexOf('=');
  if (at < 1) return;
  const key = text.slice(0, at), value = text.slice(at + 1);
  if (/^[a-z0-9_]+$/.test(key) && validValue(value)) return [key, value];
}

module.exports = {validValue, propertyPair};
