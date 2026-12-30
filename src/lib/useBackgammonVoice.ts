import { useCallback, useEffect, useRef, useState } from 'react';
import {
  sendVoiceSignal,
  type BgColor,
  type VoiceSignalEvent,
} from './onlineApi';

interface UseBackgammonVoiceOptions {
  enabled: boolean;
  matchId: string | null;
  phone: string;
  myColor: BgColor;
  onError?: (message: string) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

function getVoiceSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof RTCPeerConnection !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

/**
 * Peer-to-peer WebRTC voice chat strictly active during an ongoing Backgammon match.
 * Audio never touches disk or server storage; the Express server only relays signaling.
 */
export function useBackgammonVoice({
  enabled,
  matchId,
  phone,
  myColor,
  onError,
}: UseBackgammonVoiceOptions) {
  const [supported] = useState<boolean>(() => getVoiceSupported());
  const [micActive, setMicActive] = useState(false);
  const [micBusy, setMicBusy] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [peerConnected, setPeerConnected] = useState(false);
  const [peerMicActive, setPeerMicActive] = useState(false);
  const [peerSpeaking, setPeerSpeaking] = useState(false);
  const [selfSpeaking, setSelfSpeaking] = useState(false);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const audioSenderRef = useRef<RTCRtpSender | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteDescSetRef = useRef(false);
  const micActiveRef = useRef(false);
  const enabledRef = useRef(enabled);
  const matchIdRef = useRef(matchId);
  const phoneRef = useRef(phone);
  const myColorRef = useRef(myColor);
  const speakerMutedRef = useRef(speakerMuted);
  const onErrorRef = useRef(onError);
  const audioMonitorStopRef = useRef<(() => void) | null>(null);
  const remoteMonitorStopRef = useRef<(() => void) | null>(null);

  enabledRef.current = enabled;
  matchIdRef.current = matchId;
  phoneRef.current = phone;
  myColorRef.current = myColor;
  speakerMutedRef.current = speakerMuted;
  micActiveRef.current = micActive;
  onErrorRef.current = onError;

  const startSpeakingMonitor = useCallback(
    (stream: MediaStream, onChange: (speaking: boolean) => void): (() => void) => {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return () => {};
        const ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.55;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        let last = false;

        const timer = window.setInterval(() => {
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          const avg = sum / data.length;
          const nowSpeaking = avg > 16;
          if (nowSpeaking !== last) {
            last = nowSpeaking;
            onChange(nowSpeaking);
          }
        }, 140);

        return () => {
          window.clearInterval(timer);
          onChange(false);
          try {
            source.disconnect();
            analyser.disconnect();
            void ctx.close();
          } catch {
            // ignore
          }
        };
      } catch {
        return () => {};
      }
    },
    []
  );

