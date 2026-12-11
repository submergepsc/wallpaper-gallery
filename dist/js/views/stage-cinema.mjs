export function createWakeLock(api) {
  let wanted = false;
  let version = 0;
  let attempted = -1;
  let pending = false;
  let current;

  function release(lock) { void lock?.release().catch(() => {}); }

  function setActive(value) {
    if (wanted !== value) {
      wanted = value;
      version += 1;
    }
    if (!wanted) {
      const lock = current;
      current = null;
      release(lock);
      return;
    }
    if (!api || pending || current || attempted === version) return;
    const requestVersion = version;
    attempted = version;
    pending = true;
    void (async () => {
      try {
        const lock = await api.request("screen");
        if (!wanted || requestVersion !== version) release(lock);
        else {
          current = lock;
          lock.addEventListener("release", () => { if (current === lock) current = null; }, { once: true });
        }
      } catch {
        // The browser may deny a wake lock outside a visible, secure context.
      } finally {
        pending = false;
        if (wanted && requestVersion !== version) setActive(true);
      }
    })();
  }
  return { setActive };
}

export function mountCinema(hero, overlays, onNativeExit) {
  const overlayHome = overlays.parentNode;
  const button = document.getElementById("stage-cinema");
  const clock = document.getElementById("cinema-clock");
  const time = document.getElementById("clock-time");
  const date = document.getElementById("clock-date");
  const title = document.getElementById("clock-title");
  const formatDate = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" });
  const formats = {
    "24h": new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    "12h": new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h12" }),
  };
  const wake = createWakeLock(navigator.wakeLock);
  let active = false;
  let native = false;
  let requesting = false;
  let timer;
  let clockFormat = "24h";

  function updateTime() {
    const now = new Date();
    time.textContent = formats[clockFormat].format(now);
    time.dateTime = formats["24h"].format(now);
    date.textContent = formatDate.format(now);
  }

  function refresh(config, entry) {
    clock.hidden = !active || !config.cinemaClock;
    clock.dataset.position = config.cinemaClockPos;
    clockFormat = config.clockFormat;
    clock.style.setProperty("--clock-mask", config.smart.autoReadability
      ? String(.36 + .44 * (entry?.visual?.luma ?? .35)) : ".36");
    title.textContent = entry?.title ?? "";
    const clockRunning = !clock.hidden && !document.hidden;
    if (clockRunning) {
      updateTime();
      timer ??= setInterval(updateTime, 1000);
    } else {
      clearInterval(timer);
      timer = undefined;
    }
    wake.setActive(active && config.preventSleep && !document.hidden);
  }

  function exitNative() {
    if (document.fullscreenElement === hero) void document.exitFullscreen().catch(() => {});
  }

  function setActive(value) {
    if (active === value) return;
    active = value;
    hero.classList.toggle("is-cinema", value);
    document.body.classList.toggle("is-cinema-mode", value);
    const label = value ? "退出全屏" : "全屏";
    button.querySelector("span").textContent = label;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(value));
    button.title = label;
    if (!value) {
      native = false;
      overlayHome.append(overlays);
      wake.setActive(false);
      exitNative();
      return;
    }
    hero.append(overlays);
    if (!hero.requestFullscreen || document.fullscreenElement || requesting || navigator.userActivation?.isActive === false) return;
    requesting = true;
    void (async () => {
      try { await hero.requestFullscreen(); }
      catch { /* The fixed cinema layout is already active. */ }
      finally {
        requesting = false;
        if (!active) exitNative();
      }
    })();
  }

  document.addEventListener("fullscreenchange", () => {
    if (document.fullscreenElement === hero) {
      if (active) native = true;
      else exitNative();
    } else if (native) {
      native = false;
      if (active) onNativeExit();
    }
  });

  return { get active() { return active; }, setActive, refresh };
}
