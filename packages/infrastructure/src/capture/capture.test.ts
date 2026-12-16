import {
  blueprintLimits,
  CaptureNotInScopeError,
  createProject,
  grantScope,
  type HostResolver,
  InvalidSectionError,
  namedViewports,
  readEvidence,
  revokeScopeGrant,
  SectionNotFoundError,
  SessionManager,
  viewportLabel,
} from "@velltric/core";
import { mkdtempSync, rmSync } from "node:fs";
import { chromium } from "playwright-core";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { RandomUuidV7ProjectIdSource } from "../workspace/random-uuid-v7-project-id-source.js";
import { RandomUuidV7ScopeGrantIdSource } from "../workspace/random-uuid-v7-scope-grant-id-source.js";
import { SqliteWorkspaceDatabase } from "../workspace/sqlite-workspace-database.js";
import { WhatwgUrlParser } from "../workspace/whatwg-url-parser.js";
import { FileArtifactStore } from "./file-artifact-store.js";
import { PlaywrightBrowser } from "./playwright-browser.js";
import { RandomUuidV7CaptureIdSource } from "./random-uuid-v7-capture-id-source.js";
import { RandomUuidV7SessionIdSource } from "./random-uuid-v7-session-id-source.js";

// These tests start Playwright's Chromium, which must be installed (see the
// package README). They talk only to a site on 127.0.0.1.

const closers: (() => unknown)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) {
    await close();
  }
});

/** Every kind of secret a page can carry, and some content worth keeping. */
const secrets = `<!doctype html>
<html><head>
<title>Visible title</title>
<meta name="csrf-token" content="csrf-secret-value">
<meta name="description" content="Write to owner@example.com">
<link rel="stylesheet" href="/app/site.css?token=css-link-secret">
<style>body { background: url("/app/bg.png?session=style-secret") } /* style comment secret */</style>
<script>window.config = { apiKey: "inline-script-secret" };</script>
</head><body>
<!-- comment secret -->
<p class="greeting" onclick="steal('handler-secret')">Hello visitor, mail owner@example.com</p>
<a href="https://user:password-secret@127.0.0.1/app/next?query=query-secret#fragment-secret">Next</a>
<form action="/app/send?form=form-secret"><input name="email" value="typed-secret"><input type="password" value="password-value-secret"><textarea>textarea-secret</textarea><input type="submit" value="Send"></form>
<div data-api-key="attribute-secret" title="Token 0123456789abcdef0123456789abcdef">Hex in title</div>
<img src="data:image/png;base64,AAAA" alt="inline image">
<iframe src="/app/frame"></iframe>
<canvas width="10" height="10"></canvas>
<div id="host"></div>
<details><summary>More</summary>details</details>
<meta http-equiv="refresh" content="30; url=/leak-refresh?secret=refresh">
<svg width="10" height="10"><rect width="10" height="10" fill="url(/leak-fill?secret=fill#x)" filter="u\\72l(/leak-filter?secret=filter)"/><style>rect { stroke: u&#114;l(/leak-entity?secret=entity) }</style></svg>
<style>--a:"x\f;background-image:url(/leak-formfeed?secret=formfeed);--b:"</style>
<style>p { --c:\\";background-image:url(/leak-escaped?secret=escaped);--d:" }</style>
<script>document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<style>.shadow-only { color: green }</style><b>shadow-secret</b>";</script>
</body></html>`;

/** A page with known structure and styles. */
const styled = `<!doctype html>
<html lang="pt-BR"><head><title>Styled page</title>
<style>
body { margin: 0; color: rgb(20, 20, 20); background: rgb(250, 250, 250); font: 16px/1.5 Georgia, serif }
h1 { color: rgb(200, 0, 0); font-size: 32px; font-weight: 700 }
a { color: rgb(0, 0, 238) }
button { font: 600 14px Arial, sans-serif; color: rgb(255, 255, 255); background: rgb(0, 100, 0) }
.hidden { display: none }
</style></head><body>
<header><nav><a href="/app/docs?page=2">Docs</a> <a href="https://elsewhere.example/">Out</a> <a href="mailto:team@example.com">Mail</a></nav></header>
<main><h1>Main title</h1><h2>Section</h2><p class="hidden">Not rendered</p>
<img src="/app/x.png" alt="x"><img src="/app/y.png">
<form><input type="email"><input type="checkbox"><select><option>1</option></select><button>Go</button></form></main>
</body></html>`;

const tall = `<!doctype html><html><body style="margin:0"><div style="height:20000px;background:linear-gradient(#fff,#000)">tall</div></body></html>`;

/** A page whose heading and layout change with the width it renders at. */
const responsive = `<!doctype html><title>Responsive</title>
<style>
  h1 { font-size: 40px }
  .wide { display: block }
  @media (max-width: 900px) { h1 { font-size: 28px } }
  @media (max-width: 500px) { h1 { font-size: 20px } .wide { display: none } }
</style>
<h1>Title</h1><nav class="wide"><a href="/app/a">A</a></nav>`;

/**
 * A page laid out with a sticky header, a flex row, a grid and media
 * queries: four grid columns from 768 pixels, more padding from 1024, and a
 * banner too wide below 500.
 */
const laidOut = `<!doctype html><html lang="en"><head><title>Layout</title>
<style>
  body { margin: 0; font: 16px/1.5 sans-serif }
  header { position: sticky; top: 0; height: 60px; display: flex; justify-content: space-between; align-items: center; padding: 0 24px }
  nav { display: flex; gap: 16px }
  main { max-width: 960px; margin: 0 auto; padding: 32px 16px }
  .row { display: flex; flex-wrap: wrap; gap: 12px 24px }
  .row > div { width: 100px; height: 50px }
  .grid { display: grid; grid-template-columns: [full-start] repeat(2, 1fr) [full-end]; grid-auto-rows: 80px; gap: 8px; margin-top: 24px }
  .banner { height: 10px }
  footer { height: 100px }
  @media (min-width: 768px) { .grid { grid-template-columns: repeat(4, 1fr) } }
  @media (width >= 1024px) { main { padding: 48px } }
  @media (max-width: 500px) { .banner { width: 600px } }
</style></head><body>
<header><a href="/app/">Logo</a><nav><a href="/app/a">A</a><a href="/app/b">B</a></nav></header>
<main><h1>Layout</h1>
<section class="row"><div></div><div></div><div></div></section>
<section class="grid"><div>1</div><div>2</div><div>3</div><div>4</div><div>5</div></section>
<div class="banner"></div>
</main>
<footer>Footer</footer>
</body></html>`;

/**
 * A page with a palette, headings sharing a text style, a card with a
 * border, a radius and a shadow, and custom properties declared on the root,
 * in a layer, and in a media query, where they are not read.
 */
const tokenized = `<!doctype html><html lang="en"><head><title>Tokens</title>
<style>
  @layer theme { :root, :host { --color-brand: #2563eb; --space-4: 1rem } }
  :root { --radius-md: 8px; --color-brand: rgb(37 99 235) /* brand */ }
  @media (prefers-color-scheme: dark) { :root { --color-ink: #f9fafb } }
  .card { --card-only: 1px }
  html { color: #111827; font: 16px/24px sans-serif }
  body { margin: 0; background: #ffffff }
  h1, h2 { font: 700 32px/40px sans-serif; letter-spacing: -0.5px; margin: 0 0 24px }
  p { margin: 0 0 16px }
  .card { border: 1px solid #e5e7eb; border-radius: var(--radius-md); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05); padding: 16px; margin-bottom: 16px }
  button { color: #ffffff; background: var(--color-brand); border: 0; border-radius: 9999px; padding: 8px 16px; margin: 0; font: 600 14px/20px sans-serif; letter-spacing: normal }
  .tag { border-top: 2px dashed oklch(0.7 0.1 150); border-radius: 4px 4px 0 0 }
</style></head><body>
<h1>Tokens</h1>
<div class="card"><h2>Card</h2><p>Text</p><button>Go</button></div>
<div class="tag">Tag</div>
</body></html>`;

/**
 * A page whose linked sheet loads late, before an inline sheet that
 * overrides it, with sheets for print, for a dark scheme, an alternate one
 * and one for the screen.
 */
const sheeted = `<!doctype html><html lang="en"><head><title>Sheets</title>
<link rel="stylesheet" href="/app/slow.css">
<style>:root { --brand: #222222 }</style>
<link rel="stylesheet" href="/app/print.css" media="print">
<style media="(prefers-color-scheme: dark)">:root { --dark: 1 }</style>
<link rel="alternate stylesheet" title="Alternate" href="/app/alternate.css">
<style media="screen">:root { --screen: 1 }</style>
</head><body><p>Sheets</p></body></html>`;

/**
 * A page with landmarks, a skipped heading level, a link whose only content
 * is an image without `alt`, a field named by its placeholder alone, a
 * `div` acting as a button, low-contrast, faded and gradient-backed text, a
 * small icon button, a decorative image, a hidden subtree and SVG text.
 */
