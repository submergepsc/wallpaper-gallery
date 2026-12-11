import { releaseVideo } from "../shared/media.mjs";
import { isVideoCandidate, mediaPlan } from "../shared/media-plan.mjs";
import { profiles } from "../shared/visual-profile.mjs";
import { shaderLayer } from "./shader-renderer.mjs";

const abortError = () => new DOMException("Wallpaper loading cancelled", "AbortError");

function loadElement(element, candidate, signal) {
  return new Promise((resolve, reject) => {
    const video = isVideoCandidate(candidate.kind);
    const event = video ? "loadeddata" : "load";
    let limit;
    const finish = (error) => {
      clearTimeout(limit);
      signal.removeEventListener("abort", aborted);
      element.removeEventListener(event, ready);
      element.removeEventListener("error", failed);
      if (error) reject(error);
      else resolve();
    };
    const ready = () => finish();
    const failed = () => finish(new Error("媒体无法加载。"));
    const aborted = () => finish(abortError());
    signal.addEventListener("abort", aborted, { once: true });
    element.addEventListener(event, ready, { once: true });
    element.addEventListener("error", failed, { once: true });
    const timeout = video ? 10_000 : 6000;
    limit = setTimeout(() => finish(new Error("媒体加载超时。")), timeout);
    if (signal.aborted) aborted();
    else element.src = candidate.url;
  });
}

function transitionFrames(type) {
  switch (type) {
    case "slide-up": return [{ opacity: 0, translate: "0 6%" }, { opacity: 1, translate: "0 0" }];
    case "zoom-fade": return [{ opacity: 0, scale: "1.05" }, { opacity: 1, scale: "1" }];
    case "blur-fade": return [{ opacity: 0, filter: "blur(12px)" }, { opacity: 1, filter: "blur(0)" }];
    default: return [{ opacity: 0 }, { opacity: 1 }];
  }
}

function drawParticles(canvas, type, seconds) {
  if (type === "none") return;
  const w = Math.max(1, Math.min(1000, canvas.clientWidth));
  const h = Math.max(1, Math.min(700, canvas.clientHeight));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, w, h);
  const rain = type === "rain";
  const dust = type === "dust";
  context.fillStyle = dust ? "#ffe5a67a" : "#e4efffc5";
  context.strokeStyle = "#99bde072";
  context.lineWidth = 1;
  context.beginPath();
  for (let i = 1; i <= (rain ? 75 : 38); i += 1) {
    const x = (i * 127.2 + h + seconds * (rain ? 90 : 4) + Math.sin(seconds + i) * 10) % w;
    const y = (i * 93.7 + seconds * (rain ? 460 : dust ? 9 : 26)) % h;
    if (rain) {
      context.moveTo(x, y);
      context.lineTo(x - 5, y - 20);
    } else {
      const radius = dust ? .65 + i % 4 / 4 : .7 + i % 5 / 3;
      context.moveTo(x + radius, y);
      context.arc(x, y, radius, 0, Math.PI * 2);
    }
  }
  if (rain) context.stroke();
  else context.fill();
}

