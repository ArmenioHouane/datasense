/** Parser de Server-Sent Events, puro (sem rede): recebe pedaços de texto ou bytes e emite eventos completos. */
export type SseEvent = { event: string; data: string };

export type SseParser = {
  /** Alimenta com o próximo pedaço (pode cortar linhas, eventos e até caracteres UTF-8 a meio). */
  push(chunk: string | Uint8Array): void;
  /** Fim do fluxo: um evento incompleto (sem linha em branco final) é descartado, como manda a especificação. */
  end(): void;
};

/** Descodificador UTF-8 incremental: guarda os bytes de uma sequência cortada até ao pedaço seguinte. */
function createUtf8Decoder() {
  const td = new TextDecoder('utf-8');
  let rest: Uint8Array = new Uint8Array(0);
  return (chunk: Uint8Array): string => {
    let b = chunk;
    if (rest.length) {
      const m = new Uint8Array(rest.length + chunk.length);
      m.set(rest);
      m.set(chunk, rest.length);
      b = m;
    }
    // Procura (nos últimos 3 bytes) um byte inicial cuja sequência ainda não está completa.
    let cut = b.length;
    for (let i = b.length - 1; i >= Math.max(0, b.length - 3); i--) {
      const c = b[i]!;
      if ((c & 0xc0) === 0x80) continue; // byte de continuação
      const need = c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : c >= 0xc0 ? 2 : 1;
      if (need > b.length - i) cut = i;
      break;
    }
    rest = b.slice(cut);
    return td.decode(b.subarray(0, cut));
  };
}

export function createSseParser(onEvent: (e: SseEvent) => void): SseParser {
  const decode = createUtf8Decoder();
  let buf = '';
  let event = '';
  let data: string[] = [];
  let hasData = false;

  const line = (l: string) => {
    if (l === '') {
      if (hasData || event) onEvent({ event: event || 'message', data: data.join('\n') });
      event = '';
      data = [];
      hasData = false;
      return;
    }
    if (l.startsWith(':')) return; // comentário (ex.: “: ping”)
    const i = l.indexOf(':');
    const name = i === -1 ? l : l.slice(0, i);
    let value = i === -1 ? '' : l.slice(i + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (name === 'event') event = value;
    else if (name === 'data') {
      data.push(value);
      hasData = true;
    }
    // `id:` e `retry:` não são usados.
  };

  return {
    push(chunk) {
      buf += typeof chunk === 'string' ? chunk : decode(chunk);
      let start = 0;
      for (let i = 0; i < buf.length; i++) {
        const c = buf.charCodeAt(i);
        if (c !== 10 && c !== 13) continue;
        if (c === 13) {
          if (i === buf.length - 1) break; // pode vir um \n no pedaço seguinte: espera
          line(buf.slice(start, i));
          if (buf.charCodeAt(i + 1) === 10) i++;
        } else line(buf.slice(start, i));
        start = i + 1;
      }
      buf = buf.slice(start);
    },
    end() {
      buf = '';
      event = '';
      data = [];
      hasData = false;
    },
  };
}
