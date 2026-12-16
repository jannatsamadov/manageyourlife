// Saving any page from the browser extension (extension/pageinfo.js, #208): the address it is saved under,
// and what the page says about itself.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

type Info = { title: string; author: string; description: string; selection: string };
let cleanUrl: (u: string) => string;
let pageInfo: () => Info;

beforeAll(() => {
  const src = readFileSync(resolve(__dirname, "../../extension/pageinfo.js"), "utf8");
  ({ cleanUrl, pageInfo } = new Function(`${src}; return { cleanUrl: mylCleanUrl, pageInfo: mylPageInfo };`)());
});

describe("the address a page is saved under", () => {
  it("gives a YouTube video one address however it was opened", () => {
    const one = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    expect(cleanUrl("https://youtu.be/dQw4w9WgXcQ?si=abc&t=42")).toBe(one);
    expect(cleanUrl("https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1&index=3&pp=x")).toBe(one);
    expect(cleanUrl("https://www.youtube.com/watch?t=90&v=dQw4w9WgXcQ#comments")).toBe(one);
  });

  it("keeps a Short and a channel as they are, without share bits", () => {
    expect(cleanUrl("https://www.youtube.com/shorts/abc123?feature=share")).toBe("https://www.youtube.com/shorts/abc123");
    expect(cleanUrl("https://www.youtube.com/@nasa?si=z")).toBe("https://www.youtube.com/@nasa");
  });

  it("drops tracking parameters elsewhere and keeps the rest", () => {
    expect(cleanUrl("https://example.com/a?id=7&utm_source=x&fbclid=y#top")).toBe("https://example.com/a?id=7");
  });
});

describe("what a page says about itself", () => {
  afterEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    document.title = "";
    window.history.replaceState(null, "", "/");
  });

  it("reads an article's title, site and description", () => {
    window.history.replaceState(null, "", "/news/solar-max");
    document.title = "Solar max | Example";
    document.head.innerHTML = `
      <meta property="og:url" content="${location.origin}/news/solar-max" />
      <meta property="og:title" content="Solar maximum is here" />
      <meta property="og:site_name" content="Example News" />
      <meta name="description" content="The Sun reached the peak of its cycle." />`;
    expect(pageInfo()).toMatchObject({ title: "Solar maximum is here", author: "Example News", description: "The Sun reached the peak of its cycle." });
  });

  it("does not trust meta tags left from the page before (sites that change page without reloading)", () => {
    window.history.replaceState(null, "", "/second");
    document.head.innerHTML = `
      <meta property="og:url" content="${location.origin}/first" />
      <meta property="og:title" content="First page" />
      <meta property="og:description" content="About the first page" />`;
    document.title = "Second page";
    expect(pageInfo()).toMatchObject({ title: "Second page", description: "" });
  });

  it("falls back to the tab title on a bare page", () => {
    document.title = "Just a page";
    expect(pageInfo()).toEqual({ title: "Just a page", author: "", description: "", selection: "" });
  });
});
