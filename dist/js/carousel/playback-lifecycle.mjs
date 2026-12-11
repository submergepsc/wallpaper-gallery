export function createPlaybackLifecycle({ timer, renderer, tick, now = () => performance.now(),
  setTicker = setInterval, clearTicker = clearInterval }) {
  let active = false;
  let ticker;

  function sync(paused, rotating) {
    const playing = active && !paused;
    const running = playing && rotating;
    timer.setRunning(running, now());
    renderer.setPaused(!playing);
    if (running && ticker === undefined) ticker = setTicker(tick, 120);
    if (!running && ticker !== undefined) {
      clearTicker(ticker);
      ticker = undefined;
    }
    if (!running) renderer.releasePreload();
  }

  return {
    get active() { return active; },
    setActive(value) {
      if (active === value) return;
      active = value;
      if (!active) {
        sync(true, false);
        if (renderer.leave) renderer.leave();
        else renderer.cancelPending();
      }
    },
    sync,
  };
}
