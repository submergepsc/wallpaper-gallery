// The accumulated-time approach is adapted from Folia Wallpaper Enhanced (MIT).
export function durationMs(value, unit) {
  return value * (unit === "minutes" ? 60_000 : 1000);
}

export class RotationTimer {
  constructor() {
    this.running = false;
    this.elapsed = 0;
    this.completed = 0;
    this.total = Infinity;
  }

  reset(config, kind, now, wall = new Date()) {
    this.elapsed = 0;
    this.completed = 0;
    this.last = now;
    this.trigger = config.trigger;
    this.kind = kind;
    this.plays = config.videoPlayCount;
    const hour = new Date(wall);
    hour.setMinutes(60, 0, 0);
    const totals = {
      interval: durationMs(config.intervalValue, config.intervalUnit),
      hour: hour.getTime() - wall.getTime(),
      media: kind === "video" ? Infinity : durationMs(config.imageDurationValue, config.imageDurationUnit),
      manual: Infinity,
    };
    this.total = totals[config.trigger] ?? Infinity;
  }

  setRunning(value, now) {
    this.tick(now);
    this.running = value;
  }

  tick(now) {
    if (this.running && this.last !== undefined) this.elapsed += Math.max(0, now - this.last);
    this.last = now;
    return this.elapsed >= this.total;
  }

  endVideo() {
    if (!this.running || this.trigger !== "media" || this.kind !== "video") return false;
    this.completed += 1;
    return this.completed >= this.plays;
  }

  progress(videoFraction = 0) {
    if (Number.isFinite(this.total)) return Math.min(1, this.elapsed / this.total);
    if (this.trigger === "media" && this.kind === "video") return Math.min(1, (this.completed + videoFraction) / this.plays);
    return 0;
  }
}