const accessible = `<!doctype html><html lang="en"><head><title>Accessible</title>
<style>
  body { margin: 0; font: 16px/24px Arial, sans-serif; color: #111111; background: #ffffff }
  input { height: 32px; box-sizing: border-box }
  .low { color: #aaaaaa }
  .faded { opacity: 0.5 }
  .hero { background-image: linear-gradient(#000000, #333333); color: #ffffff }
  .icon { width: 16px; height: 16px; padding: 0; border: 0 }
</style></head><body>
<header><nav><a href="/app/a">Home</a> <a href="/app/b"><img src="/app/x.png" width="40" height="40"></a></nav></header>
<main>
<h1>Title</h1>
<h3>Skipped</h3>
<p class="low">Low contrast</p>
<p class="faded">Faded</p>
<div class="hero">Hero</div>
<form><input name="email" placeholder="placeholder-name-secret"> <label>Name <input name="n"></label></form>
<div role="button" tabindex="0">Fake</div>
<button class="icon" aria-label="label-name-secret"></button>
<img src="/app/deco.png" alt="" width="10" height="10">
<div aria-hidden="true"><button>Hidden</button></div>
<svg aria-hidden="true" width="60" height="20"><rect width="60" height="20" fill="#000000"/><text x="2" y="15" fill="#ffffff">Svg</text></svg>
</main>
<footer>Footer</footer>
</body></html>`;

/** A page painted on a dark canvas, with text on it and on a background. */
const dark = `<!doctype html><html><head><title>Dark</title>
<meta name="color-scheme" content="dark"></head><body>
<p>On the canvas</p><p style="background: #000000">On black</p>
</body></html>`;

/**
 * A page that repeats structures: four cards and a variant with a badge in a
 * grid, their icons drawn differently, three pricing plans whose lists differ
 * in length, and three footer columns of links; the cards share a class
 * carrying digits, and an icon button stands alone.
 */
const repeated = `<!doctype html><html lang="en"><head><title>Components</title>
<style>
  body { margin: 0; font: 16px/24px Arial, sans-serif; color: #111111; background: #ffffff }
  header { height: 50px }
  .icon { width: 16px; height: 16px; padding: 0; border: 0 }
  .grid { display: grid; grid-template-columns: repeat(3, 200px); grid-auto-rows: 150px; gap: 10px; margin: 0 }
  .card { padding: 8px; border: 1px solid #dddddd; border-radius: 8px; background: #fafafa; overflow: hidden }
  .plans { display: flex; gap: 10px; height: 200px }
  .plan { width: 180px; padding: 12px; box-shadow: 0 1px 2px #000000; border-radius: 4px; box-sizing: border-box; overflow: hidden }
  .basic { background: #eeeeee }
  .pro { background: #dddddd }
  footer { font-size: 14px }
  .col { display: inline-block; vertical-align: top; width: 150px; height: 120px; overflow: hidden }
</style></head><body>
<header><button class="icon" aria-label="Menu"><svg width="16" height="16"><path d="M0 0h16v16z"/></svg></button></header>
<main>
<div class="grid">
<article class="card user-48213 wide"><svg width="24" height="24"><path d="M0 0h24v24z"/></svg><h3>One</h3><p>Text</p></article>
<article class="user-48213 card"><svg width="24" height="24"><circle cx="12" cy="12" r="12"/></svg><h3>Two</h3><p>Text</p></article>
<article class="user-48213 card"><svg width="24" height="24"><path d="M0 0h24v24z"/><path d="M0 0h12v12z"/></svg><h3>Three</h3><p>Text</p></article>
<article class="card user-48213"><svg width="24" height="24"><path d="M0 0h24v24z"/></svg><h3>Four</h3><p>Text</p></article>
<article class="card user-48213 featured"><svg width="24" height="24"><path d="M0 0h24v24z"/></svg><span>New</span><h3>Five</h3><p>Text</p></article>
</div>
<div class="plans">
<section class="plan basic" aria-label="Basic"><h3>Basic</h3><ul><li>a</li><li>b</li></ul><button>Buy</button></section>
<section class="plan pro" aria-label="Pro"><h3>Pro</h3><ul><li>a</li><li>b</li><li>c</li></ul><button>Buy</button></section>
<section class="plan basic" aria-label="Team"><h3>Team</h3><ul><li>a</li><li>b</li><li>c</li><li>d</li></ul><button>Buy</button></section>
</div>
</main>
<footer><div class="col links_2"><h4>Product</h4><ul><li><a href="/app/a">a</a></li><li><a href="/app/b">b</a></li></ul></div><div class="col"><h4>Company</h4><ul><li><a href="/app/c">c</a></li><li><a href="/app/d">d</a></li><li><a href="/app/e">e</a></li></ul></div><div class="col"><h4>Help</h4><ul><li><a href="/app/f">f</a></li><li><a href="/app/g">g</a></li><li><a href="/app/h">h</a></li></ul></div></footer>
</body></html>`;

/** A page of more elements than the accessibility tree is read for. */
const crowded = `<!doctype html><title>Crowded</title><body>${"<i></i>".repeat(
  blueprintLimits.accessibilityElements,
)}</body>`;

/**
 * A page whose interactive elements change when hovered or focused: links,
 * a button with a transition, a card hovered through its link, a menu shown
 * on hover and a link whose hover background comes from outside the scope,
 * or from inside it.
 */
const stateful = `<!doctype html>
<html><head><title>States</title><style>
body { margin: 8px; font: 16px Arial, sans-serif; color: rgb(17, 17, 17) }
a { color: rgb(0, 0, 238); text-decoration: none }
a:hover { color: rgb(0, 0, 153); text-decoration: underline }
a:focus-visible { outline: 3px solid rgb(255, 0, 0) }
.button { border: 0; color: rgb(255, 255, 255); background: rgb(0, 100, 0); transition: background-color 0.3s }
.button:hover { background: rgb(0, 150, 0) }
.button:focus-visible { outline: 2px dashed rgb(255, 136, 0) }
.card { width: 200px; transition: box-shadow 0.5s }
.card:hover { box-shadow: rgb(0, 0, 0) 0px 4px 8px 0px }
.card:hover .title { color: rgb(200, 0, 0) }
.menu { display: none }
.has-menu:hover .menu { display: block }
.out:hover { background-image: url(/out/hover.png) }
.in:hover { background-image: url(/app/hover.png?v=1) }
</style></head><body>
<nav><a href="/app/a">A</a> <a href="/app/b">B</a></nav>
<button class="button">Buy</button>
<div class="card"><h3 class="title">Card</h3><a href="/app/c">More</a></div>
<div class="has-menu"><a href="/app/menu">Menu</a><ul class="menu"><li>One</li><li>Two</li></ul></div>
<p><a class="out" href="/app/out">Out</a> <a class="in" href="/app/in">In</a></p>
</body></html>`;

/**
 * A page with two cards, the first below the fold: inside it a heading, a
 * link, three repeated items, a button with a hover style and a tip shown on
 * hover; outside it a heading, links, repeated list items, a tip its hover
 * shows, and a panel hidden below 500 pixels.
 */
const sectioned = `<!doctype html>
<html lang="en"><head><title>Sections</title><style>
body { margin: 0; font: 16px Arial, sans-serif; color: rgb(17, 17, 17) }
header { height: 60px }
header h1 { margin: 0; font-size: 20px }
.spacer { height: 1200px }
.card { box-sizing: border-box; width: 600px; height: 400px; margin: 0 0 20px 40px; padding: 10px; overflow: hidden }
.item { height: 40px }
.buy { border: 0; color: rgb(255, 255, 255); background: rgb(0, 100, 0) }
.buy:hover { background: rgb(0, 150, 0) }
.tip, .inside-tip { display: none }
.card:hover + .tip { display: block }
.card:hover .inside-tip { display: block }
.out-item { height: 20px }
.panel { width: 300px; height: 100px }
@media (max-width: 500px) { .panel { display: none } }
.dark { background: rgb(17, 17, 17); padding: 10px }
.lit { color: rgb(255, 255, 255) }
.away { position: absolute; left: -9999px; width: 100px; height: 20px }
</style></head><body>
<header><h1>Outside title</h1><a href="/app/home">Home</a></header>
<div class="spacer"></div>
<section class="card"><h2>Inside heading</h2><a href="/app/inside">Inside link</a>
<article class="item"><h3>One</h3><p>a</p></article><article class="item"><h3>Two</h3><p>b</p></article><article class="item"><h3>Three</h3><p>c</p></article>
<button class="buy">Buy</button><p class="inside-tip">Inside tip</p></section>
<p class="tip">Outside tip</p>
<section class="card"><h2>Second card</h2></section>
<ul><li class="out-item"><a href="/app/x">x</a><span>1</span></li><li class="out-item"><a href="/app/y">y</a><span>2</span></li><li class="out-item"><a href="/app/z">z</a><span>3</span></li></ul>
<div class="panel"><h2>Panel</h2></div>
<button class="buy">Outside buy</button>
<div class="dark"><p class="lit">Light on dark</p></div>
<a class="away" href="/app/skip">Skip</a>
</body></html>`;

/**
 * A page in motion: transitions, CSS animations running, paused and naming
 * no keyframes, a reduced-motion rule, a Web Animation a script starts
 * under an identifier, and an animation in a shadow tree. The finite
 * animations last long enough to still run when the page is captured.
 */
