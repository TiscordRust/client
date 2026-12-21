import { RoomEvent, Track, type Room, type Participant, type TrackPublication } from "livekit-client";

const topic = "tiscord.camera-view.v1";

// Only the publisher receives the subscription indicator. It never controls media access.
export function bindCameraViewers(room: Room, changed: (names: string[]) => void) {
  const local = room.localParticipant;
  const viewers = new Set<string>();
  const emit = () => changed([...viewers].map(id => room.remoteParticipants.get(id)?.name || id));
  function clear() {
    if (!viewers.size) return;
    viewers.clear();
    emit();
  }
  function report(pub: TrackPublication, owner: Participant, receiving: boolean) {
    if (owner === local || pub.source !== Track.Source.Camera) return;
    const payload = new TextEncoder().encode((receiving ? "+" : "-") + pub.trackSid);
    void local.publishData(payload, { topic, reliable: true, destinationIdentities: [owner.identity] }).catch(() => {});
  }
  function announce() {
    for (const peer of room.remoteParticipants.values()) {
      const pub = peer.getTrackPublication(Track.Source.Camera);
      if (pub?.isSubscribed && !pub.isMuted) report(pub, peer, true);
    }
  }
  room.on(RoomEvent.TrackSubscribed, (_, pub, peer) => report(pub, peer, !pub.isMuted))
    .on(RoomEvent.TrackUnsubscribed, (_, pub, peer) => report(pub, peer, false))
    .on(RoomEvent.TrackMuted, (pub, peer) => {
      if (peer === local && pub.source === Track.Source.Camera) clear();
    })
    .on(RoomEvent.TrackUnmuted, (pub, peer) => {
      if (pub.isSubscribed) report(pub, peer, true);
    })
    .on(RoomEvent.LocalTrackUnpublished, pub => {
      if (pub.source === Track.Source.Camera) clear();
    })
    .on(RoomEvent.ParticipantDisconnected, peer => {
      if (viewers.delete(peer.identity)) emit();
    })
    .on(RoomEvent.ParticipantConnected, peer => {
      const pub = peer.getTrackPublication(Track.Source.Camera);
      if (pub?.isSubscribed && !pub.isMuted) report(pub, peer, true);
    })
    .on(RoomEvent.Reconnected, announce)
    .on(RoomEvent.Disconnected, clear)
    .on(RoomEvent.DataReceived, (data, peer, _, channel) => {
      if (channel !== topic || !peer || room.remoteParticipants.get(peer.identity) !== peer || data.length > 128) return;
      const pub = local.getTrackPublication(Track.Source.Camera);
      if (!pub || pub.isMuted) return;
      const message = new TextDecoder().decode(data);
      if (message === "+" + pub.trackSid && !viewers.has(peer.identity)) {
        viewers.add(peer.identity);
        emit();
      } else if (message === "-" + pub.trackSid && viewers.delete(peer.identity)) emit();
    });
}
