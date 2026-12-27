/* ===== GRAPHICS FOUNDATION: ASSET REGISTRY, LOADER, SPRITES, ANIMATION =====
 * This module is deliberately independent from game rules and animatronic AI.
 * Register resources with Graphics.register(id, definition), then load them
 * with Graphics.load(id). Missing resources fail softly and can use a fallback.
 */
(function (root) {
  "use strict";

  const definitions = new Map();
  const cache = new Map();
  const atlasCache = new Map();
  const animations = new Map();

  function report(error) {
    if (root.console && typeof root.console.warn === "function") {
      root.console.warn("[Graphics] " + error);
    }
  }

  function register(id, definition) {
    if (typeof id !== "string" || !id.trim()) throw new TypeError("Resource id must be a non-empty string.");
    if (!definition || typeof definition !== "object") throw new TypeError("Resource definition must be an object.");
    if (definitions.has(id)) throw new Error("Duplicate graphics resource id: " + id);
    definitions.set(id, Object.assign({}, definition));
    return id;
  }

  function registerMany(entries) {
    Object.keys(entries || {}).forEach(function (id) { register(id, entries[id]); });
  }

  function image(src) {
    if (cache.has(src)) return cache.get(src);
    const promise = new Promise(function (resolve, reject) {
      if (typeof root.Image !== "function") {
        reject(new Error("Image API is unavailable in this environment."));
        return;
      }
      const img = new root.Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("Could not load image: " + src)); };
      img.src = src;
    });
    cache.set(src, promise);
    promise.catch(function () { cache.delete(src); });
    return promise;
  }

  function json(src) {
    if (atlasCache.has(src)) return atlasCache.get(src);
    const promise = fetch(src).then(function (response) {
      if (!response.ok) throw new Error("Could not load atlas JSON (" + response.status + "): " + src);
      return response.json();
    });
    atlasCache.set(src, promise);
    promise.catch(function () { atlasCache.delete(src); });
    return promise;
  }

  function normalizeAtlas(data) {
    const source = data && data.frames;
    if (!source) throw new Error("Aseprite atlas has no frames collection.");
    const frames = Array.isArray(source)
      ? source.map(function (entry) { return [entry.filename, entry]; })
      : Object.keys(source).map(function (name) { return [name, source[name]]; });
    const normalized = {};
    frames.forEach(function (pair, index) {
      const name = pair[0] || String(index);
      const item = pair[1] || {};
      const frame = item.frame || item;
      if (![frame.x, frame.y, frame.w, frame.h].every(Number.isFinite) ||
          frame.x < 0 || frame.y < 0 || frame.w <= 0 || frame.h <= 0) {
        throw new Error("Invalid frame rectangle in atlas: " + name);
      }
      normalized[name] = {
        x: frame.x, y: frame.y, w: frame.w, h: frame.h,
        duration: Number.isFinite(item.duration) && item.duration > 0 ? item.duration : 100
      };
    });
    const tags = data.meta && Array.isArray(data.meta.frameTags) ? data.meta.frameTags : [];
    tags.forEach(function (tag) {
      if (!tag || typeof tag.name !== "string" || !tag.name ||
          !Number.isInteger(tag.from) || !Number.isInteger(tag.to) ||
          tag.from < 0 || tag.to < tag.from || tag.to >= frames.length) {
        throw new Error("Invalid animation tag in atlas metadata.");
      }
    });
    return { frames: normalized, tags: tags };
  }

  async function load(id) {
    if (!definitions.has(id)) throw new Error("Unknown graphics resource: " + id);
    const definition = definitions.get(id);
    if (definition.type === "image") return image(definition.src);
    if (definition.type === "atlas") {
      const parts = await Promise.all([image(definition.image), json(definition.json)]);
      return { image: parts[0], data: normalizeAtlas(parts[1]), raw: parts[1] };
    }
    throw new Error("Unsupported graphics resource type for " + id);
  }

  async function loadGroup(ids) {
    const results = await Promise.all((ids || []).map(async function (id) {
      try { return { id: id, ok: true, value: await load(id) }; }
      catch (error) { report(error.message); return { id: id, ok: false, error: error }; }
    }));
    return results;
  }

  function getDefinition(id) { return definitions.get(id) || null; }

  function draw(ctx, id, x, y, width, height, options) {
    options = options || {};
    const resource = options.resource;
    if (!resource) {
      report("draw() requires a loaded resource object for " + id);
      return false;
    }
    ctx.save();
    if (Number.isFinite(options.alpha)) ctx.globalAlpha *= Math.max(0, Math.min(1, options.alpha));
    if (options.flipX) {
      ctx.translate(x + width, y);
      ctx.scale(-1, 1);
      x = 0;
      y = 0;
    }
    if (typeof root.HTMLImageElement === "function" && resource instanceof root.HTMLImageElement) {
      ctx.drawImage(resource, x, y, width, height);
    } else if (resource.image && resource.data) {
      const frame = resource.data.frames[options.frame];
      if (!frame) {
        ctx.restore();
        report("Unknown atlas frame '" + options.frame + "' in " + id);
        return false;
      }
      ctx.drawImage(resource.image, frame.x, frame.y, frame.w, frame.h, x, y, width, height);
    } else {
      ctx.restore();
      report("Unsupported loaded resource for " + id);
      return false;
    }
    ctx.restore();
    return true;
  }

  function createAnimation(atlasId, tagName, options) {
    options = options || {};
    const state = { atlasId: atlasId, tagName: tagName, elapsed: 0, index: 0, playing: true, loop: options.loop !== false };
    animations.set(atlasId + ":" + tagName, state);
    return state;
  }

  function updateAnimation(state, dt, atlasResource) {
    if (!state || !atlasResource || !state.playing) return null;
    const tag = atlasResource.data.tags.find(function (item) { return item.name === state.tagName; });
    if (!tag) {
      report("Unknown animation tag '" + state.tagName + "' in " + state.atlasId);
      return null;
    }
    const names = Object.keys(atlasResource.data.frames);
    const sequence = names.slice(tag.from, tag.to + 1);
    if (!sequence.length) return null;
    state.elapsed += Math.max(0, dt || 0);
    let total = sequence.reduce(function (sum, name) { return sum + atlasResource.data.frames[name].duration; }, 0);
    if (state.loop && total > 0) state.elapsed %= total;
    else if (state.elapsed >= total) { state.elapsed = total; state.playing = false; }
    let time = state.elapsed;
    for (let i = 0; i < sequence.length; i++) {
      const frame = atlasResource.data.frames[sequence[i]];
      if (time < frame.duration || i === sequence.length - 1) {
        state.index = i;
        return sequence[i];
      }
      time -= frame.duration;
    }
    return sequence[sequence.length - 1];
  }

  root.Graphics = Object.freeze({
    register: register,
    registerMany: registerMany,
    load: load,
    loadGroup: loadGroup,
    getDefinition: getDefinition,
    draw: draw,
    createAnimation: createAnimation,
    updateAnimation: updateAnimation,
    normalizeAtlas: normalizeAtlas
  });
})(typeof window !== "undefined" ? window : globalThis);
