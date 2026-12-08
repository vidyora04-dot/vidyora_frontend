// One RTCPeerConnection per remote participant (mesh), using the W3C "perfect negotiation" pattern so both sides
// may add tracks at any time without offer glare. The polite side is the one with the higher user id.
//
// Signal payloads (inside the server's `signal{to, data}` envelope):
//   { description }            SDP offer/answer
//   { candidate }              ICE candidate
//   { meta: { screen } }       id of the MediaStream that carries this peer's screen share ('' = none);
//                              sent before the screen track is added, so the receiver can tell camera and screen apart.

export class PeerLink {
  /**
   * opts: { selfId, peerId, iceServers, send(data), onStream(kind:'camera'|'screen', stream|null), onState(state) }
   */
  constructor({ selfId, peerId, iceServers = [], send, onStream, onState }) {
    this.peerId = peerId;
    this.polite = selfId > peerId;
    this.send = send;
    this.onStream = onStream;
    this.onState = onState || (() => {});
    this.makingOffer = false;
    this.ignoreOffer = false;
    this.settingAnswer = false;
    this.closed = false;
    this.senders = { audio: null, video: null, screen: null };
    this.remoteScreenId = '';
    this.streams = { camera: null, screen: null };
    this.restartTimer = null;
    // The impolite side (lower user id) always makes the FIRST offer; the polite side keeps its tracks pending until
    // that offer arrives and then answers with them on the offered transceivers. This avoids initial glare (and a
    // Chrome issue where an implicitly rolled-back first offer leaves ICE gathering stuck). Later renegotiations
    // (screen share, camera added, ICE restart) use the normal perfect-negotiation rules from either side.
    this.established = !this.polite;
    this.pending = {};

    const pc = new RTCPeerConnection({ iceServers });
    this.pc = pc;
    if (!this.polite) {
      // Guarantees an offer even when this side has no camera/mic; addTrack later reuses these transceivers.
      pc.addTransceiver('audio', { direction: 'recvonly' });
      pc.addTransceiver('video', { direction: 'recvonly' });
    }
    pc.onnegotiationneeded = async () => {
      if (!this.established) return;
      try {
        this.makingOffer = true;
        await pc.setLocalDescription();
        this.send({ description: pc.localDescription });
      } catch { /* a newer negotiation will follow */ } finally {
        this.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => { if (candidate) this.send({ candidate }); };
    pc.ontrack = (e) => this.handleTrack(e);
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      this.onState(st);
      clearTimeout(this.restartTimer);
      if (st === 'failed') this.restartIce();
      else if (st === 'disconnected') this.restartTimer = setTimeout(() => { if (pc.connectionState === 'disconnected') this.restartIce(); }, 4000);
    };
  }

  restartIce() {
    if (this.closed) return;
    try { this.pc.restartIce(); } catch { /* old browser */ }
  }

  handleTrack(e) {
    const stream = (e.streams && e.streams[0]) || new MediaStream([e.track]);
    const kind = this.remoteScreenId && stream.id === this.remoteScreenId ? 'screen' : 'camera';
    this.streams[kind] = stream;
    this.onStream(kind, stream);
    const refresh = () => {
      if (this.closed) return;
      if (kind === 'screen' && !stream.getVideoTracks().some((t) => t.readyState === 'live')) {
        this.streams.screen = null;
        this.onStream('screen', null);
      } else {
        this.onStream(kind, stream);
      }
    };
    stream.onremovetrack = refresh;
    e.track.onunmute = () => this.onStream(kind, this.streams[kind] || stream);
  }

  /** Process signals strictly in arrival order (a candidate must never overtake the description it belongs to). */
  handle(data) {
    this.chain = (this.chain || Promise.resolve()).then(() => this.process(data)).catch(() => {});
    return this.chain;
  }

  async process(data) {
    if (this.closed || !data || typeof data !== 'object') return;
    const pc = this.pc;
    try {
      if (data.meta && typeof data.meta === 'object') {
        const id = typeof data.meta.screen === 'string' ? data.meta.screen.slice(0, 100) : '';
        const had = this.remoteScreenId;
        this.remoteScreenId = id;
        if (!id && had && this.streams.screen) { this.streams.screen = null; this.onStream('screen', null); }
        return;
      }
      if (data.description && typeof data.description === 'object') {
        const d = data.description;
        if (d.type !== 'offer' && d.type !== 'answer') return;
        const readyForOffer = !this.makingOffer && (pc.signalingState === 'stable' || this.settingAnswer);
        const collision = d.type === 'offer' && !readyForOffer;
        this.ignoreOffer = !this.polite && collision;
        if (this.ignoreOffer) return;
        this.settingAnswer = d.type === 'answer';
        await pc.setRemoteDescription({ type: d.type, sdp: String(d.sdp || '') });
        this.settingAnswer = false;
        if (d.type === 'offer' && !this.established) {
          this.established = true;
          this.attachPending(); // reuses the offered transceivers → sent in this answer
        }
        if (d.type === 'offer') {
          await pc.setLocalDescription();
          this.send({ description: pc.localDescription });
        }
      } else if (data.candidate && typeof data.candidate === 'object') {
        try {
          await pc.addIceCandidate(data.candidate);
        } catch (err) {
          if (!this.ignoreOffer) throw err;
        }
      }
    } catch {
      // A failed negotiation step is recovered by the next negotiationneeded / ICE restart.
      this.settingAnswer = false;
    }
  }

  attachPending() {
    const p = this.pending;
    this.pending = {};
    if (p.audio) this.setTrack('audio', p.audio.track, p.audio.stream);
    if (p.video) this.setTrack('video', p.video.track, p.video.stream);
    if (p.screen) setTimeout(() => this.setScreen(p.screen.track, p.screen.stream), 0); // after the answer
  }

  /** Set (or replace) the local camera audio/video track. stream = the local camera MediaStream. */
  setTrack(kind, track, stream) {
    if (this.closed) return;
    if (!this.established) { this.pending[kind] = track ? { track, stream } : null; return; }
    const s = this.senders[kind];
    if (s) {
      s.replaceTrack(track || null).catch(() => {});
    } else if (track) {
      this.senders[kind] = this.pc.addTrack(track, stream);
    }
  }

  /** Start/stop sending the screen share. */
  setScreen(track, stream) {
    if (this.closed) return;
    if (!this.established) { this.pending.screen = track ? { track, stream } : null; return; }
    if (track) {
      this.send({ meta: { screen: stream.id } });
      if (this.senders.screen) this.senders.screen.replaceTrack(track).catch(() => {});
      else this.senders.screen = this.pc.addTrack(track, stream);
    } else if (this.senders.screen) {
      try { this.pc.removeTrack(this.senders.screen); } catch { /* closed */ }
      this.senders.screen = null;
      this.send({ meta: { screen: '' } });
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.restartTimer);
    try { this.pc.close(); } catch { /* ignore */ }
  }
}