export class StageRenderer {
  constructor(hero, callbacks) {
    this.hero = hero;
    this.stack = hero.querySelector(".stage-stack");
    this.particles = hero.querySelector(".stage-particles");
    this.callbacks = callbacks;
    this.version = 0;
    this.paused = true;
    this.pointer = [0.5, 0.5];
    this.time = 0;
    this.lastFrame = 0;
    this.status = "idle";
    this.events = [];
    this.frame = this.frame.bind(this);
    const screen = hero.querySelector(".stage-screen");
    screen.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch" || !this.opts?.config.visual.parallaxStrength) return;
      const rect = screen.getBoundingClientRect();
      this.pointer = [(event.clientX - rect.x) / rect.width, (event.clientY - rect.y) / rect.height];
    });
    screen.addEventListener("pointerleave", () => { this.pointer = [.5, .5]; });
  }

  log(message) {
    this.events = [...this.events.slice(-29), { time: new Date().toLocaleTimeString("zh-CN"), message }];
    this.callbacks.update?.();
  }

  cancelPending() {
    this.version += 1;
    this.job?.abort();
    this.job = null;
    this.releaseTransition();
    this.status = this.front ? (this.paused ? "paused" : "active") : "idle";
  }

  releaseTransition() {
    this.animation?.cancel();
    this.animation = null;
    this.retired?.dispose();
    this.retired = null;
  }

  releaseFront() {
    this.front?.dispose();
    this.front = null;
    this.hero.removeAttribute("data-stage-kind");
  }

  clear() {
    this.cancelPending();
    this.releaseFront();
    this.resumeVideo = null;
    this.status = "idle";
    this.stopFrame();
    this.releasePreload();
    this.callbacks.update?.();
  }

  leave() {
    const { element, entry, candidate } = this.front ?? {};
    const resumeVideo = element?.tagName === "VIDEO" ? { id: entry.id, url: candidate.url, time: element.currentTime } : null;
    this.clear();
    this.resumeVideo = resumeVideo;
  }

  releasePreload() {
    if (!this.preloadImage) return;
    this.preloadImage?.removeAttribute("src");
    this.preloadImage = null;
    this.preloadId = null;
    this.bufferedId = null;
    this.callbacks.preloaded?.();
  }

  preload(entry) {
    if (!entry || !entry.cover || this.preloadId === entry.id) return;
    this.releasePreload();
    const image = new Image();
    this.preloadImage = image;
    this.preloadId = entry.id;
    image.addEventListener("load", () => {
      if (this.preloadImage !== image) return;
      this.bufferedId = entry.id;
      this.callbacks.preloaded?.();
    }, { once: true });
    image.src = entry.cover;
  }

  async makeLayer(entry, candidate, signal, failed) {
    const wrap = document.createElement("div");
    wrap.className = "stage-slot";
    const shader = candidate.kind === "shader" ? shaderLayer(candidate.shader, { onError: failed }) : null;
    const video = isVideoCandidate(candidate.kind);
    const element = shader ? null : document.createElement(video ? "video" : "img");
    if (element) {
      element.className = "stage-media";
      element.setAttribute("aria-hidden", "true");
    }
    if (video) {
      element.muted = true;
      element.defaultMuted = true;
      element.playsInline = true;
      element.preload = "auto";
      element.addEventListener("ended", () => this.callbacks.ended?.(element));
    } else if (element) {
      element.alt = "";
      element.decoding = "async";
    }
    let disposed = false;
    const adopt = () => signal.removeEventListener("abort", dispose);
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      adopt();
      if (shader) shader.dispose();
      else if (video) releaseVideo(element);
      else element.removeAttribute("src");
      wrap.remove();
    };
    signal.addEventListener("abort", dispose, { once: true });
    if (element) {
      try { await loadElement(element, candidate, signal); }
      catch (error) { dispose(); throw error; }
      signal.throwIfAborted();
      element.addEventListener("error", () => failed("播放过程中媒体无法读取。"), { once: true });
    }
    wrap.append(shader?.canvas ?? element);
    return { wrap, candidate, entry, element, shader, adopt, dispose };
  }

  async show(entry, opts, resumeAt = 0) {
    this.cancelPending();
    const version = this.version;
    const job = new AbortController();
    this.job = job;
    const { signal } = job;
    const plan = mediaPlan(entry, opts).slice(resumeAt);
    this.opts = opts;
    this.status = this.front ? "switching" : "loading";
    const resumeVideo = this.resumeVideo;
    this.resumeVideo = null;
    if (this.front?.element?.tagName === "VIDEO" || this.front?.shader) this.releaseFront();
    this.syncPlayback();
    this.callbacks.update?.();
    const needsBacking = plan[0] && (isVideoCandidate(plan[0].kind) || plan[0].kind === "shader")
      && this.front?.entry.id !== entry.id;
    const backing = needsBacking && (plan.find(({ kind }) => kind === "cover") ?? plan.find(({ kind }) => kind === "original-image"));
    const currentJob = () => this.version === version && !signal.aborted;
    const still = backing && this.makeLayer(entry, backing, signal, () => {}).then((layer) => {
      if (!currentJob()) {
        layer.dispose();
        return null;
      }
      layer.adopt();
      this.paint(layer);
      this.callbacks.update?.();
      return layer;
    }, () => null);

    for (const [index, candidate] of plan.entries()) {
      if (!currentJob()) return false;
      let layer;
      const runtimeFailure = (message) => {
        if (this.front !== layer || this.job) return;
        this.log(message);
        this.callbacks.failed?.(entry, resumeAt + index + 1);
      };
      try {
        layer = candidate === backing ? await still : await this.makeLayer(entry, candidate, signal, runtimeFailure);
      } catch (error) {
        if (!currentJob()) return false;
        this.log(candidate.kind + " · " + error.message);
        this.status = "fallback";
        continue;
      }
      if (!currentJob()) {
        if (layer !== this.front) layer?.dispose();
        return false;
      }
      if (!layer) {
        this.log(candidate.kind + " · 媒体无法加载。");
        continue;
      }
      if (isVideoCandidate(candidate.kind) && resumeVideo?.id === entry.id && resumeVideo.url === candidate.url
        && resumeVideo.time > 0 && resumeVideo.time < layer.element.duration) {
        layer.element.currentTime = resumeVideo.time;
      }
      layer.adopt();
      this.job = null;
      job.abort();
      if (this.front !== layer) this.paint(layer, true);
      this.status = this.paused ? "paused" : "active";
      this.syncPlayback();
      this.callbacks.ready?.(entry, candidate.kind);
      return true;
    }
    if (currentJob()) {
      this.job = null;
      job.abort();
      this.status = this.front ? "fallback" : "idle";
      this.syncPlayback();
      this.callbacks.update?.();
    }
    return false;
  }

  paint(layer, transition = false) {
    this.releaseTransition();
    const prior = this.front;
    const sameWallpaper = prior?.entry.id === layer.entry.id;
    this.front = layer;
    this.hero.dataset.stageKind = layer.candidate.kind;
    this.stack.append(layer.wrap);
    if (!sameWallpaper) this.time = 0;
    this.configure(this.opts);
    if (this.paused) layer.shader?.draw(this.time, this.pointer);
    const visual = this.opts.config.visual;
    const video = isVideoCandidate(layer.candidate.kind);
    const duration = video ? 240 : visual.transition === "none" ? 0 : visual.transitionMs;
    if (!transition || prior?.shader || this.opts.reduced || !duration || !layer.wrap.animate) {
      prior?.dispose();
      return;
    }
    this.retired = prior;
    prior?.element?.pause?.();
    const animation = layer.wrap.animate(transitionFrames(video ? "fade" : visual.transition), {
      duration, easing: "ease-out",
    });
    this.animation = animation;
    animation.finished.catch(() => {}).finally(() => {
      if (this.animation === animation) this.releaseTransition();
    });
  }

  configure(opts) {
    this.opts = opts;
    if (opts.reduced) this.releaseTransition();
    const config = opts.config;
    const tuning = opts.tuning;
    const visual = config.visual;
    const theme = profiles(config, tuning, this.front?.entry.visual);
    const style = this.hero.style;
    style.setProperty("--scene-dim", String(theme.dim));
    style.setProperty("--scene-band", String(theme.band));
    style.setProperty("--scene-vignette", String(visual.vignette / 100));
    style.setProperty("--scene-grain", String(visual.filmGrain / 100));
    style.setProperty("--scene-tint", visual.temperature < 0 ? "#2582e2" : "#ff9c4f");
    style.setProperty("--scene-temperature", String(Math.abs(visual.temperature) / 230));
    this.hero.dataset.band = visual.textBandPos;
    this.hero.dataset.tint = visual.temperature !== 0 ? "1" : "0";
    this.hero.dataset.grain = visual.filmGrain > 0 ? "1" : "0";
    this.particles.hidden = opts.reduced || visual.atmosphere === "none";
    document.documentElement.style.setProperty("--accent", theme.accent);
    document.documentElement.style.setProperty("--accent-strong", theme.accent);
    document.body.classList.toggle("has-wallpaper-backdrop", config.extendPageBackdrop && Boolean(this.front));
    document.body.style.setProperty("--page-wallpaper", this.front ? "url(" + JSON.stringify(this.front.entry.cover) + ")" : "none");
    if (!this.front) return;
    const { wrap, element, shader, entry } = this.front;
    wrap.dataset.fit = tuning.fit;
    wrap.style.setProperty("--focus", tuning.focusX + "% " + tuning.focusY + "%");
    wrap.style.setProperty("--layer-cover", "url(" + JSON.stringify(entry.cover) + ")");
    const hasFilter = visual.blurPx !== 0 || visual.saturation !== 100 || visual.contrast !== 100;
    wrap.style.setProperty("--layer-filter", hasFilter
      ? "blur(" + visual.blurPx + "px) saturate(" + visual.saturation + "%) contrast(" + visual.contrast + "%)" : "none");
    if (element?.tagName === "VIDEO") {
      element.playbackRate = tuning.speed;
      element.loop = config.trigger !== "media" || !opts.rotate;
    }
    if (opts.reduced || (!visual.parallaxStrength && !visual.kenBurns)) {
      wrap.style.setProperty("--layer-transform", "scale(" + (1 + visual.blurPx / 480) + ")");
    }
    if (opts.reduced && !this.paused) shader?.draw(this.time, this.pointer);
    this.syncFrame();
  }

  syncPlayback() {
    const element = this.front?.element;
    if (element?.tagName === "VIDEO") {
      if (this.paused || this.job) element.pause();
      else element.play().catch(() => {});
    }
    this.syncFrame();
  }

  setPaused(value) {
    if (this.paused === value) return;
    this.paused = value;
    if (this.front && !this.job) this.status = value ? "paused" : "active";
    if (!value && this.opts?.reduced) this.front?.shader?.draw(this.time, this.pointer);
    this.syncPlayback();
  }

  syncFrame() {
    const visual = this.opts?.config.visual;
    const motion = visual && (visual.parallaxStrength || visual.kenBurns || visual.atmosphere !== "none");
    if (this.paused || this.job || !this.front || this.opts?.reduced || (!motion && !this.front.shader)) {
      this.stopFrame();
      return;
    }
    if (!this.frameId) this.frameId = requestAnimationFrame(this.frame);
  }

  stopFrame() {
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.lastFrame = 0;
  }

  frame(now) {
    this.frameId = 0;
    if (this.paused || this.job || !this.front) return;
    const config = this.opts.config;
    const frameTime = 1000 / config.smart.fpsLimit;
    const elapsed = now - this.lastFrame;
    if (elapsed >= frameTime - .5) {
      if (this.lastFrame) this.time += Math.min(elapsed, 140) / 1000;
      this.lastFrame = now;
      const { visual } = config;
      const strength = visual.parallaxStrength / 100;
      const kenBurns = visual.kenBurns && this.front.element?.tagName === "IMG";
      const zoom = kenBurns ? (1 - Math.cos(this.time / 7)) * .035 : 0;
      const scale = 1 + zoom + strength * .085 + visual.blurPx / 480;
      const [x, y] = this.pointer.map((position) => (position - .5) * strength * 6);
      this.front.wrap.style.setProperty("--layer-transform", "translate(" + x + "%," + y + "%) scale(" + scale + ")");
      this.front.shader?.draw(this.time, this.pointer);
      drawParticles(this.particles, visual.atmosphere, this.time);
    }
    this.syncFrame();
  }
}
