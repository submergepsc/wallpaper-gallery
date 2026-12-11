export function releaseVideo(video) {
  video.pause();
  video.removeAttribute("src");
  video.load();
  video.remove();
}
