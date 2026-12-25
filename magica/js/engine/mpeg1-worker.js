// magica/js/engine/mpeg1-worker.js — Dedicated Web Worker for CRI Sofdec.Prime MPEG-1 decoding.
// Keeps 1080p software MPEG-1 decoding off the main thread and transfers I420 buffers zero-copy.

import { Mpeg1SofdecDecoder } from './mpeg1-decoder.js';

let decoder = null;

self.onmessage = (e) => {
    const msg = e.data;
    if (!msg) return;

    try {
        if (msg.type === 'init') {
            decoder = new Mpeg1SofdecDecoder(msg.videoInfo, (frame) => {
                self.postMessage(
                    {
                        type: 'frame',
                        i420: frame.i420,
                        width: frame.width,
                        height: frame.height,
                        timestampUs: frame.timestampUs,
                        durationUs: frame.durationUs
                    },
                    [frame.i420.buffer]
                );
            });
        } else if (msg.type === 'chunk') {
            if (decoder && msg.payload) {
                decoder.decodeChunk(msg.payload);
            }
        } else if (msg.type === 'flush') {
            if (decoder) {
                decoder.flush();
            }
            self.postMessage({ type: 'flushed' });
        }
    } catch (err) {
        self.postMessage({ type: 'error', message: err?.message || String(err) });
    }
};
