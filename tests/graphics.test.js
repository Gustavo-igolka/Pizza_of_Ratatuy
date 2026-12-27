/* Browser-only regression tests for js/graphics.js.
 * Open tests/graphics.test.html through an HTTP server or GitHub Pages.
 * No game state, character art, or external dependencies are required.
 */
(function () {
  "use strict";

  const output = document.getElementById("results");
  const summary = document.getElementById("summary");
  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (!condition) throw new Error(message || "Assertion failed");
  }

  function equal(actual, expected, message) {
    assert(actual === expected, (message || "Values differ") + ": expected " + expected + ", got " + actual);
  }

  const pending = [];

  function test(name, fn) {
    pending.push(Promise.resolve().then(fn).then(function () {
      passed++;
      output.insertAdjacentHTML("beforeend", '<li class="pass">PASS — ' + name + "</li>");
    }).catch(function (error) {
      failed++;
      output.insertAdjacentHTML("beforeend", '<li class="fail">FAIL — ' + name + ": " + String(error.message || error) + "</li>");
    }));
  }

  const Graphics = window.Graphics;

  test("Graphics API is available", function () {
    assert(Graphics, "window.Graphics is missing");
    ["register", "registerMany", "load", "loadGroup", "draw", "normalizeAtlas", "createAnimation", "updateAnimation"].forEach(function (key) {
      equal(typeof Graphics[key], "function", key + " must be a function");
    });
  });

  test("normalizes Aseprite object-style frames", function () {
    const atlas = Graphics.normalizeAtlas({
      frames: {
        "walk-0.png": { frame: { x: 0, y: 0, w: 16, h: 20 }, duration: 80 },
        "walk-1.png": { frame: { x: 16, y: 0, w: 18, h: 20 }, duration: 120 }
      },
      meta: { frameTags: [{ name: "walk", from: 0, to: 1, direction: "forward" }] }
    });
    equal(atlas.frames["walk-0.png"].w, 16);
    equal(atlas.frames["walk-1.png"].duration, 120);
    equal(atlas.tags[0].name, "walk");
  });

  test("normalizes Aseprite array-style frames", function () {
    const atlas = Graphics.normalizeAtlas({
      frames: [
        { filename: "idle-0.png", frame: { x: 2, y: 3, w: 10, h: 12 }, duration: 100 },
        { filename: "idle-1.png", frame: { x: 12, y: 3, w: 10, h: 12 } }
      ]
    });
    equal(Object.keys(atlas.frames).length, 2);
    equal(atlas.frames["idle-0.png"].x, 2);
    equal(atlas.frames["idle-1.png"].duration, 100);
  });

  test("rejects malformed atlas frame rectangles", function () {
    let rejected = false;
    try {
      Graphics.normalizeAtlas({ frames: { broken: { frame: { x: 0, y: 0, w: -1, h: 4 } } } });
    } catch (_) { rejected = true; }
    assert(rejected, "invalid frame width should be rejected");
  });

  test("registers definitions and returns them", function () {
    const id = "test.image.definition";
    Graphics.register(id, { type: "image", src: "unused.png" });
    equal(Graphics.getDefinition(id).src, "unused.png");
  });

  test("rejects duplicate resource identifiers", function () {
    let rejected = false;
    try { Graphics.register("test.image.definition", { type: "image", src: "other.png" }); }
    catch (_) { rejected = true; }
    assert(rejected, "duplicate registration should throw");
  });

  test("load rejects unknown resource identifiers", async function () {
    let rejected = false;
    try { await Graphics.load("test.resource.does-not-exist"); }
    catch (_) { rejected = true; }
    assert(rejected, "unknown resource should reject");
  });

  test("loadGroup isolates missing-resource errors", async function () {
    const results = await Graphics.loadGroup(["test.missing.a", "test.missing.b"]);
    equal(results.length, 2);
    assert(results.every(function (item) { return item.ok === false; }), "each missing resource should fail independently");
  });

  test("draw renders the selected atlas frame rectangle", function () {
    let args = null;
    const ctx = {
      globalAlpha: 1,
      save: function () {},
      restore: function () {},
      drawImage: function () { args = Array.prototype.slice.call(arguments); }
    };
    const resource = {
      image: { tag: "mock-image" },
      data: { frames: { "frame-0": { x: 4, y: 5, w: 12, h: 14, duration: 100 } } }
    };
    assert(Graphics.draw(ctx, "test.atlas", 10, 20, 30, 40, { resource: resource, frame: "frame-0" }));
    equal(args[1], 4);
    equal(args[2], 5);
    equal(args[3], 12);
    equal(args[4], 14);
    equal(args[5], 10);
    equal(args[6], 20);
    equal(args[7], 30);
    equal(args[8], 40);
  });

  test("draw reports a missing atlas frame without drawing", function () {
    let calls = 0;
    const ctx = { globalAlpha: 1, save: function () {}, restore: function () {}, drawImage: function () { calls++; } };
    const resource = { image: {}, data: { frames: {} } };
    equal(Graphics.draw(ctx, "test.atlas", 0, 0, 10, 10, { resource: resource, frame: "missing" }), false);
    equal(calls, 0);
  });

  test("animation advances according to per-frame durations", function () {
    const atlas = {
      data: {
        frames: {
          "walk-0": { x: 0, y: 0, w: 8, h: 8, duration: 100 },
          "walk-1": { x: 8, y: 0, w: 8, h: 8, duration: 200 }
        },
        tags: [{ name: "walk", from: 0, to: 1 }]
      }
    };
    const state = Graphics.createAnimation("test.animation", "walk");
    equal(Graphics.updateAnimation(state, 50, atlas), "walk-0");
    equal(Graphics.updateAnimation(state, 75, atlas), "walk-1");
    equal(Graphics.updateAnimation(state, 200, atlas), "walk-0");
  });

  test("non-looping animation stops on its final frame", function () {
    const atlas = {
      data: {
        frames: {
          "once-0": { x: 0, y: 0, w: 8, h: 8, duration: 50 },
          "once-1": { x: 8, y: 0, w: 8, h: 8, duration: 50 }
        },
        tags: [{ name: "once", from: 0, to: 1 }]
      }
    };
    const state = Graphics.createAnimation("test.animation.once", "once", { loop: false });
    equal(Graphics.updateAnimation(state, 150, atlas), "once-1");
    equal(state.playing, false);
  });

  Promise.all(pending).then(function () {
    summary.textContent = passed + " passed, " + failed + " failed";
    summary.className = failed ? "fail" : "pass";
    document.title = (failed ? "FAIL" : "PASS") + " — Graphics tests";
  });
})();
