const EDGE = 24;
const AXIS_SLOP = 9;

export function swipeAxis(dx, dy) {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_SLOP) return null;
  return Math.abs(dx) > Math.abs(dy) * 1.2 ? 'horizontal' : 'vertical';
}

export function swipeStep(distance, elapsed, width) {
  const magnitude = Math.abs(distance);
  const far = magnitude >= Math.min(90, width * .23);
  const quick = magnitude >= 28 && magnitude / Math.max(1, elapsed) >= .55;
  return far || quick ? (distance < 0 ? 1 : -1) : 0;
}

export function setupSwipe(stage, grid, navigate) {
  if (!('PointerEvent' in window)) return { cancel() {}, animate() {} };
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const pointers = new Set();
  let gesture;
  let suppressClick = false;
  let frame;
  let animation;

  function transform(distance) {
    return `translateX(${distance}px)`;
  }

  function animate(from, to, fade = false) {
    animation?.cancel();
    grid.style.transform = '';
    if (!motion.matches && grid.animate) {
      animation = grid.animate([
        { transform: transform(from), opacity: fade ? .76 : 1 },
        { transform: transform(to), opacity: 1 },
      ], { duration: 165, easing: 'cubic-bezier(.2,.7,.25,1)' });
    }
  }

  function finish(step = 0) {
    if (!gesture) return;
    cancelAnimationFrame(frame);
    frame = undefined;
    const distance = gesture.distance;
    const id = gesture.id;
    gesture = null;
    if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
    if (!step || !navigate(step)) {
      animate(distance, 0);
    } else {
      animate(step * Math.min(stage.clientWidth * .28, 100), 0, true);
    }
  }

  stage.addEventListener('pointerdown', (event) => {
    if (!pointers.size) suppressClick = false;
    pointers.add(event.pointerId);
    if (!event.isPrimary || pointers.size > 1) {
      suppressClick = true;
      finish();
      return;
    }
    if (event.button !== 0 || event.clientX <= EDGE || event.clientX >= innerWidth - EDGE) return;
    animation?.cancel();
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY,
      at: event.timeStamp, axis: null, distance: 0 };
  });

  // Release tracking also covers a pointer lifted outside the calendar.
  window.addEventListener('pointerdown', (event) => {
    if (gesture && event.pointerId !== gesture.id) {
      pointers.add(event.pointerId);
      suppressClick = true;
      finish();
    }
  }, true);

  stage.addEventListener('pointermove', (event) => {
    if (event.pointerId !== gesture?.id) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    gesture.axis ??= swipeAxis(dx, dy);
    if (!gesture.axis) return;
    suppressClick = true;
    if (gesture.axis === 'vertical') {
      finish();
      return;
    }
    if (!stage.hasPointerCapture(event.pointerId)) stage.setPointerCapture(event.pointerId);
    const limit = stage.clientWidth;
    gesture.distance = Math.max(-limit, Math.min(dx, limit));
    if (!motion.matches && frame === undefined) {
      frame = requestAnimationFrame(() => {
        frame = undefined;
        if (gesture) grid.style.transform = transform(gesture.distance);
      });
    }
  });

  function release(event) {
    pointers.delete(event.pointerId);
    if (event.pointerId !== gesture?.id) return;
    const dx = event.clientX - gesture.x;
    const axis = gesture.axis || swipeAxis(dx, event.clientY - gesture.y);
    if (axis) suppressClick = true;
    const step = event.type === 'pointerup' && axis === 'horizontal'
      ? swipeStep(dx, event.timeStamp - gesture.at, stage.clientWidth) : 0;
    finish(step);
  }

  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
  stage.addEventListener('lostpointercapture', (event) => {
    if (event.target === stage) release(event);
  });
  window.addEventListener('blur', () => {
    if (gesture) suppressClick = true;
    pointers.clear();
    finish();
  });
  stage.addEventListener('click', (event) => {
    if (!suppressClick || !event.detail) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);

  return {
    cancel: () => finish(),
    animate: (step) => animate(step * 20, 0, true),
  };
}
