import { atender } from "../lib/servidor.js";

export default { fetch: (request) => atender("sincronizar", request) };
