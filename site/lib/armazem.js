// Duas implementações da mesma interface: Redis (na nuvem) e memória (testes e uso local).

/** Redis pela API REST da Upstash. Recebe uma lista de comandos e devolve os resultados. */
export function redisRest(url, token, buscar = fetch) {
  return {
    async executar(comandos) {
      if (!comandos.length) return [];
      const resposta = await buscar(`${url.replace(/\/$/, "")}/pipeline`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(comandos),
      });
      if (!resposta.ok) throw new Error(`Redis respondeu ${resposta.status}`);
      return (await resposta.json()).map((r) => {
        if (r.error) throw new Error(`Redis: ${r.error}`);
        return r.result;
      });
    },
  };
}

/** Imita os poucos comandos usados pelo site. */
export function memoria(agora = Date.now) {
  const dados = new Map();
  const vence = new Map();
  const ler = (chave) => {
    if (vence.get(chave) <= agora()) {
      dados.delete(chave);
      vence.delete(chave);
    }
    return dados.get(chave);
  };
  const hash = (chave) => {
    if (!ler(chave)) dados.set(chave, new Map());
    return dados.get(chave);
  };
  const comandos = {
    GET: (c) => ler(c) ?? null,
    SET: (c, v, modo) => {
      if (modo === "NX" && ler(c) !== undefined) return null;
      dados.set(c, String(v));
      return "OK";
    },
    DEL: (c) => Number(dados.delete(c)),
    INCR: (c) => {
      const n = Number(ler(c) ?? 0) + 1;
      dados.set(c, String(n));
      return n;
    },
    EXPIRE: (c, segundos) => {
      vence.set(c, agora() + segundos * 1000);
      return 1;
    },
    HSET: (c, campo, v) => {
      hash(c).set(String(campo), String(v));
      return 1;
    },
    HGET: (c, campo) => ler(c)?.get(String(campo)) ?? null,
    HDEL: (c, ...campos) => campos.filter((x) => ler(c)?.delete(String(x))).length,
    HKEYS: (c) => [...(ler(c)?.keys() ?? [])],
    HGETALL: (c) => [...(ler(c) ?? [])].flat(),
  };
  return {
    async executar(lista) {
      return lista.map(([nome, ...argumentos]) => comandos[nome](...argumentos));
    },
  };
}
