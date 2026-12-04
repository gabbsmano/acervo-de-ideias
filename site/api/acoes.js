import { atender } from "../lib/servidor.js";

export default { fetch: (request) => atender("acoes", request) };
