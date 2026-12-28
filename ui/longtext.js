// A long text of the plugin that stands behind a number in its pack: the texts of STATUS and of TRACK.

import * as telemetry from "./telemetry.js";

/**
 * A long text of the plugin with its number at its head: asked for only while the pack names a number that is not the
 * one read last, and dropped once it is read.
 * @param {(text: string) => {id: number}} split  what the text holds, with its number as id
 * @param {(read: object|null) => void} take  gets what a new text holds, and null when the plugin has none
 */
export function longText(key, split, take) {
  let asking = false;
  // The number of the text read last. undefined = none.
  let held;

  function ask(on) {
    if (on === asking) return;
    asking = on;
    if (on) telemetry.want([key]);
    else telemetry.drop([key]);
  }

  return {
    /** @param {number|undefined} id  the number the pack names now */
    follow(id) {
      if (id === undefined) {
        // The plugin has none: the number read before may come again with another text, after a restart of the game.
        take(null);
        held = undefined;
      } else if (held !== id) {
        const text = telemetry.read(key);
        const read = typeof text === "string" ? split(text) : undefined;
        if (read?.id === id) {
          take(read);
          held = id;
        }
      }
      ask(id !== undefined && held !== id);
    },
    /** Gives the key back and forgets the number read. */
    sleep() {
      ask(false);
      held = undefined;
    },
    id: () => held,
  };
}
