import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPreset } from "../domain/model";
import { fingerprint, linkFor, saveLink, type ShareLink } from "./links";
import { liveLink } from "./publish";

function fakeStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}
const home = createPreset("courtyard");
const old: ShareLink = {
  id: "OldLink123",
  token: "t",
  updatedAt: 1,
  showName: false,
  showCity: true,
  fingerprint: fingerprint(home),
};
const made: ShareLink = {
  ...old,
  id: "NewLink456",
  fingerprint: fingerprint(home),
};
const capture = async () => null;
const fake = (over: Partial<Parameters<typeof liveLink>[3]> = {}) => {
  const api = {
    stats: vi.fn(async () => ({
      ok: true as const,
      views: 3,
      remixes: 0,
      hidden: false,
    })),
    update: vi.fn(async () => ({ ok: true as const, updatedAt: 9 })),
    publish: vi.fn(async () => ({ ok: true as const, link: made })),
    picture: vi.fn(async () => undefined),
    ...over,
  };
  return api as typeof api & Parameters<typeof liveLink>[3];
};
const gone = {
  ok: false as const,
  reason: "missing",
  message: "This home isn’t available.",
};

describe("the reel's link", () => {
  beforeEach(() => vi.stubGlobal("localStorage", fakeStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it("makes a link when the home has none", async () => {
    const api = fake();
    expect(await liveLink(home, "h1", capture, api)).toEqual({
      ok: true,
      link: made,
      made: true,
    });
    expect(api.publish).toHaveBeenCalledWith(
      home,
      "h1",
      { showName: true, showCity: false },
      capture,
    );
  });

  it("keeps a link that still opens this home as it is", async () => {
    saveLink("h1", old);
    const api = fake();
    expect(await liveLink(home, "h1", capture, api)).toEqual({
      ok: true,
      link: old,
      made: false,
    });
    expect(api.update).not.toHaveBeenCalled();
    expect(api.publish).not.toHaveBeenCalled();
  });

  it("updates the link when the home changed since it was shared, so the QR code opens the new version", async () => {
    const changed = { ...home, name: "Our new name" };
    saveLink("h1", old);
    const api = fake();
    const res = await liveLink(changed, "h1", capture, api);
    expect(res).toMatchObject({
      ok: true,
      made: false,
      link: {
        id: "OldLink123",
        fingerprint: fingerprint(changed),
        updatedAt: 9,
      },
    });
    expect(api.update).toHaveBeenCalledWith("OldLink123", "t", changed, {
      showName: false,
      showCity: true,
    });
    expect(api.picture).toHaveBeenCalled();
    expect(linkFor("h1")?.fingerprint).toBe(fingerprint(changed));
  });

  it("makes a new link when the old one is gone, keeping the family's name and city choices", async () => {
    saveLink("h1", old);
    const api = fake({ stats: vi.fn(async () => gone) });
    expect(await liveLink(home, "h1", capture, api)).toEqual({
      ok: true,
      link: made,
      made: true,
    });
    expect(api.publish).toHaveBeenCalledWith(
      home,
      "h1",
      { showName: false, showCity: true },
      capture,
    );

    saveLink("h1", old);
    const changedApi = fake({ update: vi.fn(async () => gone) });
    expect(
      await liveLink({ ...home, name: "Changed" }, "h1", capture, changedApi),
    ).toMatchObject({ ok: true, made: true });
  });

  it("never replaces a link that was paused after a report, and keeps the link when the server is only busy", async () => {
    saveLink("h1", old);
    const paused = fake({
      stats: vi.fn(async () => ({
        ok: true as const,
        views: 0,
        remixes: 0,
        hidden: true,
      })),
    });
    expect(await liveLink(home, "h1", capture, paused)).toMatchObject({
      ok: false,
    });
    expect(paused.publish).not.toHaveBeenCalled();
    const busy = fake({
      stats: vi.fn(async () => ({
        ok: false as const,
        reason: "busy",
        message: "Sharing is busy right now. Please try again.",
      })),
    });
    expect(await liveLink(home, "h1", capture, busy)).toEqual({
      ok: false,
      message: "Sharing is busy right now. Please try again.",
    });
    expect(linkFor("h1")?.id).toBe("OldLink123");
  });
});
