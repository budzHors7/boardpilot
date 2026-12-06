export const MAX_FRAME_BYTES = 4096;

const hex = '0123456789abcdef';

export function encodeUtf8(text: string, maxBytes: number): Uint8Array | undefined {
  let encoded: string;
  try {
    encoded = encodeURIComponent(text);
  } catch {
    return undefined;
  }
  const bytes = new Uint8Array(Math.min(encoded.length, maxBytes));
  let length = 0;
  for (let i = 0; i < encoded.length; i += 1) {
    if (length === bytes.length) return;
    if (encoded[i] === '%') {
      bytes[length++] = Number.parseInt(encoded.slice(i + 1, i + 3), 16);
      i += 2;
    } else {
      bytes[length++] = encoded.charCodeAt(i);
    }
  }
  return bytes.subarray(0, length);
}

// URI decoding validates UTF-8, including overlong encodings and surrogates.
// Keep ASCII direct and escape high bytes so this also runs in Hermes.
function decodeUtf8(bytes: Uint8Array): string | undefined {
  let escaped = '';
  for (const byte of bytes) {
    escaped += byte < 128 && byte !== 37
      ? String.fromCharCode(byte)
      : '%' + hex[byte >> 4] + hex[byte & 15];
  }
  try {
    return decodeURIComponent(escaped);
  } catch {
    return undefined;
  }
}

export function createLineDecoder() {
  const buffer = new Uint8Array(MAX_FRAME_BYTES - 1);
  let length = 0;
  let overflow = false;

  return {
    push(chunk: Uint8Array, onLine: (line: string) => void) {
      for (const byte of chunk) {
        if (byte === 10) {
          const end = buffer[length - 1] === 13 ? length - 1 : length;
          const line = overflow ? undefined : decodeUtf8(buffer.subarray(0, end));
          length = 0;
          overflow = false;
          if (line) onLine(line);
        } else if (!overflow) {
          if (length === buffer.length) overflow = true;
          else buffer[length++] = byte;
        }
      }
    },
    hasPendingAscii(text: string) {
      if (overflow || length !== text.length) return false;
      for (let index = 0; index < length; index++) {
        if (buffer[index] !== text.charCodeAt(index)) return false;
      }
      return true;
    },
    reset() {
      length = 0;
      overflow = false;
    },
  };
}
