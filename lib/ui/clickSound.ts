// Shared click sound — the same asset used on ainafahy's portfolio.
let clickAudio: HTMLAudioElement | null = null;

export function playClick() {
  if (typeof window === "undefined") return;
  if (!clickAudio) {
    clickAudio = new Audio("/sounds/mouse-click.mp3");
    clickAudio.volume = 0.4;
  }
  clickAudio.currentTime = 0;
  clickAudio.play().catch(() => {});
}
