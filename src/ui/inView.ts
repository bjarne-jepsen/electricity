/** Marks an element with data-resting while it is scrolled out of view. app.css then pauses its animations. */
export function restWhenHidden(node: HTMLElement) {
  const observer = new IntersectionObserver(([entry]) => {
    node.toggleAttribute('data-resting', !entry.isIntersecting);
  });
  observer.observe(node);
  return { destroy: () => observer.disconnect() };
}
