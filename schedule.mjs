// Schedule one callback per task without parsing strings or clamping nested timers.
const queue = [];
const channel = new MessageChannel();
channel.port1.onmessage = () => queue.shift()();
channel.port1.unref?.();
export function setImmediate(callback, ...args) {
  if (typeof callback !== 'function') throw new TypeError('Expected a callback');
  channel.port1.ref?.();
  queue.push(() => {
    try { callback(...args); }
    finally { if (!queue.length) channel.port1.unref?.(); }
  });
  channel.port2.postMessage(null);
}