const moving = `<!doctype html>
<html lang="en"><head><title>Motion</title><style>
body { margin: 0; font: 16px Arial, sans-serif }
.btn { transition: background-color .2s ease-out, transform 150ms cubic-bezier(.4,0,.2,1) 50ms }
.link { transition: color .3s }
.all { transition: all .5s linear }
@keyframes spin { from { transform: rotate(0) } to { transform: rotate(360deg) } }
@keyframes fade-in { 0% { opacity: 0; transform: translateY(8px) } 100% { opacity: 1; transform: none } }
@keyframes pulse { 50% { box-shadow: 0 0 0 6px #2255ee44; background: url(/app/pulse.png?token=keyframe-secret) } }
.spinner { width: 20px; height: 20px; animation: spin 1s linear infinite }
.hero { animation: fade-in 60s ease-out 200ms both }
.badge { display: inline-block; animation: pulse 2s ease-in-out 1000 }
.paused { height: 10px; animation: spin 1s linear infinite paused }
.unused { height: 10px; animation: nothing 1s }
@media (prefers-reduced-motion: reduce) { .spinner, .hero { animation: none } }
</style></head><body>
<button class="btn">Buy</button><a class="link" href="/app/x">Docs</a><div class="all">All</div>
<div class="spinner"></div><div class="hero-wrap"><h1 class="hero">Hello</h1></div><span class="badge">3</span>
<div class="paused"></div><div class="unused"></div>
<div id="wa">Web animation</div><div id="host"></div>
<script>
document.getElementById("wa").animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 800, iterations: Infinity, easing: "ease-in", id: "wa-secret" });
const root = document.getElementById("host").attachShadow({ mode: "open" });
root.innerHTML = "<style>@keyframes s { to { opacity: .2 } } p { animation: s 1s infinite }</style><p>shadow</p>";
</script>
</body></html>`;

/**
 * A page that loads a sheet and a script, an image through a redirect, an
 * image that is missing, one held in a `data:` URL, and two that the scope
 * refuses, one on another host. Every query is secret.
 */
const networked = `<!doctype html><title>Network</title>
<link rel="stylesheet" href="/app/net.css?token=net-query-secret">
<script src="/app/net.js?k=net-query-secret"></script>
<img src="/app/hop?x=net-query-secret">
<img src="/app/missing.png">
<img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='4' height='4'/%3E">
<img src="/outside.png">
<img src="http://other.invalid/p.png">`;

/** Paths the site was asked for, query strings left out. */
const served: string[] = [];

/** A page whose script never yields once loaded. */
const spinning = `<!doctype html><title>Spin</title>
<script>addEventListener("load", () => setTimeout(() => { for (;;) {} }, 0));</script>`;

async function site(): Promise<string> {
  const server: Server = createServer((request, response) => {
    const path = (request.url ?? "").split("?")[0] ?? "";
    served.push(path);
    if (path === "/app/site.css") {
      response.writeHead(200, { "content-type": "text/css" });
      response.end(
        "p { color: red } /* sheet comment secret */ div { background: url(/app/x.png?k=sheet-url-secret) }",
      );
      return;
    }
    if (path === "/app/slow.css") {
      setTimeout(() => {
        response.writeHead(200, { "content-type": "text/css" });
        response.end(":root { --brand: #111111; --linked: 1 }");
      }, 300);
      return;
    }
    if (path === "/app/print.css" || path === "/app/alternate.css") {
      response.writeHead(200, { "content-type": "text/css" });
      response.end(`:root { --${path.slice(5, -4)}: 1 }`);
      return;
    }
    if (path === "/app/net.css" || path === "/app/net.js") {
      response.writeHead(200, {
        "content-type": path.endsWith(".css") ? "text/css" : "text/javascript",
        "set-cookie": "session=net-cookie-secret",
      });
      response.end(path.endsWith(".css") ? "p { color: red }" : "var x = 1;");
      return;
    }
    if (path === "/app/hop") {
      response.writeHead(302, { location: "/app/net.png?n=net-query-secret" });
      response.end();
      return;
    }
    if (path === "/app/net.png") {
      response.writeHead(200, { "content-type": "image/png" });
      response.end(Buffer.alloc(2000, 1));
      return;
    }
    if (path === "/app/missing.png") {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("missing");
      return;
    }
    if (path === "/app/frame") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<style>p { color: blue }</style><p>frame-secret</p>");
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      path === "/app/tall"
        ? tall
        : path === "/app/styled"
          ? styled
          : path === "/app/responsive"
            ? responsive
            : path === "/app/layout"
              ? laidOut
              : path === "/app/tokens"
                ? tokenized
                : path === "/app/sheets"
                  ? sheeted
                  : path === "/app/spin"
                    ? spinning
                    : path === "/app/accessible"
                      ? accessible
                      : path === "/app/crowded"
                        ? crowded
                        : path === "/app/dark"
                          ? dark
                          : path === "/app/repeated"
                            ? repeated
                            : path === "/app/states"
                              ? stateful
                              : path === "/app/sections"
                                ? sectioned
                                : path === "/app/motion"
                                  ? moving
                                  : path === "/app/network"
                                    ? networked
                                    : secrets,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const address = server.address();
  const port =
    typeof address === "object" && address !== null ? address.port : 0;
  return `http://127.0.0.1:${String(port)}`;
}

async function setup(
  browserOptions: ConstructorParameters<typeof PlaywrightBrowser>[0] = {},
) {
  const directory = mkdtempSync(join(tmpdir(), "velltric-capture-"));
  closers.push(() => {
    rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 100,
    });
  });
  const database = SqliteWorkspaceDatabase.open(join(directory, "velltric.db"));
  closers.push(() => {
    database.close();
  });
  const artifactStore = await FileArtifactStore.open(
    join(directory, "artifacts"),
  );
  const hostResolver: HostResolver = { resolve: () => Promise.resolve([]) };
  const scope = {
    projectStore: database.projects,
    scopeGrantStore: database.scopeGrants,
    urlParser: new WhatwgUrlParser(),
    hostResolver,
  };
  const manager = new SessionManager({
    ...scope,
    browser: new PlaywrightBrowser(browserOptions),
    sessionIdSource: new RandomUuidV7SessionIdSource(),
    clock: { now: () => Date.now() },
    artifactStore,
    snapshotStore: database.snapshots,
    captureIdSource: new RandomUuidV7CaptureIdSource(),
    referenceStore: database.references,
    producer: { name: "velltric", version: "0.0.0-test" },
  });
  closers.push(() => manager.closeAll());
  const project = createProject(
    new RandomUuidV7ProjectIdSource(),
    database.projects,
    "Site",
  );
  const origin = await site();
  const grant = await grantScope(
    { ...scope, scopeGrantIdSource: new RandomUuidV7ScopeGrantIdSource() },
    {
      projectId: project.id,
      origin,
      pathPrefix: "/app",
      allowPrivateNetwork: true,
    },
  );
  const session = await manager.open(project.id);
  const read = async (evidenceId: Parameters<typeof readEvidence>[1]) =>
    new TextDecoder().decode(
      (
        await readEvidence(
          { snapshotStore: database.snapshots, artifactStore },
          evidenceId,
        )
      ).content,
    );
  const bytesOf = async (evidenceId: Parameters<typeof readEvidence>[1]) =>
    (
      await readEvidence(
        { snapshotStore: database.snapshots, artifactStore },
        evidenceId,
      )
    ).content;
  return {
    manager,
    session,
    origin,
    read,
    bytesOf,
    scope,
    project,
    grant,
    database,
  };
}

/** Width and height from a PNG's header. */
function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

