/**
 * Real browser regression runner. Invoke from the existing Playwright harness:
 *   import { runNexusVoiceRegression } from "./runner.mjs";
 *   await runNexusVoiceRegression({ newBrowserContext, signInClerkUser, baseURL });
 *
 * The harness supplies its Clerk test-claims helper; this runner creates a
 * unique authorized-domain identity, never reads/writes cookies, and installs
 * the audio fixture before the first navigation. No network or voice APIs are
 * mocked. The fixture only supplies deterministic microphone audio and can
 * reject HTMLMediaElement.play for the autoplay test.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(here, "audio-fixture.js");
const consolePath = "/nexus/console";
const timeoutInference = 240_000;
const timeoutModel = 120_000;

export async function runNexusVoiceRegression({ newBrowserContext, signInClerkUser, baseURL }) {
  assert.equal(typeof newBrowserContext, "function", "Playwright context factory required");
  assert.equal(typeof signInClerkUser, "function", "Clerk claims helper required");
  assert.ok(baseURL, "Set baseURL to the running command-center origin");
  const email = `nexus.voice.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@tigongolfcarts.com`;
  const context = await newBrowserContext({ baseURL, timezoneId: "UTC" });
  context.setDefaultTimeout?.(10_000);
  context.setDefaultNavigationTimeout?.(60_000);
  const results = [];
  const failures = [];
  // Fail closed before any accidental paid-provider request can leave the browser.
  await context.route("**/api/nexus/conversations/*/messages", async route => {
    const body = route.request().postDataJSON();
    if (body?.provider !== "local" || body?.confirmPaid !== false) {
      failures.push({ scenario: "paid-provider guard", error: "Blocked non-local message request" });
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
  const audio = Object.fromEntries(await Promise.all(["one-shot", "ambient", "wake"].map(async name => [
    name, (await readFile(path.join(here, `${name}.wav`))).toString("base64"),
  ])));
  let firstPage;
  await context.addInitScript({ path: fixturePath });

  async function openConsole(reuse = false) {
    const page = reuse && firstPage ? firstPage : await context.newPage();
    if (page !== firstPage || page.url() === "about:blank") await page.goto(consolePath);
    const calls = [];
    const speech = [];
    const responses = [];
    page.on("request", request => {
      const url = new URL(request.url());
      if (request.method() === "POST" && url.pathname.includes("/conversations/") && url.pathname.endsWith("/messages")) {
        calls.push({ url: url.pathname, body: request.postDataJSON() });
      }
      if (request.method() === "POST" && url.pathname.endsWith("/speech")) speech.push({ url: url.pathname });
    });
    page.on("response", response => {
      const url = new URL(response.url());
      if (url.pathname.endsWith("/messages") || url.pathname.endsWith("/speech")) {
        responses.push({ path: url.pathname, status: response.status() });
      }
    });
    return { page, calls, speech, responses };
  }
  async function status(page, name, timeout = 15_000) {
    await page.waitForFunction(expected => [...document.querySelectorAll('[role="status"]')]
      .some(node => node.textContent?.trim().toLowerCase() === expected), name, { timeout });
  }
  async function listening(page, wake) {
    await page.getByRole("button", { name: wake ? "Listen for “Nexus”" : "Speak now" }).click();
    await status(page, wake ? "listening" : "recording", timeoutModel);
  }
  async function feed(page, wav) {
    return page.evaluate(bytes => window.__voiceFixture.feed(bytes), wav);
  }
  async function snapshot(page) {
    return page.evaluate(() => window.__voiceFixture.snapshot());
  }
  const transcript = page => page.locator("p").filter({ has: page.locator("strong", { hasText: /^You:$/ }) });
  const reply = page => page.locator("p").filter({ has: page.locator("strong", { hasText: /^NEXUS:$/ }) });
  async function captureStates(page) {
    return page.evaluate(() => window.__voiceFixture.events.map(({ state }) => state));
  }
  async function assertLocalCalls(calls, count) {
    assert.equal(calls.length, count, `expected ${count} message POST(s), got ${calls.length}`);
    for (const { body } of calls) {
      assert.equal(body.provider, "local");
      assert.equal(body.confirmPaid, false);
      assert.ok(body.content?.trim(), "message POST must contain recognized request text");
    }
  }
  async function deleteOwnConversations(page, calls) {
    const ids = [...new Set(calls.map(({ url }) => url.match(/\/conversations\/([^/]+)\/messages/)?.[1]).filter(Boolean))];
    for (const id of ids) {
      const response = await page.evaluate(async id => {
        const response = await fetch(`/api/nexus/conversations/${encodeURIComponent(id)}`, {
          method: "DELETE", credentials: "same-origin",
        });
        return { ok: response.ok, status: response.status };
      }, id);
      assert.ok(response.ok, `normal conversation DELETE failed (${response.status})`);
    }
  }
  async function runCase(name, body, reuse = false) {
    const { page, calls, speech, responses } = await openConsole(reuse);
    try {
      await body({ page, calls, speech, responses });
    } catch (error) {
      failures.push({ scenario: name, error: error instanceof Error ? error.message : String(error) });
    } finally {
      // Also release capture if an assertion failed before the scenario's stop.
      await page.evaluate(() => window.__voiceFixture.hidden()).catch(() => {});
      try {
        await deleteOwnConversations(page, calls);
      } catch (error) {
        failures.push({ scenario: `${name} cleanup`, error: error instanceof Error ? error.message : String(error) });
      }
      if (page !== firstPage) await page.close();
      results.push({ scenario: name, requests: calls.length, speechRequests: speech.length, responses });
    }
  }

  try {
    firstPage = await context.newPage();
    const signInUrl = await signInClerkUser({
      firstName: "Nexus", lastName: "Voice Regression", email, ttl: 3600, basePath: consolePath,
    });
    await firstPage.goto(signInUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await firstPage.getByRole("button", { name: "Speak now" }).waitFor({ state: "visible", timeout: 30_000 });
    await status(firstPage, "idle");

    await runCase("one-shot real Vosk/local reply/Piper", async ({ page, calls, speech, responses }) => {
      await listening(page, false);
      await feed(page, audio["one-shot"]);
      await transcript(page).waitFor({ state: "visible", timeout: timeoutInference });
      assert.match(await transcript(page).innerText(), /hello/i);
      await reply(page).waitFor({ state: "visible", timeout: timeoutInference });
      await page.waitForFunction(() => window.__voiceFixture.events.some(e => e.state === "speaking"));
      await assertLocalCalls(calls, 1);
      await page.waitForFunction(() => window.__voiceFixture.snapshot().inputPeak > 0.01
        && window.__voiceFixture.snapshot().outputPeak > 0.01, null, { timeout: timeoutInference });
      await status(page, "idle", timeoutInference);
      const metrics = await snapshot(page);
      assert.ok(metrics.liveTracks === 0 && metrics.openContexts === 0 && metrics.playing === 0);
      assert.ok(speech.length > 0, "real /speech request expected");
      assert.ok(responses.some(r => r.path.endsWith("/messages") && r.status === 200));
      assert.ok(responses.some(r => r.path.endsWith("/speech") && r.status === 200));
      results.push({ scenario: "one-shot metrics", transcript: await transcript(page).innerText(),
        states: await captureStates(page), ...metrics });
    }, true);

    await runCase("wake plus ignored ambient", async ({ page, calls, speech, responses }) => {
      await listening(page, true);
      const ambientDuration = await page.evaluate(bytes => window.__voiceFixture.feed(bytes), audio.ambient);
      await page.waitForTimeout(ambientDuration * 1000 + 3000);
      assert.equal(calls.length, 0, "ambient speech must not reach the message endpoint");
      assert.match((await page.getByRole("status").innerText()).toLowerCase(), /listening/);
      await feed(page, audio.wake);
      await transcript(page).waitFor({ state: "visible", timeout: timeoutInference });
      await reply(page).waitFor({ state: "visible", timeout: timeoutInference });
      await assertLocalCalls(calls, 1);
      await page.waitForFunction(() => window.__voiceFixture.snapshot().outputPeak > 0.01,
        null, { timeout: timeoutInference });
      await status(page, "listening", timeoutInference);
      assert.ok((await snapshot(page)).outputPeak > 0.01);
      assert.ok(speech.length > 0);
      assert.ok(responses.some(r => r.path.endsWith("/messages") && r.status === 200));
      assert.ok(responses.some(r => r.path.endsWith("/speech") && r.status === 200));
      await page.getByRole("button", { name: "Stop voice" }).click();
    });

    await runCase("stop while recording", async ({ page, calls }) => {
      await listening(page, false);
      assert.ok((await snapshot(page)).liveTracks > 0);
      await page.getByRole("button", { name: "Stop voice" }).click();
      await status(page, "idle");
      await page.waitForTimeout(2000);
      const metrics = await snapshot(page);
      assert.equal(calls.length, 0);
      assert.equal(metrics.liveTracks + metrics.openContexts + metrics.playing, 0);
      results.push({ scenario: "stop metrics", ...metrics });
    });

    await runCase("hidden/visible cleanup", async ({ page, calls }) => {
      await listening(page, true);
      await page.evaluate(() => window.__voiceFixture.hidden());
      await status(page, "idle");
      const hidden = await snapshot(page);
      assert.equal(hidden.liveTracks + hidden.openContexts + hidden.playing, 0);
      await page.evaluate(() => window.__voiceFixture.visible());
      await status(page, "idle");
      assert.equal(calls.length, 0);
      results.push({ scenario: "hidden metrics", ...hidden });
    });

    await runCase("blocked playback twice, then retry", async ({ page, calls }) => {
      await page.evaluate(() => window.__voiceFixture.blockNextPlays(2));
      await listening(page, false);
      await feed(page, audio["one-shot"]);
      await reply(page).waitFor({ state: "visible", timeout: timeoutInference });
      await page.getByRole("button", { name: "Play reply" }).waitFor({ state: "visible", timeout: timeoutInference });
      await assertLocalCalls(calls, 1);
      let metrics = await snapshot(page);
      assert.equal(metrics.liveTracks + metrics.openContexts, 0);
      await page.getByRole("button", { name: "Play reply" }).click();
      await page.getByRole("alert").filter({ hasText: /still blocked/i }).waitFor({ state: "visible" });
      await page.getByRole("button", { name: "Play reply" }).click();
      await page.waitForFunction(() => window.__voiceFixture.events.some(e => e.state === "speaking"));
      await page.waitForFunction(() => window.__voiceFixture.snapshot().outputPeak > 0.01, null, { timeout: 30_000 });
      await status(page, "idle", timeoutInference);
      assert.equal(await page.getByRole("button", { name: "Play reply" }).count(), 0);
      metrics = await snapshot(page);
      assert.equal(metrics.liveTracks + metrics.openContexts + metrics.playing, 0);
      results.push({ scenario: "blocked playback metrics", ...metrics });
    });

    await runCase("pending/playing cleanup and navigation", async ({ page, calls, speech }) => {
      await listening(page, false);
      const messageSent = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/messages"),
        { timeout: timeoutInference });
      const messageResponse = page.waitForResponse(r => r.url().includes("/messages"), { timeout: timeoutInference });
      // Observe rejection immediately even if request creation fails first.
      void messageResponse.catch(() => {});
      await feed(page, audio["one-shot"]);
      await messageSent;
      await page.evaluate(() => window.__voiceFixture.hidden());
      await status(page, "idle");
      await messageResponse;
      await page.waitForTimeout(1000);
      assert.equal(speech.length, 0, "hidden pending turn must not proceed to speech");
      assert.ok(await page.getByRole("status").innerText().then(x => x.toLowerCase() === "idle"));
      await page.evaluate(() => window.__voiceFixture.visible());
      await listening(page, true);
      await page.getByTestId("link-back-dashboard").click();
      await page.waitForURL("**/dashboard");
      const metrics = await snapshot(page);
      assert.equal(metrics.liveTracks + metrics.openContexts + metrics.playing, 0);
      await assertLocalCalls(calls, 1);
      results.push({ scenario: "pending/navigation metrics", ...metrics });
    });
    await runCase("hide during actual playback", async ({ page, calls, speech, responses }) => {
      await page.evaluate(() => {
        window.__voiceFixture.hideTriggered = false;
        const hideOnAudio = event => {
          if (event.detail?.state !== "speaking" || event.detail.level <= 0.01) return;
          window.__voiceFixture.hideTriggered = true;
          window.removeEventListener("nexus:voice-state", hideOnAudio);
          window.__voiceFixture.hidden();
        };
        window.addEventListener("nexus:voice-state", hideOnAudio);
      });
      await listening(page, false);
      await feed(page, audio["one-shot"]);
      await page.waitForFunction(() => window.__voiceFixture.hideTriggered,
        null, { timeout: timeoutInference });
      await status(page, "idle");
      await page.waitForTimeout(2000);
      const metrics = await snapshot(page);
      assert.ok(metrics.outputPeak > 0.01, "must hide only after real output RMS");
      assert.equal(metrics.liveTracks + metrics.openContexts + metrics.playing, 0);
      await assertLocalCalls(calls, 1);
      assert.ok(speech.length > 0);
      assert.ok(responses.some(r => r.path.endsWith("/messages") && r.status === 200));
      assert.ok(responses.some(r => r.path.endsWith("/speech") && r.status === 200));
      await page.evaluate(() => window.__voiceFixture.visible());
      await status(page, "idle");
      results.push({ scenario: "playback cleanup metrics", ...metrics });
    });
    const report = { results, failures };
    if (failures.length) {
      const error = new AggregateError(failures.map(f => new Error(`${f.scenario}: ${f.error}`)),
        "NEXUS voice regression failed");
      error.report = report;
      throw error;
    }
    return report;
  } finally {
    await context.close();
  }
}
