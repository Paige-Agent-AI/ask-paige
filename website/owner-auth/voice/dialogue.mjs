export const maxAudioBytes = 4_000_000;
const maxFrameChars = Math.ceil(maxAudioBytes / 3) * 4 + 1024;
const cancelled = () => new DOMException('Speech cancelled', 'AbortError');

/** One reserved utterance on the provider's v4 Turbo dialogue connection. */
export function streamDialogue({ voiceId, key, text, logging, signal, notAfter = Infinity, connect = (url) => new WebSocket(url) }) {
  const expired = () => signal?.aborted || Date.now() >= notAfter;
  if (expired()) throw cancelled();

  const endpoint = new URL('wss://api.elevenlabs.io/v1/text-to-dialogue/stream-input');
  endpoint.search = new URLSearchParams({ model_id: 'eleven_v4_turbo', output_format: 'mp3_44100_128', enable_logging: logging });
  const socket = connect(endpoint);
  let disconnect;
  const body = new ReadableStream({
    start(stream) {
      let audioBytes = 0;
      const fail = (error) => {
        disconnect();
        stream.error(error);
      };
      const cancel = () => fail(cancelled());
      const interrupted = () => fail(new Error('ElevenLabs dialogue ended before audio was finalized'));
      const send = (frame) => socket.send(JSON.stringify(frame));
      const begin = () => {
        if (expired()) return cancel();
        try {
          send({ voices: [voiceId], xi_api_key: key });
          if (expired()) return cancel();
          send({ inputs: [{ text, voice_id: voiceId }] });
          // Closing the dialogue flushes even very short utterances and yields an explicit final frame.
          send({ close_socket: true });
        } catch { interrupted(); }
      };
      const receive = ({ data }) => {
        try {
          if (typeof data !== 'string' || data.length > maxFrameChars) throw new Error('ElevenLabs dialogue frame invalid');
          const frame = JSON.parse(data);
          if (frame.error || frame.status_code === 429) {
            const limit = frame.status_code === 429 || ['quota_exceeded', 'too_many_concurrent_requests'].includes(frame.code);
            throw Object.assign(new Error('ElevenLabs dialogue unavailable'), { status: limit ? 429 : 503 });
          }
          if (frame.audio) {
            const bytes = Buffer.from(frame.audio, 'base64');
            if (!bytes.length || bytes.toString('base64') !== frame.audio) throw new Error('ElevenLabs dialogue audio invalid');
            audioBytes += bytes.length;
            if (audioBytes > maxAudioBytes) throw Object.assign(new Error('ElevenLabs dialogue audio exceeds limit'), { status: 413 });
            stream.enqueue(bytes);
          }
          if (frame.is_final === true) {
            disconnect();
            stream.close();
          }
        } catch (error) { fail(error); }
      };
      disconnect = () => {
        signal?.removeEventListener('abort', cancel);
        socket.removeEventListener('open', begin);
        socket.removeEventListener('message', receive);
        socket.removeEventListener('error', interrupted);
        socket.removeEventListener('close', interrupted);
        if (socket.readyState < 2) socket.close();
      };
      socket.addEventListener('open', begin, { once: true });
      socket.addEventListener('message', receive);
      socket.addEventListener('error', interrupted);
      socket.addEventListener('close', interrupted);
      signal?.addEventListener('abort', cancel, { once: true });
      if (expired()) cancel();
    },
    cancel() { disconnect(); },
  });
  return new Response(body, { headers: { 'Content-Type': 'audio/mpeg' } });
}
