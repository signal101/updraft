import { describe, expect, it } from "vitest";
import { LIVEMAP_TRANSPORT_REF_PROPS, liveMapPropsEqual } from "./LiveMap";
import type { LiveMapProps } from "./LiveMap";
import { initialTransportCommand } from "@/lib/transport-cmd";

// T3 memo gate: the comparator must ignore EXACTLY the ref-channel transport
// props (transportCmd/transportTick — stable identities whose .current the
// owner mutates per tick) and re-render on EVERY other prop change.

function baseProps(): LiveMapProps {
  return {
    initialView: { lng: -98, lat: 39, zoom: 4 },
    layers: { radar: true, radarOpacity: 0.8 } as unknown as LiveMapProps["layers"],
    home: null,
    labelsVisible: true,
    reducedClutter: false,
    frames: [],
    loopEnabled: true,
    radar: { kind: "national", product: "n0q" } as unknown as LiveMapProps["radar"],
    siteTick: 0,
    l2Tiles: "none",
    l2VolumeTime: null,
    l2Tilt: 1,
    l2Frames: [],
    basemap: "dark",
    onBasemapError: () => {},
    mode: "radar",
    obs: "mrms_qpe" as unknown as LiveMapProps["obs"],
    obsBackdrop: false,
    obsTick: 0,
    satProduct: "goes-east-geocolor",
    satFrames: [],
    satGlm: false,
    onSatFrameError: () => {},
    onStationSelect: () => {},
    model: null,
    modelFrames: [],
    modelRunToken: null,
    modelOpacity: 0.7,
    data: {} as unknown as LiveMapProps["data"],
    selectedGeometry: null,
    fit: null,
    onMoveEnd: () => {},
    onHit: () => {},
    onSiteSelect: () => {},
    coverageRings: false,
    onPressHold: () => {},
    onReady: () => {},
    onRadarContact: () => {},
    onModelContact: () => {},
    onModelFrameError: () => {},
    transportCmd: { current: initialTransportCommand({ national: 0, site: 0, satellite: 0, model: 0 }) },
    transportTick: { current: null },
  };
}

describe("LiveMap memo comparator (T3)", () => {
  it("ignores EXACTLY the ref-channel transport props", () => {
    expect([...LIVEMAP_TRANSPORT_REF_PROPS].sort()).toEqual(["transportCmd", "transportTick"]);
  });

  it("identical props (per-tick owner render) do not re-render", () => {
    const p = baseProps();
    expect(liveMapPropsEqual(p, { ...p })).toBe(true);
  });

  it("fresh transport channel identities would be ignored — and are not required", () => {
    const p = baseProps();
    const q = { ...p };
    delete q.transportCmd;
    delete q.transportTick;
    expect(liveMapPropsEqual(p, q)).toBe(true); // ignored fields
    expect(liveMapPropsEqual(q, p)).toBe(true);
  });

  it("mutating the command object in place does not re-render", () => {
    const p = baseProps();
    p.transportCmd!.current.playing = !p.transportCmd!.current.playing;
    p.transportCmd!.current.jumpNonce += 1;
    expect(liveMapPropsEqual(p, { ...p })).toBe(true);
  });

  it("every non-transport prop change re-renders", () => {
    const p = baseProps();
    const variants: Array<[string, Partial<LiveMapProps>]> = [
      ["layers", { layers: { ...p.layers, radar: false } }],
      ["mode", { mode: "satellite" }],
      ["frames identity", { frames: [] }],
      ["radarActive (legacy channel)", { radarActive: 3 }],
      ["satActive (legacy channel)", { satActive: 2 }],
      ["l2FrameActive (legacy channel)", { l2FrameActive: 1 }],
      ["modelIndex (legacy channel)", { modelIndex: 4 }],
      ["loopEnabled", { loopEnabled: false }],
      ["fit", { fit: { nonce: 1, bounds: [-100, 30, -90, 40] } }],
      ["selectedGeometry", { selectedGeometry: { type: "Point", coordinates: [-98, 39] } }],
      ["siteTick", { siteTick: 1 }],
      ["l2Frames", { l2Frames: [{ vol: "v1", time: "t", ready: true }] }],
      ["modelOpacity", { modelOpacity: 0.5 }],
      ["data", { data: { ...p.data } }],
      ["basemap", { basemap: "satellite" }],
      ["onHit identity", { onHit: () => {} }],
    ];
    for (const [name, over] of variants) {
      expect(liveMapPropsEqual(p, { ...p, ...over }), name).toBe(false);
    }
  });

  it("a prop present on only one side re-renders", () => {
    const p = baseProps();
    const q = { ...p, radarActive: 2 };
    expect(liveMapPropsEqual(p, q)).toBe(false);
    expect(liveMapPropsEqual(q, p)).toBe(false);
  });
});