describe("blueprints of real captures", () => {
  it("derives structure and computed styles from a real page and stores them", async () => {
    const { manager, session, origin, database } = await setup();
    await manager.navigate(session.id, `${origin}/app/styled?visit=1`);

    const { snapshot, blueprint } = await manager.capture(session.id);

    expect(snapshot.limitations).toStrictEqual([]);
    expect(blueprint).toBeDefined();
    expect(blueprint?.target).toMatchObject({
      url: `${origin}/app/styled`,
      title: "Styled page",
      language: "pt-BR",
    });
    expect(blueprint?.structure.headings).toStrictEqual([
      { level: 1, text: "Main title" },
      { level: 2, text: "Section" },
    ]);
    expect(blueprint?.structure.links).toStrictEqual({
      total: 3,
      sameOrigin: 1,
      otherOrigin: 1,
      nonHttp: 1,
      sameOriginPaths: ["/app/docs"],
    });
    expect(blueprint?.structure.images).toStrictEqual({
      total: 2,
      withoutAlt: 1,
    });
    expect(blueprint?.structure.forms).toMatchObject({
      total: 1,
      buttons: 1,
      fields: { email: 1, checkbox: 1, select: 1 },
    });
    expect(blueprint?.style.samples).toStrictEqual([
      expect.objectContaining({
        element: "body",
        color: "rgb(20, 20, 20)",
        backgroundColor: "rgb(250, 250, 250)",
        fontFamily: "Georgia, serif",
        fontSize: "16px",
        lineHeight: "24px",
      }),
      expect.objectContaining({
        element: "h1",
        color: "rgb(200, 0, 0)",
        fontSize: "32px",
        fontWeight: "700",
      }),
      expect.objectContaining({ element: "a", color: "rgb(0, 0, 238)" }),
      expect.objectContaining({
        element: "button",
        color: "rgb(255, 255, 255)",
        backgroundColor: "rgb(0, 100, 0)",
        fontFamily: "Arial, sans-serif",
        fontWeight: "600",
      }),
    ]);
    expect(blueprint?.style.colors[0]?.value).toBe("rgb(20, 20, 20)");
    expect(blueprint?.style.fontFamilies[0]?.value).toBe("Georgia, serif");
    expect(
      database.snapshots.findBlueprintOfSnapshot(snapshot.id),
    ).toStrictEqual(blueprint);
  }, 60_000);

  it("derives a blueprint of the hostile page with none of its secrets", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(session.id, `${origin}/app/page?visit=query-secret`);

    const { blueprint } = await manager.capture(session.id);
    const serialized = JSON.stringify(blueprint);

    expect(blueprint?.target.title).toBe("Visible title");
    // The link names port 80, another origin than the test server's.
    expect(blueprint?.structure.links).toStrictEqual({
      total: 1,
      sameOrigin: 0,
      otherOrigin: 1,
      nonHttp: 0,
      sameOriginPaths: [],
    });
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("owner@example.com");
    expect(serialized).not.toContain("0123456789abcdef");
  }, 60_000);
});

describe("scans at responsive viewports", () => {
  it("captures each viewport at its size, and each blueprint shows the page as it renders there", async () => {
    const { manager, session, origin, bytesOf, database, project } =
      await setup();

    const scanned = await manager.scan(
      session.id,
      `${origin}/app/responsive`,
      [namedViewports.mobile, namedViewports.tablet, namedViewports.desktop],
      { beforeViewport: () => true, afterNavigation: () => true },
    );
    const captures = scanned.map((viewport) =>
      "capture" in viewport ? viewport.capture : undefined,
    );

    expect(
      scanned.map((viewport) => viewportLabel(viewport.viewport)),
    ).toStrictEqual(["mobile", "tablet", "desktop"]);
    expect(captures.map((capture) => capture?.snapshot.viewport)).toStrictEqual(
      [
        { width: 390, height: 844 },
        { width: 768, height: 1024 },
        { width: 1280, height: 800 },
      ],
    );
    // The h1 sample follows the media queries.
    expect(
      captures.map(
        (capture) =>
          capture?.blueprint?.style.samples.find(
            (sample) => sample.element === "h1",
          )?.fontSize,
      ),
    ).toStrictEqual(["20px", "28px", "40px"]);
    expect(
      captures.map((capture) =>
        capture?.snapshot.limitations.includes("device_not_emulated"),
      ),
    ).toStrictEqual([true, true, false]);
    // Screenshots are as wide as their viewport.
    const widths: number[] = [];
    for (const capture of captures) {
      const shot = capture?.evidence.find((item) => item.kind === "screenshot");
      widths.push(
        shot === undefined ? 0 : pngSize(await bytesOf(shot.id)).width,
      );
    }
    expect(widths).toStrictEqual([390, 768, 1280]);
    expect(
      database.snapshots.findLatestBlueprint(project.id, {
        width: 390,
        height: 844,
      })?.id,
    ).toBe(captures[0]?.blueprint?.id);

    // The session renders at desktop again.
    await manager.navigate(session.id, `${origin}/app/responsive`);
    const after = await manager.capture(session.id);
    expect(after.snapshot.viewport).toStrictEqual({ width: 1280, height: 800 });
  }, 60_000);
});

describe("scans at sizes without a name", () => {
  it("captures at each size, the device not emulated only below desktop width", async () => {
    const { manager, session, origin, bytesOf } = await setup();

    const scanned = await manager.scan(
      session.id,
      `${origin}/app/responsive`,
      [
        { width: 480, height: 700 },
        { width: 1920, height: 1080 },
      ],
      { beforeViewport: () => true, afterNavigation: () => true },
    );
    const captures = scanned.map((viewport) =>
      "capture" in viewport ? viewport.capture : undefined,
    );

    expect(
      captures.map((capture) => [
        capture?.snapshot.viewport,
        capture?.snapshot.limitations.includes("device_not_emulated"),
        capture?.blueprint?.style.samples.find(
          (sample) => sample.element === "h1",
        )?.fontSize,
      ]),
    ).toStrictEqual([
      [{ width: 480, height: 700 }, true, "20px"],
      [{ width: 1920, height: 1080 }, false, "40px"],
    ]);
    const widths: number[] = [];
    for (const capture of captures) {
      const shot = capture?.evidence.find((item) => item.kind === "screenshot");
      widths.push(
        shot === undefined ? 0 : pngSize(await bytesOf(shot.id)).width,
      );
    }
    expect(widths).toStrictEqual([480, 1920]);
  }, 60_000);
});

describe("layout of real captures", () => {
  it("records the page's regions, containers, spacing and breakpoints as each viewport renders them", async () => {
    const { manager, session, origin } = await setup();

    const scanned = await manager.scan(
      session.id,
      `${origin}/app/layout`,
      [namedViewports.mobile, namedViewports.desktop],
      { beforeViewport: () => true, afterNavigation: () => true },
    );
    const [mobile, desktop] = scanned.map((viewport) => {
      const blueprint =
        "capture" in viewport ? viewport.capture?.blueprint : undefined;
      return blueprint?.schemaVersion === 9 ? blueprint.layout : undefined;
    });
    // Boxes that depend on no font: text widths differ between systems.
    const boxes = (layout: typeof mobile) =>
      layout?.regions
        .filter((region) => region.element !== "nav")
        .map((region) => [region.element, region.box]);
    const containers = (layout: typeof mobile) =>
      layout?.containers.map((container) => [
        container.element,
        container.display,
        container.direction ?? `${String(container.columns)} columns`,
        container.wrap ?? `${String(container.rows)} rows`,
        container.rowGap,
        container.columnGap,
        container.justifyContent,
        container.alignItems,
        container.children,
      ]);

    // The banner is too wide below 500 pixels: the content is wider than the viewport.
    expect(mobile?.page).toStrictEqual({
      width: 616,
      height: 844,
      horizontalOverflow: true,
    });
    expect(desktop?.page).toStrictEqual({
      width: 1280,
      height: 800,
      horizontalOverflow: false,
    });
    expect(mobile?.regions.map((region) => region.element)).toStrictEqual([
      "header",
      "nav",
      "main",
      "h1",
      "section",
      "section",
      "footer",
    ]);
    expect(mobile?.regions[0]).toMatchObject({
      display: "flex",
      position: "sticky",
    });
    expect(mobile?.regions[1]?.box).toMatchObject({ y: 18, height: 24 });
    expect(boxes(mobile)).toStrictEqual([
      ["header", { x: 0, y: 0, width: 390, height: 60 }],
      ["main", { x: 0, y: 60, width: 390, height: 495 }],
      ["h1", { x: 16, y: 113, width: 358, height: 48 }],
      ["section", { x: 16, y: 183, width: 358, height: 50 }],
      ["section", { x: 16, y: 257, width: 358, height: 256 }],
      ["footer", { x: 0, y: 555, width: 390, height: 100 }],
    ]);
    expect(boxes(desktop)).toStrictEqual([
      ["header", { x: 0, y: 0, width: 1280, height: 60 }],
      ["main", { x: 112, y: 60, width: 1056, height: 439 }],
      ["h1", { x: 160, y: 129, width: 960, height: 48 }],
      ["section", { x: 160, y: 199, width: 960, height: 50 }],
      ["section", { x: 160, y: 273, width: 960, height: 168 }],
      ["footer", { x: 0, y: 499, width: 1280, height: 100 }],
    ]);

    // Largest first; the grid has two columns below 768 pixels, four above.
    const header = [
      "header",
      "flex",
      "row",
      "nowrap",
      "normal",
      "normal",
      "space-between",
      "center",
      2,
    ];
    const row = [
      "section",
      "flex",
      "row",
      "wrap",
      "12px",
      "24px",
      "normal",
      "normal",
      3,
    ];
    const nav = [
      "nav",
      "flex",
      "row",
      "nowrap",
      "16px",
      "16px",
      "normal",
      "normal",
      2,
    ];
    expect(containers(mobile)).toStrictEqual([
      [
        "section",
        "grid",
        "2 columns",
        "3 rows",
        "8px",
        "8px",
        "normal",
        "normal",
        5,
      ],
      header,
      row,
      nav,
    ]);
    expect(containers(desktop)).toStrictEqual([
      [
        "section",
        "grid",
        "4 columns",
        "2 rows",
        "8px",
        "8px",
        "normal",
        "normal",
        5,
      ],
      header,
      row,
      nav,
    ]);
    expect(mobile?.containers[0]?.box).toStrictEqual({
      x: 16,
      y: 257,
      width: 358,
      height: 256,
    });

    // Flex items are blockified, so the links count as blocks.
    for (const layout of [mobile, desktop]) {
      expect(layout?.display).toStrictEqual({
        block: 17,
        inline: 0,
        "inline-block": 0,
        flex: 3,
        "inline-flex": 0,
        grid: 1,
        "inline-grid": 0,
        table: 0,
        other: 0,
      });
      expect(layout?.positioned).toStrictEqual({
        relative: 0,
        absolute: 0,
        fixed: 0,
        sticky: 1,
      });
      expect(layout?.spacing.gap).toStrictEqual([
        { value: "16px", uses: 2 },
        { value: "8px", uses: 2 },
        { value: "12px", uses: 1 },
        { value: "24px", uses: 1 },
      ]);
      expect(layout?.breakpoints).toStrictEqual([
        { feature: "max-width", width: "500px", conditions: 1 },
        { feature: "min-width", width: "768px", conditions: 1 },
        { feature: "min-width", width: "1024px", conditions: 1 },
      ]);
    }
    // Margins set to auto are reported as the space they take.
    expect(mobile?.spacing.margin).toStrictEqual([
      { value: "21.44px", uses: 2 },
      { value: "24px", uses: 1 },
    ]);
    expect(desktop?.spacing.margin).toStrictEqual([
      { value: "112px", uses: 2 },
      { value: "21.44px", uses: 2 },
      { value: "24px", uses: 1 },
    ]);
    expect(mobile?.spacing.padding).toStrictEqual([
      { value: "16px", uses: 2 },
      { value: "24px", uses: 2 },
      { value: "32px", uses: 2 },
    ]);
    expect(desktop?.spacing.padding).toStrictEqual([
      { value: "48px", uses: 4 },
      { value: "24px", uses: 2 },
    ]);
  }, 60_000);
});

