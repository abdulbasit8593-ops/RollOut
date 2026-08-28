/** The last known mouse position (screen coords) — pastes land here. */
export const lastMouse = { x: 300, y: 300 };
window.addEventListener("pointermove", (e) => {
  lastMouse.x = e.clientX;
  lastMouse.y = e.clientY;
});
