import { describe, expect, it } from "vitest";
import {
  adoptTransportCommand,
  initialTransportCommand,
} from "./transport-cmd";
import type { TransportCommand, TransportIndices, TransportSeen } from "./transport-cmd";

function cmd(over: Partial<TransportCommand> = {}): TransportCommand {
  return {
    target: "national",
    playing: true,
    speed: 1,
    indices: { national: 3, site: 0, satellite: 0, model: 0 },
    jumpNonce: 0,
    jumpTarget: "national",
    jumpToIndex: 3,
    ...over,
  };
}

function freshSeen(): TransportSeen {
  return { target: undefined, nonce: -1 };
}

function idx(over: Partial<TransportIndices> = {}): TransportIndices {
  return { national: 0, site: 0, satellite: 0, model: 0, ...over };
}

describe("adoptTransportCommand (T3)", () => {
  it("first call adopts the owner's index for the active target", () => {
    const seen = freshSeen();
    const i = idx();
    const out = adoptTransportCommand(seen, cmd(), i);
    expect(i.national).toBe(3);
    // The initial jump payload mirrors the boot index (deep-link boot).
    expect(out).toContainEqual({ kind: "target", target: "national" });
  });

  it("is idempotent — repeat calls with an unchanged command adopt nothing", () => {
    const seen = freshSeen();
    const i = idx();
    const c = cmd();
    adoptTransportCommand(seen, c, i);
    i.national = 7; // pacer advanced since
    expect(adoptTransportCommand(seen, c, i)).toEqual([]);
    expect(i.national).toBe(7); // untouched
  });

  it("a jump resets ONLY the jump target's index", () => {
    const seen = freshSeen();
    const i = idx();
    const c = cmd();
    adoptTransportCommand(seen, c, i);
    i.national = 5;
    c.jumpNonce = 1;
    c.jumpTarget = "national";
    c.jumpToIndex = 2; // roll remap: follow the stamp, no jump in view
    const out = adoptTransportCommand(seen, c, i);
    expect(i.national).toBe(2);
    expect(out).toEqual([{ kind: "jump", target: "national" }]);
  });

  it("a target swap adopts the owner's index for the NEW target, leaving the old", () => {
    const seen = freshSeen();
    const i = idx();
    adoptTransportCommand(seen, cmd(), i);
    i.national = 4; // pacer advanced since adoption
    const c2 = cmd({ target: "satellite", indices: { national: 4, site: 0, satellite: 11, model: 0 } });
    const out = adoptTransportCommand(seen, c2, i);
    expect(i.satellite).toBe(11);
    expect(i.national).toBe(4); // radar index survives a mode round-trip
    expect(out).toContainEqual({ kind: "target", target: "satellite" });
  });

  it("target: null idles without touching indices", () => {
    const seen = freshSeen();
    const i = idx();
    adoptTransportCommand(seen, cmd(), i);
    i.national = 4;
    const out = adoptTransportCommand(seen, cmd({ target: null }), i);
    expect(i.national).toBe(4);
    expect(out).toEqual([]);
  });

  it("initialTransportCommand carries the boot index (paused &t= deep link)", () => {
    const c = initialTransportCommand({ national: 6, site: 0, satellite: 0, model: 0 });
    expect(c.playing).toBe(false);
    expect(c.indices.national).toBe(6);
    expect(c.jumpToIndex).toBe(6);
    expect(c.jumpNonce).toBe(0);
  });
});