describe("tokens of real captures", () => {
  it("records the palette, text styles, spacing, radii, borders, shadows and root custom properties as the page renders them", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(session.id, `${origin}/app/tokens`);

    const { blueprint } = await manager.capture(session.id);
    const tokens =
      blueprint?.schemaVersion === 9 ? blueprint.tokens : undefined;

    expect(tokens).toStrictEqual({
      colors: {
        text: [
          { value: "#111827", elements: 7 },
          { value: "#ffffff", elements: 1 },
        ],
        background: [
          { value: "#2563eb", elements: 1 },
          { value: "#ffffff", elements: 1 },
        ],
        // The tag's dashed top border keeps its color space.
        border: [
          { value: "#e5e7eb", elements: 1 },
          { value: "oklch(0.7 0.1 150)", elements: 1 },
        ],
      },
      typography: [
        {
          fontFamily: "sans-serif",
          fontSize: "16px",
          fontWeight: "400",
          lineHeight: "24px",
          letterSpacing: "normal",
          elements: 5,
          usedBy: ["body", "p"],
        },
        {
          fontFamily: "sans-serif",
          fontSize: "32px",
          fontWeight: "700",
          lineHeight: "40px",
          letterSpacing: "-0.5px",
          elements: 2,
          usedBy: ["h1", "h2"],
        },
        {
          fontFamily: "sans-serif",
          fontSize: "14px",
          fontWeight: "600",
          lineHeight: "20px",
          letterSpacing: "normal",
          elements: 1,
          usedBy: ["button"],
        },
      ],
      spacing: [
        { value: "8px", uses: 2 },
        { value: "16px", uses: 8 },
        { value: "24px", uses: 2 },
      ],
      radii: [
        { value: "4px 4px 0px 0px", elements: 1 },
        { value: "8px", elements: 1 },
        { value: "9999px", elements: 1 },
      ],
      borderWidths: [
        { value: "1px", uses: 4 },
        { value: "2px", uses: 1 },
      ],
      shadows: [{ value: "rgba(0, 0, 0, 0.05) 0px 1px 2px 0px", elements: 1 }],
      // Declared on the root, the layer's first; neither the media query's
      // nor the card's.
      customProperties: [
        { name: "--color-brand", value: "rgb(37 99 235)" },
        { name: "--space-4", value: "1rem" },
        { name: "--radius-md", value: "8px" },
      ],
    });
    expect(blueprint?.limitations).toStrictEqual([]);
  }, 60_000);

  it("reads the sheets in document order, custom properties only from those that apply on screen", async () => {
    const { manager, session, origin, read } = await setup();
    await manager.navigate(session.id, `${origin}/app/sheets`);

    const { blueprint, evidence } = await manager.capture(session.id);

    // The inline sheet comes after the linked one, whenever that loaded.
    expect(
      blueprint?.schemaVersion === 9
        ? blueprint.tokens.customProperties
        : undefined,
    ).toStrictEqual([
      { name: "--brand", value: "#222222" },
      { name: "--linked", value: "1" },
      { name: "--screen", value: "1" },
    ]);
    const css = evidence.find((item) => item.kind === "css");
    if (css === undefined) throw new Error("no css evidence");
    const text = await read(css.id);
    const order = ["#111111", "#222222", "--print", "--dark", "--screen"].map(
      (part) => text.indexOf(part),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toStrictEqual(order.toSorted((a, b) => a - b));
  }, 60_000);
});

describe("accessibility of real captures", () => {
  it("records what the accessibility tree exposes, the contrast of text and small targets, without names", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(session.id, `${origin}/app/accessible`);

    const { blueprint } = await manager.capture(session.id);
    const accessibility =
      blueprint?.schemaVersion === 9 ? blueprint.accessibility : undefined;

    expect(blueprint?.limitations).toStrictEqual([]);
    expect(accessibility?.roles).toStrictEqual({
      banner: 1,
      navigation: 1,
      main: 1,
      complementary: 0,
      contentinfo: 1,
      form: 1,
      region: 0,
      search: 0,
      heading: 2,
      link: 2,
      button: 2,
      image: 1,
      textbox: 2,
      searchbox: 0,
      checkbox: 0,
      radio: 0,
      combobox: 0,
      listbox: 0,
      slider: 0,
      spinbutton: 0,
      switch: 0,
      dialog: 0,
      list: 0,
      table: 0,
      tablist: 0,
      tab: 0,
      menu: 0,
      menuitem: 0,
    });
    expect(accessibility?.genericWidgets).toMatchObject({ button: 1, link: 0 });
    expect(accessibility?.names.named).toMatchObject({
      link: 1,
      button: 2,
      image: 0,
      textbox: 2,
    });
    expect(accessibility?.names.unnamed).toMatchObject({
      link: 1,
      button: 0,
      image: 1,
      textbox: 0,
    });
    expect(accessibility?.names.sources).toStrictEqual({
      contents: 2,
      attribute: 1,
      related_element: 1,
      placeholder: 1,
      other: 0,
    });
    const [link, image] = accessibility?.names.examples ?? [];
    expect(accessibility?.names.examples).toStrictEqual([
      { role: "link", element: "a", box: link?.box },
      { role: "image", element: "img", box: image?.box },
    ]);
    expect(link?.box).not.toBeNull();
    expect(image?.box).toMatchObject({ width: 40, height: 40 });
    expect(accessibility?.headings).toStrictEqual({
      levels: [1, 0, 1, 0, 0, 0],
      skipped: 1,
    });
    // The link, the headings, the low paragraph, the label, the div button,
    // the hidden button and the footer; the faded paragraph, the text on a
    // gradient and the SVG text are unknown.
    const [low] = accessibility?.contrast.examples ?? [];
    expect(low?.box).toMatchObject({ x: 0, height: 24 });
    expect(accessibility?.contrast).toStrictEqual({
      checked: 8,
      unknown: 3,
      below: { normal: 1, large: 0 },
      examples: [
        {
          element: "p",
          box: low?.box,
          color: "#aaaaaa",
          background: "#ffffff",
          ratio: 2.32,
          fontSize: "16px",
          fontWeight: "400",
          large: false,
        },
      ],
    });
    expect(
      Object.entries(accessibility?.targets.small ?? {}).filter(
        ([, count]) => count > 0,
      ),
    ).toStrictEqual([["button", 1]]);
    const [icon] = accessibility?.targets.examples ?? [];
    expect(accessibility?.targets.examples).toStrictEqual([
      { role: "button", element: "button", box: icon?.box },
    ]);
    expect(icon?.box).toMatchObject({ width: 16, height: 16 });
    expect(JSON.stringify(blueprint)).not.toContain("name-secret");
  }, 60_000);

  it("leaves text on a dark canvas unknown, and checks it on a background", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(session.id, `${origin}/app/dark`);

    const { blueprint } = await manager.capture(session.id);

    expect(
      blueprint?.schemaVersion === 9 && blueprint.accessibility?.contrast,
    ).toStrictEqual({
      checked: 1,
      unknown: 1,
      below: { normal: 0, large: 0 },
      examples: [],
    });
  }, 60_000);

  it("leaves the accessibility tree, the states and the running animations unread on a page of too many elements", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(session.id, `${origin}/app/crowded`);

    const { blueprint } = await manager.capture(session.id);

    expect(blueprint?.schemaVersion === 9 && blueprint.accessibility).toBe(
      null,
    );
    expect(blueprint?.schemaVersion === 9 && blueprint.states).toBe(null);
    expect(blueprint?.schemaVersion === 9 && blueprint.motion.running).toBe(
      null,
    );
    expect(blueprint?.limitations).toStrictEqual([
      "accessibility_not_captured",
      "running_animations_not_captured",
      "states_not_captured",
    ]);
  }, 60_000);
});

