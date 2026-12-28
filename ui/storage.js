// The one file that touches the browser's storage. Kept per browser and per address: localhost:8085 and 127.0.0.1:8085
// do not share it. "kept" = localStorage, until the browsing data is cleared. "session" = sessionStorage, until the tab closes.

function storeFor(where) {
  return where === "session" ? sessionStorage : localStorage;
}

/**
 * What is stored under a name, or undefined: nothing stored, text that is not JSON, or storage switched off.
 * @param {"kept"|"session"} where
 */
export function read(where, name) {
  // A browser with storage switched off throws on the first touch.
  try {
    const text = storeFor(where).getItem(name);
    return text === null ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Stores a value as JSON.
 * @param {"kept"|"session"} where
 * @returns {boolean} false when the browser refused: storage full or switched off
 */
export function write(where, name, value) {
  try {
    storeFor(where).setItem(name, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