  const stopLocalTrackOnly = useCallback(() => {
    audioMonitorStopRef.current?.();
    audioMonitorStopRef.current = null;
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }
    if (audioSenderRef.current) {
      void audioSenderRef.current.replaceTrack(null).catch(() => {});
    }
    setMicActive(false);
    micActiveRef.current = false;
    setSelfSpeaking(false);
  }, []);

  const teardownAll = useCallback(
    (notifyPeer: boolean) => {
      const mId = matchIdRef.current;
      const ph = phoneRef.current;
      if (notifyPeer && mId && ph && enabledRef.current) {
        void sendVoiceSignal(mId, ph, 'hangup', null).catch(() => {});
      }
      stopLocalTrackOnly();
      remoteMonitorStopRef.current?.();
      remoteMonitorStopRef.current = null;
      if (pcRef.current) {
        try {
          pcRef.current.onicecandidate = null;
          pcRef.current.ontrack = null;
          pcRef.current.onconnectionstatechange = null;
          pcRef.current.close();
        } catch {
          // ignore
        }
        pcRef.current = null;
      }
      audioSenderRef.current = null;
      pendingIceRef.current = [];
      remoteDescSetRef.current = false;
      if (audioElRef.current) {
        try {
          audioElRef.current.pause();
          audioElRef.current.srcObject = null;
        } catch {
          // ignore
        }
      }
      setPeerConnected(false);
      setPeerMicActive(false);
      setPeerSpeaking(false);
    },
    [stopLocalTrackOnly]
  );

  const ensureAudioElement = useCallback((): HTMLAudioElement | null => {
    if (typeof document === 'undefined') return null;
    if (!audioElRef.current) {
      const el = document.createElement('audio');
      el.autoplay = true;
      el.setAttribute('playsinline', 'true');
      el.muted = speakerMutedRef.current;
      audioElRef.current = el;
    }
    return audioElRef.current;
  }, []);

  const flushPendingIce = useCallback(async (pc: RTCPeerConnection) => {
    if (!remoteDescSetRef.current) return;
    const queued = pendingIceRef.current.splice(0);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale candidate from previous renegotiation
      }
    }
  }, []);

  const ensurePeerConnection = useCallback((): RTCPeerConnection | null => {
    if (!enabledRef.current || !matchIdRef.current || !phoneRef.current) return null;
    if (pcRef.current && pcRef.current.signalingState !== 'closed') {
      return pcRef.current;
    }

    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcRef.current = pc;
    remoteDescSetRef.current = false;
    pendingIceRef.current = [];

    pc.onicecandidate = (ev) => {
      if (ev.candidate && enabledRef.current && matchIdRef.current && phoneRef.current) {
        void sendVoiceSignal(
          matchIdRef.current,
          phoneRef.current,
          'ice',
          ev.candidate.toJSON()
        ).catch(() => {});
      }
    };

    pc.ontrack = (ev) => {
      const [remoteStream] = ev.streams;
      if (!remoteStream) return;
      const el = ensureAudioElement();
      if (el) {
        el.srcObject = remoteStream;
        el.muted = speakerMutedRef.current;
        void el.play().catch(() => {
          // Will resume automatically on next user gesture
        });
      }
      remoteMonitorStopRef.current?.();
      remoteMonitorStopRef.current = startSpeakingMonitor(remoteStream, setPeerSpeaking);
      setPeerConnected(true);
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'connected') {
        setPeerConnected(true);
      } else if (st === 'disconnected' || st === 'failed' || st === 'closed') {
        setPeerConnected(false);
        setPeerSpeaking(false);
      }
    };

    return pc;
  }, [ensureAudioElement, startSpeakingMonitor]);

  const sendOffer = useCallback(async () => {
    if (!enabledRef.current || !matchIdRef.current || !phoneRef.current) return;
    const pc = ensurePeerConnection();
    if (!pc) return;
    try {
      const offer = await pc.createOffer({ offerToReceiveAudio: true });
      await pc.setLocalDescription(offer);
      await sendVoiceSignal(matchIdRef.current, phoneRef.current, 'offer', {
        type: offer.type,
        sdp: offer.sdp,
      });
    } catch {
      onErrorRef.current?.('تعذر إنشاء اتصال الصوت، حاول مجدداً');
    }
  }, [ensurePeerConnection]);

  const attachLocalTrackToPc = useCallback(
    (stream: MediaStream) => {
      const pc = ensurePeerConnection();
      if (!pc) return null;
      const track = stream.getAudioTracks()[0];
      if (!track) return pc;

      if (audioSenderRef.current) {
        void audioSenderRef.current.replaceTrack(track).catch(() => {});
      } else {
        const existingSender = pc.getSenders().find((s) => s.track?.kind === 'audio' || !s.track);
        if (existingSender) {
          audioSenderRef.current = existingSender;
          void existingSender.replaceTrack(track).catch(() => {});
        } else {
          audioSenderRef.current = pc.addTrack(track, stream);
        }
      }
      return pc;
    },
    [ensurePeerConnection]
  );

  const toggleMic = useCallback(async () => {
    if (!enabledRef.current || !matchIdRef.current || !phoneRef.current) {
      onErrorRef.current?.('الدردشة الصوتية متاحة فقط أثناء اللعب');
      return;
    }
    if (!supported) {
      onErrorRef.current?.('متصفحك لا يدعم المايكروفون أو الدردشة الصوتية');
      return;
    }
    if (micBusy) return;

    // Unlock audio element playback on user gesture
    const el = ensureAudioElement();
    if (el && el.srcObject) {
      void el.play().catch(() => {});
    }

    if (micActiveRef.current) {
      stopLocalTrackOnly();
      void sendVoiceSignal(matchIdRef.current, phoneRef.current, 'mic-state', { active: false }).catch(
        () => {}
      );
      return;
    }

    setMicBusy(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      if (!enabledRef.current || !matchIdRef.current) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }

      localStreamRef.current = stream;
      setMicActive(true);
      micActiveRef.current = true;

      audioMonitorStopRef.current?.();
      audioMonitorStopRef.current = startSpeakingMonitor(stream, setSelfSpeaking);

      attachLocalTrackToPc(stream);
      void sendVoiceSignal(matchIdRef.current, phoneRef.current, 'mic-state', { active: true }).catch(
        () => {}
      );

      // Deterministic glare-free negotiation: White sends offer, Black signals ready
      if (myColorRef.current === 'white') {
        await sendOffer();
      } else {
        await sendVoiceSignal(matchIdRef.current, phoneRef.current, 'ready', { active: true }).catch(
          () => {}
        );
      }
    } catch {
      stopLocalTrackOnly();
      onErrorRef.current?.('يرجى السماح بصلاحية المايكروفون لتفعيل الدردشة الصوتية');
    } finally {
      setMicBusy(false);
    }
  }, [
    supported,
    micBusy,
    ensureAudioElement,
    stopLocalTrackOnly,
    startSpeakingMonitor,
    attachLocalTrackToPc,
    sendOffer,
  ]);

  const toggleSpeaker = useCallback(() => {
    setSpeakerMuted((prev) => {
      const next = !prev;
      if (audioElRef.current) {
        audioElRef.current.muted = next;
        if (!next && audioElRef.current.srcObject) {
          void audioElRef.current.play().catch(() => {});
        }
      }
      return next;
    });
  }, []);

  const handleIncomingSignal = useCallback(
    async (ev: VoiceSignalEvent) => {
      if (!enabledRef.current || !matchIdRef.current || ev.matchId !== matchIdRef.current) {
        return;
      }

      if (ev.type === 'hangup') {
        if (ev.fromPhone === 'system') {
          teardownAll(false);
        } else {
          setPeerMicActive(false);
          setPeerSpeaking(false);
        }
        return;
      }

      if (ev.type === 'mic-state') {
        const data = ev.payload as { active?: boolean } | null;
        const active = Boolean(data?.active);
        setPeerMicActive(active);
        if (!active) setPeerSpeaking(false);
        return;
      }

      if (ev.type === 'ready') {
        setPeerMicActive(true);
        // Only White creates offers to prevent offer glare
        if (myColorRef.current === 'white') {
          if (localStreamRef.current) {
            attachLocalTrackToPc(localStreamRef.current);
          }
          await sendOffer();
        }
        return;
      }

      if (ev.type === 'offer') {
        const desc = ev.payload as RTCSessionDescriptionInit | null;
        if (!desc?.sdp || !desc?.type) return;
        const pc = ensurePeerConnection();
        if (!pc) return;
        try {
          if (localStreamRef.current) {
            attachLocalTrackToPc(localStreamRef.current);
          }
          await pc.setRemoteDescription(new RTCSessionDescription(desc));
          remoteDescSetRef.current = true;
          await flushPendingIce(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (matchIdRef.current && phoneRef.current) {
            await sendVoiceSignal(matchIdRef.current, phoneRef.current, 'answer', {
              type: answer.type,
              sdp: answer.sdp,
            });
          }
        } catch {
          // Ignore race during rapid renegotiation
        }
        return;
      }

      if (ev.type === 'answer') {
        const desc = ev.payload as RTCSessionDescriptionInit | null;
        const pc = pcRef.current;
        if (!pc || !desc?.sdp || !desc?.type) return;
        try {
          if (pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription(new RTCSessionDescription(desc));
            remoteDescSetRef.current = true;
            await flushPendingIce(pc);
          }
        } catch {
          // ignore
        }
        return;
      }

      if (ev.type === 'ice') {
        const candidate = ev.payload as RTCIceCandidateInit | null;
        if (!candidate?.candidate) return;
        const pc = ensurePeerConnection();
        if (!pc) return;
        if (remoteDescSetRef.current && pc.remoteDescription) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(candidate));
          } catch {
            // ignore
          }
        } else {
          pendingIceRef.current.push(candidate);
        }
      }
    },
    [teardownAll, attachLocalTrackToPc, sendOffer, ensurePeerConnection, flushPendingIce]
  );

  // Automatically shut down mic & WebRTC whenever match is not actively running
  useEffect(() => {
    if (!enabled || !matchId) {
      teardownAll(false);
    }
  }, [enabled, matchId, teardownAll]);

  // Final cleanup on component unmount
  useEffect(() => {
    return () => {
      teardownAll(true);
    };
  }, [teardownAll]);

  return {
    supported,
    micActive,
    micBusy,
    speakerMuted,
    peerConnected,
    peerMicActive,
    peerSpeaking,
    selfSpeaking,
    toggleMic,
    toggleSpeaker,
    handleIncomingSignal,
  };
}