describe("components of real captures", () => {
  it("lists the structures a page repeats, outermost first, without text or unsafe class names", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(session.id, `${origin}/app/repeated`);

    const { blueprint } = await manager.capture(session.id);

    expect(blueprint?.limitations).toStrictEqual([]);
    const at = (x: number, y: number, width: number, height: number) => ({
      x,
      y,
      width,
      height,
    });
    // The variant card is another shape, the icon button stands alone, and
    // the lists and links are inside the plans and columns. An icon's own
    // paths are not part of the card, but count among its elements: the
    // columns hold 25 elements in all, the cards and the plans 21 each.
    expect(
      blueprint?.schemaVersion === 9 ? blueprint.components : undefined,
    ).toStrictEqual({
      found: 3,
      items: [
        {
          id: "component-1",
          element: "div",
          role: null,
          outline: "div > (h4, ul)",
          classes: ["col"],
          instances: 3,
          elements: { min: 7, max: 9 },
          parents: { total: 1, grid: 0, flex: 0, other: 1 },
          width: { min: 150, max: 150 },
          height: { min: 120, max: 120 },
          boxes: [
            at(0, 560, 150, 120),
            at(150, 560, 150, 120),
            at(300, 560, 150, 120),
          ],
          styles: {
            backgroundColor: "rgba(0, 0, 0, 0)",
            color: "#111111",
            fontSize: "14px",
            fontWeight: "400",
            padding: "0px",
            borderWidth: "0px",
            borderRadius: "0px",
            boxShadow: "none",
          },
        },
        {
          id: "component-2",
          element: "article",
          role: null,
          outline: "article > (svg, h3, p)",
          classes: ["card"],
          instances: 4,
          elements: { min: 5, max: 6 },
          parents: { total: 1, grid: 1, flex: 0, other: 0 },
          width: { min: 200, max: 200 },
          height: { min: 150, max: 150 },
          boxes: [
            at(0, 50, 200, 150),
            at(210, 50, 200, 150),
            at(420, 50, 200, 150),
            at(0, 210, 200, 150),
          ],
          styles: {
            backgroundColor: "#fafafa",
            color: "#111111",
            fontSize: "16px",
            fontWeight: "400",
            padding: "8px",
            borderWidth: "1px",
            borderRadius: "8px",
            boxShadow: "none",
          },
        },
        {
          id: "component-3",
          element: "section",
          role: "region",
          outline: "section > (h3, ul, button)",
          classes: ["plan"],
          instances: 3,
          elements: { min: 6, max: 8 },
          parents: { total: 1, grid: 0, flex: 1, other: 0 },
          width: { min: 180, max: 180 },
          height: { min: 200, max: 200 },
          boxes: [
            at(0, 360, 180, 200),
            at(190, 360, 180, 200),
            at(380, 360, 180, 200),
          ],
          styles: {
            backgroundColor: null,
            color: "#111111",
            fontSize: "16px",
            fontWeight: "400",
            padding: "12px",
            borderWidth: "0px",
            borderRadius: "4px",
            boxShadow: "rgb(0, 0, 0) 0px 1px 2px 0px",
          },
        },
      ],
    });
    // Headings keep their text in the structure, never in components.
    const text = JSON.stringify(
      blueprint?.schemaVersion === 9 ? blueprint.components : undefined,
    );
    for (const left of ["Basic", "Product", "/app/a", "Menu", "New"]) {
      expect(text).not.toContain(left);
    }
    for (const left of ["user-48213", "links_2", "wide", "featured"]) {
      expect(JSON.stringify(blueprint)).not.toContain(left);
    }
  }, 60_000);
});

describe("states of real captures", () => {
  it("records what hover and focus change and reveal, forced by the browser, with outside requests blocked", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(session.id, `${origin}/app/states`);
    served.length = 0;

    const { blueprint } = await manager.capture(session.id);

    expect(blueprint?.limitations).toStrictEqual([]);
    const states =
      blueprint?.schemaVersion === 9 ? blueprint.states : undefined;
    const summary = (state: "hover" | "focus") => ({
      changed: states?.[state].changed,
      groups: states?.[state].groups.map(({ boxes, ...group }) => ({
        ...group,
        boxes: boxes.length,
      })),
      revealed: states?.[state].revealed.elements,
    });
    const link = { element: "a", role: "link", component: null };
    expect(states?.targets).toBe(7);
    expect(states?.focusable).toBe(7);
    const hovered = { property: "color", from: "#0000ee", to: "#000099" };
    const underlined = {
      property: "text-decoration-line",
      from: "none",
      to: "underline",
    };
    // The transition ends before the read; the card and its title change
    // through the link inside it, and the menu shows through its own.
    expect(summary("hover")).toStrictEqual({
      changed: 9,
      groups: [
        { ...link, elements: 4, boxes: 4, changes: [hovered, underlined] },
        {
          ...link,
          elements: 2,
          boxes: 2,
          changes: [
            hovered,
            { property: "background-image", from: "none", to: "url()" },
            underlined,
          ],
        },
        {
          element: "button",
          role: "button",
          component: null,
          elements: 1,
          boxes: 1,
          changes: [
            { property: "background-color", from: "#006400", to: "#009600" },
          ],
        },
        {
          element: "div",
          role: null,
          component: null,
          elements: 1,
          boxes: 1,
          changes: [
            {
              property: "box-shadow",
              from: "none",
              to: "rgb(0, 0, 0) 0px 4px 8px 0px",
            },
          ],
        },
        {
          element: "h3",
          role: "heading",
          component: null,
          elements: 1,
          boxes: 1,
          changes: [{ property: "color", from: "#111111", to: "#c80000" }],
        },
      ],
      revealed: 3,
    });
    // An outline's width is `medium` while it has no style.
    expect(summary("focus")).toStrictEqual({
      changed: 7,
      groups: [
        {
          ...link,
          elements: 6,
          boxes: 5,
          changes: [
            { property: "outline-style", from: "none", to: "solid" },
            { property: "outline-color", from: "#0000ee", to: "#ff0000" },
          ],
        },
        {
          element: "button",
          role: "button",
          component: null,
          elements: 1,
          boxes: 1,
          changes: [
            { property: "outline-style", from: "none", to: "dashed" },
            { property: "outline-color", from: "#ffffff", to: "#ff8800" },
            { property: "outline-width", from: "3px", to: "2px" },
          ],
        },
      ],
      revealed: 0,
    });
    // Forced, then cleared: a capture after it shows the page as before.
    const again = await manager.capture(session.id);
    expect(again.blueprint?.style).toStrictEqual(blueprint?.style);
    expect(
      again.blueprint?.schemaVersion === 9 ? again.blueprint.states : null,
    ).toStrictEqual(states);
    // A hover background is requested: inside the scope it is served,
    // outside it is blocked.
    expect(served).toContain("/app/hover.png");
    expect(served).not.toContain("/out/hover.png");
  }, 60_000);
});

