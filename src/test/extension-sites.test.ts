// The browser extension's reader for LinkedIn / Instagram / Facebook posts (extension/sites.js, #208 stage 1):
// which posts on a page get a "→ MYL" button, and what that button sends.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

type Item = { source: string; id: string; url: string; author?: string; title: string; text: string };
type Card = { el: Element; item: () => Item | null };
type Sites = {
  scan: (doc: Document, href: string, opts?: unknown) => { auto?: Item[]; button?: () => Item | null };
  feedCards: (doc: Document, href: string) => Card[];
};

let sites: Sites;

beforeAll(() => {
  const w = window as unknown as { __mylTest?: boolean; __mylSites?: Sites };
  w.__mylTest = true;
  new Function(readFileSync(resolve(__dirname, "../../extension/sites.js"), "utf8"))();
  sites = w.__mylSites!;
});

function page(html: string): Document {
  return new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, "text/html");
}

describe("LinkedIn feed", () => {
  const doc = page(`
    <div data-urn="urn:li:activity:7400000000000000001">
      <span class="update-components-actor__title">Aysel Quliyeva</span>
      <div class="update-components-text">We are hiring a research assistant in solar physics</div>
      <a href="https://lnkd.in/abc">apply</a>
      <div data-urn="urn:li:activity:7400000000000000009"><p>a shared post inside it</p></div>
    </div>
    <div data-id="urn:li:ugcPost:7400000000000000002"><p>Second post with enough words to be a title</p></div>
    <div><p>not a post</p></div>`);
  const cards = () => sites.feedCards(doc, "https://www.linkedin.com/feed/");

  it("gives one button per post, not one for a post shared inside another", () => {
    expect(cards()).toHaveLength(2);
  });

  it("sends the post's own address, author and text", () => {
    const x = cards()[0].item()!;
    expect(x.source).toBe("linkedin");
    expect(x.id).toBe("urn:li:activity:7400000000000000001");
    expect(x.url).toBe("https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000001/");
    expect(x.author).toBe("Aysel Quliyeva");
    expect(x.text).toContain("research assistant");
  });

  it("reads ugcPost ids from data-id", () => {
    expect(cards()[1].item()!.id).toBe("urn:li:ugcPost:7400000000000000002");
  });

  it("leaves the saved pages and conversations to their own sending", () => {
    expect(sites.scan(doc, "https://www.linkedin.com/my-items/saved-posts/").auto).toBeDefined();
    expect(sites.scan(doc, "https://www.linkedin.com/feed/")).toEqual({});
  });
});

describe("Instagram feed", () => {
  const doc = page(`
    <article><header><a href="/nasa/">nasa</a></header><img alt="Photo of the Sun's corona" />
      <a href="/p/CxYz123_-a/">1d</a></article>
    <article><a href="/reel/Rr9/">reel</a></article>
    <article><p>a story, no post link</p></article>`);
  it("finds posts and reels, by their shortcode", () => {
    const got = sites.feedCards(doc, "https://www.instagram.com/").map((c) => c.item()!);
    expect(got.map((x) => x.id)).toEqual(["CxYz123_-a", "Rr9"]);
    expect(got[0].url).toBe("https://www.instagram.com/p/CxYz123_-a/");
    expect(got[1].url).toBe("https://www.instagram.com/reel/Rr9/");
  });
});

describe("Facebook feed", () => {
  const doc = page(`
    <div role="article"><h3>Kainat Klubu</h3><p>Planetarium night on Friday, everyone welcome</p>
      <a href="https://www.facebook.com/groups/123/posts/456/?__cft__=x&amp;__tn__=y">2h</a>
      <div role="article"><p>a comment</p></div>
    </div>
    <div aria-posinset="2"><strong>Someone</strong><p>A post with no link of its own</p></div>`);
  const href = "https://www.facebook.com/";

  it("gives one button per post, not per comment", () => {
    expect(sites.feedCards(doc, href)).toHaveLength(2);
  });

  it("cleans the post address of tracking parameters", () => {
    const x = sites.feedCards(doc, href)[0].item()!;
    expect(x.url).toBe("https://www.facebook.com/groups/123/posts/456/");
    expect(x.id).toBe(x.url);
  });

  it("names a post with no address by its text, linking back to the page", () => {
    const x = sites.feedCards(doc, href)[1].item()!;
    expect(x.id).toMatch(/^text:/);
    expect(x.url).toBe(href);
  });
});

it("gives no buttons on other sites", () => {
  expect(sites.feedCards(page("<article><a href='/p/x/'>x</a></article>"), "https://example.com/")).toEqual([]);
});
