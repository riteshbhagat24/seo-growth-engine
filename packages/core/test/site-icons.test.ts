import { afterAll, describe, expect, it } from "vitest";
import { SafeFetchError } from "@sge/crawler";
import {
  addWebsite,
  AppError,
  createClient,
  deleteWebsite,
  ensurePersonalWorkspace,
  fetchSiteIcon,
  getWebsiteIcon,
  iconCandidates,
  sniffImageType,
  type IconDeps
} from "../src/index";
import { accessFor, closeAll, db, makeAgency, makeUser, ownerInTenant } from "./helpers";

afterAll(closeAll);

async function codeOf(p: Promise<unknown>) {
  return p.then(() => "ok", (e) => (e instanceof AppError ? e.code : `unexpected: ${(e as Error).message}`));
}

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from([0xff, 0x00, 0xfe, 0x01, 0x80, 0x7f])]);
const ICO = Buffer.concat([Buffer.from([0, 0, 1, 0, 2, 0]), Buffer.alloc(32)]);
const HTML = Buffer.from("<!doctype html><html><body>Page not found</body></html>");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

/** Fake network: pages and image files keyed by URL; everything else is unreachable or a 404. */
function fakeNet(opts: { pages?: Record<string, string>; images?: Record<string, Buffer> }) {
  const calls: string[] = [];
  const deps: IconDeps = {
    fetchPage: async (url) => {
      calls.push(url);
      const body = opts.pages?.[url];
      if (body === undefined) throw new SafeFetchError("network", "Couldn't connect to the site");
      return { url: `${url}/`, status: 200, contentType: "text/html", body, redirects: [] };
    },
    fetchImage: async (url) => {
      calls.push(url);
      const bytes = opts.images?.[url];
      return bytes
        ? { url, status: 200, contentType: "application/octet-stream", body: "", bytes, redirects: [] }
        : { url, status: 404, contentType: "text/html", body: "", bytes: HTML, redirects: [] };
    }
  };
  return { deps, calls };
}

async function personalWithSite(url: string) {
  const u = await makeUser();
  const ws = await ensurePersonalWorkspace(db, u, "Ivy");
  await ownerInTenant(ws.id, `UPDATE subscriptions SET overrides = '{"websites": 10}' WHERE organization_id = $1`, [ws.id]);
  const access = await accessFor(u.userId, ws.slug);
  const site = await addWebsite(db, u, access, { url });
  return { u, ws, access, site };
}

const age = (orgId: string, websiteId: string, days: number) =>
  ownerInTenant(orgId, "UPDATE website_icons SET checked_at = now() - make_interval(days => $2) WHERE website_id = $1", [websiteId, days]);

describe("sniffImageType", () => {
  it("names real bitmap images by their own bytes and nothing else", () => {
    expect(sniffImageType(PNG)).toBe("image/png");
    expect(sniffImageType(ICO)).toBe("image/x-icon");
    expect(sniffImageType(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]))).toBe("image/jpeg");
    expect(sniffImageType(Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(16)]))).toBe("image/gif");
    expect(sniffImageType(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]))).toBe("image/webp");
    expect(sniffImageType(HTML)).toBeNull();
    expect(sniffImageType(SVG)).toBeNull();
    expect(sniffImageType(Buffer.alloc(0))).toBeNull();
    expect(sniffImageType(Buffer.alloc(64))).toBeNull();
  });
});

describe("iconCandidates", () => {
  it("prefers sizes near 180 px, skips SVG and non-http links, and ends with /favicon.ico", () => {
    const html = `<html><head>
      <link rel="icon" href="/favicon-32.png" sizes="32x32">
      <link rel="shortcut icon" href="favicon.ico">
      <link rel="icon" type="image/svg+xml" href="/icon.svg">
      <link rel="mask-icon" href="/mask.svg">
      <link rel="apple-touch-icon" href="https://cdn.example.net/touch.png">
      <link rel="ICON" href="/android-192.png" sizes="192x192">
      <link rel="icon" href="/huge.png" sizes="1024x1024">
      <link rel="icon" href="data:image/png;base64,AAAA">
      <link rel="stylesheet" href="/a.css">
    </head></html>`;
    expect(iconCandidates(html, "https://www.site.com/blog/")).toEqual([
      "https://cdn.example.net/touch.png",
      "https://www.site.com/android-192.png",
      "https://www.site.com/huge.png",
      "https://www.site.com/favicon.ico"
    ]);
    expect(iconCandidates("<html></html>", "https://plain.com/")).toEqual(["https://plain.com/favicon.ico"]);
  });
});