describe("motion of real captures", () => {
  it("records the declared transitions and animations, their keyframes, and what runs, without the page's identifiers", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(session.id, `${origin}/app/motion`);

    const { blueprint } = await manager.capture(session.id);

    expect(blueprint?.limitations).toStrictEqual(["shadow_roots_not_captured"]);
    const motion =
      blueprint?.schemaVersion === 9 ? blueprint.motion : undefined;
    const withoutBoxes = <T extends { boxes: readonly unknown[] }>({
      boxes,
      ...group
    }: T) => ({ ...group, boxes: boxes.length });
    expect(motion?.transitions.elements).toBe(3);
    expect(motion?.transitions.groups.map(withoutBoxes)).toStrictEqual([
      {
        element: "button",
        component: null,
        elements: 1,
        boxes: 1,
        transitions: [
          {
            property: "background-color",
            duration: 200,
            delay: 0,
            easing: "ease-out",
          },
          {
            property: "transform",
            duration: 150,
            delay: 50,
            easing: "cubic-bezier(0.4, 0, 0.2, 1)",
          },
        ],
      },
      {
        element: "a",
        component: null,
        elements: 1,
        boxes: 1,
        transitions: [
          { property: "color", duration: 300, delay: 0, easing: "ease" },
        ],
      },
      {
        element: "div",
        component: null,
        elements: 1,
        boxes: 1,
        transitions: [
          { property: "all", duration: 500, delay: 0, easing: "linear" },
        ],
      },
    ]);
    const animation = {
      delay: 0,
      iterations: null,
      direction: "normal",
      fillMode: "none",
      playState: "running",
      declared: true,
    };
    const spin = {
      ...animation,
      name: "spin",
      duration: 1000,
      easing: "linear",
    };
    expect(motion?.animations.elements).toBe(5);
    expect(
      motion?.animations.groups.map((group) => [
        group.element,
        group.elements,
        group.animations,
      ]),
    ).toStrictEqual([
      ["div", 1, [spin]],
      [
        "h1",
        1,
        [
          {
            ...animation,
            name: "fade-in",
            duration: 60_000,
            delay: 200,
            easing: "ease-out",
            iterations: 1,
            fillMode: "both",
          },
        ],
      ],
      [
        "span",
        1,
        [
          {
            ...animation,
            name: "pulse",
            duration: 2000,
            easing: "ease-in-out",
            iterations: 1000,
          },
        ],
      ],
      ["div", 1, [{ ...spin, playState: "paused" }]],
      [
        "div",
        1,
        [
          {
            ...animation,
            name: "nothing",
            duration: 1000,
            easing: "ease",
            iterations: 1,
            declared: false,
          },
        ],
      ],
    ]);
    expect(motion?.keyframes).toStrictEqual([
      {
        name: "spin",
        steps: [
          {
            offsets: [0],
            declarations: [{ property: "transform", value: "rotate(0)" }],
          },
          {
            offsets: [100],
            declarations: [{ property: "transform", value: "rotate(360deg)" }],
          },
        ],
      },
      {
        name: "fade-in",
        steps: [
          {
            offsets: [0],
            declarations: [
              { property: "opacity", value: "0" },
              { property: "transform", value: "translateY(8px)" },
            ],
          },
          {
            offsets: [100],
            declarations: [
              { property: "opacity", value: "1" },
              { property: "transform", value: "none" },
            ],
          },
        ],
      },
      {
        name: "pulse",
        steps: [
          {
            offsets: [50],
            declarations: [
              { property: "box-shadow", value: "0 0 0 6px #2255ee44" },
              { property: "background", value: "url()" },
            ],
          },
        ],
      },
    ]);
    // Paused animations, those naming no keyframes and those of shadow
    // trees are not counted.
    expect(motion?.running).toMatchObject({
      cssAnimations: 3,
      cssTransitions: 0,
      webAnimations: 1,
    });
    expect(motion?.running?.groups.map(withoutBoxes)).toStrictEqual([
      {
        element: "div",
        component: null,
        elements: 1,
        boxes: 1,
        timing: {
          duration: 800,
          delay: 0,
          easing: "ease-in",
          iterations: null,
          direction: "normal",
          fillMode: "none",
          playState: "running",
        },
      },
    ]);
    expect(motion?.durations).toStrictEqual([
      { milliseconds: 1000, elements: 3 },
      { milliseconds: 150, elements: 1 },
      { milliseconds: 200, elements: 1 },
      { milliseconds: 300, elements: 1 },
      { milliseconds: 500, elements: 1 },
      // The Web Animation's, which a script started.
      { milliseconds: 800, elements: 1 },
      { milliseconds: 2000, elements: 1 },
      { milliseconds: 60_000, elements: 1 },
    ]);
    expect(motion?.easings).toStrictEqual([
      { value: "linear", elements: 3 },
      { value: "ease", elements: 2 },
      { value: "ease-out", elements: 2 },
      { value: "cubic-bezier(0.4, 0, 0.2, 1)", elements: 1 },
      { value: "ease-in", elements: 1 },
      { value: "ease-in-out", elements: 1 },
    ]);
    expect(motion?.reducedMotion).toStrictEqual({ rules: 1 });
    const json = JSON.stringify(blueprint);
    expect(json).not.toContain("wa-secret");
    expect(json).not.toContain("keyframe-secret");
  }, 60_000);

  it("records a section's motion only, with the page's keyframes and reduced-motion rules", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(session.id, `${origin}/app/motion`);

    const { blueprint } = await manager.capture(session.id, ".hero-wrap");

    const motion =
      blueprint?.schemaVersion === 9 ? blueprint.motion : undefined;
    expect(motion?.transitions.elements).toBe(0);
    expect(motion?.animations.elements).toBe(1);
    expect(motion?.keyframes?.map((rule) => rule.name)).toStrictEqual([
      "fade-in",
    ]);
    expect(motion?.running).toStrictEqual({
      cssAnimations: 1,
      cssTransitions: 0,
      webAnimations: 0,
      groups: [],
    });
    expect(motion?.reducedMotion).toStrictEqual({ rules: 1 });
  }, 60_000);
});

describe("network of real captures", () => {
  it("records the page's requests, refused ones included, without queries, headers or bodies", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(
      session.id,
      `${origin}/app/network?v=net-query-secret`,
    );

    const { blueprint } = await manager.capture(session.id);

    expect(blueprint?.limitations).toStrictEqual([]);
    const network =
      blueprint?.schemaVersion === 9 ? blueprint.network : undefined;
    const requests = (type: keyof NonNullable<typeof network>["types"]) =>
      network?.types[type].requests;
    expect(network).toMatchObject({
      requests: 8,
      inline: 1,
      redirects: 1,
      statuses: {
        "2xx": 4,
        "3xx": 1,
        "4xx": 1,
        "5xx": 0,
        other: 0,
        failed: 0,
        refused: 2,
        pending: 0,
      },
      protocols: { "http/1.1": 6, h2: 0, h3: 0, other: 0 },
    });
    expect(requests("document")).toBe(1);
    expect(requests("stylesheet")).toBe(1);
    expect(requests("script")).toBe(1);
    expect(network?.types.image).toMatchObject({ requests: 5, refused: 2 });
    expect(network?.origins).toStrictEqual([
      {
        origin,
        firstParty: true,
        requests: 6,
        bytes: network?.bytes,
      },
    ]);
    expect(network?.largest[0]).toMatchObject({
      type: "image",
      origin,
      path: "/app/net.png",
      mimeType: "image/png",
      status: 200,
    });
    expect(
      network?.largest.map((resource) => resource.path).toSorted(),
    ).toStrictEqual([
      "/app/hop",
      "/app/missing.png",
      "/app/net.css",
      "/app/net.js",
      "/app/net.png",
      "/app/network",
    ]);
    expect(network?.largest.find((r) => r.path === "/app/hop")?.status).toBe(
      302,
    );
    const stored = JSON.stringify(blueprint);
    expect(stored).not.toContain("net-query-secret");
    expect(stored).not.toContain("net-cookie-secret");
    expect(stored).not.toContain("other.invalid");
  }, 60_000);

  it("records the same requests at every capture of a navigation, none the forced states made", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(session.id, `${origin}/app/states`);

    const first = await manager.capture(session.id);
    const second = await manager.capture(session.id);

    const networkOf = (blueprint: typeof first.blueprint) =>
      blueprint?.schemaVersion === 9 ? blueprint.network : undefined;
    // Forcing hover loaded the background image, after the requests were read.
    expect(served).toContain("/app/hover.png");
    expect(networkOf(first.blueprint)?.types.document.requests).toBe(1);
    expect(networkOf(first.blueprint)?.types.image.requests).toBe(0);
    expect(networkOf(second.blueprint)).toStrictEqual(
      networkOf(first.blueprint),
    );
  }, 60_000);

  it("records a section's blueprint with the page's requests", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(session.id, `${origin}/app/sections`);

    const { blueprint } = await manager.capture(session.id, ".card");

    const network =
      blueprint?.schemaVersion === 9 ? blueprint.network : undefined;
    expect(network?.types.document.requests).toBe(1);
    expect(network?.origins[0]).toMatchObject({ origin, firstParty: true });
  }, 60_000);
});

