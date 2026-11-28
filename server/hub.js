/** In-process fan-out of new room messages to open Server-Sent-Events connections. */
export class Hub {
  constructor() {
    this.channels = new Map();
  }

  subscribe(threadId, res) {
    const set = this.channels.get(threadId) ?? new Set();
    set.add(res);
    this.channels.set(threadId, set);
    return () => {
      set.delete(res);
      if (!set.size) this.channels.delete(threadId);
    };
  }

  publish(threadId, message) {
    const payload = `id: ${message.id}\nevent: message\ndata: ${JSON.stringify(message)}\n\n`;
    for (const res of this.channels.get(threadId) ?? []) res.write(payload);
  }

  closeAll() {
    for (const set of this.channels.values()) for (const res of set) res.end();
    this.channels.clear();
  }
}