describe("fetchSiteIcon", () => {
  it("takes the first candidate that really is an image", async () => {
    const { deps } = fakeNet({
      pages: { "https://a.com": `<link rel="apple-touch-icon" href="/touch.png"><link rel="icon" sizes="96x96" href="/icon-96.png">` },
      // The first link answers 200 with an HTML error page (a "soft 404").
      images: { "https://a.com/touch.png": HTML, "https://a.com/icon-96.png": PNG }
    });
    const icon = await fetchSiteIcon("https://a.com", deps);
    expect(icon).toMatchObject({ contentType: "image/png", sourceUrl: "https://a.com/icon-96.png" });
    expect(icon!.data.equals(PNG)).toBe(true);
  });

  it("falls back to /favicon.ico when the homepage can't be read", async () => {
    const { deps, calls } = fakeNet({ images: { "https://b.com/favicon.ico": ICO } });
    expect(await fetchSiteIcon("https://b.com", deps)).toMatchObject({ contentType: "image/x-icon" });
    expect(calls).toEqual(["https://b.com", "https://b.com/favicon.ico"]);
  });

  it("returns null when nothing usable is found (SVG is never accepted)", async () => {
    const { deps } = fakeNet({ pages: { "https://c.com": `<link rel="icon" href="/logo.png">` }, images: { "https://c.com/logo.png": SVG } });
    expect(await fetchSiteIcon("https://c.com", deps)).toBeNull();
  });
});

describe("getWebsiteIcon", () => {
  it("fetches once, stores the logo, and then serves the stored copy", async () => {
    const { u, access, site } = await personalWithSite("logo-once.com");
    const net = fakeNet({ pages: { "https://logo-once.com": `<link rel="icon" href="/i.png">` }, images: { "https://logo-once.com/i.png": PNG } });
    const first = await getWebsiteIcon(db, u, access, site.id, net.deps);
    expect(first?.contentType).toBe("image/png");
    expect(first!.data.equals(PNG)).toBe(true);
    const seen = net.calls.length;
    const second = await getWebsiteIcon(db, u, access, site.id, net.deps);
    expect(second!.data.equals(PNG)).toBe(true);
    expect(net.calls.length).toBe(seen);
  });

  it("remembers that a site has no logo, and looks again a day later", async () => {
    const { u, ws, access, site } = await personalWithSite("no-logo.com");
    const none = fakeNet({});
    expect(await getWebsiteIcon(db, u, access, site.id, none.deps)).toBeNull();
    const seen = none.calls.length;
    expect(await getWebsiteIcon(db, u, access, site.id, none.deps)).toBeNull();
    expect(none.calls.length).toBe(seen);
    await age(ws.id, site.id, 2);
    const now = fakeNet({ images: { "https://no-logo.com/favicon.ico": ICO } });
    expect(await getWebsiteIcon(db, u, access, site.id, now.deps)).toMatchObject({ contentType: "image/x-icon" });
  });

  it("refreshes a logo after 30 days, and keeps the old one if the site is down that day", async () => {
    const { u, ws, access, site } = await personalWithSite("refresh-me.com");
    const up = fakeNet({ images: { "https://refresh-me.com/favicon.ico": PNG } });
    await getWebsiteIcon(db, u, access, site.id, up.deps);
    await age(ws.id, site.id, 31);
    const down = fakeNet({});
    const kept = await getWebsiteIcon(db, u, access, site.id, down.deps);
    expect(down.calls.length).toBeGreaterThan(0);
    expect(kept!.data.equals(PNG)).toBe(true);
    await age(ws.id, site.id, 31);
    const changed = fakeNet({ images: { "https://refresh-me.com/favicon.ico": ICO } });
    expect(await getWebsiteIcon(db, u, access, site.id, changed.deps)).toMatchObject({ contentType: "image/x-icon" });
  });

  it("is only readable by members who can see the website, and goes when the website is deleted", async () => {
    const a = await makeAgency();
    const acme = await createClient(db, a.owner, a.ownerAccess, { name: "Acme" });
    const globex = await createClient(db, a.owner, a.ownerAccess, { name: "Globex" });
    const acmeSite = await addWebsite(db, a.owner, a.ownerAccess, { url: "acme-logo.com", clientId: acme.id });
    const globexSite = await addWebsite(db, a.owner, a.ownerAccess, { url: "globex-logo.com", clientId: globex.id });
    const net = fakeNet({ images: { "https://acme-logo.com/favicon.ico": PNG, "https://globex-logo.com/favicon.ico": ICO } });

    // A viewer may fill the cache; a client user sees only their own client's website.
    const viewer = await a.addMember("viewer");
    expect(await getWebsiteIcon(db, viewer, viewer.access, acmeSite.id, net.deps)).toMatchObject({ contentType: "image/png" });
    const acmeUser = await a.addMember("client", [acme.id]);
    expect(await getWebsiteIcon(db, acmeUser, acmeUser.access, acmeSite.id, net.deps)).toMatchObject({ contentType: "image/png" });
    expect(await codeOf(getWebsiteIcon(db, acmeUser, acmeUser.access, globexSite.id, net.deps))).toBe("not_found");

    // Another workspace can't read it, even with the id.
    const other = await personalWithSite("someone-else.com");
    expect(await codeOf(getWebsiteIcon(db, other.u, other.access, acmeSite.id, net.deps))).toBe("not_found");
    expect((await ownerInTenant(other.ws.id, "SELECT 1 FROM website_icons WHERE website_id = $1", [acmeSite.id])).rowCount).toBe(0);

    expect((await ownerInTenant(a.ws.id, "SELECT 1 FROM website_icons WHERE website_id = $1", [acmeSite.id])).rowCount).toBe(1);
    await deleteWebsite(db, a.owner, a.ownerAccess, acmeSite.id);
    expect((await ownerInTenant(a.ws.id, "SELECT 1 FROM website_icons WHERE website_id = $1", [acmeSite.id])).rowCount).toBe(0);
  });
});