describe("sections of real captures", () => {
  it("observes only the first element a selector matches, below the fold, with a screenshot of its box", async () => {
    const { manager, session, origin, read, bytesOf, database, project } =
      await setup();
    await manager.navigate(session.id, `${origin}/app/sections`);
    const page = await manager.capture(session.id);

    const { snapshot, evidence, blueprint } = await manager.capture(
      session.id,
      ".card",
    );

    expect(snapshot.section).toBe(".card");
    expect(blueprint?.schemaVersion).toBe(9);
    if (blueprint?.schemaVersion !== 9) {
      throw new Error("Expected a blueprint of schema version 9.");
    }
    expect(blueprint.target).toMatchObject({
      title: "Sections",
      language: "en",
      viewport: { width: 1280, height: 800 },
      section: {
        selector: ".card",
        matches: 2,
        box: { x: 40, y: 1260, width: 600, height: 400 },
      },
    });
    expect(blueprint.coverage.notCovered).toContain("outside_section");
    expect(blueprint.structure.headings).toStrictEqual([
      { level: 2, text: "Inside heading" },
      { level: 3, text: "One" },
      { level: 3, text: "Two" },
      { level: 3, text: "Three" },
    ]);
    expect(blueprint.structure.links).toMatchObject({
      total: 1,
      sameOriginPaths: ["/app/inside"],
    });
    expect(
      blueprint.components.items.map((item) => [item.outline, item.instances]),
    ).toStrictEqual([["article > (h3, p)", 3]]);
    // The link and the button inside; the tip outside is left out.
    expect(blueprint.states?.targets).toBe(2);
    expect(blueprint.states?.hover.revealed.elements).toBe(1);
    expect(
      blueprint.states?.hover.groups.map((group) => group.element),
    ).toContain("button");
    expect(blueprint.accessibility?.headings.levels).toStrictEqual([
      0, 1, 3, 0, 0, 0,
    ]);

    const dom = evidence.find((item) => item.kind === "dom");
    const html = dom === undefined ? "" : await read(dom.id);
    expect(html).toContain("Inside heading");
    expect(html).not.toContain("Outside title");
    expect(html).not.toContain("Second card");
    const shot = evidence.find((item) => item.kind === "screenshot");
    expect(
      shot === undefined ? undefined : pngSize(await bytesOf(shot.id)),
    ).toStrictEqual({ width: 600, height: 400 });

    // The newest blueprint is the page's; the section's is read by snapshot.
    expect(database.snapshots.findLatestBlueprint(project.id)?.id).toBe(
      page.blueprint?.id,
    );
    expect(database.snapshots.findBlueprintOfSnapshot(snapshot.id)?.id).toBe(
      blueprint.id,
    );
  }, 60_000);

  it.each([
    ["a selector the browser refuses", "main >>", InvalidSectionError],
    ["a selector matching nothing", ".missing", SectionNotFoundError],
    ["an element not rendered", ".tip", SectionNotFoundError],
    ["an element drawn outside the page", ".away", SectionNotFoundError],
  ])(
    "stores nothing for %s",
    async (_description, selector, failure) => {
      const { manager, session, origin, database, project } = await setup();
      await manager.navigate(session.id, `${origin}/app/sections`);

      await expect(
        manager.capture(session.id, selector),
      ).rejects.toBeInstanceOf(failure);
      expect(database.snapshots.listSnapshots(project.id, 10)).toStrictEqual(
        [],
      );
    },
    60_000,
  );

  it("reads a section's contrast against the background it is drawn on", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(session.id, `${origin}/app/sections`);

    const { blueprint } = await manager.capture(session.id, ".lit");

    // White text on the dark background of an element around the section.
    expect(
      blueprint?.schemaVersion === 9
        ? blueprint.accessibility?.contrast
        : undefined,
    ).toMatchObject({ checked: 1, unknown: 0, below: { normal: 0 } });
  }, 60_000);

  it("fails only the viewports where the section is not rendered", async () => {
    const { manager, session, origin } = await setup();

    const scanned = await manager.scan(
      session.id,
      `${origin}/app/sections`,
      [namedViewports.mobile, namedViewports.tablet, namedViewports.desktop],
      { beforeViewport: () => true, afterNavigation: () => true },
      ".panel",
    );

    expect(
      scanned.map((viewport) =>
        "error" in viewport
          ? viewport.error instanceof SectionNotFoundError
          : viewport.capture?.blueprint?.schemaVersion === 9
            ? [
                viewport.capture.snapshot.section,
                viewport.capture.blueprint.target.section?.matches,
                viewport.capture.blueprint.target.section?.box.width,
                viewport.capture.blueprint.target.section?.box.height,
              ]
            : undefined,
      ),
    ).toStrictEqual([true, [".panel", 1, 300, 100], [".panel", 1, 300, 100]]);
  }, 90_000);
});

describe("scans at responsive viewports, with hostile pages", () => {
  it("loads a URL with a fragment again at every viewport", async () => {
    const { manager, session, origin } = await setup();

    const scanned = await manager.scan(
      session.id,
      `${origin}/app/responsive#top`,
      [namedViewports.mobile, namedViewports.desktop],
      { beforeViewport: () => true, afterNavigation: () => true },
    );

    // A navigation to the same URL with a fragment alone would not load the
    // page again, and would answer no status.
    expect(
      scanned.map((viewport) =>
        "navigation" in viewport ? viewport.navigation.status : undefined,
      ),
    ).toStrictEqual([200, 200]);
  }, 60_000);

  it("is not held by a page whose script never yields", async () => {
    const { manager, session, origin } = await setup({
      navigationTimeout: 3000,
      resizeTimeout: 1000,
    });
    const started = Date.now();

    const scanned = await manager.scan(
      session.id,
      `${origin}/app/spin`,
      [namedViewports.mobile, namedViewports.desktop],
      // The spinning page is not captured: only leaving it is tested.
      { beforeViewport: () => true, afterNavigation: () => false },
    );

    expect(
      scanned.map((viewport) => viewportLabel(viewport.viewport)),
    ).toStrictEqual(["mobile", "desktop"]);
    // Every step is bounded: clearing, resizing and navigating.
    expect(Date.now() - started).toBeLessThan(30_000);
  }, 60_000);
});

describe("capture with the Playwright browser", () => {
  it("stores sanitized evidence of the page, with none of its secrets", async () => {
    const { manager, session, origin, read, bytesOf } = await setup();
    await manager.navigate(session.id, `${origin}/app/page?visit=query-secret`);

    const { snapshot, evidence } = await manager.capture(session.id);

    expect(snapshot.url).toBe(`${origin}/app/page`);
    expect(snapshot.viewport).toStrictEqual({ width: 1280, height: 800 });
    expect(snapshot.complete).toBe(true);
    expect(snapshot.limitations).toStrictEqual([
      "canvas_not_captured",
      "frames_not_captured",
      "shadow_roots_not_captured",
    ]);
    expect(evidence.map((item) => item.kind)).toStrictEqual([
      "screenshot",
      "dom",
      "css",
    ]);

    const [screenshot, dom, css] = evidence;
    if (screenshot === undefined || dom === undefined || css === undefined) {
      throw new Error("missing evidence");
    }
    const html = await read(dom.id);
    const sheets = await read(css.id);
    for (const content of [html, sheets]) {
      expect(content).not.toMatch(/secret/i);
      expect(content).not.toContain("owner@example.com");
      expect(content).not.toContain("0123456789abcdef0123456789abcdef");
    }
    expect(html).toContain("Hello visitor, mail [redacted]");
    expect(html).toContain("Visible title");
    expect(html).toContain('<input type="submit" value="Send">');
    expect(html).toContain('href="https://127.0.0.1/app/next"');
    expect(html).toContain('<img src="[redacted-url]" alt="inline image">');
    expect(sheets).toContain("p { color: red }");
    expect(sheets).toContain("/* source: http://127.0.0.1:");
    expect(sheets).not.toContain("color: blue");
    expect(sheets).not.toContain("shadow-only");
    expect(sheets).not.toContain(":host");

    const png = await bytesOf(screenshot.id);
    expect([...png.slice(0, 8)]).toStrictEqual([
      137, 80, 78, 71, 13, 10, 26, 10,
    ]);
    expect(pngSize(png).width).toBe(1280);
    expect(png.length).toBe(screenshot.byteSize);
  }, 90_000);

  it("stores HTML that fetches nothing when it is opened in a browser", async () => {
    const { manager, session, origin, read } = await setup();
    await manager.navigate(session.id, `${origin}/app/page`);
    const { evidence } = await manager.capture(session.id);
    const dom = evidence.find((item) => item.kind === "dom");
    if (dom === undefined) throw new Error("no dom evidence");
    const html = await read(dom.id);

    // Serve the evidence from a server that records every request, and open
    // it in a browser with no guard at all.
    const requests: string[] = [];
    const server: Server = createServer((request, response) => {
      requests.push(request.url ?? "");
      response.writeHead(200, { "content-type": "text/html" });
      response.end(request.url === "/evidence.html" ? html : "");
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    closers.push(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });
    const address = server.address();
    const port =
      typeof address === "object" && address !== null ? address.port : 0;
    const browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true,
    });
    closers.push(() => browser.close());
    const page = await browser.newPage();
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });

    await page.goto(`http://127.0.0.1:${String(port)}/evidence.html`);
    await page.waitForTimeout(1_500);

    expect(requests).toStrictEqual(["/evidence.html"]);
    expect(dialogs).toStrictEqual([]);
    // Paths stay; their query strings, which held the secrets, are gone.
    expect(html).toContain("/leak-fill");
    expect(html).not.toMatch(/secret/i);
  }, 90_000);

  it("clips the screenshot of a very tall page and records it", async () => {
    const { manager, session, origin, bytesOf } = await setup();
    await manager.navigate(session.id, `${origin}/app/tall`);

    const { snapshot, evidence } = await manager.capture(session.id);
    const screenshot = evidence.find((item) => item.kind === "screenshot");
    if (screenshot === undefined) throw new Error("no screenshot");

    expect(snapshot.limitations).toStrictEqual(["screenshot_clipped"]);
    expect(pngSize(await bytesOf(screenshot.id))).toStrictEqual({
      width: 1280,
      height: 16_384,
    });
  }, 90_000);

  it("captures nothing once the page is no longer in scope", async () => {
    const { manager, session, origin, scope, project, grant, database } =
      await setup();
    await manager.navigate(session.id, `${origin}/app/page`);
    revokeScopeGrant(scope, { projectId: project.id, grantId: grant.id });

    let error: unknown;
    try {
      await manager.capture(session.id);
    } catch (failure) {
      error = failure;
    }

    expect(error).toBeInstanceOf(CaptureNotInScopeError);
    expect(database.snapshots.listSnapshots(project.id, 10)).toStrictEqual([]);
  }, 90_000);
});
