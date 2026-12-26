const socket = {
  on() { return socket; },
  off() { return socket; },
  emit() { return socket; },
  connect() { return socket; },
  disconnect() { return socket; },
  removeAllListeners() { return socket; },
  connected: false,
  id: 'stub',
};
export const io = () => socket;
export default io;
